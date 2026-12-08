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

/** Taille de la fenêtre d'analyse (≈ 170 ms à 48 kHz) : assez fine pour séparer les harmoniques. */
export const DOUBLE_STOP_WINDOW = 8192;

/** Intervalles purs, en demi-tons → rapport de fréquences. */
const JUST_RATIOS: Record<number, [number, number]> = {
  2: [9, 8],
  3: [6, 5],
  4: [5, 4],
  5: [4, 3],
  7: [3, 2],
  8: [8, 5],
  9: [5, 3],
};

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
  const r = JUST_RATIOS[semitones];
  return r ? 1200 * Math.log2(r[0] / r[1]) : null;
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

export interface DoubleStopFrame {
  low: NoteEstimate;
  high: NoteEstimate;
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

function estimateNote(spec: Float64Array, binHz: number, targetHz: number, otherHz: number, floorDb: number): NoteEstimate {
  const nyquist = binHz * spec.length;
  const ranks = uniqueHarmonics(targetHz, otherHz, nyquist);
  let wSum = 0;
  let fSum = 0;
  let best = -Infinity;
  for (const k of ranks) {
    const center = k * targetHz;
    const lo = Math.max(1, Math.floor((center * 2 ** (-SEARCH_CENTS / 1200)) / binHz));
    const hi = Math.min(spec.length - 2, Math.ceil((center * 2 ** (SEARCH_CENTS / 1200)) / binHz));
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
    const w = 10 ** (above / 20);
    wSum += w;
    fSum += w * f;
    best = Math.max(best, above);
  }
  return wSum > 0 ? {hz: fSum / wSum, levelDb: best} : {hz: null, levelDb: 0};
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
  return {
    low: estimateNote(spec, binHz, lowHz, highHz, floorDb),
    high: estimateNote(spec, binHz, highHz, lowHz, floorDb),
  };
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
  | {kind: 'manque'; missing: 'low' | 'high'};

/** Analyses ignorées au début (l'attaque, où le son se pose). */
const ATTACK = 2;
/** Analyses stables nécessaires (~0,8 s à 10 analyses par seconde). */
const HELD = 8;
const QUIETER_DB = 15;

const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};

/** Écoute une double corde : rend un résultat dès qu'elle est tenue assez longtemps. */
export class DoubleStopListener {
  private both: DoubleStopFrame[] = [];
  private onlyLow = 0;
  private onlyHigh = 0;

  constructor(
    private readonly target: DoubleStopTarget,
    private readonly referenceA4Hz = 440,
  ) {}

  feed(frame: DoubleStopFrame): DoubleStopResult | null {
    const hasLow = frame.low.hz !== null;
    const hasHigh = frame.high.hz !== null;
    if (hasLow && hasHigh) {
      this.onlyLow = 0;
      this.onlyHigh = 0;
      this.both.push(frame);
      if (this.both.length < ATTACK + HELD) return null;
      const held = this.both.slice(ATTACK);
      this.both = [];
      const lowHz = median(held.map((f) => f.low.hz!));
      const highHz = median(held.map((f) => f.high.hz!));
      const lowLevel = median(held.map((f) => f.low.levelDb));
      const highLevel = median(held.map((f) => f.high.levelDb));
      const just = justIntervalCents(this.target.high - this.target.low) ?? 0;
      return {
        kind: 'mesure',
        intervalError: Math.round(cents(highHz, lowHz) - just),
        lowCents: Math.round(cents(lowHz, midiToHz(this.target.low, this.referenceA4Hz))),
        highCents: Math.round(cents(highHz, midiToHz(this.target.high, this.referenceA4Hz))),
        quieter: lowLevel < highLevel - QUIETER_DB ? 'low' : highLevel < lowLevel - QUIETER_DB ? 'high' : null,
      };
    }
    this.both = [];
    if (hasLow) this.onlyLow++;
    else this.onlyLow = 0;
    if (hasHigh) this.onlyHigh++;
    else this.onlyHigh = 0;
    if (this.onlyLow >= ATTACK + HELD) {
      this.onlyLow = 0;
      return {kind: 'manque', missing: 'high'};
    }
    if (this.onlyHigh >= ATTACK + HELD) {
      this.onlyHigh = 0;
      return {kind: 'manque', missing: 'low'};
    }
    return null;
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

/**
 * Conseil en mots simples. La note à ajuster est celle de `target.adjust` : avec un doigt,
 * on l'avance (vers le chevalet, plus aigu) ou on le recule ; à vide, on accorde la corde.
 */
export function describeDoubleStop(
  r: DoubleStopResult,
  target: DoubleStopTarget,
  label: (midi: number) => string,
): {ok: boolean; text: string} {
  if (r.kind === 'manque') {
    const heard = r.missing === 'high' ? target.low : target.high;
    const lost = r.missing === 'high' ? target.high : target.low;
    return {
      ok: false,
      text: `J’entends le ${label(heard)} mais pas le ${label(lost)} : posez l’archet sur les deux cordes à la fois, et vérifiez la place du doigt.`,
    };
  }
  const name = intervalName(target.high - target.low);
  // Référence : la note qu'on ne bouge pas. Si c'est une corde à vide désaccordée, le dire d'abord.
  const refMidi = target.adjust === 'low' ? target.high : target.low;
  const refCents = target.adjust === 'low' ? r.highCents : r.lowCents;
  const refString = OPEN_STRINGS[refMidi];
  if (target.finger && refString && Math.abs(refCents) > OPEN_OUT_OF_TUNE) {
    return {
      ok: false,
      text: `La corde de ${refString} semble désaccordée (${refCents > 0 ? 'trop haute' : 'trop basse'}) : accordez-la d’abord, puis recommencez.`,
    };
  }
  const v = doubleStopVerdict(r.intervalError);
  const balance =
    r.quieter !== null ? ` Le ${label(r.quieter === 'low' ? target.low : target.high)} sonne beaucoup moins fort : partagez mieux le poids de l’archet.` : '';
  if (v === 'juste') {
    const n = name.charAt(0).toUpperCase() + name.slice(1);
    return {ok: true, text: `${n} juste : le son est calme.${balance}`};
  }
  // Intervalle trop large : la note du haut est trop haute ou celle du bas trop basse.
  const tooWide = r.intervalError > 0;
  const lower = target.adjust === 'high' ? tooWide : !tooWide;
  const moved = target.adjust === 'high' ? target.high : target.low;
  const amount = v === 'proche' ? 'un peu' : 'nettement';
  const state = `Le ${label(moved)} est ${amount} ${lower ? 'haut' : 'bas'}`;
  let advice: string;
  if (target.finger) {
    const f = FINGER_NAMES[target.finger] ?? target.finger;
    const bit = v === 'proche' ? ' légèrement' : '';
    advice = lower ? `reculez${bit} le ${f} doigt, vers la volute` : `avancez${bit} le ${f} doigt, vers le chevalet`;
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
