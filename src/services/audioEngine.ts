import type {ChordEvent} from './accompaniment';
import type {
  ArticulationType,
  DynamicMarking,
  IntonationMode,
  ScoreNote,
} from '../types';
import {anchorOf, pureFrequencies, voicesOf} from './chords';

const SOLFEGE_SHARP = [
  'Do',
  'Do#',
  'Ré',
  'Ré#',
  'Mi',
  'Fa',
  'Fa#',
  'Sol',
  'Sol#',
  'La',
  'La#',
  'Si',
];

const SOLFEGE_FLAT = [
  'Do',
  'Réb',
  'Ré',
  'Mib',
  'Mi',
  'Fa',
  'Solb',
  'Sol',
  'Lab',
  'La',
  'Sib',
  'Si',
];

// Tonique majeure (classe de hauteur) selon l'armure, de 7 bémols à 7 dièses.
const KEY_TONIC_PC: Record<number, number> = {
  [-7]: 11, // Dob
  [-6]: 6, // Solb
  [-5]: 1, // Réb
  [-4]: 8, // Lab
  [-3]: 3, // Mib
  [-2]: 10, // Sib
  [-1]: 5, // Fa
  [0]: 0, // Do
  [1]: 7, // Sol
  [2]: 2, // Ré
  [3]: 9, // La
  [4]: 4, // Mi
  [5]: 11, // Si
  [6]: 6, // Fa#
  [7]: 1, // Do#
};

/**
 * Notes qui sonnent avec une corde à vide (Sol, Ré, La, Mi) : le violoniste les accorde sur
 * elle, à l'octave ou à l'unisson, dans toutes les octaves et toutes les tonalités. Les cordes
 * sont en quintes justes depuis le La (3:2 = 701,955 cents).
 */
const OPEN_STRING_PC_CENTS: Record<number, number> = {
  7: -3.9, // Sol
  2: -2.0, // Ré
  9: 0, // La
  4: 2.0, // Mi
};

/** Écarts expressifs selon l'intervalle depuis la tonique (identiques en majeur et en mineur). */
const INTERVAL_CENTS: Record<number, number> = {
  0: 0, // Tonique
  1: -6, // Seconde mineure (attirée vers la tonique)
  2: 2, // Seconde majeure (9:8 = +3,9 c, adouci)
  3: -5, // Tierce mineure (pythagoricienne -5,9 c)
  4: 4, // Tierce majeure mélodique (plus brillante au violon)
  5: -2, // Quarte (498,0 c)
  6: 6, // Quarte augmentée
  7: 2, // Quinte (701,955 c)
  8: -5, // Sixte mineure
  9: 3, // Sixte majeure (6e degré élevé du mineur mélodique)
  10: -4, // Septième mineure
  11: 8, // Sensible (jouée haute)
};

/** Une tonalité est mineure si son nom le dit (« La mineur »). */
export function isMinorKey(keySignature?: string): boolean {
  return /mineur|minor/i.test(keySignature ?? '');
}

/**
 * Écart (en cents) de l'intonation expressive de violoniste par rapport au tempérament égal.
 * - Sol, Ré, La, Mi suivent les cordes à vide en quintes justes, à toutes les octaves
 *   (sauf quand l'une d'elles est la sensible de la tonalité).
 * - Les autres notes dépendent de leur place dans la gamme : sensible haute (+8 c), tierce
 *   majeure brillante, tierce et sixte mineures basses.
 * - En mineur, la tonique est le relatif mineur de l'armure (La mineur pour 0 altération) :
 *   le Sol# de La mineur est bien une sensible, haute.
 */
export function getExpressiveCentsOffset(midi: number, sharpsOrFlats = 0, minor = false): number {
  const rounded = Math.round(midi);
  const pc = ((rounded % 12) + 12) % 12;
  const clampedKey = Math.max(-7, Math.min(7, Math.round(sharpsOrFlats)));
  const majorTonic = KEY_TONIC_PC[clampedKey] ?? 0;
  const tonicPc = minor ? (majorTonic + 9) % 12 : majorTonic;
  const interval = (pc - tonicPc + 12) % 12;

  // La sensible reste haute, même quand c'est une note de corde à vide (Mi en Fa majeur).
  if (interval === 11) return INTERVAL_CENTS[11];
  if (pc in OPEN_STRING_PC_CENTS) return OPEN_STRING_PC_CENTS[pc];
  return INTERVAL_CENTS[interval] ?? 0;
}

export function midiToFreq(
  midi: number,
  referenceA4Hz: number,
  intonationMode: IntonationMode = 'equal',
  sharpsOrFlats = 0,
  minor = false,
): number {
  const expressiveCents =
    intonationMode === 'expressive' ? getExpressiveCentsOffset(midi, sharpsOrFlats, minor) : 0;
  return referenceA4Hz * Math.pow(2, (midi - 69 + expressiveCents / 100) / 12);
}

export function freqToMidiFloat(freq: number, referenceA4Hz: number): number {
  return 69 + 12 * Math.log2(freq / referenceA4Hz);
}

export function computeTargetCentsError(params: {
  measuredFreq: number;
  expectedMidi: number;
  referenceA4Hz: number;
  intonationMode?: IntonationMode;
  sharpsOrFlats?: number;
  /** Tonalité mineure (voir isMinorKey). */
  minor?: boolean;
}): number {
  const targetFreq = midiToFreq(
    params.expectedMidi,
    params.referenceA4Hz,
    params.intonationMode ?? 'equal',
    params.sharpsOrFlats ?? 0,
    params.minor ?? false,
  );
  return 1200 * Math.log2(params.measuredFreq / targetFreq);
}

export function midiToFrenchLabel(midi: number, preferFlats = false): string {
  const pc = ((Math.round(midi) % 12) + 12) % 12;
  const octave = Math.floor(Math.round(midi) / 12) - 1;
  const names = preferFlats ? SOLFEGE_FLAT : SOLFEGE_SHARP;
  return `${names[pc]} ${octave}`;
}

export function getViolinOpenStrings(
  referenceA4Hz: number,
  intonationMode: IntonationMode = 'equal',
) {
  return [
    {
      name: 'Sol',
      shortName: 'Sol',
      stringNumber: 'IV',
      label: 'Sol 3 (IV)',
      midi: 55,
      freq: midiToFreq(55, referenceA4Hz, intonationMode, 0),
    },
    {
      name: 'Ré',
      shortName: 'Ré',
      stringNumber: 'III',
      label: 'Ré 4 (III)',
      midi: 62,
      freq: midiToFreq(62, referenceA4Hz, intonationMode, 0),
    },
    {
      name: 'La',
      shortName: 'La',
      stringNumber: 'II',
      label: 'La 4 (II)',
      midi: 69,
      freq: midiToFreq(69, referenceA4Hz, intonationMode, 0),
    },
    {
      name: 'Mi',
      shortName: 'Mi',
      stringNumber: 'I',
      label: 'Mi 5 (I)',
      midi: 76,
      freq: midiToFreq(76, referenceA4Hz, intonationMode, 0),
    },
  ];
}

export function computeRmsDb(buffer: Float32Array): number {
  let sumSq = 0;
  for (let i = 0; i < buffer.length; i++) {
    sumSq += buffer[i] * buffer[i];
  }
  const rms = Math.sqrt(sumSq / buffer.length);
  if (rms < 1e-6) return -96;
  return 20 * Math.log10(rms);
}

/**
 * YIN fundamental frequency estimator tuned for extended violin range (155 Hz .. 3520 Hz / A7).
 * Le plancher laisse de la marge sous le Sol grave (174,6 Hz à La = 392 Hz, diapason baroque)
 * pour qu'une corde de Sol un peu basse soit encore entendue.
 * Runs 100% locally in-browser on Float32Array microphone frames.
 */
/** En dessous de ce retard (au-dessus d'environ 600 Hz), le retard est affiné. */
const REFINE_BELOW_TAU = 80;

/** Valeur du signal à une position fractionnaire (interpolation cubique de Catmull-Rom). */
function sampleAt(buffer: Float32Array, x: number): number {
  const i = Math.floor(x);
  const t = x - i;
  const p0 = buffer[Math.max(0, i - 1)];
  const p1 = buffer[i];
  const p2 = buffer[Math.min(buffer.length - 1, i + 1)];
  const p3 = buffer[Math.min(buffer.length - 1, i + 2)];
  return p1 + 0.5 * t * (p2 - p0 + t * (2 * p0 - 5 * p1 + 4 * p2 - p3 + t * (3 * (p1 - p2) + p3 - p0)));
}

function fractionalDiff(buffer: Float32Array, halfLen: number, tau: number): number {
  let sum = 0;
  for (let i = 0; i < halfLen; i++) {
    const d = buffer[i] - sampleAt(buffer, i + tau);
    sum += d * d;
  }
  return sum;
}

/** Minimum de la différence autour de `tau` (± 0,5 échantillon), par section dorée. */
function refineTauFractional(buffer: Float32Array, halfLen: number, tau: number): number {
  const g = (Math.sqrt(5) - 1) / 2;
  let a = tau - 0.5;
  let b = tau + 0.5;
  let c = b - g * (b - a);
  let d = a + g * (b - a);
  let fc = fractionalDiff(buffer, halfLen, c);
  let fd = fractionalDiff(buffer, halfLen, d);
  for (let k = 0; k < 14; k++) {
    if (fc < fd) {
      b = d;
      d = c;
      fd = fc;
      c = b - g * (b - a);
      fc = fractionalDiff(buffer, halfLen, c);
    } else {
      a = c;
      c = d;
      fc = fd;
      d = a + g * (b - a);
      fd = fractionalDiff(buffer, halfLen, d);
    }
  }
  return (a + b) / 2;
}

/** Fréquence la plus grave reconnue (Hz). */
export const MIN_PITCH_HZ = 155;

export function detectPitchYin(
  buffer: Float32Array,
  sampleRate: number,
  threshold = 0.14,
): {frequency: number | null; clarity: number} {
  const halfLen = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / 3520));
  const maxTau = Math.min(halfLen - 1, Math.floor(sampleRate / MIN_PITCH_HZ));

  if (maxTau <= minTau) {
    return {frequency: null, clarity: 0};
  }

  // Silence gate
  let energy = 0;
  for (let i = 0; i < buffer.length; i++) energy += buffer[i] * buffer[i];
  const rms = Math.sqrt(energy / buffer.length);
  // Assez bas pour un pianissimo joué à un mètre du téléphone ; le bruit de fond, lui, est
  // écarté par le critère de périodicité de YIN (clarté).
  if (rms < 0.0045) {
    return {frequency: null, clarity: 0};
  }

  const diff = new Float32Array(maxTau + 1);
  for (let tau = 1; tau <= maxTau; tau++) {
    let sum = 0;
    for (let i = 0; i < halfLen; i++) {
      const d = buffer[i] - buffer[i + tau];
      sum += d * d;
    }
    diff[tau] = sum;
  }

  const cmndf = new Float32Array(maxTau + 1);
  cmndf[0] = 1;
  let runningSum = 0;
  for (let tau = 1; tau <= maxTau; tau++) {
    runningSum += diff[tau];
    cmndf[tau] = runningSum > 0 ? (diff[tau] * tau) / runningSum : 1;
  }

  let tauEstimate = -1;
  for (let tau = minTau; tau <= maxTau; tau++) {
    if (cmndf[tau] < threshold) {
      while (tau + 1 <= maxTau && cmndf[tau + 1] < cmndf[tau]) {
        tau++;
      }
      tauEstimate = tau;
      break;
    }
  }

  // Fallback to global minimum if slightly above threshold
  if (tauEstimate === -1) {
    let minVal = 1;
    for (let tau = minTau; tau <= maxTau; tau++) {
      if (cmndf[tau] < minVal) {
        minVal = cmndf[tau];
        tauEstimate = tau;
      }
    }
    if (minVal > 0.27 || tauEstimate === -1) {
      return {frequency: null, clarity: 0};
    }
  }

  // Parabolic interpolation around tauEstimate
  let betterTau = tauEstimate;
  if (tauEstimate > 1 && tauEstimate < maxTau) {
    const s0 = cmndf[tauEstimate - 1];
    const s1 = cmndf[tauEstimate];
    const s2 = cmndf[tauEstimate + 1];
    const denom = 2 * s1 - s2 - s0;
    if (Math.abs(denom) > 1e-6) {
      betterTau = tauEstimate + (s2 - s0) / (2 * denom);
    }
  }

  // Notes aiguës : la période ne dure que 15 à 40 échantillons, et l'interpolation
  // parabolique laisse un biais de +2 à +5 cents (audit A16). On affine le retard en
  // calculant la différence à des retards fractionnaires (signal interpolé).
  if (betterTau < REFINE_BELOW_TAU && tauEstimate > minTau && tauEstimate < maxTau - 1) {
    betterTau = refineTauFractional(buffer, halfLen, betterTau);
  }

  const frequency = sampleRate / betterTau;
  const clarity = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));
  if (frequency < MIN_PITCH_HZ || frequency > 3520) {
    return {frequency: null, clarity: 0};
  }
  return {frequency, clarity};
}

/**
 * Lightweight spectral descriptor (Spectral Centroid + High-Freq Spectral Flux)
 * computed from AnalyserNode frequency magnitudes or time-domain zero-crossing + derivative energy.
 */
function computeSpectralFeaturesFromFreqData(
  freqData: Float32Array,
  prevFreqData: Float32Array | null,
  sampleRate: number,
): {centroidHz: number; flux: number} {
  const binCount = freqData.length;
  const binHz = sampleRate / (binCount * 2);
  let weightedSum = 0;
  let magSum = 0;
  let fluxSum = 0;

  // Focus on violin musical band ~170 Hz .. 7500 Hz
  const minBin = Math.max(1, Math.floor(170 / binHz));
  const maxBin = Math.min(binCount - 1, Math.ceil(7500 / binHz));

  for (let i = minBin; i <= maxBin; i++) {
    // Convert dB (-100..0) to linear magnitude
    const db = Math.max(-90, freqData[i]);
    const mag = Math.pow(10, db / 20);
    weightedSum += mag * (i * binHz);
    magSum += mag;

    if (prevFreqData) {
      const prevDb = Math.max(-90, prevFreqData[i]);
      const prevMag = Math.pow(10, prevDb / 20);
      const diff = mag - prevMag;
      if (diff > 0) fluxSum += diff;
    }
  }

  const centroidHz = magSum > 1e-5 ? Math.round(weightedSum / magSum) : 0;
  const normalizedFlux = magSum > 1e-5 ? Math.min(1, (fluxSum / magSum) * 1.45) : 0;
  return {centroidHz, flux: Number(normalizedFlux.toFixed(3))};
}

const WORKLET_PROCESSOR_CODE = `
class ViolinCaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ringSize = 2048;
    this.hopSize = 768;
    this.ring = new Float32Array(this.ringSize);
    this.writeIndex = 0;
    this.samplesSinceEmit = 0;
  }
  process(inputs) {
    const input = inputs[0];
    if (!input || !input[0]) return true;
    const channel = input[0];
    for (let i = 0; i < channel.length; i++) {
      this.ring[this.writeIndex] = channel[i];
      this.writeIndex = (this.writeIndex + 1) % this.ringSize;
      this.samplesSinceEmit++;
      if (this.samplesSinceEmit >= this.hopSize) {
        this.samplesSinceEmit = 0;
        const ordered = new Float32Array(this.ringSize);
        const tailLen = this.ringSize - this.writeIndex;
        ordered.set(this.ring.subarray(this.writeIndex), 0);
        ordered.set(this.ring.subarray(0, this.writeIndex), tailLen);
        this.port.postMessage(ordered, [ordered.buffer]);
      }
    }
    return true;
  }
}
registerProcessor('violin-capture-processor', ViolinCaptureProcessor);
`;

export interface LiveAudioFrame {
  timestampMs: number;
  frequency: number | null;
  midi: number | null;
  cents: number;
  noteLabel: string;
  rmsDb: number;
  relativeDb: number;
  clarity: number;
  vibratoRateHz: number;
  vibratoWidthCents: number;
  spectralFlux: number;
  spectralCentroidHz: number;
  onsetDetected: boolean;
  dspEngine: 'worklet' | 'analyser';
}

export type AudioInterruption = 'audio' | 'micro';

/** Saut de hauteur entre deux trames voisines au-delà duquel ce n'est plus un vibrato. */
const TRILL_JUMP_CENTS = 45;

/**
 * Vibrato sur les ~700 dernières ms de hauteur (midi fractionnaire, horodaté).
 * Un vibrato est une oscillation continue : la hauteur glisse d'une trame à l'autre. Un trille
 * (deux notes alternées, audit A16) saute d'un demi-ton ou d'un ton entre deux trames : il
 * n'est pas compté comme vibrato.
 */
export function estimateVibratoFromHistory(history: Array<{t: number; midiFloat: number}>): {
  rateHz: number;
  widthCents: number;
} {
  if (history.length < 14) {
    return {rateHz: 0, widthCents: 0};
  }
  const values = history.map((p) => p.midiFloat);
  const mean = values.reduce((a, b) => a + b, 0) / values.length;
  const centsDiffs = values.map((v) => (v - mean) * 100);
  const maxDev = Math.max(...centsDiffs.map((c) => Math.abs(c)));
  if (maxDev > 110) {
    return {rateHz: 0, widthCents: 0};
  }
  let jumps = 0;
  for (let i = 1; i < history.length; i++) {
    if (history[i].t - history[i - 1].t > 40) continue;
    if (Math.abs(values[i] - values[i - 1]) * 100 > TRILL_JUMP_CENTS) jumps++;
  }
  if (jumps >= 2) {
    return {rateHz: 0, widthCents: 0};
  }
  const std = Math.sqrt(centsDiffs.reduce((a, b) => a + b * b, 0) / centsDiffs.length);
  const widthCents = Math.round(std * 2.8);
  if (widthCents < 12) {
    return {rateHz: 0, widthCents};
  }
  let crossings = 0;
  for (let i = 1; i < centsDiffs.length; i++) {
    if (
      (centsDiffs[i - 1] < 0 && centsDiffs[i] >= 0) ||
      (centsDiffs[i - 1] > 0 && centsDiffs[i] <= 0)
    ) {
      crossings++;
    }
  }
  const spanSec = (history[history.length - 1].t - history[0].t) / 1000;
  const rateHz = spanSec > 0.2 ? Number((crossings / (2 * spanSec)).toFixed(1)) : 0;
  return {rateHz: rateHz >= 2.5 && rateHz <= 9.5 ? rateHz : 0, widthCents};
}

/**
 * Real-time local microphone analyzer for tuner, drone calibration, and phrase practice.
 * Uses AudioWorklet (jitter-free fixed hop) with automatic AnalyserNode fallback,
 * 3-frame median octave-glitch smoothing, and spectral flux / centroid extraction.
 */
export class ViolinAudioMonitor {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private analyser: AnalyserNode | null = null;
  private workletNode: AudioWorkletNode | null = null;
  private workletUrl: string | null = null;
  private rafId: number | null = null;
  private buffer: Float32Array<ArrayBuffer> = new Float32Array(2048);
  private freqData: Float32Array<ArrayBuffer> = new Float32Array(1024);
  private prevFreqData: Float32Array<ArrayBuffer> | null = null;
  private pitchHistory: Array<{t: number; midiFloat: number}> = [];
  private recentRawMidi: number[] = [];
  private prevRmsDb = -96;
  private referenceA4Hz: number;
  private calibratedMfDb: number;
  private dspEngine: 'worklet' | 'analyser' = 'analyser';
  private onFrame: (frame: LiveAudioFrame) => void;
  private onInterrupted?: (reason: AudioInterruption) => void;
  private interrupted = false;
  private onVisibility: (() => void) | null = null;

  constructor(options: {
    referenceA4Hz: number;
    calibratedMfDb: number;
    onFrame: (frame: LiveAudioFrame) => void;
    /**
     * Le son s'est coupé en cours de route : appel téléphonique, écran verrouillé,
     * autre app qui prend le micro (fréquent sur iPhone). Appelé une seule fois.
     */
    onInterrupted?: (reason: AudioInterruption) => void;
    /**
     * Taille d'une fenêtre longue (puissance de 2) à lire avec readLongWindow(), pour les
     * analyses qui demandent une résolution fine en fréquence (doubles cordes).
     */
    longWindowSize?: number;
  }) {
    this.referenceA4Hz = options.referenceA4Hz;
    this.calibratedMfDb = options.calibratedMfDb;
    this.onFrame = options.onFrame;
    this.onInterrupted = options.onInterrupted;
    this.longWindowSize = options.longWindowSize ?? 0;
  }

  private longWindowSize: number;
  private longAnalyser: AnalyserNode | null = null;
  private longBuffer: Float32Array<ArrayBuffer> | null = null;

  /**
   * Les derniers échantillons du micro, d'un seul tenant (un second AnalyserNode, sans trou
   * ni recouvrement, quel que soit le moteur). Null si le micro n'est pas ouvert ou si
   * longWindowSize n'a pas été demandé.
   */
  readLongWindow(): {samples: Float32Array; sampleRate: number} | null {
    if (!this.longAnalyser || !this.longBuffer || !this.ctx) return null;
    this.longAnalyser.getFloatTimeDomainData(this.longBuffer);
    return {samples: this.longBuffer, sampleRate: this.ctx.sampleRate};
  }

  private reportInterruption(reason: AudioInterruption) {
    if (this.interrupted || !this.stream) return;
    this.interrupted = true;
    this.onInterrupted?.(reason);
  }

  getStream(): MediaStream | null {
    return this.stream;
  }

  updateConfig(referenceA4Hz: number, calibratedMfDb: number) {
    this.referenceA4Hz = referenceA4Hz;
    this.calibratedMfDb = calibratedMfDb;
  }

  async start(): Promise<void> {
    if (this.stream) return;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        noiseSuppression: false,
        autoGainControl: false,
      },
    });
    this.stream = stream;
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
    }
    const ctx = this.ctx;
    // iOS passe le contexte en « interrupted » (appel, Siri, autre app audio), d'autres
    // navigateurs en « suspended » quand la page passe en arrière-plan.
    ctx.onstatechange = () => {
      const state = ctx.state as string;
      if (state === 'interrupted' || state === 'suspended') this.reportInterruption('audio');
    };
    // De retour sur la page : relancer le son pour que l'accordeur reparte de lui-même.
    this.onVisibility = () => {
      if (document.visibilityState === 'visible' && this.ctx && this.ctx.state !== 'running' && this.ctx.state !== 'closed') {
        this.ctx.resume().catch(() => {});
      }
    };
    document.addEventListener('visibilitychange', this.onVisibility);
    stream.getAudioTracks().forEach((track) => {
      track.addEventListener('ended', () => this.reportInterruption('micro'));
      // Coupé par le système (appel) : la prise en cours n'est plus fiable. Un changement de
      // sortie audio (écouteurs branchés) coupe parfois le micro un instant : on attend une
      // seconde avant de conclure.
      track.addEventListener('mute', () => {
        window.setTimeout(() => {
          if (track.muted && track.readyState === 'live') this.reportInterruption('micro');
        }, 1000);
      });
    });

    const source = this.ctx.createMediaStreamSource(stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.25;
    this.buffer = new Float32Array(this.analyser.fftSize);
    this.freqData = new Float32Array(this.analyser.frequencyBinCount);
    source.connect(this.analyser);
    if (this.longWindowSize > 0) {
      this.longAnalyser = this.ctx.createAnalyser();
      this.longAnalyser.fftSize = this.longWindowSize;
      this.longAnalyser.smoothingTimeConstant = 0;
      this.longBuffer = new Float32Array(this.longWindowSize);
      source.connect(this.longAnalyser);
    }

    // Attempt AudioWorklet for jitter-free DSP cadence
    let workletReady = false;
    if (typeof AudioWorkletNode !== 'undefined' && this.ctx.audioWorklet) {
      try {
        const blob = new Blob([WORKLET_PROCESSOR_CODE], {type: 'application/javascript'});
        this.workletUrl = URL.createObjectURL(blob);
        await this.ctx.audioWorklet.addModule(this.workletUrl);
        this.workletNode = new AudioWorkletNode(this.ctx, 'violin-capture-processor');
        this.workletNode.port.onmessage = (evt: MessageEvent<Float32Array>) => {
          if (evt.data instanceof Float32Array) {
            this.processBuffer(evt.data);
          }
        };
        source.connect(this.workletNode);
        this.dspEngine = 'worklet';
        workletReady = true;
      } catch {
        workletReady = false;
      }
    }

    if (!workletReady) {
      this.dspEngine = 'analyser';
      this.loop();
    }
  }

  private estimateVibrato(nowMs: number): {rateHz: number; widthCents: number} {
    const windowMs = 700;
    this.pitchHistory = this.pitchHistory.filter((p) => nowMs - p.t <= windowMs);
    return estimateVibratoFromHistory(this.pitchHistory);
  }

  private smoothOctaveGlitches(rawMidiFloat: number): number {
    this.recentRawMidi.push(rawMidiFloat);
    if (this.recentRawMidi.length > 3) {
      this.recentRawMidi.shift();
    }
    if (this.recentRawMidi.length < 3) {
      return rawMidiFloat;
    }
    const sorted = [...this.recentRawMidi].sort((a, b) => a - b);
    const median = sorted[1];
    // If latest frame jumped by roughly an octave (~12 semitones) from the 3-frame median, suppress glitch
    if (Math.abs(rawMidiFloat - median) > 9.5) {
      return median;
    }
    return rawMidiFloat;
  }

  private processBuffer(timeBuffer: Float32Array) {
    if (!this.ctx) return;
    const now = performance.now();
    const rmsDb = computeRmsDb(timeBuffer);
    const relativeDb = Number((rmsDb - this.calibratedMfDb).toFixed(1));
    const {frequency: rawFreq, clarity} = detectPitchYin(timeBuffer, this.ctx.sampleRate);

    let spectralCentroidHz = 0;
    let spectralFlux = 0;
    if (this.analyser) {
      this.analyser.getFloatFrequencyData(this.freqData);
      const spec = computeSpectralFeaturesFromFreqData(
        this.freqData,
        this.prevFreqData,
        this.ctx.sampleRate,
      );
      spectralCentroidHz = spec.centroidHz;
      spectralFlux = spec.flux;
      if (!this.prevFreqData) {
        this.prevFreqData = new Float32Array(this.freqData.length);
      }
      this.prevFreqData.set(this.freqData);
    }

    const dbJump = rmsDb - this.prevRmsDb;
    const onsetDetected =
      rmsDb > this.calibratedMfDb - 26 && (dbJump > 4.5 || spectralFlux > 0.24);
    this.prevRmsDb = rmsDb;

    let frequency: number | null = rawFreq;
    let midi: number | null = null;
    let cents = 0;
    let noteLabel = '—';
    let vibrato = {rateHz: 0, widthCents: 0};

    if (rawFreq) {
      const rawMidiFloat = freqToMidiFloat(rawFreq, this.referenceA4Hz);
      const smoothedMidi = this.smoothOctaveGlitches(rawMidiFloat);
      frequency = midiToFreq(smoothedMidi, this.referenceA4Hz, 'equal', 0);
      midi = Math.round(smoothedMidi);
      cents = Math.round((smoothedMidi - midi) * 100);
      noteLabel = midiToFrenchLabel(midi);
      this.pitchHistory.push({t: now, midiFloat: smoothedMidi});
      vibrato = this.estimateVibrato(now);
    } else {
      this.recentRawMidi = [];
    }

    this.onFrame({
      timestampMs: now,
      frequency,
      midi,
      cents,
      noteLabel,
      rmsDb: Number(rmsDb.toFixed(1)),
      relativeDb,
      clarity,
      vibratoRateHz: vibrato.rateHz,
      vibratoWidthCents: vibrato.widthCents,
      spectralFlux,
      spectralCentroidHz,
      onsetDetected,
      dspEngine: this.dspEngine,
    });
  }

  private loop = () => {
    if (!this.analyser || !this.ctx) return;
    this.analyser.getFloatTimeDomainData(this.buffer);
    this.processBuffer(this.buffer);
    this.rafId = requestAnimationFrame(this.loop);
  };

  stop() {
    if (this.onVisibility) {
      document.removeEventListener('visibilitychange', this.onVisibility);
      this.onVisibility = null;
    }
    if (this.ctx) this.ctx.onstatechange = null;
    if (this.rafId !== null) {
      cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.workletNode) {
      try {
        this.workletNode.port.onmessage = null;
        this.workletNode.disconnect();
      } catch {
        // ignore
      }
      this.workletNode = null;
    }
    if (this.workletUrl) {
      URL.revokeObjectURL(this.workletUrl);
      this.workletUrl = null;
    }
    if (this.stream) {
      this.stream.getTracks().forEach((t) => t.stop());
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
    this.analyser = null;
    this.longAnalyser = null;
    this.longBuffer = null;
    this.prevFreqData = null;
    this.pitchHistory = [];
    this.recentRawMidi = [];
  }
}

/**
 * Lightweight phrase audio recorder using the active microphone MediaStream
 * so the student can immediately replay their own take vs the tuned reference.
 */
export class PhraseTakeRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private active = false;

  start(stream: MediaStream) {
    this.chunks = [];
    this.active = false;
    if (typeof MediaRecorder === 'undefined') return;
    try {
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';
      this.recorder = new MediaRecorder(stream, {
        ...(mimeType ? {mimeType} : {}),
        audioBitsPerSecond: 48000,
      });
      this.recorder.ondataavailable = (e) => {
        if (e.data && e.data.size > 0) this.chunks.push(e.data);
      };
      this.recorder.start(250);
      this.active = true;
    } catch {
      this.recorder = null;
      this.active = false;
    }
  }

  stop(): Promise<Blob | null> {
    if (!this.recorder || !this.active) {
      return Promise.resolve(null);
    }
    const rec = this.recorder;
    this.active = false;
    return new Promise((resolve) => {
      rec.onstop = () => {
        const type = rec.mimeType || 'audio/webm';
        const blob = this.chunks.length > 0 ? new Blob(this.chunks, {type}) : null;
        this.chunks = [];
        this.recorder = null;
        resolve(blob);
      };
      try {
        if (rec.state !== 'inactive') {
          rec.stop();
        } else {
          resolve(null);
        }
      } catch {
        resolve(null);
      }
    });
  }
}

/** Accord de l'app au moment de jouer une note : diapason, intonation, tonalité. */
export interface NoteTuning {
  referenceA4Hz: number;
  intonationMode?: IntonationMode;
  sharpsOrFlats?: number;
  /** Tonalité mineure : change la tonique de l'intonation expressive. */
  minor?: boolean;
}

/**
 * Local Web Audio synthesizer for warm bowed violin reference tones, drones, and metronome clicks.
 * Uses dual violin-body acoustic formant filters (B1+ wood resonance ~520Hz + bridge hill ~2300Hz).
 */
class ViolinSynthEngine {
  private ctx: AudioContext | null = null;
  private droneNodes: {osc1: OscillatorNode; osc2: OscillatorNode; gain: GainNode} | null = null;
  private playbackTimers: number[] = [];

  private ensureContext(): AudioContext {
    if (!this.ctx || this.ctx.state === 'closed') {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as {webkitAudioContext: typeof AudioContext}).webkitAudioContext;
      this.ctx = new AudioCtx();
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    return this.ctx;
  }

  playClick(accent = false) {
    const ctx = this.ensureContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(accent ? 1320 : 880, ctx.currentTime);
    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(accent ? 0.16 : 0.09, ctx.currentTime + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.055);
    osc.connect(gain).connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.065);
  }

  playTone(params: {
    freq: number;
    durationSec: number;
    dynamic?: DynamicMarking;
    articulation?: ArticulationType;
    vibrato?: boolean;
    /** Part du volume normal (deux cordes ensemble ne doivent pas saturer). */
    gain?: number;
  }) {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const oscMain = ctx.createOscillator();
    const oscSub = ctx.createOscillator();
    const bodyLow = ctx.createBiquadFilter();
    const bodyBridge = ctx.createBiquadFilter();
    const smoothLp = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    oscMain.type = 'sawtooth';
    oscSub.type = 'triangle';
    oscMain.frequency.setValueAtTime(params.freq, now);
    oscSub.frequency.setValueAtTime(params.freq, now);

    // Violin body formant shaping (warm spruce/maple cavity + bridge presence)
    bodyLow.type = 'peaking';
    bodyLow.frequency.setValueAtTime(520, now);
    bodyLow.Q.setValueAtTime(1.6, now);
    bodyLow.gain.setValueAtTime(4.5, now);

    bodyBridge.type = 'peaking';
    bodyBridge.frequency.setValueAtTime(2350, now);
    bodyBridge.Q.setValueAtTime(1.8, now);
    bodyBridge.gain.setValueAtTime(3.2, now);

    smoothLp.type = 'lowpass';
    smoothLp.frequency.setValueAtTime(Math.min(3600, params.freq * 4.2), now);
    smoothLp.Q.setValueAtTime(0.9, now);

    const dynGain: Record<DynamicMarking, number> = {
      p: 0.07,
      mf: 0.135,
      f: 0.22,
      cresc: 0.16,
      decresc: 0.14,
    };
    const peakGain = dynGain[params.dynamic ?? 'mf'] * (params.gain ?? 1);

    let attackSec = 0.065;
    let soundRatio = 0.93;
    if (params.articulation === 'staccato' || params.articulation === 'spiccato') {
      attackSec = 0.018;
      soundRatio = 0.46;
    } else if (params.articulation === 'martele') {
      attackSec = 0.014;
      soundRatio = 0.72;
    } else if (params.articulation === 'legato') {
      attackSec = 0.075;
      soundRatio = 0.99;
    }

    const activeDur = Math.max(0.08, params.durationSec * soundRatio);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + Math.min(attackSec, activeDur * 0.42));
    if (params.dynamic === 'cresc') {
      gain.gain.linearRampToValueAtTime(peakGain * 1.42, now + activeDur * 0.85);
    } else if (params.dynamic === 'decresc') {
      gain.gain.linearRampToValueAtTime(peakGain * 0.45, now + activeDur * 0.85);
    } else {
      gain.gain.setValueAtTime(peakGain * 0.92, now + Math.max(attackSec, activeDur - 0.055));
    }
    gain.gain.exponentialRampToValueAtTime(0.0001, now + activeDur);

    // Gentle musical vibrato on sustained tones
    if ((params.vibrato || activeDur >= 0.65) && activeDur >= 0.4) {
      const lfo = ctx.createOscillator();
      const lfoGain = ctx.createGain();
      lfo.frequency.setValueAtTime(5.5, now);
      const depth = params.vibrato ? 0.01 : 0.0035;
      lfoGain.gain.setValueAtTime(params.freq * depth, now);
      lfo.connect(lfoGain).connect(oscMain.frequency);
      lfo.connect(lfoGain).connect(oscSub.frequency);
      lfo.start(now + 0.14);
      lfo.stop(now + activeDur + 0.06);
    }

    const subGain = ctx.createGain();
    subGain.gain.setValueAtTime(0.45, now);

    oscMain.connect(bodyLow);
    oscSub.connect(subGain).connect(bodyLow);
    bodyLow.connect(bodyBridge).connect(smoothLp).connect(gain).connect(ctx.destination);

    oscMain.start(now);
    oscSub.start(now);
    oscMain.stop(now + activeDur + 0.06);
    oscSub.stop(now + activeDur + 0.06);
  }

  startDrone(
    midi: number,
    referenceA4Hz: number,
    intonationMode: IntonationMode = 'equal',
    sharpsOrFlats = 0,
  ) {
    this.stopDrone();
    const ctx = this.ensureContext();
    const freq = midiToFreq(midi, referenceA4Hz, intonationMode, sharpsOrFlats);
    const osc1 = ctx.createOscillator();
    const osc2 = ctx.createOscillator();
    const filter = ctx.createBiquadFilter();
    const gain = ctx.createGain();

    osc1.type = 'sawtooth';
    osc2.type = 'sine';
    osc1.frequency.setValueAtTime(freq, ctx.currentTime);
    osc2.frequency.setValueAtTime(freq * 1.5, ctx.currentTime); // Pure fifth resonance

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(freq * 2.4, ctx.currentTime);

    const fifthGain = ctx.createGain();
    fifthGain.gain.setValueAtTime(0.16, ctx.currentTime);

    gain.gain.setValueAtTime(0.0001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(0.072, ctx.currentTime + 0.35);

    osc1.connect(filter);
    osc2.connect(fifthGain).connect(filter);
    filter.connect(gain).connect(ctx.destination);

    osc1.start();
    osc2.start();
    this.droneNodes = {osc1, osc2, gain};
  }

  stopDrone() {
    if (!this.droneNodes || !this.ctx) return;
    const {osc1, osc2, gain} = this.droneNodes;
    const now = this.ctx.currentTime;
    try {
      gain.gain.cancelScheduledValues(now);
      gain.gain.linearRampToValueAtTime(0.0001, now + 0.15);
      osc1.stop(now + 0.18);
      osc2.stop(now + 0.18);
    } catch {
      // already stopped
    }
    this.droneNodes = null;
  }

  /**
   * Accord de piano (simple et doux, pour accompagner sans couvrir le violon) : attaque
   * rapide puis son qui s'éteint, comme une corde frappée.
   */
  playPianoChord(midis: number[], durationSec: number, referenceA4Hz: number) {
    const ctx = this.ensureContext();
    const now = ctx.currentTime;
    const dur = Math.max(0.2, durationSec);
    midis.forEach((midi, i) => {
      const freq = midiToFreq(midi, referenceA4Hz);
      const osc = ctx.createOscillator();
      const overtone = ctx.createOscillator();
      const overtoneGain = ctx.createGain();
      const gain = ctx.createGain();
      osc.type = 'triangle';
      overtone.type = 'sine';
      osc.frequency.setValueAtTime(freq, now);
      overtone.frequency.setValueAtTime(freq * 2, now);
      overtoneGain.gain.setValueAtTime(0.25, now);
      // La basse un peu plus présente que l'accord.
      const peak = i === 0 ? 0.075 : 0.045;
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.linearRampToValueAtTime(peak, now + 0.006);
      gain.gain.exponentialRampToValueAtTime(peak * 0.35, now + Math.min(0.6, dur * 0.5));
      gain.gain.exponentialRampToValueAtTime(0.0001, now + dur);
      osc.connect(gain);
      overtone.connect(overtoneGain).connect(gain);
      gain.connect(ctx.destination);
      osc.start(now);
      overtone.start(now);
      osc.stop(now + dur + 0.05);
      overtone.stop(now + dur + 0.05);
    });
  }

  /** Programme les accords d'un accompagnement, à partir de `startMs` (temps déjà compté). */
  private scheduleChords(chords: ChordEvent[], beatSec: number, startMs: number, referenceA4Hz: number) {
    chords.forEach((c) => {
      const id = window.setTimeout(
        () => this.playPianoChord(c.midis, c.durationBeats * beatSec, referenceA4Hz),
        startMs + c.startBeat * beatSec * 1000,
      );
      this.playbackTimers.push(id);
    });
  }

  /**
   * Accompagnement seul, en boucle, pour jouer avec lui (sans analyse) : décompte d'une
   * mesure au métronome, puis la plage choisie (A-B) recommence jusqu'à l'arrêt.
   */
  playAccompanimentLoop(params: {
    chords: ChordEvent[];
    bpm: number;
    referenceA4Hz: number;
    /** Décompte : nombre de battements et durée d'un battement (en noires). */
    countIn: {count: number; length: number};
  }) {
    this.stopSequence();
    const beatSec = 60 / params.bpm;
    const totalBeats = params.chords.reduce((s, c) => s + c.durationBeats, 0);
    if (totalBeats <= 0) return;
    const pulseMs = params.countIn.length * beatSec * 1000;
    for (let b = 0; b < params.countIn.count; b++) {
      this.playbackTimers.push(window.setTimeout(() => this.playClick(b === 0), b * pulseMs));
    }
    const loopMs = totalBeats * beatSec * 1000;
    // Chaque tour programme ses accords, puis le tour suivant 200 ms avant sa fin.
    const runLoop = (delayMs: number) => {
      this.scheduleChords(params.chords, beatSec, delayMs, params.referenceA4Hz);
      const id = window.setTimeout(() => {
        this.playbackTimers = this.playbackTimers.filter((t) => t !== id);
        runLoop(200);
      }, delayMs + loopMs - 200);
      this.playbackTimers.push(id);
    };
    runLoop(params.countIn.count * pulseMs);
  }

  /**
   * Joue une note écrite, avec toutes celles de sa double corde ou de son accord. La corde à vide
   * (sinon la note du haut) suit l'intonation choisie ; les autres s'accordent sur elle, sans battement.
   */
  playNote(note: ScoreNote, tuning: NoteTuning, seconds: number | ((midi: number) => number)) {
    const voices = voicesOf(note);
    if (voices.length === 0) return;
    const anchor = anchorOf(note);
    const anchorFreq = midiToFreq(anchor, tuning.referenceA4Hz, tuning.intonationMode ?? 'equal', tuning.sharpsOrFlats ?? 0, tuning.minor);
    const freqs = pureFrequencies(voices.map((v) => v.midi), anchor, anchorFreq);
    voices.forEach((voice, i) => {
      const durationSec = typeof seconds === 'number' ? seconds : seconds(voice.midi);
      if (durationSec <= 0) return;
      this.playTone({
        freq: freqs[i],
        durationSec,
        dynamic: note.dynamic,
        articulation: note.articulation,
        vibrato: note.vibratoTarget,
        gain: 1 / Math.sqrt(voices.length),
      });
    });
  }

  playNotesSequence(params: NoteTuning & {
    notes: ScoreNote[];
    bpm: number;
    /** Accompagnement de piano joué avec le modèle. */
    chords?: ChordEvent[];
    onNoteIndex?: (index: number) => void;
    onComplete?: () => void;
  }) {
    this.stopSequence();
    const beatSec = 60 / params.bpm;
    let offsetMs = 0;
    if (params.chords) this.scheduleChords(params.chords, beatSec, 0, params.referenceA4Hz);

    params.notes.forEach((note, idx) => {
      const durSec = note.durationBeats * beatSec;
      const holds = (a: ScoreNote | undefined, b: ScoreNote | undefined, midi: number) =>
        Boolean(a?.slurStart && b?.slurEnd && [a, b].every((n) => voicesOf(n).some((v) => v.midi === midi)));
      const next = params.notes[idx + 1];
      // Note tenue par une liaison : un seul son, de la durée des deux notes.
      const secondsOf = (midi: number) => {
        if (holds(params.notes[idx - 1], note, midi)) return 0;
        return holds(note, next, midi) ? durSec + next.durationBeats * beatSec : durSec;
      };
      const timerId = window.setTimeout(() => {
        params.onNoteIndex?.(idx);
        this.playNote(note, params, secondsOf);
      }, offsetMs);
      this.playbackTimers.push(timerId);
      offsetMs += durSec * 1000;
    });

    const endTimer = window.setTimeout(() => {
      params.onNoteIndex?.(-1);
      params.onComplete?.();
    }, offsetMs + 120);
    this.playbackTimers.push(endTimer);
  }

  stopSequence() {
    this.playbackTimers.forEach((id) => window.clearTimeout(id));
    this.playbackTimers = [];
  }
}

export const violinSynth = new ViolinSynthEngine();
