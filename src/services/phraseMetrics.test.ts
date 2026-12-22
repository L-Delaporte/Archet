import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import {midiToFreq, type LiveAudioFrame} from './audioEngine';
import {evaluatePhraseLocallyOffline} from './offlineEvaluator';
import {buildPhraseTelemetry, computeNoteMetric, computeNoteMetrics, foldOctaveGlitches, hairpinResults, measuredBpm, pitchDriftCents} from './phraseMetrics';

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
  it('une boucle de plusieurs mesures reste un fragment, avec sa dernière mesure', () => {
    const notes = [note('a', 69)];
    const metrics = computeNoteMetrics(notes, new Map([['a', frames(69, 40)]]), CTX);
    const t = buildPhraseTelemetry(metrics, {...ctxFor(notes), loopMeasure: 2, loopEndMeasure: 3});
    expect(t).toMatchObject({isLoopAttempt: true, loopMeasure: 2, loopEndMeasure: 3});
    const single = buildPhraseTelemetry(metrics, {...ctxFor(notes), loopMeasure: 2, loopEndMeasure: 2});
    expect(single.loopEndMeasure).toBeUndefined();
  });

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

describe('doubles cordes', () => {
  it('ne sont ni notées ni comptées comme manquées', () => {
    const notes = [note('a', 69), note('b', 78, 1, {chord: [{midi: 69}]}), note('c', 71)];
    const byId = new Map([['a', frames(69, 30)], ['c', frames(71, 30)]]);
    const metrics = computeNoteMetrics(notes, byId, CTX);
    expect(metrics.map((m) => m.noteId)).toEqual(['a', 'c']);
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

describe('tempo réellement joué', () => {
  /** Trames commençant à `startMs`. */
  const at = (midi: number, startMs: number) =>
    frames(midi, 10).map((f) => ({...f, timestampMs: f.timestampMs + startMs}));

  it('mesure le tempo à partir du début des notes, même avec des départs imprécis', () => {
    // Noires à 60 battements/min (1 s), avec ±60 ms de flottement.
    const notes = [0, 1, 2, 3, 4, 5].map((i) => note(`n${i}`, 69, 1 + Math.floor(i / 4)));
    const jitter = [0, 60, -40, 50, -60, 20];
    const samples = new Map(notes.map((n, i) => [n.id, at(69, i * 1000 + jitter[i])]));
    expect(measuredBpm(notes, samples)).toBeGreaterThanOrEqual(58);
    expect(measuredBpm(notes, samples)).toBeLessThanOrEqual(62);
  });

  it('compte les silences et les notes longues dans la position en temps', () => {
    const notes = [
      note('a', 69, 1, {durationBeats: 2}),
      note('r', 0, 1, {isRest: true}),
      note('b', 71, 1),
      note('c', 73, 2),
      note('d', 74, 2, {durationBeats: 2}),
      note('e', 76, 2),
    ];
    // À 120 battements/min : 0,5 s par temps. Débuts aux temps 0, 3, 4, 6.
    const samples = new Map([
      ['a', at(69, 0)],
      ['b', at(71, 1500)],
      ['c', at(73, 2000)],
      ['d', at(74, 2500)],
      ['e', at(76, 3500)],
    ]);
    expect(measuredBpm(notes, samples)).toBe(120);
  });

  it('ne conclut pas avec trop peu de notes entendues', () => {
    const notes = [note('a', 69), note('b', 71), note('c', 73)];
    expect(measuredBpm(notes, new Map([['a', at(69, 0)], ['b', at(71, 1000)]]))).toBeNull();
  });
});

describe('crescendos et decrescendos', () => {
  const metric = (id: string, dyn: ScoreNote['dynamic'], db: number) =>
    ({...computeNoteMetric(note(id, 69, 1, {dynamic: dyn}), frames(69, 20), CTX), measuredRelativeDb: db});

  it('un crescendo qui monte est réussi, un crescendo plat ne l’est pas', () => {
    const monte = [metric('a', 'mf', -2), metric('b', 'cresc', 0), metric('c', 'cresc', 2), metric('d', 'cresc', 4)];
    const plat = [metric('a', 'mf', 0), metric('b', 'cresc', 0.5), metric('c', 'cresc', 0), metric('d', 'cresc', 1)];
    expect([...hairpinResults(monte).values()]).toEqual([true, true, true]);
    expect([...hairpinResults(plat).values()]).toEqual([false, false, false]);
  });

  it('un decrescendo doit descendre', () => {
    const descend = [metric('a', 'f', 6), metric('b', 'decresc', 3), metric('c', 'decresc', 0)];
    expect(hairpinResults(descend).get('c')).toBe(true);
    const monte = [metric('a', 'f', 0), metric('b', 'decresc', 2), metric('c', 'decresc', 4)];
    expect(hairpinResults(monte).get('c')).toBe(false);
  });
});


describe('correction d’octave guidée par la partition', () => {
  it('ramène les trames sautées à l’octave quand la note est bien jouée', () => {
    const mixed = [...frames(69, 30), ...frames(81, 3), ...frames(57, 2), ...frames(69, 30)];
    const folded = foldOctaveGlitches(mixed, 69);
    expect(folded.every((f) => f.midi === 69)).toBe(true);
    expect(Math.abs(folded[31].frequency! - 440)).toBeLessThan(0.5);
    const m = computeNoteMetric(note('a', 69), mixed, CTX);
    expect(m.status).toBe('juste');
    expect(m.pitchStabilityCents).toBeLessThan(3);
  });

  it('ne touche pas une note jouée à la mauvaise octave', () => {
    const wrongOctave = frames(81, 40);
    expect(foldOctaveGlitches(wrongOctave, 69)).toEqual(wrongOctave);
    expect(computeNoteMetric(note('a', 69), wrongOctave, CTX).issue).toBe('mauvaise_note');
  });
});
