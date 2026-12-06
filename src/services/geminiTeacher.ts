/**
 * Appels Gemini faits directement depuis le navigateur, avec la clé API personnelle
 * de l’utilisateur (stockée uniquement sur l’appareil, voir geminiKey.ts).
 * Aucun serveur intermédiaire : l’app peut être hébergée en statique (GitHub Pages).
 *
 * Modèles utilisés (vérifiés le 2026-12-06, ne pas les « corriger ») :
 * - gemini-decision-1 (Decisions API, v1beta) : notation calibrée et classement
 * - gemini-3.5-transcribe : transcription audio du cours
 * - gemini-4-hydrogen : compte rendu structuré (refuse temperature/top_p/top_k)
 */
import {GoogleGenAI, Type} from '@google/genai';
import type {
  LessonMarker,
  LessonReport,
  PhraseTelemetry,
  SkillPillar,
  TeacherEvaluation,
  TeacherNextAction,
} from '../types';

/** Erreur lisible par l’utilisateur, levée avant ou après un appel Gemini. */
export class GeminiError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'GeminiError';
  }
}

/** Sous-ensemble des clients @google/genai utilisé ici (permet de les simuler en test). */
export interface GeminiClients {
  ai: Pick<GoogleGenAI, 'models'> & Partial<Pick<GoogleGenAI, 'files'>>;
  decisionsAi: Pick<GoogleGenAI, 'decisions'>;
}

export function createGeminiClients(apiKey: string): GeminiClients {
  const key = apiKey.trim();
  if (!key) {
    throw new GeminiError(
      'L’aide de l’IA n’est pas activée. Vous pouvez l’activer dans Réglages, rubrique « Aide de l’intelligence artificielle ».',
    );
  }
  const ai = new GoogleGenAI({apiKey: key});
  // La Decisions API exige apiVersion: "v1beta"
  const decisionsAi = new GoogleGenAI({apiKey: key, apiVersion: 'v1beta'});
  return {ai, decisionsAi};
}

/** Traduit une erreur du SDK en message compréhensible (clé invalide, quota…). */
export function describeGeminiFailure(err: unknown): string {
  if (err instanceof GeminiError) return err.message;
  if (err instanceof Error && err.name === 'AiTimeoutError') return err.message;
  const raw = err instanceof Error ? err.message : String(err ?? '');
  if (/API[_ ]?KEY[_ ]?INVALID|API key not valid|PERMISSION_DENIED|\b(401|403)\b/i.test(raw)) {
    return 'Google a refusé la clé : elle est peut-être incomplète ou a été supprimée. Recopiez-la dans Réglages, rubrique « Aide de l’intelligence artificielle ».';
  }
  if (/RESOURCE_EXHAUSTED|quota|\b429\b/i.test(raw)) {
    return 'Quota gratuit de l’IA atteint pour aujourd’hui. Réessayez plus tard ; en attendant, l’app continue sans IA.';
  }
  if (/Failed to fetch|NetworkError|network/i.test(raw)) {
    return 'Pas de connexion Internet : l’IA n’est pas joignable pour le moment (problème de réseau).';
  }
  return 'L’IA n’a pas pu répondre. Réessayez dans un instant.';
}

const ACTION_LABELS: Record<TeacherNextAction, string> = {
  slow_loop_with_reference: 'Répéter la mesure fragile au ralenti avec écoute de référence',
  drone_intonation_drill: 'Caler la justesse sur un bourdon de corde à vide',
  dynamics_bow_weight_focus: 'Travailler le contraste de nuances (poids et vitesse d’archet)',
  articulation_attack_drill: 'Préciser l’attaque et le coup d’archet demandé',
  advance_to_next: 'Passage validé : prêt pour la suite du parcours',
};

const SKILL_PILLARS: SkillPillar[] = [
  'archet_dynamiques',
  'demanche',
  'gammes',
  'justesse',
  'main_gauche',
  'repertoire',
  'vibrato',
];

const INTONATION_CRITERIA = [
  'Justesse très instable : écarts fréquents au-delà de 30 cents ou notes manquées.',
  'Justesse fragile : plusieurs notes nettement fausses nécessitant une reprise ciblée.',
  'Justesse perfectible : globale correcte mais une ou deux notes dépassent la tolérance du profil.',
  'Bonne justesse : presque toutes les notes sont centrées dans la tolérance attendue.',
  'Justesse exemplaire : intonation homogène, centrée et stable sur toute la phrase.',
];

const DYNAMICS_CRITERIA = [
  'Dynamiques absentes : jeu monotone sans contraste entre les nuances écrites.',
  'Dynamiques insuffisantes : écart de volume trop faible ou inversé par rapport à la partition.',
  'Dynamiques partielles : intention présente mais crescendo ou contraste encore timide.',
  'Bon respect des dynamiques : nuances clairement différenciées et cohérentes.',
  'Maîtrise expressive des dynamiques : contraste net, progressif et parfaitement dosé.',
];

const ARTICULATION_CRITERIA = [
  'Articulation non conforme : coup d’archet opposé à l’écriture (ex. legato au lieu de staccato).',
  'Articulation imprécise : attaques molles ou coupures involontaires entre les notes.',
  'Articulation inégale : réussie sur une partie de la phrase mais irrégulière.',
  'Bonne articulation : caractère de l’archet fidèle aux indications de la partition.',
  'Articulation remarquable : précision d’attaque, conduite d’archet et séparation impeccables.',
];

const STABILITY_CRITERIA = [
  'Instabilité marquée : tempo très hésitant ou tenue de son très irrégulière.',
  'Stabilité fragile : ralentissements notables ou vibrato irrégulier sur les notes tenues.',
  'Stabilité correcte : quelques hésitations ponctuelles sur les transitions.',
  'Bonne régularité : pulsation tenue et son posé tout au long de la phrase.',
  'Excellente maîtrise rythmique et sonore : flux continu et contrôlé.',
];

const WORKPOINT_PRIORITY_CRITERIA = [
  'Perfectionnement secondaire : détail esthétique à polir après les bases.',
  'Priorité modérée : point utile à consolider dans la semaine.',
  'Priorité élevée : problème technique récurrent qui freine la fluidité du morceau.',
  'Priorité immédiate : point fondamental (justesse, posture ou coup d’archet) à travailler en premier dès aujourd’hui.',
];

export function extractScoreRubric(
  answer: unknown,
  criteriaLength: number,
): {score: number; normalized: number; confidence: number; topLevelLabel: string} {
  const a = answer as {
    type?: string;
    score?: number;
    confidence?: number;
    probabilities?: Record<string, number>;
    legend?: Record<string, string>;
  };
  if (!a || a.type !== 'score' || typeof a.score !== 'number') {
    throw new Error('Réponse de notation calibrée invalide reçue de Gemini Decision 1.');
  }
  const normalized = Math.round((a.score / Math.max(1, criteriaLength - 1)) * 100);
  const topEntry = Object.entries(a.probabilities ?? {}).sort(([, x], [, y]) => y - x)[0];
  const topLevelLabel = topEntry && a.legend ? a.legend[topEntry[0]] ?? '' : '';
  return {
    score: Number(a.score.toFixed(2)),
    normalized: Math.max(0, Math.min(100, normalized)),
    confidence: Number((a.confidence ?? 0).toFixed(3)),
    topLevelLabel,
  };
}

export function buildTeacherFeedbackText(params: {
  profile: string;
  weakestMeasure: number;
  intonationPct: number;
  dynamicsPct: number;
  articulationPct: number;
  shouldLoop: boolean;
  dynamicsOk: boolean;
  articulationOk: boolean;
  actionChoice: string;
  weakNotes: Array<{
    expectedNoteLabel: string;
    measuredCentsError: number;
    measure: number;
    issue?: 'non_entendue' | 'mauvaise_note';
    playedNoteLabel?: string;
  }>;
}): {teacherFeedback: string; specificTips: string[]} {
  const tips: string[] = [];
  for (const n of params.weakNotes.slice(0, 3)) {
    if (n.issue === 'mauvaise_note') {
      tips.push(
        `Mesure ${n.measure} : ${n.expectedNoteLabel} attendu, ${n.playedNoteLabel ?? 'une autre note'} entendu. Vérifiez l’armure et les altérations.`,
      );
      continue;
    }
    if (n.issue === 'non_entendue') {
      tips.push(`Mesure ${n.measure} : le ${n.expectedNoteLabel} n’a pas été entendu. Donnez-lui assez d’archet.`);
      continue;
    }
    const dir = n.measuredCentsError > 0 ? 'trop haut' : 'trop bas';
    const sign = n.measuredCentsError > 0 ? '+' : '';
    tips.push(
      `Mesure ${n.measure} : le ${n.expectedNoteLabel} était ${dir} (${sign}${Math.round(n.measuredCentsError)} cents).`,
    );
  }
  if (!params.dynamicsOk) {
    tips.push(
      'Accentuez davantage le contraste de poids et de vitesse d’archet pour faire ressortir les nuances écrites.',
    );
  }
  if (!params.articulationOk) {
    tips.push(
      'Soignez l’attaque et la séparation des notes pour respecter précisément le coup d’archet indiqué.',
    );
  }
  if (tips.length === 0) {
    tips.push('Intonation homogène et belle conduite d’archet sur l’ensemble de la phrase.');
  }

  let teacherFeedback = '';
  if (!params.shouldLoop && params.actionChoice === 'advance_to_next') {
    teacherFeedback =
      params.profile === 'conservatoire'
        ? `Exécution solide (${params.intonationPct} % justesse, ${params.dynamicsPct} % nuances). Le passage est validé selon les critères exigeants.`
        : `Très beau travail ! La justesse (${params.intonationPct} %) et la musicalité sont au rendez-vous. Vous pouvez passer à l’étape suivante.`;
  } else {
    const tonePrefix =
      params.profile === 'debutant'
        ? `Bon essai ! Prenons le temps d’isoler la mesure ${params.weakestMeasure} lentement.`
        : params.profile === 'conservatoire'
          ? `La mesure ${params.weakestMeasure} demande davantage de précision avant validation.`
          : `L’ensemble progresse bien, mais la mesure ${params.weakestMeasure} mérite une boucle ciblée.`;
    teacherFeedback = `${tonePrefix} ${ACTION_LABELS[params.actionChoice as TeacherNextAction] ?? ''}.`;
  }

  return {teacherFeedback, specificTips: tips};
}

export function getExerciseIdForPillar(
  pillar: string,
  nextStageByPillar?: Record<string, string>,
): string {
  if (nextStageByPillar && typeof nextStageByPillar[pillar] === 'string') {
    return nextStageByPillar[pillar];
  }
  switch (pillar) {
    case 'justesse':
      return 'tech-justesse-1';
    case 'demanche':
      return 'tech-demanche-1';
    case 'vibrato':
      return 'tech-vibrato-1';
    case 'archet_dynamiques':
      return 'tech-archet-1';
    case 'gammes':
      return 'path-1-gamme-re';
    case 'main_gauche':
      return 'path-1-corde-la';
    default:
      return 'rep-menuet-sol';
  }
}

export function parseWorkPointMeasure(measureRef?: string): number | undefined {
  if (!measureRef) return undefined;
  const m = measureRef.match(/\d+/);
  if (!m) return undefined;
  const num = Number(m[0]);
  return Number.isFinite(num) && num >= 1 && num <= 200 ? num : undefined;
}


/** Évaluation calibrée d’une phrase jouée (télémétrie calculée sur l’appareil). */
export async function evaluatePhraseWithGemini(
  clients: GeminiClients,
  telemetry: PhraseTelemetry,
  /**
   * Décisions calculées sur l'appareil (boucle, nuances, coups d'archet). Quand elles sont
   * fournies, elles remplacent celles de l'IA : la validation d'un exercice ne doit pas
   * dépendre de la connexion. L'IA apporte les notes détaillées et le texte.
   */
  localDecisions?: {shouldLoop: boolean; dynamicsOk: boolean; articulationOk: boolean},
): Promise<TeacherEvaluation> {
  if (
    !telemetry ||
    !Array.isArray(telemetry.noteMetrics) ||
    telemetry.noteMetrics.length === 0 ||
    telemetry.noteMetrics.length > 200
  ) {
    throw new GeminiError('Données de phrase musicales manquantes ou invalides.');
  }

  const profileGuidance: Record<string, string> = {
    debutant:
      'Profile: Debutant guide. Intonation tolerance is +-22 cents. Be encouraging; only trigger loop if notes deviate significantly beyond +-22 cents or articulation/dynamics are completely missed.',
    bienveillant:
      'Profile: Bienveillant et precis. Intonation tolerance is +-15 cents. Balance musicality and accuracy; loop if weakest measure averages >15 cents error or key dynamic/articulation fails.',
    conservatoire:
      'Profile: Conservatoire exigeant. Strict intonation tolerance +-8 cents. Demand clear dynamic contrast and exact bow articulation before advancing.',
  };

  const inputPayload = {
    exercise: {
      title: telemetry.pieceTitle,
      pillar: telemetry.pillar,
      level: telemetry.level,
      referenceA4Hz: telemetry.referenceA4Hz,
      targetBpm: telemetry.targetBpm,
      playedBpm: telemetry.playedBpm,
      isLoopAttempt: Boolean(telemetry.isLoopAttempt),
      loopMeasure: telemetry.loopMeasure ?? null,
    },
    pedagogical_profile: profileGuidance[telemetry.profile] ?? profileGuidance.bienveillant,
    aggregate_metrics: telemetry.aggregate,
    note_by_note_metrics: telemetry.noteMetrics.slice(0, 64),
  };

  const decisionRes = await clients.decisionsAi.decisions.create({
    model: 'gemini-decision-1',
    input: [
      {
        type: 'text',
        text:
          'Violin performance telemetry recorded locally on device (Web Audio DSP YIN pitch in cents, RMS relative dB vs mf=0dB, onset attack slope 0..1, inter-note silence ratio 0..1). ' +
          'Notes with issue "non_entendue" were not picked up by the microphone (their cents are meaningless); notes with issue "mauvaise_note" were a different pitch (see playedNoteLabel), a reading error rather than an intonation error. ' +
          'aggregate_metrics.dynamicsWritten / articulationWritten false means the score has no such markings: do not judge them.\n' +
          JSON.stringify(inputPayload),
      },
    ],
    questions: {
      intonation_score: {
        type: 'score',
        instructions:
          'Evaluate the violinist intonation quality based on note_by_note_metrics cents errors, aggregate_metrics.meanAbsCents, and the pedagogical_profile tolerance.',
        criteria: INTONATION_CRITERIA,
      },
      dynamics_score: {
        type: 'score',
        instructions:
          'Evaluate how faithfully the violinist respected the written dynamics (p, mf, f, cresc, decresc) based on measuredRelativeDb, dynamicContrastDb, and dynamicMatchRatio.',
        criteria: DYNAMICS_CRITERIA,
      },
      articulation_score: {
        type: 'score',
        instructions:
          'Evaluate bow articulation accuracy (legato vs detache vs staccato/martele/spiccato) using attackSlopeScore, interNoteSilenceRatio, and articulationMatchRatio.',
        criteria: ARTICULATION_CRITERIA,
      },
      stability_score: {
        type: 'score',
        instructions:
          'Evaluate tempo steadiness (playedBpm vs targetBpm), pitchStabilityCents, and vibrato regularity where required.',
        criteria: STABILITY_CRITERIA,
      },
      should_loop_measure: {
        type: 'noul',
        instructions:
          'Should the virtual violin teacher isolate and repeat the weakest measure in a slow loop before letting the student advance, according to the pedagogical_profile?',
        criteria: {
          true_description:
            'The weakest measure has intonation, dynamic, or articulation errors outside the profile tolerance and needs targeted slow repetition.',
          false_description:
            'The phrase meets the pedagogical_profile standard well enough to validate and move forward.',
        },
      },
      dynamics_respected: {
        type: 'noul',
        instructions:
          'Did the violinist adequately respect the written dynamic markings and dynamic contrasts?',
        criteria: {
          true_description:
            'Clear relative volume differentiation matching p, mf, f, or crescendo/decrescendo.',
          false_description:
            'Flat dynamics, missing contrast, or opposite volume contour.',
        },
      },
      articulation_respected: {
        type: 'noul',
        instructions:
          'Did the violinist execute the written bow stroke / articulation accurately?',
        criteria: {
          true_description:
            'Attack slopes and inter-note separation match the written articulation.',
          false_description:
            'Wrong articulation character (e.g., blurred staccato or choppy legato).',
        },
      },
      recommended_action: {
        type: 'choice',
        instructions:
          'Choose the single best pedagogical next step for the virtual violin teacher given the telemetry and pedagogical_profile.',
        criteria: {
          advance_to_next: 'Phrase is validated within profile standards; ready to advance.',
          articulation_attack_drill:
            'Intonation is acceptable, but bow stroke attack or legato/staccato separation is the main issue.',
          drone_intonation_drill:
            'Systematic pitch drift or flat/sharp center needing an open-string drone reference.',
          dynamics_bow_weight_focus:
            'Pitch is solid, but written dynamic contrasts or crescendo/decrescendo were missed.',
          slow_loop_with_reference:
            'Specific measure has notable intonation or coordination flaws needing slow looped repetition with reference pitch playback.',
        },
      },
    },
  });

  const answers = decisionRes.answers;
  if (!answers) {
    throw new GeminiError(
      'L’IA n’a pas renvoyé de réponse. Réessayez dans un instant.',
    );
  }

  const intonation = extractScoreRubric(answers.intonation_score, INTONATION_CRITERIA.length);
  const dynamics = extractScoreRubric(answers.dynamics_score, DYNAMICS_CRITERIA.length);
  const articulation = extractScoreRubric(
    answers.articulation_score,
    ARTICULATION_CRITERIA.length,
  );
  const stability = extractScoreRubric(answers.stability_score, STABILITY_CRITERIA.length);

  const loopAns = answers.should_loop_measure;
  const dynAns = answers.dynamics_respected;
  const artAns = answers.articulation_respected;
  const actionAns = answers.recommended_action;

  if (
    loopAns?.type !== 'noul' ||
    dynAns?.type !== 'noul' ||
    artAns?.type !== 'noul' ||
    actionAns?.type !== 'choice'
  ) {
    throw new GeminiError('La réponse de l’IA était incomplète. Réessayez dans un instant.');
  }

  const shouldLoop = localDecisions?.shouldLoop ?? loopAns.noul >= 0.5;
  const dynamicsOk = localDecisions?.dynamicsOk ?? dynAns.noul >= 0.5;
  const articulationOk = localDecisions?.articulationOk ?? artAns.noul >= 0.5;
  const actionChoice: TeacherNextAction =
    actionAns.choice in ACTION_LABELS
      ? (actionAns.choice as TeacherNextAction)
      : 'slow_loop_with_reference';

  const weakestMeasure = Number(telemetry.aggregate?.weakestMeasure) || 1;
  const weakNotes = (telemetry.noteMetrics as Array<{
    noteId: string;
    measure: number;
    expectedNoteLabel: string;
    measuredCentsError: number;
    status: string;
    issue?: 'non_entendue' | 'mauvaise_note';
    playedNoteLabel?: string;
  }>)
    .filter((n) => n.status !== 'juste')
    .sort(
      (a, b) =>
        Number(b.issue === 'mauvaise_note') - Number(a.issue === 'mauvaise_note') ||
        Math.abs(b.measuredCentsError) - Math.abs(a.measuredCentsError),
    );

  const {teacherFeedback, specificTips} = buildTeacherFeedbackText({
    profile: telemetry.profile,
    weakestMeasure,
    intonationPct: intonation.normalized,
    dynamicsPct: dynamics.normalized,
    articulationPct: articulation.normalized,
    shouldLoop,
    dynamicsOk,
    articulationOk,
    actionChoice,
    weakNotes,
  });

  return {
    evaluatedAt: new Date().toISOString(),
    intonation,
    dynamics,
    articulation,
    stability,
    shouldLoopMeasure: {
      probability: Number(loopAns.noul.toFixed(3)),
      confidence: Number(loopAns.confidence.toFixed(3)),
      decision: shouldLoop,
    },
    dynamicsRespected: {
      probability: Number(dynAns.noul.toFixed(3)),
      confidence: Number(dynAns.confidence.toFixed(3)),
      decision: dynamicsOk,
    },
    articulationRespected: {
      probability: Number(artAns.noul.toFixed(3)),
      confidence: Number(artAns.confidence.toFixed(3)),
      decision: articulationOk,
    },
    recommendedAction: {
      choice: actionChoice,
      confidence: Number(actionAns.confidence.toFixed(3)),
      label: ACTION_LABELS[actionChoice],
    },
    weakestMeasure,
    weakestNoteIds: weakNotes.slice(0, 6).map((n) => n.noteId),
    teacherFeedback,
    specificTips,
  };
}

export interface AnalyzeLessonInput {
  title?: string;
  teacherName?: string;
  durationSec?: number;
  /** Enregistrement du cours : envoyé dans la requête s'il est petit, sinon téléversé. */
  audioBlob?: Blob;
  /** Ancienne forme, déjà encodée (toujours envoyée dans la requête). */
  audioBase64?: string;
  audioMimeType?: string;
  rawNotes?: string;
  markers?: LessonMarker[];
  repertoireSummary?: Array<{id: string; title: string}>;
  nextStageByPillar?: Record<string, string>;
}

/**
 * Au-delà, l'audio passe par l'API Fichiers de Gemini : une requête ne peut pas dépasser
 * 20 Mo, et le base64 grossit le fichier d'un tiers (12 Mo → 16 Mo). À 32 kbit/s, cela
 * laisse environ 50 minutes de cours dans la requête elle-même.
 */
export const INLINE_AUDIO_MAX_BYTES = 12 * 1024 * 1024;
const FILE_READY_TIMEOUT_MS = 2 * 60_000;

async function blobToBase64(blob: Blob): Promise<string> {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let binary = '';
  const CHUNK = 0x8000;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode(...bytes.subarray(i, i + CHUNK));
  }
  return btoa(binary);
}

type AudioPart =
  | {inlineData: {mimeType: string; data: string}}
  | {fileData: {mimeType: string; fileUri: string}};

/** Prépare l'audio pour la transcription ; `cleanup` efface le fichier téléversé, s'il y en a un. */
async function prepareAudioPart(
  clients: GeminiClients,
  blob: Blob | undefined,
  base64: string | undefined,
  mimeType: string,
  sleep: (ms: number) => Promise<void>,
): Promise<{part: AudioPart; cleanup: () => Promise<void>} | null> {
  const none = async () => {};
  if (blob && blob.size > INLINE_AUDIO_MAX_BYTES) {
    const files = clients.ai.files;
    if (!files) throw new GeminiError('Cet enregistrement est trop long pour être envoyé à l’IA.');
    let uploaded = await files.upload({file: blob, config: {mimeType}});
    const name = uploaded.name;
    const cleanup = async () => {
      if (name) await files.delete({name}).catch(() => undefined);
    };
    // Google prépare le fichier avant qu'on puisse s'en servir.
    const deadline = Date.now() + FILE_READY_TIMEOUT_MS;
    while (uploaded.state === 'PROCESSING' && name && Date.now() < deadline) {
      await sleep(2000);
      uploaded = await files.get({name});
    }
    if (uploaded.state === 'FAILED' || uploaded.state === 'PROCESSING' || !uploaded.uri) {
      await cleanup();
      throw new GeminiError(
        'Google n’a pas pu préparer l’enregistrement du cours. Réessayez plus tard, ou écrivez quelques notes du cours.',
      );
    }
    return {part: {fileData: {mimeType: uploaded.mimeType ?? mimeType, fileUri: uploaded.uri}}, cleanup};
  }
  const data = blob ? await blobToBase64(blob) : base64;
  return data ? {part: {inlineData: {mimeType, data}}, cleanup: none} : null;
}

/** Cours enregistré → transcription, compte rendu structuré et points à retravailler classés. */
export async function analyzeLessonWithGemini(
  clients: GeminiClients,
  input: AnalyzeLessonInput,
  sleep: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms)),
): Promise<LessonReport> {
  const {
    title = 'Cours de violon',
    teacherName = 'Professeur',
    durationSec = 0,
    audioBlob,
    audioBase64,
    audioMimeType,
    rawNotes,
    markers = [],
    repertoireSummary = [],
    nextStageByPillar = {},
  } = input ?? {};

  const hasAudio = (audioBlob && audioBlob.size > 0) || (typeof audioBase64 === 'string' && audioBase64.length > 0);
  if (!hasAudio && (!rawNotes || typeof rawNotes !== 'string' || !rawNotes.trim())) {
    throw new GeminiError(
      'Enregistrez le cours ou écrivez quelques notes pour obtenir le compte rendu.',
    );
  }

  let transcript = typeof rawNotes === 'string' ? rawNotes.trim() : '';

  // Step A: Transcribe audio if provided using gemini-3.5-transcribe
  if (hasAudio) {
    const rawMime = audioMimeType ?? audioBlob?.type;
    const cleanMime =
      typeof rawMime === 'string' && rawMime.startsWith('audio/') ? rawMime.split(';')[0] : 'audio/webm';
    const audio = await prepareAudioPart(clients, audioBlob, audioBase64, cleanMime, sleep);
    if (audio) {
      try {
        const transcribeRes = await clients.ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              audio.part,
              {
                text: 'Transcris fidèlement cet enregistrement d’un cours de violon en français. Préserve les termes techniques musicaux (noms de notes, positions, démanché, vibrato, coups d’archet, nuances, mesures).',
              },
            ],
          },
        });
        const audioText = (transcribeRes.text ?? '').trim();
        transcript = transcript ? `${audioText}

Notes complémentaires :
${transcript}` : audioText;
      } finally {
        // L'enregistrement ne reste pas chez Google une fois transcrit.
        await audio.cleanup();
      }
    }
  }

  if (!transcript) {
    throw new GeminiError(
      'Aucune parole n’a été comprise dans l’enregistrement. Vérifiez que le micro capte bien, ou écrivez quelques notes du cours.',
    );
  }

  // Step B: Structured French lesson summary via gemini-4-hydrogen
  const markersText =
    Array.isArray(markers) && markers.length > 0
      ? `\nMarqueurs pris en direct pendant le cours :\n${markers
          .map(
            (m: {timeSec?: number; category?: string; note?: string}) =>
              `- [${Math.floor((m.timeSec ?? 0) / 60)}:${String(Math.floor((m.timeSec ?? 0) % 60)).padStart(2, '0')}] ${m.category ?? 'Note'}${m.note ? ` : ${m.note}` : ''}`,
          )
          .join('\n')}`
      : '';

  const extractionRes = await clients.ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: `Voici la transcription et les notes d'un vrai cours de violon intitulé "${title}" avec ${teacherName}.\n\n${transcript}${markersText}\n\nRédige un compte rendu pédagogique clair en français avec les morceaux travaillés, les points forts et 2 à 6 points précis à retravailler d'ici le prochain cours.`,
    config: {
      systemInstruction:
        'Tu es un assistant pédagogique spécialisé en violon classique. Tu produis des comptes rendus concis, concrets et actionnables en français.',
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: {
            type: Type.STRING,
            description: 'Synthèse claire du cours en 2 à 3 phrases.',
          },
          piecesWorked: {
            type: Type.ARRAY,
            items: {type: Type.STRING},
            description: 'Liste des morceaux, études ou gammes abordés.',
          },
          strengths: {
            type: Type.ARRAY,
            items: {type: Type.STRING},
            description: '2 à 4 points positifs remarqués pendant le cours.',
          },
          workPoints: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                title: {
                  type: Type.STRING,
                  description: 'Titre court et concret du point à retravailler (max 10 mots).',
                },
                detail: {
                  type: Type.STRING,
                  description: 'Consigne technique précise à appliquer pendant la pratique.',
                },
                measureRef: {
                  type: Type.STRING,
                  description: 'Référence de mesure ou passage si mentionné (sinon chaîne vide).',
                },
              },
              required: ['title', 'detail'],
            },
            description: 'Entre 2 et 6 points concrets à retravailler.',
          },
        },
        required: ['summary', 'piecesWorked', 'strengths', 'workPoints'],
      },
    },
  });

  const parsed = JSON.parse((extractionRes.text ?? '{}').trim()) as {
    summary?: string;
    piecesWorked?: string[];
    strengths?: string[];
    workPoints?: Array<{title: string; detail: string; measureRef?: string}>;
  };

  const rawWorkPoints = Array.isArray(parsed.workPoints) ? parsed.workPoints.slice(0, 8) : [];
  const lessonId = `lesson-${Date.now()}`;

  // Step C: Batch-classify & prioritize every work point with Gemini Decision 1 (ai.decisions.create)
  const enrichedWorkPoints: Array<{
    id: string;
    lessonId: string;
    title: string;
    detail: string;
    measureRef?: string;
    targetMeasure?: number;
    targetPieceId?: string;
    pillar: SkillPillar;
    pillarConfidence: number;
    priorityScore: number;
    priorityLabel: string;
    pinnedToDesk: boolean;
    recommendedExerciseId: string;
    status: 'a_travailler';
  }> = [];

  const safeRepertoire: Array<{id: string; title: string}> = Array.isArray(repertoireSummary)
    ? repertoireSummary
        .filter(
          (r): r is {id: string; title: string} =>
            Boolean(r) && typeof r.id === 'string' && typeof r.title === 'string',
        )
        .slice(0, 60)
    : [];
  const safeStageMap: Record<string, string> =
    nextStageByPillar && typeof nextStageByPillar === 'object'
      ? (nextStageByPillar as Record<string, string>)
      : {};

  if (rawWorkPoints.length > 0) {
    const questions: Record<string, any> = {};
    rawWorkPoints.forEach((_wp, idx) => {
      questions[`wp_${idx}_pillar`] = {
        type: 'choice',
        instructions: `Classify work_points[${idx}] into the single most relevant violin practice pillar.`,
        criteria: {
          archet_dynamiques:
            'Bow strokes (detache, legato, staccato, martele, spiccato), bow speed/weight, string crossings, dynamics (p/f/crescendo), tone production.',
          demanche:
            'Position shifts (1st to 3rd, 5th, etc.), glissando guide notes, left-hand thumb/frame movement along the fingerboard.',
          justesse:
            'Pitch accuracy, intonation in cents, half-steps, finger placement, double stops, tuning and ear training.',
          repertoire:
            'General musical phrasing, memorization, tempo continuity, or full-piece interpretation not limited to one isolated technique.',
          vibrato:
            'Left-hand wrist or arm vibrato oscillation, speed, width, continuous vibrato across finger changes.',
        },
      };
      questions[`wp_${idx}_priority`] = {
        type: 'score',
        instructions: `Rate the practice urgency and pedagogical priority of work_points[${idx}] based on the lesson context.`,
        criteria: WORKPOINT_PRIORITY_CRITERIA,
      };
      questions[`wp_${idx}_pin`] = {
        type: 'noul',
        instructions: `Should work_points[${idx}] be pinned as a daily priority task on the student's practice desk for this week?`,
        criteria: {
          true_description: 'Core technical or intonation issue that requires daily repetition.',
          false_description: 'Minor finishing detail or secondary suggestion.',
        },
      };
    });

    const decisionRes = await clients.decisionsAi.decisions.create({
      model: 'gemini-decision-1',
      input: [
        {
          type: 'text',
          text:
            'Violin lesson summary and extracted work points to categorize and prioritize:\n' +
            JSON.stringify({
              lesson_summary: parsed.summary ?? '',
              work_points: rawWorkPoints,
            }),
        },
      ],
      questions,
    });

    const dAnswers = decisionRes.answers;
    if (!dAnswers) {
      throw new GeminiError(
        'L’IA n’a pas réussi à trier les points à retravailler. Réessayez dans un instant.',
      );
    }

    const piecesWorkedStr = (Array.isArray(parsed.piecesWorked) ? parsed.piecesWorked : [])
      .join(' ')
      .toLowerCase();

    rawWorkPoints.forEach((wp, idx) => {
      const pAns = dAnswers[`wp_${idx}_pillar`];
      const sAns = dAnswers[`wp_${idx}_priority`];
      const pinAns = dAnswers[`wp_${idx}_pin`];

      const pillar: SkillPillar =
        pAns?.type === 'choice' && (SKILL_PILLARS as string[]).includes(pAns.choice)
          ? (pAns.choice as SkillPillar)
          : 'justesse';
      const pillarConfidence = pAns?.type === 'choice' ? Number(pAns.confidence.toFixed(3)) : 0;
      const rubric = extractScoreRubric(sAns, WORKPOINT_PRIORITY_CRITERIA.length);
      const pinned = pinAns?.type === 'noul' ? pinAns.noul >= 0.5 : rubric.normalized >= 60;

      const haystack = `${wp.title} ${wp.detail} ${piecesWorkedStr}`.toLowerCase();
      const matchedRep = safeRepertoire.find(
        (r) => r.title.trim().length >= 5 && haystack.includes(r.title.toLowerCase().trim()),
      );
      const targetMeasure = parseWorkPointMeasure(wp.measureRef);

      enrichedWorkPoints.push({
        id: `wp-${Date.now()}-${idx}`,
        lessonId,
        title: wp.title,
        detail: wp.detail,
        measureRef: wp.measureRef || undefined,
        targetMeasure,
        targetPieceId: matchedRep?.id,
        pillar,
        pillarConfidence,
        priorityScore: rubric.normalized,
        priorityLabel:
          rubric.normalized >= 75
            ? 'Priorité immédiate'
            : rubric.normalized >= 50
              ? 'Priorité élevée'
              : 'Consolidation',
        pinnedToDesk: pinned,
        recommendedExerciseId: getExerciseIdForPillar(pillar, safeStageMap),
        status: 'a_travailler',
      });
    });
  }

  return {
    id: lessonId,
    title,
    teacherName,
    dateIso: new Date().toISOString(),
    durationSec: Number(durationSec) || 0,
    transcript,
    summary: parsed.summary ?? 'Compte rendu généré à partir du cours.',
    piecesWorked: Array.isArray(parsed.piecesWorked) ? parsed.piecesWorked : [],
    strengths: Array.isArray(parsed.strengths) ? parsed.strengths : [],
    markers: Array.isArray(markers) ? markers : [],
    workPoints: enrichedWorkPoints.sort((a, b) => b.priorityScore - a.priorityScore),
  };
}
