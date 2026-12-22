/**
 * Accompagnement simple au piano, déduit de la mélodie (aucune pièce n'a de partie de piano
 * écrite, et on n'en invente pas une au nom du compositeur) : pour chaque mesure, on choisit
 * l'accord de la tonalité (I, IV, V, vi…) qui contient le plus de notes de la mélodie,
 * surtout sur les temps forts. La dernière mesure revient à la tonique.
 *
 * Module pur : testé dans accompaniment.test.ts. La lecture est faite par violinSynth.
 */
import type {ScoreNote} from '../types';
import {voicesOf} from './chords';

export interface ChordEvent {
  measure: number;
  /** Début, en temps depuis le début de la phrase. */
  startBeat: number;
  durationBeats: number;
  /** Notes MIDI de l'accord : basse puis accord serré. */
  midis: number[];
  /** Nom en degrés, pour l'affichage (I, IV, V…). */
  degree: string;
}

const MAJOR_SCALE = [0, 2, 4, 5, 7, 9, 11];

interface Candidate {
  degree: string;
  /** Racine, en demi-tons au-dessus de la tonique. */
  root: number;
  /** Intervalles de l'accord depuis la racine. */
  intervals: number[];
  /** Préférence quand deux accords conviennent autant (plus petit = préféré). */
  rank: number;
}

const MAJOR_CANDIDATES: Candidate[] = [
  {degree: 'I', root: 0, intervals: [0, 4, 7], rank: 0},
  {degree: 'V', root: 7, intervals: [0, 4, 7], rank: 1},
  {degree: 'IV', root: 5, intervals: [0, 4, 7], rank: 2},
  {degree: 'vi', root: 9, intervals: [0, 3, 7], rank: 3},
  {degree: 'ii', root: 2, intervals: [0, 3, 7], rank: 4},
];

// Mineur : V majeur (sensible), comme dans le mineur harmonique.
const MINOR_CANDIDATES: Candidate[] = [
  {degree: 'i', root: 0, intervals: [0, 3, 7], rank: 0},
  {degree: 'V', root: 7, intervals: [0, 4, 7], rank: 1},
  {degree: 'iv', root: 5, intervals: [0, 3, 7], rank: 2},
  {degree: 'VI', root: 8, intervals: [0, 4, 7], rank: 3},
  {degree: 'III', root: 3, intervals: [0, 4, 7], rank: 4},
];

/** Tonique (classe de hauteur 0-11) d'après l'armure : +1 dièse = Sol, -1 bémol = Fa. */
export function tonicPitchClass(sharpsOrFlats: number, minor: boolean): number {
  const major = (((sharpsOrFlats * 7) % 12) + 12) % 12;
  return minor ? (major + 9) % 12 : major;
}

const pc = (midi: number) => ((Math.round(midi) % 12) + 12) % 12;

function scoreCandidate(c: Candidate, tonic: number, notes: ScoreNote[]): number {
  const chordPcs = new Set(c.intervals.map((i) => (tonic + c.root + i) % 12));
  let score = 0;
  for (const n of notes) {
    // Double corde ou accord : toutes ses notes comptent, à parts égales.
    const voices = voicesOf(n);
    if (voices.length === 0) continue;
    const fit = voices.reduce((sum, v) => sum + (chordPcs.has(pc(v.midi)) ? 1 : -0.6), 0) / voices.length;
    const strong = Math.abs(n.beatInMeasure - 1) < 1e-6 ? 2 : Number.isInteger(n.beatInMeasure) ? 1.2 : 1;
    score += fit * n.durationBeats * strong;
  }
  return score;
}

/** Voicing : basse vers Do 3 (48-59), accord serré au-dessus de Do 4 (60-71). */
function voice(tonic: number, c: Candidate): number[] {
  const rootPc = (tonic + c.root) % 12;
  const bass = 48 + rootPc;
  const chord = c.intervals.map((i) => {
    let m = 60 + ((rootPc + i) % 12);
    if (m > 71) m -= 12;
    return m;
  });
  return [bass, ...chord.sort((a, b) => a - b)];
}

export function harmonize(notes: ScoreNote[], sharpsOrFlats: number, minor: boolean): ChordEvent[] {
  const tonic = tonicPitchClass(sharpsOrFlats, minor);
  const candidates = minor ? MINOR_CANDIDATES : MAJOR_CANDIDATES;
  const byMeasure = new Map<number, ScoreNote[]>();
  notes.forEach((n) => {
    const list = byMeasure.get(n.measure) ?? [];
    list.push(n);
    byMeasure.set(n.measure, list);
  });
  const measures = [...byMeasure.keys()].sort((a, b) => a - b);

  const events: ChordEvent[] = [];
  let startBeat = 0;
  measures.forEach((m, idx) => {
    const ms = byMeasure.get(m)!;
    const durationBeats = ms.reduce((s, n) => s + n.durationBeats, 0);
    let best = candidates[0];
    if (idx < measures.length - 1) {
      let bestScore = -Infinity;
      for (const c of candidates) {
        const sc = scoreCandidate(c, tonic, ms);
        if (sc > bestScore + 1e-9 || (Math.abs(sc - bestScore) < 1e-9 && c.rank < best.rank)) {
          best = c;
          bestScore = sc;
        }
      }
    }
    events.push({measure: m, startBeat, durationBeats, midis: voice(tonic, best), degree: best.degree});
    startBeat += durationBeats;
  });
  return events;
}

/**
 * Accords d'une plage de la pièce (boucle de mesures) : on harmonise la pièce entière, puis
 * on garde les mesures jouées. Sinon la dernière mesure de la plage serait toujours la
 * tonique, même au milieu d'une phrase.
 */
export function harmonizeRange(
  pieceNotes: ScoreNote[],
  rangeNotes: ScoreNote[],
  sharpsOrFlats: number,
  minor: boolean,
): ChordEvent[] {
  const byMeasure = new Map(harmonize(pieceNotes, sharpsOrFlats, minor).map((c) => [c.measure, c]));
  const durations = new Map<number, number>();
  const order: number[] = [];
  rangeNotes.forEach((n) => {
    if (!durations.has(n.measure)) order.push(n.measure);
    durations.set(n.measure, (durations.get(n.measure) ?? 0) + n.durationBeats);
  });
  let startBeat = 0;
  const out: ChordEvent[] = [];
  for (const m of order) {
    const c = byMeasure.get(m);
    const durationBeats = durations.get(m)!;
    if (c) out.push({...c, startBeat, durationBeats});
    startBeat += durationBeats;
  }
  return out;
}

/** Les notes de la gamme, pour vérifier qu'un accord reste dans la tonalité. */
export function scalePitchClasses(sharpsOrFlats: number, minor: boolean): Set<number> {
  const tonic = tonicPitchClass(sharpsOrFlats, minor);
  if (!minor) return new Set(MAJOR_SCALE.map((i) => (tonic + i) % 12));
  // Mineur : 7e degré naturel (accord III) et haussé (accord V, sensible).
  return new Set([0, 2, 3, 5, 7, 8, 10, 11].map((i) => (tonic + i) % 12));
}
