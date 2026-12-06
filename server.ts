import 'dotenv/config';
import express from 'express';
import http from 'http';
import path from 'path';
import {fileURLToPath} from 'url';
import {GoogleGenAI, Type} from '@google/genai';
import {WebSocketServer, WebSocket} from 'ws';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function createAiClients() {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    return null;
  }
  const commonHeaders = {
    'User-Agent': 'aistudio-build',
  };
  const ai = new GoogleGenAI({
    apiKey,
    httpOptions: {headers: commonHeaders},
  });
  // Decisions API requires apiVersion: "v1beta"
  const decisionsAi = new GoogleGenAI({
    apiKey,
    apiVersion: 'v1beta',
    httpOptions: {headers: commonHeaders},
  });
  return {ai, decisionsAi};
}

const ACTION_LABELS: Record<string, string> = {
  slow_loop_with_reference: 'Répéter la mesure fragile au ralenti avec écoute de référence',
  drone_intonation_drill: 'Caler la justesse sur un bourdon de corde à vide',
  dynamics_bow_weight_focus: 'Travailler le contraste de nuances (poids et vitesse d’archet)',
  articulation_attack_drill: 'Préciser l’attaque et le coup d’archet demandé',
  advance_to_next: 'Passage validé : prêt pour la suite du parcours',
};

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
  weakNotes: Array<{expectedNoteLabel: string; measuredCentsError: number; measure: number}>;
}): {teacherFeedback: string; specificTips: string[]} {
  const tips: string[] = [];
  for (const n of params.weakNotes.slice(0, 3)) {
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
    teacherFeedback = `${tonePrefix} ${ACTION_LABELS[params.actionChoice] ?? ''}.`;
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
    default:
      return 'rep-menuet-sol';
  }
}

export function parseMeasureNumberServer(measureRef?: string): number | undefined {
  if (!measureRef) return undefined;
  const m = measureRef.match(/\d+/);
  if (!m) return undefined;
  const num = Number(m[0]);
  return Number.isFinite(num) && num >= 1 && num <= 200 ? num : undefined;
}

// Lightweight sliding-window rate limiter for AI endpoints
const apiRateHits = new Map<string, number[]>();
export function checkApiRateLimit(ip: string, maxReq = 45, windowMs = 10 * 60 * 1000): boolean {
  const now = Date.now();
  const hits = (apiRateHits.get(ip) ?? []).filter((t) => now - t < windowMs);
  if (hits.length >= maxReq) {
    apiRateHits.set(ip, hits);
    return false;
  }
  hits.push(now);
  apiRateHits.set(ip, hits);
  return true;
}

export interface StartServerOptions {
  port?: number;
  host?: string;
  /** Sert le frontend (Vite en dev, dist/ en prod). Désactivé dans les tests. */
  serveFrontend?: boolean;
}

export async function startServer(options: StartServerOptions = {}): Promise<http.Server> {
  const {port = PORT, host = '0.0.0.0', serveFrontend = true} = options;
  const app = express();
  app.use(express.json({limit: '35mb'}));

  app.get('/api/health', (_req, res) => {
    res.json({status: 'ok', hasApiKey: Boolean(process.env.GEMINI_API_KEY)});
  });

  // 1. Calibrated Violin Phrase Evaluation via Gemini Decision 1 (ai.decisions.create)
  app.post('/api/evaluate-phrase', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkApiRateLimit(clientIp)) {
      return res.status(429).json({
        error: 'Trop de requêtes d’évaluation en peu de temps. Patientez quelques instants.',
      });
    }

    const clients = createAiClients();
    if (!clients) {
      return res.status(500).json({
        error:
          'Clé GEMINI_API_KEY absente côté serveur. Configurez-la dans Settings > Secrets pour activer l’évaluation pédagogique.',
      });
    }

    const telemetry = req.body;
    if (
      !telemetry ||
      !Array.isArray(telemetry.noteMetrics) ||
      telemetry.noteMetrics.length === 0 ||
      telemetry.noteMetrics.length > 200
    ) {
      return res.status(400).json({error: 'Données de phrase musicales manquantes ou invalides.'});
    }

    try {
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
              'Violin performance telemetry recorded locally on device (Web Audio DSP YIN pitch in cents, RMS relative dB vs mf=0dB, onset attack slope 0..1, inter-note silence ratio 0..1):\n' +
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
        return res.status(502).json({
          error: 'Le moteur d’évaluation Gemini Decision 1 n’a retourné aucune réponse.',
          details: decisionRes.prompt_feedback ?? null,
        });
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
        return res.status(502).json({
          error: 'Structure de décision incomplète retournée par Gemini Decision 1.',
        });
      }

      const shouldLoop = loopAns.noul >= 0.5;
      const dynamicsOk = dynAns.noul >= 0.5;
      const articulationOk = artAns.noul >= 0.5;
      const actionChoice = actionAns.choice;

      const weakestMeasure = Number(telemetry.aggregate?.weakestMeasure) || 1;
      const weakNotes = (telemetry.noteMetrics as Array<{
        noteId: string;
        measure: number;
        expectedNoteLabel: string;
        measuredCentsError: number;
        status: string;
      }>)
        .filter((n) => n.status !== 'juste')
        .sort((a, b) => Math.abs(b.measuredCentsError) - Math.abs(a.measuredCentsError));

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

      return res.json({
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
          label: ACTION_LABELS[actionChoice] ?? actionChoice,
        },
        weakestMeasure,
        weakestNoteIds: weakNotes.slice(0, 6).map((n) => n.noteId),
        teacherFeedback,
        specificTips,
      });
    } catch (err) {
      console.error('Error in /api/evaluate-phrase:', err);
      const message =
        err instanceof Error ? err.message : 'Erreur inattendue lors de l’évaluation IA.';
      return res.status(502).json({
        error: `Échec de l’évaluation Gemini Decision 1 : ${message}`,
      });
    }
  });

  // 2. Real Violin Lesson Recording -> Transcription + French Structured Summary + Gemini Decision 1 WorkPoint Routing
  app.post('/api/analyze-lesson', async (req, res) => {
    const clientIp = req.ip || 'local';
    if (!checkApiRateLimit(clientIp, 20)) {
      return res.status(429).json({
        error: 'Trop d’analyses de cours en peu de temps. Patientez quelques minutes.',
      });
    }

    const clients = createAiClients();
    if (!clients) {
      return res.status(500).json({
        error:
          'Clé GEMINI_API_KEY absente côté serveur. Configurez-la dans Settings > Secrets pour générer un compte rendu de cours.',
      });
    }

    const {
      title = 'Cours de violon',
      teacherName = 'Professeur',
      durationSec = 0,
      audioBase64,
      audioMimeType,
      rawNotes,
      markers = [],
      repertoireSummary = [],
      nextStageByPillar = {},
    } = req.body ?? {};

    if (!audioBase64 && (!rawNotes || typeof rawNotes !== 'string' || !rawNotes.trim())) {
      return res.status(400).json({
        error: 'Fournissez un enregistrement audio ou des notes de cours pour générer le compte rendu.',
      });
    }

    try {
      let transcript = typeof rawNotes === 'string' ? rawNotes.trim() : '';

      // Step A: Transcribe audio if provided using gemini-3.5-transcribe
      if (audioBase64 && typeof audioBase64 === 'string') {
        const cleanMime =
          typeof audioMimeType === 'string' && audioMimeType.startsWith('audio/')
            ? audioMimeType.split(';')[0]
            : 'audio/webm';
        const transcribeRes = await clients.ai.models.generateContent({
          model: 'gemini-3.5-transcribe',
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: cleanMime,
                  data: audioBase64,
                },
              },
              {
                text: 'Transcris fidèlement cet enregistrement d’un cours de violon en français. Préserve les termes techniques musicaux (noms de notes, positions, démanché, vibrato, coups d’archet, nuances, mesures).',
              },
            ],
          },
        });
        const audioText = (transcribeRes.text ?? '').trim();
        transcript = transcript ? `${audioText}\n\nNotes complémentaires :\n${transcript}` : audioText;
      }

      if (!transcript) {
        return res.status(422).json({
          error:
            'Impossible d’extraire du texte audible de l’enregistrement. Vérifiez le micro ou ajoutez quelques notes de cours.',
        });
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
        pillar: string;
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
          return res.status(502).json({
            error: 'Gemini Decision 1 n’a pas pu classer les points à retravailler du cours.',
          });
        }

        const piecesWorkedStr = (Array.isArray(parsed.piecesWorked) ? parsed.piecesWorked : [])
          .join(' ')
          .toLowerCase();

        rawWorkPoints.forEach((wp, idx) => {
          const pAns = dAnswers[`wp_${idx}_pillar`];
          const sAns = dAnswers[`wp_${idx}_priority`];
          const pinAns = dAnswers[`wp_${idx}_pin`];

          const pillar = pAns?.type === 'choice' ? pAns.choice : 'justesse';
          const pillarConfidence = pAns?.type === 'choice' ? Number(pAns.confidence.toFixed(3)) : 0;
          const rubric = extractScoreRubric(sAns, WORKPOINT_PRIORITY_CRITERIA.length);
          const pinned = pinAns?.type === 'noul' ? pinAns.noul >= 0.5 : rubric.normalized >= 60;

          const haystack = `${wp.title} ${wp.detail} ${piecesWorkedStr}`.toLowerCase();
          const matchedRep = safeRepertoire.find(
            (r) => r.title.trim().length >= 5 && haystack.includes(r.title.toLowerCase().trim()),
          );
          const targetMeasure = parseMeasureNumberServer(wp.measureRef);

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

      return res.json({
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
      });
    } catch (err) {
      console.error('Error in /api/analyze-lesson:', err);
      const message =
        err instanceof Error ? err.message : 'Erreur inattendue lors de l’analyse du cours.';
      return res.status(502).json({
        error: `Impossible de finaliser le compte rendu de cours : ${message}`,
      });
    }
  });

  const httpServer = http.createServer(app);

  if (!serveFrontend) {
    // API et WebSocket uniquement
  } else if (process.env.NODE_ENV !== 'production') {
    const {createServer: createViteServer} = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        ws: {
          server: httpServer,
          path: '/__vite_ws',
        },
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  // Real-time WebSocket Pupitre Sync (Phone Host <-> iPad/Android Tablet Stand)
  interface PupitreClientMeta {
    id: string;
    role: 'host' | 'tablet';
    deviceLabel: string;
  }

  interface PupitreRoom {
    code: string;
    state: Record<string, unknown> | null;
    clients: Map<WebSocket, PupitreClientMeta>;
    lastActivityAt: number;
  }

  const pupitreRooms = new Map<string, PupitreRoom>();

  function generateRoomCode(): string {
    for (let attempt = 0; attempt < 30; attempt++) {
      const code = String(Math.floor(100000 + Math.random() * 900000));
      if (!pupitreRooms.has(code)) return code;
    }
    return String(Date.now()).slice(-6);
  }

  function getPresenceCounts(room: PupitreRoom) {
    let hostCount = 0;
    let tabletCount = 0;
    room.clients.forEach((meta) => {
      if (meta.role === 'host') hostCount++;
      else tabletCount++;
    });
    return {hostCount, tabletCount};
  }

  function sendJson(ws: WebSocket, type: string, payload: unknown) {
    if (ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify({type, payload}));
    }
  }

  function broadcastPresence(room: PupitreRoom) {
    const counts = getPresenceCounts(room);
    room.clients.forEach((_meta, clientWs) => {
      sendJson(clientWs, 'presence:update', {code: room.code, ...counts});
    });
  }

  const wss = new WebSocketServer({noServer: true});

  httpServer.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '').split('?')[0];
    if (pathname === '/ws/pupitre') {
      wss.handleUpgrade(req, socket, head, (ws) => {
        wss.emit('connection', ws, req);
      });
    }
  });

  wss.on('connection', (ws) => {
    let activeRoom: PupitreRoom | null = null;
    const clientId = `c-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;

    const detachFromCurrentRoom = () => {
      if (!activeRoom) return;
      activeRoom.clients.delete(ws);
      activeRoom.lastActivityAt = Date.now();
      broadcastPresence(activeRoom);
      activeRoom = null;
    };

    ws.on('message', (raw) => {
      try {
        const parsed = JSON.parse(String(raw)) as {
          type?: string;
          payload?: Record<string, unknown>;
        };
        const msgType = parsed?.type;
        const payload = parsed?.payload ?? {};

        if (msgType === 'ping') {
          sendJson(ws, 'pong', {ts: Date.now()});
          return;
        }

        if (msgType === 'room:create') {
          detachFromCurrentRoom();
          const preferred =
            typeof payload.preferredCode === 'string' && /^\d{6}$/.test(payload.preferredCode)
              ? payload.preferredCode
              : null;
          let room: PupitreRoom | undefined = preferred ? pupitreRooms.get(preferred) : undefined;
          if (!room) {
            const code = preferred ?? generateRoomCode();
            room = {
              code,
              state:
                payload.state && typeof payload.state === 'object'
                  ? (payload.state as Record<string, unknown>)
                  : null,
              clients: new Map(),
              lastActivityAt: Date.now(),
            };
            pupitreRooms.set(code, room);
          } else if (payload.state && typeof payload.state === 'object') {
            room.state = payload.state as Record<string, unknown>;
            room.lastActivityAt = Date.now();
          }

          const deviceLabel =
            typeof payload.deviceLabel === 'string' ? payload.deviceLabel.slice(0, 60) : 'Téléphone';
          room.clients.set(ws, {id: clientId, role: 'host', deviceLabel});
          activeRoom = room;

          const counts = getPresenceCounts(room);
          sendJson(ws, 'room:created', {code: room.code, ...counts});
          broadcastPresence(room);

          // Push latest host state to any already-waiting tablets
          if (room.state) {
            room.clients.forEach((meta, peerWs) => {
              if (peerWs !== ws && meta.role === 'tablet') {
                sendJson(peerWs, 'state:sync', {state: room.state});
              }
            });
          }
          return;
        }

        if (msgType === 'room:join') {
          detachFromCurrentRoom();
          const code = typeof payload.code === 'string' ? payload.code.replace(/\D/g, '') : '';
          const role = payload.role === 'host' ? 'host' : 'tablet';
          const deviceLabel =
            typeof payload.deviceLabel === 'string'
              ? payload.deviceLabel.slice(0, 60)
              : role === 'tablet'
                ? 'Tablette Pupitre'
                : 'Téléphone';

          const room = pupitreRooms.get(code);
          if (!room) {
            sendJson(ws, 'room:error', {
              message:
                'Code pupitre introuvable ou expiré. Activez « Partager vers tablette » sur votre téléphone pour obtenir un code actif.',
            });
            return;
          }

          room.clients.set(ws, {id: clientId, role, deviceLabel});
          room.lastActivityAt = Date.now();
          activeRoom = room;

          const counts = getPresenceCounts(room);
          sendJson(ws, 'room:joined', {
            code: room.code,
            role,
            state: room.state,
            ...counts,
          });
          broadcastPresence(room);
          return;
        }

        if (msgType === 'state:update') {
          if (!activeRoom) return;
          const meta = activeRoom.clients.get(ws);
          if (!meta || meta.role !== 'host') return;
          if (!payload.state || typeof payload.state !== 'object') return;

          activeRoom.state = payload.state as Record<string, unknown>;
          activeRoom.lastActivityAt = Date.now();

          activeRoom.clients.forEach((_peerMeta, peerWs) => {
            if (peerWs !== ws) {
              sendJson(peerWs, 'state:sync', {state: activeRoom!.state});
            }
          });
          return;
        }

        if (msgType === 'remote:command') {
          if (!activeRoom) return;
          const sender = activeRoom.clients.get(ws);
          if (!sender) return;
          const command = typeof payload.command === 'string' ? payload.command.slice(0, 40) : '';
          if (!command) return;

          activeRoom.lastActivityAt = Date.now();
          activeRoom.clients.forEach((peerMeta, peerWs) => {
            if (peerWs !== ws && peerMeta.role === 'host') {
              sendJson(peerWs, 'remote:command', {
                command,
                value: payload.value ?? null,
                fromDevice: sender.deviceLabel,
              });
            }
          });
        }
      } catch {
        // Ignore malformed client frames
      }
    });

    ws.on('close', detachFromCurrentRoom);
    ws.on('error', detachFromCurrentRoom);
  });

  // Clean up idle rooms older than 2 hours
  const cleanupTimer = setInterval(() => {
    const now = Date.now();
    pupitreRooms.forEach((room, code) => {
      const idleMs = now - room.lastActivityAt;
      if ((room.clients.size === 0 && idleMs > 15 * 60 * 1000) || idleMs > 2 * 60 * 60 * 1000) {
        pupitreRooms.delete(code);
      }
    });
  }, 5 * 60 * 1000);
  cleanupTimer.unref();

  httpServer.on('close', () => clearInterval(cleanupTimer));

  await new Promise<void>((resolve) => {
    httpServer.listen(port, host, () => {
      if (serveFrontend) {
        console.log(`L'Archet server listening on http://${host}:${port} (WS /ws/pupitre ready)`);
      }
      resolve();
    });
  });
  return httpServer;
}

// Démarre le serveur uniquement quand ce fichier est le point d'entrée (pas lors d'un import en test)
const isEntryPoint =
  Boolean(process.argv[1]) && path.resolve(process.argv[1]) === path.resolve(__filename);
if (isEntryPoint) {
  startServer();
}
