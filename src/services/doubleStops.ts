/**
 * Doubles cordes : mesurer deux notes jouées ensemble.
 *
 * Le détecteur du studio (YIN) ne suit qu'une hauteur. Ici on connaît la paire attendue :
 * pour chaque note, on cherche ses harmoniques dans le spectre autour de la hauteur visée
 * (±50 cents autour de l'intervalle pur), en n'utilisant que celles qui n'appartiennent pas aussi à l'autre note (dans une
 * quinte Ré + La, le 3e harmonique du Ré est le 2e du La). On juge ensuite l'intervalle par
 * rapport à l'intervalle pur (rapport simple, sans battement), comme l'oreille quand le son
 * « devient calme », et non par rapport au tempérament égal (une tierce majeure pure est
 * 14 cents plus étroite).
 *
 * Limite : à l'octave, toutes les harmoniques de la note aiguë sont aussi celles de la grave.
 * La2 seul et La2 + La3 ne se distinguent pas ; les octaves ne sont donc pas mesurées.
 *
 * Module pur : testé dans doubleStops.test.ts sur des sons synthétiques.
 */
import type {DoubleStopTarget} from '../types';
import {pureRatio} from './chords';

/** Taille de la fenêtre d'analyse (≈ 170 ms à 48 kHz) : assez fine pour séparer les harmoniques. */
export const DOUBLE_STOP_WINDOW = 8192;

/** Intervalles (demi-tons) dont chaque note garde assez d'harmoniques à elle pour être mesurée. */
const MEASURABLE = [2, 3, 4, 5, 7, 8, 9];

const INTERVAL_NAMES: Record<number, string> = {
  2: 'seconde',
  3: 'tierce mineure',
  4: 'tierce majeure',
  5: 'quarte',
  7: 'quinte',
  8: 'sixte mineure',
  9: 'sixte majeure',
  12: 'octave',
};

export function intervalName(semitones: number): string {
  return INTERVAL_NAMES[semitones] ?? 'intervalle';
}

/** Intervalle pur en cents, ou null s'il n'est pas mesurable (octave, intervalle non prévu). */
export function justIntervalCents(semitones: number): number | null {
  return MEASURABLE.includes(semitones) ? 1200 * Math.log2(pureRatio(semitones)) : null;
}

export function isMeasurable(target: DoubleStopTarget): boolean {
  return justIntervalCents(target.high - target.low) !== null;
}

const midiToHz = (midi: number, a4: number) => a4 * 2 ** ((midi - 69) / 12);
const cents = (a: number, b: number) => 1200 * Math.log2(a / b);

/** FFT radix 2 en place (re, im de même longueur, puissance de 2). */
function fft(re: Float64Array, im: Float64Array) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      [re[i], re[j]] = [re[j], re[i]];
      [im[i], im[j]] = [im[j], im[i]];
    }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len;
    const wr = Math.cos(ang);
    const wi = Math.sin(ang);
    for (let i = 0; i < n; i += len) {
      let cr = 1;
      let ci = 0;
      for (let k = 0; k < len / 2; k++) {
        const a = i + k;
        const b = a + len / 2;
        const tr = re[b] * cr - im[b] * ci;
        const ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr;
        im[b] = im[a] - ti;
        re[a] += tr;
        im[a] += ti;
        const ncr = cr * wr - ci * wi;
        ci = cr * wi + ci * wr;
        cr = ncr;
      }
    }
  }
}

/** Spectre en dB (fenêtre de Hann) d'un bloc de N échantillons, N puissance de 2. */
export function magnitudeSpectrumDb(samples: Float32Array | Float64Array): Float64Array {
  const n = samples.length;
  const re = new Float64Array(n);
  const im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = samples[i] * (0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (n - 1)));
  fft(re, im);
  const out = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) out[i] = 10 * Math.log10(re[i] * re[i] + im[i] * im[i] + 1e-20);
  return out;
}

const SEARCH_CENTS = 50;
/** Deux harmoniques plus proches que ça (une de chaque note) sont « partagées » et ignorées. */
const SHARED_CENTS = 100;
const MAX_HARMONIC_HZ = 5000;
const MAX_HARMONICS = 8;
/** Une harmonique compte si elle dépasse le bruit de fond d'au moins ça. */
const PRESENCE_DB = 18;

interface NoteEstimate {
  /** Fréquence fondamentale estimée (Hz), ou null si la note n'est pas entendue. */
  hz: number | null;
  /** Force des harmoniques propres à la note, en dB au-dessus du bruit de fond. */
  levelDb: number;
}
const SILENT: NoteEstimate = {hz: null, levelDb: 0};
/** Écart admis entre les fréquences que donnent les harmoniques d'une même note. */
const AGREE_CENTS = 20;

export interface DoubleStopFrame {
  low: NoteEstimate;
  high: NoteEstimate;
  /**
   * Une note à la place de celle à ajuster, un demi-ton ou un ton à côté : son écart en cents.
   * Absent quand la note attendue est entendue, ou quand rien ne sonne à côté.
   */
  misplacedCents?: number;
}

/** Harmoniques (rangs) d'une note qui ne coïncident avec aucune harmonique de l'autre. */
export function uniqueHarmonics(f0: number, other: number, nyquist: number): number[] {
  const ranks: number[] = [];
  const maxHz = Math.min(MAX_HARMONIC_HZ, nyquist * 0.9);
  for (let k = 1; k <= MAX_HARMONICS && k * f0 <= maxHz; k++) {
    const h = k * f0;
    const j = Math.max(1, Math.round(h / other));
    const near = [j - 1, j, j + 1].filter((x) => x >= 1).some((x) => Math.abs(cents(h, x * other)) < SHARED_CENTS);
    if (!near) ranks.push(k);
  }
  return ranks;
}

function estimateNote(
  spec: Float64Array,
  binHz: number,
  targetHz: number,
  otherHz: number,
  floorDb: number,
  searchCents = SEARCH_CENTS,
): NoteEstimate {
  const nyquist = binHz * spec.length;
  const ranks = uniqueHarmonics(targetHz, otherHz, nyquist);
  const peaks: Array<{hz: number; above: number}> = [];
  for (const k of ranks) {
    const center = k * targetHz;
    const lo = Math.max(1, Math.floor((center * 2 ** (-searchCents / 1200)) / binHz));
    const hi = Math.min(spec.length - 2, Math.ceil((center * 2 ** (searchCents / 1200)) / binHz));
    let peak = -1;
    for (let b = lo; b <= hi; b++) if (peak < 0 || spec[b] > spec[peak]) peak = b;
    // Le maximum doit être un vrai sommet, pas le bord de la fenêtre de recherche.
    if (peak <= lo || peak >= hi || spec[peak] < spec[peak - 1] || spec[peak] < spec[peak + 1]) continue;
    const above = spec[peak] - floorDb;
    if (above < PRESENCE_DB) continue;
    // Interpolation parabolique sur les dB (sommet gaussien d'une fenêtre de Hann).
    const a = spec[peak - 1];
    const c = spec[peak + 1];
    const denom = a - 2 * spec[peak] + c;
    const delta = denom === 0 ? 0 : (0.5 * (a - c)) / denom;
    const f = ((peak + delta) * binHz) / k;
    peaks.push({hz: f, above});
  }
  // Les harmoniques d'une même note donnent la même fréquence. Une harmonique isolée peut être
  // celle d'une autre note : on garde le groupe le plus fourni et le plus fort.
  const score = (group: typeof peaks) => group.reduce((sum, p) => sum + p.above, 0);
  const group = peaks
    .map((seed) => peaks.filter((p) => Math.abs(cents(p.hz, seed.hz)) < AGREE_CENTS))
    .reduce<typeof peaks>((best, g) => (score(g) > score(best) ? g : best), []);
  if (group.length < Math.min(2, ranks.length)) return SILENT;
  const weights = group.map((p) => 10 ** (p.above / 20));
  const total = weights.reduce((x, y) => x + y, 0);
  return {
    hz: group.reduce((sum, p, i) => sum + p.hz * weights[i], 0) / total,
    levelDb: Math.max(...group.map((p) => p.above)),
  };
}

/** Analyse un bloc d'échantillons pour une paire attendue. */
export function analyzeDoubleStop(
  samples: Float32Array | Float64Array,
  sampleRate: number,
  target: DoubleStopTarget,
  referenceA4Hz = 440,
): DoubleStopFrame {
  const spec = magnitudeSpectrumDb(samples);
  const binHz = sampleRate / samples.length;
  // Bruit de fond : médiane du spectre jusqu'à 5 kHz.
  const upto = Math.min(spec.length, Math.floor(MAX_HARMONIC_HZ / binHz));
  const sorted = Array.from(spec.subarray(1, upto)).sort((x, y) => x - y);
  const floorDb = sorted[Math.floor(sorted.length / 2)] ?? -200;
  // On cherche là où l'intervalle serait pur (la note fixe au diapason), pour garder la même
  // marge des deux côtés : une tierce pure est déjà 14 cents sous le tempérament égal.
  const [lowHz, highHz] = referenceFrequencies(target, referenceA4Hz);
  const frame: DoubleStopFrame = {
    low: estimateNote(spec, binHz, lowHz, highHz, floorDb),
    high: estimateNote(spec, binHz, highHz, lowHz, floorDb),
  };
  const [fingered, other] = target.adjust === 'low' ? [frame.low, frame.high] : [frame.high, frame.low];
  if (fingered.hz === null && other.hz !== null) {
    const [wanted, otherHz] = target.adjust === 'low' ? [lowHz, highHz] : [highHz, lowHz];
    const at = findMisplaced(spec, binHz, wanted, otherHz, floorDb, other.levelDb);
    if (at !== null) frame.misplacedCents = at;
  }
  return frame;
}

/** Le doigt peut être posé (ou la corde accordée) un demi-ton ou un ton à côté : on cherche là aussi. */
const MISPLACED_CENTS = [-200, -100, 100, 200];

/**
 * Cherche une note jouée à côté de celle attendue. Elle doit sonner presque aussi fort que
 * l'autre, sinon c'est du bruit ou une corde qui vibre toute seule.
 */
function findMisplaced(
  spec: Float64Array,
  binHz: number,
  wantedHz: number,
  otherHz: number,
  floorDb: number,
  otherLevelDb: number,
): number | null {
  let best: {cents: number; levelDb: number} | null = null;
  for (const shift of MISPLACED_CENTS) {
    const center = wantedHz * 2 ** (shift / 1200);
    const found = estimateNote(spec, binHz, center, otherHz, floorDb, 70);
    if (found.hz === null || found.levelDb < otherLevelDb - QUIETER_DB) continue;
    if (!best || found.levelDb > best.levelDb) best = {cents: cents(found.hz, wantedHz), levelDb: found.levelDb};
  }
  return best && Math.round(best.cents);
}

export type DoubleStopResult =
  | {
      kind: 'mesure';
      /** Écart de l'intervalle joué à l'intervalle pur (cents, + = trop large). */
      intervalError: number;
      /** Écart de chaque note au diapason (tempérament égal), en cents. */
      lowCents: number;
      highCents: number;
      /** Une note sonne beaucoup moins fort que l'autre. */
      quieter: 'low' | 'high' | null;
    }
  | {kind: 'manque'; missing: 'low' | 'high'}
  /** La note à ajuster est à côté : écart à la note attendue, en cents. */
  | {kind: 'autre'; cents: number}
  /** Les deux notes sonnent, mais l'intervalle bouge trop pour être jugé (vibrato, doigt qui glisse). */
  | {kind: 'instable'};

/** Analyses ignorées au début (l'attaque, où le son se pose). */
const ATTACK = 2;
/** Analyses stables nécessaires (~0,8 s à 10 analyses par seconde). */
const HELD = 8;
const QUIETER_DB = 15;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Analyses ratées d'affilée qu'on pardonne : un trou d'un instant n'est pas la fin de la note. */
const MISSED = 2;
/** Analyses après lesquelles on renonce à attendre un intervalle stable. */
const GIVE_UP = 24;
/** Étendue de l'intervalle (cents) au-delà de laquelle il bouge trop pour un verdict. */
const STEADY_CENTS = 14;

type Heard = 'both' | 'low' | 'high' | 'misplaced' | 'none';

const heardIn = (f: DoubleStopFrame): Heard => {
  if (f.low.hz !== null && f.high.hz !== null) return 'both';
  if (f.misplacedCents !== undefined) return 'misplaced';
  return f.low.hz !== null ? 'low' : f.high.hz !== null ? 'high' : 'none';
};

/** Écoute une double corde : rend un résultat dès qu'elle est tenue assez longtemps. */
export class DoubleStopListener {
  private heard: Heard = 'none';
  private frames: DoubleStopFrame[] = [];
  private missed = 0;

  constructor(
    private readonly target: DoubleStopTarget,
    private readonly referenceA4Hz = 440,
  ) {}

  feed(frame: DoubleStopFrame): DoubleStopResult | null {
    const now = heardIn(frame);
    if (now !== this.heard) {
      if (this.heard !== 'none' && ++this.missed <= MISSED) return null;
      this.heard = now;
      this.frames = [];
    }
    this.missed = 0;
    if (now === 'none') return null;
    this.frames.push(frame);
    if (this.frames.length < ATTACK + HELD) return null;
    const result = this.judge();
    if (result) this.frames = [];
    return result;
  }

  private judge(): DoubleStopResult | null {
    const held = this.frames.slice(-HELD);
    if (this.heard === 'low') return {kind: 'manque', missing: 'high'};
    if (this.heard === 'high') return {kind: 'manque', missing: 'low'};
    if (this.heard === 'misplaced') return {kind: 'autre', cents: median(held.map((f) => f.misplacedCents!))};
    const intervals = held.map((f) => cents(f.high.hz!, f.low.hz!)).sort((x, y) => x - y);
    if (intervals[intervals.length - 1] - intervals[0] > STEADY_CENTS) {
      return this.frames.length >= GIVE_UP ? {kind: 'instable'} : null;
    }
    const lowLevel = median(held.map((f) => f.low.levelDb));
    const highLevel = median(held.map((f) => f.high.levelDb));
    const just = justIntervalCents(this.target.high - this.target.low) ?? 0;
    const refCents = (hz: number, midi: number) => Math.round(cents(hz, midiToHz(midi, this.referenceA4Hz)));
    return {
      kind: 'mesure',
      intervalError: Math.round(median(intervals) - just),
      lowCents: refCents(median(held.map((f) => f.low.hz!)), this.target.low),
      highCents: refCents(median(held.map((f) => f.high.hz!)), this.target.high),
      quieter: lowLevel < highLevel - QUIETER_DB ? 'low' : highLevel < lowLevel - QUIETER_DB ? 'high' : null,
    };
  }
}

export type DoubleStopVerdict = 'juste' | 'proche' | 'loin';

export function doubleStopVerdict(intervalError: number): DoubleStopVerdict {
  const a = Math.abs(intervalError);
  return a <= 8 ? 'juste' : a <= 20 ? 'proche' : 'loin';
}

const OPEN_STRINGS: Record<number, string> = {55: 'Sol', 62: 'Ré', 69: 'La', 76: 'Mi'};
const FINGER_NAMES: Record<string, string> = {'1': '1er', '2': '2ème', '3': '3ème', '4': '4ème'};
/** Corde à vide de référence trop loin du diapason : il faut accorder avant de juger l'intervalle. */
const OPEN_OUT_OF_TUNE = 25;
/** Même chose pour un doigt : l'intervalle peut être pur, mais loin de la bonne hauteur. */
const FINGER_OUT_OF_PLACE = 30;

/**
 * Conseil en mots simples. La note à ajuster est celle de `target.adjust` : avec un doigt,
 * on l'avance (vers le chevalet, plus aigu) ou on le recule ; à vide, on accorde la corde.
 */
export function describeDoubleStop(
  r: DoubleStopResult,
  target: DoubleStopTarget,
  label: (midi: number, flat?: boolean) => string,
): {ok: boolean; text: string} {
  const moved = target.adjust === 'high' ? target.high : target.low;
  const nth = (finger: string) => `${FINGER_NAMES[finger] ?? finger} doigt`;
  if (r.kind === 'instable') {
    return {
      ok: false,
      text: 'L’intervalle bouge trop pour être jugé : tenez la double corde sans vibrato, le doigt immobile.',
    };
  }
  if (r.kind === 'autre') {
    const tooHigh = r.cents > 0;
    const semitones = Math.round(r.cents / 100);
    if (!target.finger) {
      const s = OPEN_STRINGS[moved] ?? label(moved);
      // Plus haut que la corde à vide : presque toujours un doigt posé. Ne pas faire désaccorder
      // une corde juste.
      return {
        ok: false,
        text: tooHigh
          ? `J’entends un ${label(moved + Math.max(1, semitones))} au lieu du ${s} à vide : levez le doigt, ou choisissez la double corde que vous jouez.`
          : `La corde de ${s} est beaucoup trop basse : accordez-la d’abord avec l’accordeur.`,
      };
    }
    const way = tooHigh ? 'vers la volute' : 'vers le chevalet';
    const move = `${tooHigh ? 'reculez' : 'avancez'} le ${nth(target.finger)}`;
    if (Math.abs(r.cents) < 70) {
      return {ok: false, text: `Le ${label(moved)} est beaucoup trop ${tooHigh ? 'haut' : 'bas'} : ${move}, ${way}.`};
    }
    const step = Math.abs(semitones) === 1 ? 'd’un demi-ton' : 'd’un ton';
    return {
      ok: false,
      text: `J’entends un ${label(moved + semitones, !tooHigh)} au lieu du ${label(moved)} : ${move} ${step}, ${way}.`,
    };
  }
  if (r.kind === 'manque') {
    const heard = r.missing === 'high' ? target.low : target.high;
    const lost = r.missing === 'high' ? target.high : target.low;
    const finger = lost === moved ? target.finger : target.otherFinger;
    const check = finger ? `, et vérifiez la place du ${nth(finger)}` : '';
    return {
      ok: false,
      text: `J’entends le ${label(heard)} mais pas le ${label(lost)} : posez l’archet sur les deux cordes à la fois${check}.`,
    };
  }
  const name = intervalName(target.high - target.low);
  // Référence : la note qu'on ne bouge pas. Si c'est une corde à vide désaccordée, le dire d'abord.
  const refMidi = target.adjust === 'low' ? target.high : target.low;
  const refCents = target.adjust === 'low' ? r.highCents : r.lowCents;
  const refString = target.otherFinger ? undefined : OPEN_STRINGS[refMidi];
  if (target.finger && refString && Math.abs(refCents) > OPEN_OUT_OF_TUNE) {
    return {
      ok: false,
      text: `La corde de ${refString} semble désaccordée (${refCents > 0 ? 'trop haute' : 'trop basse'}) : accordez-la d’abord, puis recommencez.`,
    };
  }
  if (target.otherFinger && Math.abs(refCents) > FINGER_OUT_OF_PLACE) {
    const high = refCents > 0;
    return {
      ok: false,
      text: `Le ${label(refMidi)} est trop ${high ? 'haut' : 'bas'} : ${high ? 'reculez' : 'avancez'} d’abord le ${nth(target.otherFinger)}, puis réglez l’autre note sur lui.`,
    };
  }
  const v = doubleStopVerdict(r.intervalError);
  const balance =
    r.quieter !== null ? ` Le ${label(r.quieter === 'low' ? target.low : target.high)} sonne beaucoup moins fort : partagez mieux le poids de l’archet.` : '';
  if (v === 'juste') {
    const n = name.charAt(0).toUpperCase() + name.slice(1);
    // Une seconde frotte toujours, même juste : ne pas faire chercher un son calme.
    const sound = target.high - target.low <= 2 ? 'elle frotte, c’est normal' : 'le son est calme';
    return {ok: true, text: `${n} juste : ${sound}.${balance}`};
  }
  // Intervalle trop large : la note du haut est trop haute ou celle du bas trop basse.
  const tooWide = r.intervalError > 0;
  const lower = target.adjust === 'high' ? tooWide : !tooWide;
  const amount = v === 'proche' ? 'un peu' : 'nettement';
  const state = `Le ${label(moved)} est ${amount} ${lower ? 'haut' : 'bas'}`;
  let advice: string;
  if (target.finger) {
    const bit = v === 'proche' ? ' légèrement' : '';
    advice = lower ? `reculez${bit} le ${nth(target.finger)}, vers la volute` : `avancez${bit} le ${nth(target.finger)}, vers le chevalet`;
  } else {
    const s = OPEN_STRINGS[moved] ?? label(moved);
    advice = lower ? `détendez un peu la corde de ${s} au tendeur` : `tendez un peu la corde de ${s} au tendeur`;
  }
  return {ok: false, text: `${state} : ${advice}.${balance}`};
}

/** Fréquences à jouer pour faire entendre la paire juste : la note fixe au diapason, l'autre en intervalle pur. */
export function referenceFrequencies(target: DoubleStopTarget, referenceA4Hz: number): [number, number] {
  const just = justIntervalCents(target.high - target.low) ?? (target.high - target.low) * 100;
  if (target.adjust === 'high') {
    const low = midiToHz(target.low, referenceA4Hz);
    return [low, low * 2 ** (just / 1200)];
  }
  const high = midiToHz(target.high, referenceA4Hz);
  return [high / 2 ** (just / 1200), high];
}
