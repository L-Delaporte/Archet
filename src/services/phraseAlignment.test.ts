import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import type {LiveAudioFrame} from './audioEngine';
import {
  assignFramesToNotes,
  estimateTakeOffset,
  noteWindows,
  shiftBounds,
  updateLearnedOffset,
} from './phraseAlignment';
import {computeNoteMetrics} from './phraseMetrics';

const BEAT_MS = 500; // 120 à la noire

function note(id: string, midi: number, durationBeats = 1, isRest = false): ScoreNote {
  return {id, midi, durationBeats, measure: 1, beatInMeasure: 1, dynamic: 'mf', articulation: 'detache', isRest};
}

// Gamme de Sol montante, en noires.
const SCALE = [55, 57, 59, 60, 62, 64, 66, 67].map((m, i) => note(`n${i}`, m));

function frame(t: number, midi: number | null, cents = 0): LiveAudioFrame {
  return {
    timestampMs: t,
    frequency: midi === null ? null : 440 * 2 ** ((midi + cents / 100 - 69) / 12),
    midi,
    cents,
    noteLabel: '',
    rmsDb: -20,
    relativeDb: 0,
    clarity: midi === null ? 0 : 0.95,
    vibratoRateHz: 0,
    vibratoWidthCents: 0,
    spectralFlux: 0.1,
    spectralCentroidHz: 1500,
    onsetDetected: false,
    dspEngine: 'worklet',
  };
}

/** Prise jouée selon `played` (midi par note), décalée de `delayMs`, une trame toutes les 16 ms. */
function take(played: Array<number | null>, delayMs: number, start = 1000, cents = 0): LiveAudioFrame[] {
  const out: LiveAudioFrame[] = [];
  const end = start + played.length * BEAT_MS + 400;
  for (let t = start - 300; t < end; t += 16) {
    const idx = Math.floor((t - start - delayMs) / BEAT_MS);
    const m = idx >= 0 && idx < played.length ? played[idx] : null;
    out.push(frame(t, m, cents));
  }
  return out;
}

const CTX = {
  toleranceCents: 10,
  referenceA4Hz: 440,
  intonationMode: 'equal' as const,
  sharpsOrFlats: 1,
  calibratedMfDb: -20,
};

describe('alignement d’une prise au métronome', () => {
  const windows = noteWindows(SCALE, BEAT_MS, 1000);

  it('calcule les fenêtres depuis le début de la phrase et les durées', () => {
    expect(windows[0]).toMatchObject({startMs: 1000, endMs: 1500});
    expect(windows[7]).toMatchObject({startMs: 4500, endMs: 5000});
  });

  it('retrouve un départ en retard de 150 ms et donne le même bilan qu’une prise à l’heure', () => {
    const scale = SCALE.map((n) => n.midi);
    const late = take(scale, 150);
    const est = estimateTakeOffset(late, windows, 0);
    expect(est.measured).toBe(true);
    expect(Math.abs(est.shiftMs - 150)).toBeLessThanOrEqual(20);

    const onTime = computeNoteMetrics(SCALE, assignFramesToNotes(take(scale, 0), windows, 0), CTX);
    const aligned = computeNoteMetrics(SCALE, assignFramesToNotes(late, windows, est.shiftMs), CTX);
    expect(aligned.map((m) => m.status)).toEqual(onTime.map((m) => m.status));
    expect(aligned.every((m) => m.status === 'juste')).toBe(true);

    // Sans alignement, un tiers des trames de chaque note appartient à la note précédente.
    const naiveMap = assignFramesToNotes(late, windows, 0);
    const foreign = naiveMap.get('n3')!.filter((f) => f.midi !== 60).length;
    expect(foreign).toBeGreaterThan(5);
    expect(assignFramesToNotes(late, windows, est.shiftMs).get('n3')!.filter((f) => f.midi !== 60).length).toBeLessThanOrEqual(2);
  });

  it('retrouve un retard de 300 ms, qui sans alignement ferait juger chaque note fausse', () => {
    const scale = SCALE.map((n) => n.midi);
    const late = take(scale, 300);
    const est = estimateTakeOffset(late, windows, 0);
    expect(Math.abs(est.shiftMs - 300)).toBeLessThanOrEqual(20);
    const aligned = computeNoteMetrics(SCALE, assignFramesToNotes(late, windows, est.shiftMs), CTX);
    expect(aligned.every((m) => m.status === 'juste')).toBe(true);
    const naive = computeNoteMetrics(SCALE, assignFramesToNotes(late, windows, 0), CTX);
    expect(naive.slice(1).every((m) => m.issue === 'mauvaise_note')).toBe(true);
  });

  it('ne « sauve » pas une prise fausse', () => {
    // Chaque note jouée un ton trop haut.
    const wrong = take(SCALE.map((n) => n.midi + 2), 0);
    const est = estimateTakeOffset(wrong, windows, 0);
    const metrics = computeNoteMetrics(SCALE, assignFramesToNotes(wrong, windows, est.shiftMs), CTX);
    expect(metrics.filter((m) => m.status === 'juste').length).toBeLessThanOrEqual(1);
  });

  it('ne recale pas un élève en retard d’une note entière sur la note juste', () => {
    const behind = take(SCALE.map((n) => n.midi), BEAT_MS);
    const est = estimateTakeOffset(behind, windows, 0);
    expect(est.shiftMs).toBeLessThan(BEAT_MS * 0.8);
    expect(shiftBounds(windows).max).toBeLessThan(BEAT_MS);
  });

  it('garde le décalage connu quand la prise est muette', () => {
    const silent = take(SCALE.map(() => null), 0);
    const est = estimateTakeOffset(silent, windows, 120);
    expect(est).toMatchObject({shiftMs: 120, measured: false});
    const map = assignFramesToNotes(silent, windows, est.shiftMs);
    const metrics = computeNoteMetrics(SCALE, map, CTX);
    expect(metrics.every((m) => m.issue === 'non_entendue')).toBe(true);
  });

  it('garde le décalage connu sur des notes répétées, où rien ne permet de trancher', () => {
    const repeated = [0, 1, 2, 3].map((i) => note(`r${i}`, 69));
    const w = noteWindows(repeated, BEAT_MS, 1000);
    const est = estimateTakeOffset(take([69, 69, 69, 69], 150), w, 100);
    expect(est.shiftMs).toBe(100);
  });

  it('ignore les silences de la partition', () => {
    const withRest = [note('a', 69), note('rest', 0, 1, true), note('b', 71)];
    const w = noteWindows(withRest, BEAT_MS, 1000);
    const map = assignFramesToNotes(take([69, 69, 71], 0), w, 0);
    expect(map.get('rest')).toEqual([]);
    expect(map.get('a')!.length).toBeGreaterThan(20);
  });

  it('apprend le décalage de l’appareil par moyenne glissante', () => {
    expect(updateLearnedOffset(undefined, 140)).toBe(140);
    expect(updateLearnedOffset(100, 200)).toBe(130);
  });

  it('une double corde ne sert pas de preuve pour recaler la prise, et ne reçoit pas de trames', () => {
    const notes = SCALE.map((n, i) => (i === 3 ? {...n, chord: [{midi: n.midi - 5}]} : n));
    const windows = noteWindows(notes, BEAT_MS, 1000);
    expect(windows[3].isRest).toBe(true);
    // Sa durée compte toujours : les notes d'après ne sont pas décalées.
    expect(windows[4].startMs).toBe(1000 + 4 * BEAT_MS);
    const frames = take(SCALE.map((n) => n.midi), 160);
    const est = estimateTakeOffset(frames, windows);
    expect(est.measured).toBe(true);
    expect(Math.abs(est.shiftMs - 160)).toBeLessThanOrEqual(20);
    const map = assignFramesToNotes(frames, windows, est.shiftMs);
    expect(map.get('n3')).toEqual([]);
    expect(map.get('n4')!.every((f) => f.midi === SCALE[4].midi)).toBe(true);
  });
});
