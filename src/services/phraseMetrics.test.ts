import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import {midiToFreq, type LiveAudioFrame} from './audioEngine';
import {evaluatePhraseLocallyOffline} from './offlineEvaluator';
import {buildPhraseTelemetry, computeNoteMetric, computeNoteMetrics, pitchDriftCents} from './phraseMetrics';

const CTX = {
  toleranceCents: 15,
  referenceA4Hz: 440,
  intonationMode: 'equal' as const,
  sharpsOrFlats: 1,
  calibratedMfDb: -30,
};

function note(id: string, midi: number, measure = 1, extra: Partial<ScoreNote> = {}): ScoreNote {
  return {
    id,
    midi,
    measure,
    durationBeats: 1,
    dynamic: 'mf',
    articulation: 'detache',
    ...extra,
  } as ScoreNote;
}

/** Trames d'une note tenue : `centsAt(i)` donne l'écart voulu à la trame i (environ 60 par seconde). */
function frames(midi: number, count: number, centsAt: (i: number) => number = () => 0): LiveAudioFrame[] {
  return Array.from({length: count}, (_, i) => ({
    timestampMs: i * 16,
    frequency: midiToFreq(midi, 440) * 2 ** (centsAt(i) / 1200),
    midi,
    cents: 0,
    noteLabel: '',
    rmsDb: -30,
    relativeDb: 0,
    clarity: 0.9,
    vibratoRateHz: 0,
    vibratoWidthCents: 0,
    spectralFlux: 0.1,
    spectralCentroidHz: 1500,
    onsetDetected: i === 0,
    dspEngine: 'worklet',
  }));
}

const PIECE = {id: 'p', title: 'Essai', pillar: 'justesse' as const, level: 'debutant' as const, targetBpm: 60};
const ctxFor = (notes: ScoreNote[]) => ({
  piece: {...PIECE, notes},
  settings: {profile: 'bienveillant' as const, referenceA4Hz: 440},
  toleranceCents: 15,
  intonationMode: 'equal' as const,
  playMode: 'metronome' as const,
  playedBpm: 60,
  loopMeasure: null,
});

describe('mesures d’une phrase', () => {
  it('une note non entendue n’a pas d’écart de justesse et ne fausse pas la moyenne', () => {
    const notes = [note('a', 69), note('b', 71)];
    const metrics = computeNoteMetrics(notes, new Map([['a', frames(69, 40, () => 5)]]), CTX);
    expect(metrics[1]).toMatchObject({issue: 'non_entendue', measuredCentsError: 0, status: 'faux'});
    const t = buildPhraseTelemetry(metrics, ctxFor(notes));
    expect(t.aggregate.meanAbsCents).toBe(5);
    expect(t.aggregate.missedNotes).toBe(1);
  });

  it('reconnaît une mauvaise note (Fa au lieu de Fa♯) au lieu d’un écart de justesse', () => {
    const m = computeNoteMetric(note('f', 78), frames(77, 40), CTX);
    expect(m.issue).toBe('mauvaise_note');
    expect(m.playedNoteLabel).toBe('Fa 5');
  });

  it('ne confond pas un écart de justesse avec une mauvaise note', () => {
    const m = computeNoteMetric(note('a', 69), frames(69, 40, () => -30), CTX);
    expect(m.issue).toBeUndefined();
    expect(m.status).toBe('faux');
    expect(m.measuredCentsError).toBeCloseTo(-30, 0);
  });

  it('un vibrato régulier n’est pas compté comme une note instable', () => {
    // ±15 c à 6 Hz, trames à 62 Hz.
    const vibrato = frames(69, 90, (i) => 15 * Math.sin((2 * Math.PI * 6 * i) / 62));
    const derive = frames(69, 90, (i) => (i / 90) * 30 - 15);
    const stable = computeNoteMetric(note('v', 69), vibrato, CTX);
    const wandering = computeNoteMetric(note('d', 69), derive, CTX);
    expect(stable.pitchStabilityCents).toBeLessThan(3);
    expect(wandering.pitchStabilityCents).toBeGreaterThan(5);
    expect(pitchDriftCents([1, 2])).toBe(0);
  });

  it('signale que nuances et coups d’archet ne sont pas écrits sur la partition', () => {
    const plain = [note('a', 69), note('b', 71)];
    const marked = [note('a', 69, 1, {dynamic: 'p'}), note('b', 71, 1, {articulation: 'legato'})];
    const m = computeNoteMetrics(plain, new Map(), CTX);
    expect(buildPhraseTelemetry(m, ctxFor(plain)).aggregate).toMatchObject({
      dynamicsWritten: false,
      articulationWritten: false,
    });
    expect(buildPhraseTelemetry(m, ctxFor(marked)).aggregate).toMatchObject({
      dynamicsWritten: true,
      articulationWritten: true,
    });
  });
});

describe('bilan local à partir des mesures', () => {
  it('donne un conseil de lecture pour une mauvaise note, pas un conseil de doigt', () => {
    const notes = [note('a', 69), note('f', 78, 2)];
    const samples = new Map([
      ['a', frames(69, 40)],
      ['f', frames(77, 40)],
    ]);
    const t = buildPhraseTelemetry(computeNoteMetrics(notes, samples, CTX), ctxFor(notes));
    const evaluation = evaluatePhraseLocallyOffline(t, 15);
    const tip = evaluation.specificTips.find((s) => s.startsWith('Mesure 2'));
    expect(tip).toMatch(/Fa# 5 attendu, Fa 5 entendu/);
    expect(tip).not.toMatch(/doigt/);
  });

  it('prévient quand le micro n’a presque rien entendu', () => {
    const notes = [note('a', 69), note('b', 71), note('c', 73)];
    const t = buildPhraseTelemetry(computeNoteMetrics(notes, new Map(), CTX), ctxFor(notes));
    const evaluation = evaluatePhraseLocallyOffline(t, 15);
    expect(evaluation.specificTips[0]).toMatch(/micro a entendu moins de la moitié/);
    expect(evaluation.specificTips.join(' ')).not.toMatch(/avancez|reculez/);
  });

  it('n’évalue pas les nuances quand la partition n’en indique aucune', () => {
    const notes = [note('a', 69)];
    const t = buildPhraseTelemetry(computeNoteMetrics(notes, new Map([['a', frames(69, 40)]]), CTX), ctxFor(notes));
    const evaluation = evaluatePhraseLocallyOffline(t, 15);
    expect(evaluation.dynamics.topLevelLabel).toBe('Non évalué');
    expect(evaluation.articulation.topLevelLabel).toBe('Non évalué');
  });
});
