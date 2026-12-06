import type {
  ArticulationType,
  DynamicMarking,
  IntonationMode,
  ScoreNote,
} from '../types';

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

// Circle of fifths major tonic pitch classes by sharps/flats (-4..+4)
const KEY_TONIC_PC: Record<number, number> = {
  [-4]: 8, // Ab
  [-3]: 3, // Eb
  [-2]: 10, // Bb
  [-1]: 5, // F
  [0]: 0, // C
  [1]: 7, // G
  [2]: 2, // D
  [3]: 9, // A
  [4]: 4, // E
};

/**
 * Returns cents offset for expressive/Pythagorean violin intonation relative to 12-TET.
 * - Anchors open strings in pure fifths (3:2 = 701.955 cents) from La 4 (MIDI 69).
 * - Raises leading tones (+8c) and brightens melodic major thirds (+4c) relative to key tonic.
 */
export function getExpressiveCentsOffset(
  midi: number,
  sharpsOrFlats = 0,
): number {
  const rounded = Math.round(midi);
  // Open strings tuned in pure fifths from A4 (69)
  if (rounded === 76) return 2.0; // Mi 5 (+1.955c)
  if (rounded === 69) return 0; // La 4
  if (rounded === 62) return -2.0; // Ré 4 (-1.955c)
  if (rounded === 55) return -3.9; // Sol 3 (-3.91c)

  const clampedKey = Math.max(-4, Math.min(4, Math.round(sharpsOrFlats)));
  const tonicPc = KEY_TONIC_PC[clampedKey] ?? 0;
  const pc = ((rounded % 12) + 12) % 12;
  const interval = (pc - tonicPc + 12) % 12;

  // Expressive melodic/Pythagorean adjustments in cents
  switch (interval) {
    case 0:
      return 0; // Tonic
    case 1:
      return -6; // Minor 2nd (pulls down toward tonic)
    case 2:
      return 2; // Major 2nd (pure 9:8 = +3.9c, softened to +2c)
    case 3:
      return -5; // Minor 3rd (Pythagorean -5.9c)
    case 4:
      return 4; // Melodic major 3rd (brighter on violin)
    case 5:
      return -2; // Perfect 4th (498.0c)
    case 6:
      return 6; // Raised 4th / augmented 4th
    case 7:
      return 2; // Perfect 5th (701.955c)
    case 8:
      return -5; // Minor 6th
    case 9:
      return 3; // Major 6th
    case 10:
      return -4; // Minor 7th
    case 11:
      return 8; // Leading tone (sensible haute)
    default:
      return 0;
  }
}

export function midiToFreq(
  midi: number,
  referenceA4Hz: number,
  intonationMode: IntonationMode = 'equal',
  sharpsOrFlats = 0,
): number {
  const expressiveCents =
    intonationMode === 'expressive' ? getExpressiveCentsOffset(midi, sharpsOrFlats) : 0;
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
}): number {
  const targetFreq = midiToFreq(
    params.expectedMidi,
    params.referenceA4Hz,
    params.intonationMode ?? 'equal',
    params.sharpsOrFlats ?? 0,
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
 * YIN fundamental frequency estimator tuned for extended violin range (175 Hz .. 3520 Hz / A7).
 * Runs 100% locally in-browser on Float32Array microphone frames.
 */
export function detectPitchYin(
  buffer: Float32Array,
  sampleRate: number,
  threshold = 0.14,
): {frequency: number | null; clarity: number} {
  const halfLen = Math.floor(buffer.length / 2);
  const minTau = Math.max(2, Math.floor(sampleRate / 3520));
  const maxTau = Math.min(halfLen - 1, Math.floor(sampleRate / 175));

  if (maxTau <= minTau) {
    return {frequency: null, clarity: 0};
  }

  // Silence gate
  let energy = 0;
  for (let i = 0; i < buffer.length; i++) energy += buffer[i] * buffer[i];
  const rms = Math.sqrt(energy / buffer.length);
  if (rms < 0.0075) {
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

  const frequency = sampleRate / betterTau;
  const clarity = Math.max(0, Math.min(1, 1 - cmndf[tauEstimate]));
  if (frequency < 175 || frequency > 3520) {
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

  constructor(options: {
    referenceA4Hz: number;
    calibratedMfDb: number;
    onFrame: (frame: LiveAudioFrame) => void;
  }) {
    this.referenceA4Hz = options.referenceA4Hz;
    this.calibratedMfDb = options.calibratedMfDb;
    this.onFrame = options.onFrame;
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

    const source = this.ctx.createMediaStreamSource(stream);
    this.analyser = this.ctx.createAnalyser();
    this.analyser.fftSize = 2048;
    this.analyser.smoothingTimeConstant = 0.25;
    this.buffer = new Float32Array(this.analyser.fftSize);
    this.freqData = new Float32Array(this.analyser.frequencyBinCount);
    source.connect(this.analyser);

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
    if (this.pitchHistory.length < 14) {
      return {rateHz: 0, widthCents: 0};
    }
    const values = this.pitchHistory.map((p) => p.midiFloat);
    const mean = values.reduce((a, b) => a + b, 0) / values.length;
    const centsDiffs = values.map((v) => (v - mean) * 100);
    const maxDev = Math.max(...centsDiffs.map((c) => Math.abs(c)));
    if (maxDev > 110) {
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
    const spanSec =
      (this.pitchHistory[this.pitchHistory.length - 1].t - this.pitchHistory[0].t) / 1000;
    const rateHz = spanSec > 0.2 ? Number((crossings / (2 * spanSec)).toFixed(1)) : 0;
    return {rateHz: rateHz >= 2.5 && rateHz <= 9.5 ? rateHz : 0, widthCents};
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
    const peakGain = dynGain[params.dynamic ?? 'mf'];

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

  playNotesSequence(params: {
    notes: ScoreNote[];
    bpm: number;
    referenceA4Hz: number;
    intonationMode?: IntonationMode;
    sharpsOrFlats?: number;
    onNoteIndex?: (index: number) => void;
    onComplete?: () => void;
  }) {
    this.stopSequence();
    const beatSec = 60 / params.bpm;
    let offsetMs = 0;

    params.notes.forEach((note, idx) => {
      const durSec = note.durationBeats * beatSec;
      const timerId = window.setTimeout(() => {
        params.onNoteIndex?.(idx);
        if (!note.isRest && note.midi > 0) {
          this.playTone({
            freq: midiToFreq(
              note.midi,
              params.referenceA4Hz,
              params.intonationMode ?? 'equal',
              params.sharpsOrFlats ?? 0,
            ),
            durationSec: durSec,
            dynamic: note.dynamic,
            articulation: note.articulation,
            vibrato: note.vibratoTarget,
          });
        }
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
