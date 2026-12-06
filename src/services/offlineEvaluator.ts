import {PEDAGOGICAL_PROFILES} from '../data/curriculum';
import type {
  PedagogicalProfileConfig,
  PedagogicalProfileId,
  PhraseTelemetry,
  TeacherEvaluation,
  TeacherNextAction,
} from '../types';

/**
 * Deterministic 100% on-device pedagogical evaluator used seamlessly when offline
 * or when the server API is unreachable. Produces the exact same TeacherEvaluation
 * contract so practice never stops in an offline rehearsal room.
 */
export function evaluatePhraseLocallyOffline(
  telemetry: PhraseTelemetry,
  centsTolerance: number,
): TeacherEvaluation {
  const {aggregate, noteMetrics} = telemetry;

  // Intonation score (0..100) from inTuneRatio and meanAbsCents vs tolerance
  const meanRatio = Math.max(0, 1 - aggregate.meanAbsCents / Math.max(12, centsTolerance * 2.6));
  const intonationPct = Math.round(
    Math.max(15, Math.min(100, (aggregate.inTuneRatio * 0.65 + meanRatio * 0.35) * 100)),
  );

  // Dynamics score (0..100)
  const contrastBonus = Math.min(1, aggregate.dynamicContrastDb / 10);
  const dynamicsPct = Math.round(
    Math.max(20, Math.min(100, (aggregate.dynamicMatchRatio * 0.72 + contrastBonus * 0.28) * 100)),
  );

  // Articulation score (0..100)
  const articulationPct = Math.round(
    Math.max(20, Math.min(100, aggregate.articulationMatchRatio * 100)),
  );

  // Stability score (0..100) from median pitch stability & detection rate
  const detectedNotes = noteMetrics.filter((n) => n.detectedSamples > 0);
  const avgStability =
    detectedNotes.length > 0
      ? detectedNotes.reduce((a, n) => a + n.pitchStabilityCents, 0) / detectedNotes.length
      : 18;
  const stabilityPct = Math.round(
    Math.max(20, Math.min(100, (1 - Math.min(1, avgStability / 24)) * 100)),
  );

  const labelFor = (pct: number) =>
    pct >= 85
      ? 'Excellent'
      : pct >= 70
        ? 'Maîtrisé'
        : pct >= 52
          ? 'À affiner'
          : 'À retravailler';

  const passThreshold = (
    PEDAGOGICAL_PROFILES[telemetry.profile as PedagogicalProfileId] ?? PEDAGOGICAL_PROFILES.bienveillant
  ).passIntonationPct;

  const shouldLoop = intonationPct < passThreshold || aggregate.weakestMeasureAvgCents > centsTolerance * 1.35;
  const dynamicsRespected = dynamicsPct >= 68;
  const articulationRespected = articulationPct >= 68;

  let actionChoice: TeacherNextAction = 'advance_to_next';
  let actionLabel = 'Passer à l’étape suivante';
  if (shouldLoop && aggregate.meanAbsCents > centsTolerance * 1.4) {
    actionChoice = 'slow_loop_with_reference';
    actionLabel = `Boucle lente sur la mesure ${aggregate.weakestMeasure}`;
  } else if (shouldLoop) {
    actionChoice = 'drone_intonation_drill';
    actionLabel = `Travail de justesse avec bourdon (M.${aggregate.weakestMeasure})`;
  } else if (!dynamicsRespected) {
    actionChoice = 'dynamics_bow_weight_focus';
    actionLabel = 'Accentuer le contraste des dynamiques';
  } else if (!articulationRespected) {
    actionChoice = 'articulation_attack_drill';
    actionLabel = 'Préciser les attaques et coups d’archet';
  }

  const weakSorted = [...noteMetrics]
    .filter((n) => n.status !== 'juste')
    .sort((a, b) => Math.abs(b.measuredCentsError) - Math.abs(a.measuredCentsError));

  const weakestNoteIds = weakSorted.slice(0, 4).map((n) => n.noteId);

  const specificTips: string[] = [];
  weakSorted.slice(0, 3).forEach((n) => {
    const abs = Math.abs(n.measuredCentsError);
    const amount = abs >= 30 ? 'nettement ' : abs < 12 ? 'un peu ' : '';
    const dir = n.measuredCentsError > 0 ? `${amount}trop haut` : `${amount}trop bas`;
    const advice =
      n.measuredCentsError > 0
        ? 'reculez légèrement le doigt vers le sillet'
        : 'avancez légèrement le doigt vers le chevalet';
    specificTips.push(
      `Mesure ${n.measure} — ${n.expectedNoteLabel} ${dir} : ${advice}.`,
    );
  });

  if (!dynamicsRespected) {
    specificTips.push(
      aggregate.dynamicContrastDb < 6
        ? 'Piano et forte se ressemblent trop : pour forte, appuyez davantage avec le bras et rapprochez l’archet du chevalet ; pour piano, allégez et rapprochez-le de la touche.'
        : 'Les nuances ne tombent pas toujours au bon endroit : suivez les p et f écrits sur la partition.',
    );
  }
  if (!articulationRespected) {
    specificTips.push(
      'Précisez l’articulation : marquez clairement la séparation sur les notes piquées et gardez l’archet continu sur les liaisons.',
    );
  }
  if (specificTips.length === 0) {
    specificTips.push(
      'Justesse, nuances et articulation sont cohérentes : vous pouvez stabiliser cette prise au tempo cible ou passer à l’étape suivante.',
    );
  }

  const teacherFeedback = shouldLoop
    ? `${intonationPct} % de justesse. La mesure ${aggregate.weakestMeasure} est la plus fragile : reprenez-la lentement en boucle, puis rejouez toute la phrase.`
    : `${intonationPct} % de justesse : les notes sont bien en place.${
        !dynamicsRespected || !articulationRespected ? ' Regardez le conseil ci-dessous pour aller plus loin.' : ''
      }`;

  return {
    evaluatedAt: new Date().toISOString(),
    isOfflineLocal: true,
    intonation: {
      score: Math.round(intonationPct / 25),
      normalized: intonationPct,
      confidence: 0.86,
      topLevelLabel: labelFor(intonationPct),
    },
    dynamics: {
      score: Math.round(dynamicsPct / 25),
      normalized: dynamicsPct,
      confidence: 0.82,
      topLevelLabel: labelFor(dynamicsPct),
    },
    articulation: {
      score: Math.round(articulationPct / 25),
      normalized: articulationPct,
      confidence: 0.8,
      topLevelLabel: labelFor(articulationPct),
    },
    stability: {
      score: Math.round(stabilityPct / 25),
      normalized: stabilityPct,
      confidence: 0.84,
      topLevelLabel: labelFor(stabilityPct),
    },
    shouldLoopMeasure: {
      probability: shouldLoop ? 0.85 : 0.18,
      confidence: 0.85,
      decision: shouldLoop,
    },
    dynamicsRespected: {
      probability: dynamicsRespected ? 0.84 : 0.25,
      confidence: 0.82,
      decision: dynamicsRespected,
    },
    articulationRespected: {
      probability: articulationRespected ? 0.82 : 0.28,
      confidence: 0.8,
      decision: articulationRespected,
    },
    recommendedAction: {
      choice: actionChoice,
      confidence: 0.85,
      label: actionLabel,
    },
    weakestMeasure: aggregate.weakestMeasure,
    weakestNoteIds,
    teacherFeedback,
    specificTips,
  };
}

/** Résultat d’une phrase au regard du niveau d’exigence choisi. */
export interface ProfileCheck {
  passed: boolean;
  /** Critères en plus de la justesse qui empêchent de valider à ce niveau. */
  missing: Array<'coups d’archet' | 'nuances'>;
}

/**
 * Une phrase est validée si la justesse est suffisante (pas de boucle demandée) et,
 * selon le niveau, si les coups d’archet et les nuances atteignent le minimum exigé.
 */
export function checkPhraseAgainstProfile(
  evaluation: TeacherEvaluation,
  profile: Pick<PedagogicalProfileConfig, 'minArticulationPct' | 'minDynamicsPct'>,
): ProfileCheck {
  const missing: ProfileCheck['missing'] = [];
  if (
    profile.minArticulationPct !== null &&
    evaluation.articulation.normalized < profile.minArticulationPct
  ) {
    missing.push('coups d’archet');
  }
  if (profile.minDynamicsPct !== null && evaluation.dynamics.normalized < profile.minDynamicsPct) {
    missing.push('nuances');
  }
  return {passed: !evaluation.shouldLoopMeasure.decision && missing.length === 0, missing};
}
