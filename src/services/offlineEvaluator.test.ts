import {describe, expect, it} from 'vitest';
import type {NotePerformanceMetric, PhraseTelemetry} from '../types';
import {PEDAGOGICAL_PROFILES} from '../data/curriculum';
import {checkPhraseAgainstProfile, evaluatePhraseLocallyOffline} from './offlineEvaluator';

function note(overrides: Partial<NotePerformanceMetric> = {}): NotePerformanceMetric {
  return {
    noteId: 'n1',
    measure: 1,
    expectedMidi: 69,
    expectedNoteLabel: 'La 4',
    measuredCentsError: 0,
    pitchStabilityCents: 4,
    vibratoRateHz: 0,
    vibratoWidthCents: 0,
    expectedDynamic: 'mf',
    measuredRelativeDb: 0,
    expectedArticulation: 'detache',
    attackSlopeScore: 0.5,
    interNoteSilenceRatio: 0.1,
    detectedSamples: 20,
    status: 'juste',
    ...overrides,
  } as NotePerformanceMetric;
}

function telemetry(overrides: Partial<PhraseTelemetry> = {}, aggregate: Partial<PhraseTelemetry['aggregate']> = {}): PhraseTelemetry {
  return {
    pieceId: 'p1',
    pieceTitle: 'Menuet',
    pillar: 'justesse',
    level: 'debutant',
    profile: 'bienveillant',
    referenceA4Hz: 442,
    targetBpm: 80,
    playedBpm: 80,
    isLoopAttempt: false,
    noteMetrics: [note({noteId: 'n1'}), note({noteId: 'n2', measure: 2})],
    aggregate: {
      meanAbsCents: 3,
      maxAbsCents: 6,
      inTuneRatio: 0.95,
      dynamicContrastDb: 10,
      dynamicMatchRatio: 0.95,
      articulationMatchRatio: 0.95,
      vibratoPresentRatio: 0,
      weakestMeasure: 2,
      weakestMeasureAvgCents: 5,
      ...aggregate,
    },
    ...overrides,
  } as PhraseTelemetry;
}

describe('evaluatePhraseLocallyOffline', () => {
  it('valide une phrase juste et propose de passer à la suite', () => {
    const result = evaluatePhraseLocallyOffline(telemetry(), 15);
    expect(result.isOfflineLocal).toBe(true);
    expect(result.shouldLoopMeasure.decision).toBe(false);
    expect(result.recommendedAction.choice).toBe('advance_to_next');
    expect(result.intonation.normalized).toBeGreaterThanOrEqual(85);
    expect(result.intonation.topLevelLabel).toBe('Excellent');
    expect(result.weakestNoteIds).toEqual([]);
    expect(result.specificTips).toHaveLength(1);
  });

  it('garde les scores entre leurs bornes', () => {
    const terrible = evaluatePhraseLocallyOffline(
      telemetry({}, {meanAbsCents: 300, inTuneRatio: 0, dynamicMatchRatio: 0, articulationMatchRatio: 0, dynamicContrastDb: 0}),
      15,
    );
    expect(terrible.intonation.normalized).toBe(15);
    expect(terrible.dynamics.normalized).toBe(20);
    expect(terrible.articulation.normalized).toBe(20);
    for (const key of ['intonation', 'dynamics', 'articulation', 'stability'] as const) {
      expect(terrible[key].normalized).toBeGreaterThanOrEqual(0);
      expect(terrible[key].normalized).toBeLessThanOrEqual(100);
    }
  });

  it('propose une boucle lente quand la justesse est très loin', () => {
    const result = evaluatePhraseLocallyOffline(
      telemetry({}, {meanAbsCents: 30, inTuneRatio: 0.3, weakestMeasure: 3, weakestMeasureAvgCents: 35}),
      15,
    );
    expect(result.shouldLoopMeasure.decision).toBe(true);
    expect(result.recommendedAction.choice).toBe('slow_loop_with_reference');
    expect(result.recommendedAction.label).toContain('mesure 3');
    expect(result.weakestMeasure).toBe(3);
  });

  it('propose le bourdon quand la mesure faible dépasse la tolérance mais la moyenne reste correcte', () => {
    const result = evaluatePhraseLocallyOffline(
      telemetry({}, {meanAbsCents: 8, inTuneRatio: 0.9, weakestMeasureAvgCents: 25}),
      15,
    );
    expect(result.recommendedAction.choice).toBe('drone_intonation_drill');
  });

  it('le profil conservatoire est plus exigeant que le profil débutant', () => {
    const agg = {meanAbsCents: 10, inTuneRatio: 0.7, weakestMeasureAvgCents: 10};
    const debutant = evaluatePhraseLocallyOffline(telemetry({profile: 'debutant'}, agg), 22);
    const conservatoire = evaluatePhraseLocallyOffline(telemetry({profile: 'conservatoire'}, agg), 22);
    expect(debutant.shouldLoopMeasure.decision).toBe(false);
    expect(conservatoire.shouldLoopMeasure.decision).toBe(true);
  });

  it('cible les nuances quand la justesse est bonne mais le contraste manque', () => {
    const result = evaluatePhraseLocallyOffline(
      telemetry({}, {dynamicMatchRatio: 0.3, dynamicContrastDb: 2}),
      15,
    );
    expect(result.recommendedAction.choice).toBe('dynamics_bow_weight_focus');
    expect(result.dynamicsRespected.decision).toBe(false);
  });

  it('cible l’articulation en dernier recours', () => {
    const result = evaluatePhraseLocallyOffline(telemetry({}, {articulationMatchRatio: 0.4}), 15);
    expect(result.recommendedAction.choice).toBe('articulation_attack_drill');
  });

  it('donne un conseil de doigté dans le bon sens pour chaque note fausse', () => {
    const result = evaluatePhraseLocallyOffline(
      telemetry({
        noteMetrics: [
          note({noteId: 'haut', measure: 1, expectedNoteLabel: 'Do# 5', measuredCentsError: 28, status: 'faux'}),
          note({noteId: 'bas', measure: 2, expectedNoteLabel: 'Fa 4', measuredCentsError: -12, status: 'ajuster'}),
          note({noteId: 'ok', measure: 2}),
        ],
      }),
      15,
    );
    // Triées de la plus fausse à la moins fausse, les notes justes exclues
    expect(result.weakestNoteIds).toEqual(['haut', 'bas']);
    expect(result.specificTips[0]).toContain('Do# 5 trop haut (+28 c)');
    expect(result.specificTips[0]).toContain('sillet');
    expect(result.specificTips[1]).toContain('Fa 4 trop bas (-12 c)');
    expect(result.specificTips[1]).toContain('chevalet');
  });

  it('limite à 4 notes faibles', () => {
    const notes = Array.from({length: 8}, (_, i) =>
      note({noteId: `n${i}`, measuredCentsError: 10 + i, status: 'ajuster'}),
    );
    const result = evaluatePhraseLocallyOffline(telemetry({noteMetrics: notes}), 15);
    expect(result.weakestNoteIds).toEqual(['n7', 'n6', 'n5', 'n4']);
  });

  it('pénalise la stabilité quand la hauteur oscille', () => {
    const stable = evaluatePhraseLocallyOffline(telemetry(), 15);
    const shaky = evaluatePhraseLocallyOffline(
      telemetry({noteMetrics: [note({pitchStabilityCents: 20})]}),
      15,
    );
    expect(shaky.stability.normalized).toBeLessThan(stable.stability.normalized);
  });
});

describe('validation selon le niveau d’exigence', () => {
  it('le niveau Débutant ne bloque pas sur les nuances, le niveau Avancé si', () => {
    const t = telemetry({profile: 'debutant'}, {dynamicMatchRatio: 0.2, dynamicContrastDb: 0});
    const evaluation = evaluatePhraseLocallyOffline(t, PEDAGOGICAL_PROFILES.debutant.centsTolerance);
    expect(evaluation.shouldLoopMeasure.decision).toBe(false);
    expect(checkPhraseAgainstProfile(evaluation, PEDAGOGICAL_PROFILES.debutant)).toEqual({
      passed: true,
      missing: [],
    });
    const strict = checkPhraseAgainstProfile(evaluation, PEDAGOGICAL_PROFILES.conservatoire);
    expect(strict.passed).toBe(false);
    expect(strict.missing).toContain('nuances');
  });

  it('chaque niveau est plus exigeant que le précédent', () => {
    const {debutant, bienveillant, conservatoire} = PEDAGOGICAL_PROFILES;
    expect(debutant.centsTolerance).toBeGreaterThan(bienveillant.centsTolerance);
    expect(bienveillant.centsTolerance).toBeGreaterThan(conservatoire.centsTolerance);
    expect(debutant.passIntonationPct).toBeLessThan(bienveillant.passIntonationPct);
    expect(bienveillant.passIntonationPct).toBeLessThan(conservatoire.passIntonationPct);
  });
});
