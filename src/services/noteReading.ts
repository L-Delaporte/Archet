/**
 * Lecture de notes : une note apparaît sur la portée, l'élève la joue, le micro la reconnaît.
 * On mesure le temps de réaction : lire vite, c'est pouvoir regarder la musique et non les doigts.
 */

export interface ReadingLevel {
  id: string;
  label: string;
  hint: string;
  /** Armure affichée (dièses > 0, bémols < 0). */
  sharpsOrFlats: number;
  keySignature: string;
  pool: number[];
}

export const READING_LEVELS: ReadingLevel[] = [
  {
    id: 'cordes',
    label: 'Cordes à vide',
    hint: 'Sol, Ré, La, Mi : sans doigt.',
    sharpsOrFlats: 0,
    keySignature: 'Do majeur',
    pool: [55, 62, 69, 76],
  },
  {
    id: 're-la',
    label: 'Cordes de Ré et de La',
    hint: 'Ré majeur, de Ré 4 à Mi 5 (Fa# et Do# dans l’armure).',
    sharpsOrFlats: 2,
    keySignature: 'Ré majeur',
    pool: [62, 64, 66, 67, 69, 71, 73, 74, 76],
  },
  {
    id: 'premiere-position',
    label: '1re position, 4 cordes',
    hint: 'Sol majeur, de Sol 3 à Si 5.',
    sharpsOrFlats: 1,
    keySignature: 'Sol majeur',
    pool: [55, 57, 59, 60, 62, 64, 66, 67, 69, 71, 72, 74, 76, 78, 79, 81, 83],
  },
  {
    id: 'bemols',
    label: 'Avec des bémols',
    hint: 'Fa majeur : Si♭ dans l’armure, 2ème doigt bas.',
    sharpsOrFlats: -1,
    keySignature: 'Fa majeur',
    pool: [55, 57, 58, 60, 62, 64, 65, 67, 69, 70, 72, 74, 76, 77, 79],
  },
];

export const NOTES_PER_ROUND = 10;

/** Note suivante, jamais deux fois la même de suite. */
export function pickNextNote(pool: number[], previous: number | null, rand: () => number = Math.random): number {
  const choices = pool.length > 1 ? pool.filter((m) => m !== previous) : pool;
  return choices[Math.floor(rand() * choices.length) % choices.length];
}

/** Trames de suite sur la bonne note pour la valider (~0,1 s). */
export const HOLD_FRAMES = 6;
/** Trames de suite sur une autre note avant de la signaler (~0,25 s). */
export const WRONG_FRAMES = 15;
const MIN_CLARITY = 0.75;

export type ReadingEvent = {kind: 'reussi'} | {kind: 'autre_note'; midi: number} | null;

/**
 * Suit les trames du micro pour une note attendue. La note doit être tenue un court instant
 * (et non simplement traversée en glissant), à l'octave exacte.
 */
export class NoteMatcher {
  private run = 0;
  private runMidi: number | null = null;
  private reportedWrong: number | null = null;

  constructor(private readonly target: number) {}

  feed(midi: number | null, clarity: number): ReadingEvent {
    if (midi === null || clarity < MIN_CLARITY) {
      this.run = 0;
      this.runMidi = null;
      return null;
    }
    if (midi === this.runMidi) this.run++;
    else {
      this.runMidi = midi;
      this.run = 1;
    }
    if (midi === this.target && this.run >= HOLD_FRAMES) return {kind: 'reussi'};
    if (midi !== this.target && this.run >= WRONG_FRAMES && this.reportedWrong !== midi) {
      this.reportedWrong = midi;
      return {kind: 'autre_note', midi};
    }
    return null;
  }
}

export interface ReadingResult {
  midi: number;
  ms: number;
}

/** En dessous, une note est lue assez vite pour ne pas être « à revoir ». */
const SLOW_NOTE_MS = 1500;

/** Résumé d'une série : temps moyen et notes les plus lentes à lire. */
export function summarizeRound(results: ReadingResult[]): {averageSec: number; slowest: number[]} {
  if (results.length === 0) return {averageSec: 0, slowest: []};
  const averageSec = Math.round((results.reduce((s, r) => s + r.ms, 0) / results.length) / 100) / 10;
  const slowest = [...results]
    .sort((a, b) => b.ms - a.ms)
    .filter((r, i, arr) => arr.findIndex((x) => x.midi === r.midi) === i)
    .slice(0, 3)
    // Seulement les notes nettement plus lentes que les autres, et lentes dans l'absolu.
    .filter((r) => r.ms > Math.max(SLOW_NOTE_MS, averageSec * 1000 * 1.5))
    .map((r) => r.midi);
  return {averageSec, slowest};
}
