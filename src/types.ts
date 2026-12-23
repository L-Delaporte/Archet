export type SkillPillar =
  | 'justesse'
  | 'demanche'
  | 'vibrato'
  | 'archet_dynamiques'
  | 'gammes'
  | 'main_gauche'
  | 'repertoire';

export type SkillLevel = 'debutant' | 'intermediaire' | 'avance';

export type DynamicMarking = 'p' | 'mf' | 'f' | 'cresc' | 'decresc';

export type ArticulationType =
  | 'detache'
  | 'legato'
  | 'staccato'
  | 'martele'
  | 'spiccato';

export type PedagogicalProfileId = 'debutant' | 'bienveillant' | 'conservatoire';

export interface PedagogicalProfileConfig {
  id: PedagogicalProfileId;
  label: string;
  shortLabel: string;
  description: string;
  centsTolerance: number;
  autoDrone: boolean;
  defaultPureListening: boolean;
  loopTempoRatio: number;
  requiredConsecutivePasses: number;
  strictnessNote: string;
  /** Pour qui est fait ce niveau, en une phrase. */
  tagline: string;
  /** Justesse minimale (0–100) pour valider une phrase. */
  passIntonationPct: number;
  /** Coups d’archet minimum (0–100) pour valider, ou null si non exigé. */
  minArticulationPct: number | null;
  /** Nuances minimum (0–100) pour valider, ou null si non exigé. */
  minDynamicsPct: number | null;
  /** Ce que le niveau change concrètement, en langage simple. */
  rules: string[];
}

export type IntonationMode = 'equal' | 'expressive';

export type PracticePlayMode = 'metronome' | 'wait' | 'flexible';

/** Note jouée en même temps que la note principale (double corde, accord). */
export interface ChordNote {
  midi: number;
  accidental?: 'sharp' | 'flat';
  finger?: string;
}

export interface ScoreNote {
  id: string;
  midi: number; // e.g., 69 = A4, 55 = G3 (0 when isRest is true)
  durationBeats: number; // 0.5 = croche, 1 = noire, 1.5 = noire pointée, 2 = blanche, 4 = ronde
  measure: number; // 1-based measure index
  beatInMeasure: number; // 1-based beat position
  dynamic: DynamicMarking;
  articulation: ArticulationType;
  /** Orthographe écrite, quand la partition la donne (La# ou Si♭ : même son, autre note). */
  accidental?: 'sharp' | 'flat';
  /** Doubles cordes et accords : les autres notes, plus graves que `midi`, de haut en bas (voir chords.ts). */
  chord?: ChordNote[];
  isRest?: boolean;
  dotted?: boolean;
  bowing?: 'down' | 'up'; // ⊓ tiré / ∨ poussé
  finger?: string; // e.g. "0", "1", "2", "3", "4"
  position?: string; // e.g. "1ère", "3ème"
  shiftCue?: boolean; // démanché indicator
  vibratoTarget?: boolean;
  slurStart?: boolean;
  slurEnd?: boolean;
}

export interface ScorePiece {
  id: string;
  title: string;
  composer: string;
  pillar: SkillPillar;
  level: SkillLevel;
  stage?: number; // 1..6 progressive tier within a technical pillar
  stageLabel?: string; // e.g. "Découverte", "Fondations", "Consolidation", "Intermédiaire", "Perfectionnement", "Avancé"
  techniqueFocus?: string; // Short specific technical skill worked
  keyCheckpoints?: string[]; // 2-3 concise physical/musical checkpoints for the violinist
  keySignature: string; // e.g. "Sol majeur", "Ré majeur", "La mineur", "Do majeur"
  sharpsOrFlats: number; // +1 = 1 sharp (F#), +2 = 2 sharps (F#, C#), -1 = 1 flat (Bb)
  timeSignature: [number, number]; // e.g. [4, 4] or [3, 4]
  targetBpm: number;
  droneMidi?: number; // Open string reference midi (55 G3, 62 D4, 69 A4, 76 E5)
  pedagogicalGoal: string;
  source: 'technique' | 'repertoire' | 'pdf-local' | 'photo-local' | 'musicxml';
  sourcePreviewDataUrl?: string;
  hasStoredPreview?: boolean;
  notes: ScoreNote[];
  createdAt?: string;
  /** Parcours technique : niveau 0 (Premiers pas) à 7 (Perfectionnement). */
  pathLevel?: number;
  /** Ordre dans le niveau. */
  pathOrder?: number;
  /** Explication pas à pas, avant de jouer. */
  steps?: string[];
  /** Ce que l'exercice travaille et qui doit être réussi pour le valider, en plus de la justesse. */
  checks?: ExerciseCheck[];
  /**
   * Exercice qui ne s'entend pas au micro (tenue, doubles cordes…) : l'élève coche ces points
   * lui-même pour le valider. L'exercice n'a alors pas de notes à jouer dans le Studio.
   */
  selfCheck?: string[];
  /** Doubles cordes que le micro peut écouter (aide à l'oreille ; la validation reste à cocher). */
  doubleStops?: DoubleStopTarget[];
}

/** Une double corde attendue : deux notes MIDI et celle qu'on ajuste pour rendre l'intervalle pur. */
export interface DoubleStopTarget {
  low: number;
  high: number;
  /** La note qu'on déplace (doigt) ou qu'on accorde (corde à vide, si `finger` est absent). */
  adjust: 'low' | 'high';
  /** Doigt posé sur la note à ajuster ; absent = corde à vide (on l'accorde). */
  finger?: string;
  /** Doigt posé sur l'autre note, celle qui sert de repère ; absent = corde à vide. */
  otherFinger?: string;
}

/** Critère propre à un exercice technique, en plus de la justesse. */
export type ExerciseCheck = 'vibrato' | 'articulation' | 'dynamics';

export interface NotePerformanceMetric {
  noteId: string;
  measure: number;
  expectedMidi: number;
  expectedNoteLabel: string;
  measuredCentsError: number; // negative = too flat, positive = too sharp
  pitchStabilityCents: number;
  vibratoRateHz: number;
  vibratoWidthCents: number;
  expectedDynamic: DynamicMarking;
  measuredRelativeDb: number; // relative to calibrated mf (0 dB)
  expectedArticulation: ArticulationType;
  attackSlopeScore: number; // 0..1 (higher = sharper martelé/staccato attack)
  interNoteSilenceRatio: number; // 0..1 (higher = detached/staccato, near 0 = legato)
  spectralFluxScore?: number; // 0..1 high-frequency transient crispness
  spectralCentroidHz?: number; // average brightness in Hz
  detectedSamples: number;
  status: 'juste' | 'ajuster' | 'faux';
  /**
   * Problème qui n'est pas une question de justesse : la note n'a pas été entendue, ou
   * c'est une autre note qui a été jouée (altération oubliée…). Les cents de ces notes
   * n'ont pas de sens et sont exclus des moyennes de justesse.
   */
  issue?: 'non_entendue' | 'mauvaise_note';
  /** Note réellement entendue, quand ce n'était pas la bonne. */
  playedNoteLabel?: string;
  /** Note écrite sur une corde à vide (doigté 0) : sa justesse dépend de l'accord, pas d'un doigt. */
  openString?: boolean;
}

export interface PhraseTelemetry {
  pieceId: string;
  pieceTitle: string;
  pillar: SkillPillar;
  level: SkillLevel;
  profile: PedagogicalProfileId;
  referenceA4Hz: number;
  intonationMode?: IntonationMode;
  playMode?: PracticePlayMode;
  targetBpm: number;
  playedBpm: number;
  isLoopAttempt: boolean;
  loopMeasure?: number;
  /** Dernière mesure de la boucle, quand elle en couvre plusieurs. */
  loopEndMeasure?: number;
  noteMetrics: NotePerformanceMetric[];
  aggregate: {
    meanAbsCents: number;
    maxAbsCents: number;
    inTuneRatio: number;
    dynamicContrastDb: number;
    dynamicMatchRatio: number;
    articulationMatchRatio: number;
    vibratoPresentRatio: number;
    weakestMeasure: number;
    weakestMeasureAvgCents: number;
    /** Notes jouées mais non entendues par le micro. */
    missedNotes?: number;
    /** Notes jouées à la place d'une autre (plus d'un quart de ton d'écart). */
    wrongNotes?: number;
    /** La partition indique des nuances (p, f, cresc.) : sinon elles ne sont pas évaluées. */
    dynamicsWritten?: boolean;
    /** La partition indique des coups d'archet autres que le détaché. */
    articulationWritten?: boolean;
  };
}

export interface DecisionRubricScore {
  score: number; // raw expected index
  normalized: number; // 0..100
  confidence: number; // 0..1
  topLevelLabel: string;
}

export type TeacherNextAction =
  | 'slow_loop_with_reference'
  | 'drone_intonation_drill'
  | 'dynamics_bow_weight_focus'
  | 'articulation_attack_drill'
  | 'advance_to_next';

export interface TeacherEvaluation {
  evaluatedAt: string;
  isOfflineLocal?: boolean;
  intonation: DecisionRubricScore;
  dynamics: DecisionRubricScore;
  articulation: DecisionRubricScore;
  stability: DecisionRubricScore;
  shouldLoopMeasure: {
    probability: number;
    confidence: number;
    decision: boolean;
  };
  dynamicsRespected: {
    probability: number;
    confidence: number;
    decision: boolean;
  };
  articulationRespected: {
    probability: number;
    confidence: number;
    decision: boolean;
  };
  recommendedAction: {
    choice: TeacherNextAction;
    confidence: number;
    label: string;
  };
  weakestMeasure: number;
  weakestNoteIds: string[];
  teacherFeedback: string;
  specificTips: string[];
}

export interface WeakNoteEntry {
  noteLabel: string;
  midi: number;
  centsError: number;
}

export interface PracticeSessionRecord {
  id: string;
  pieceId: string;
  pieceTitle: string;
  pillar: SkillPillar;
  dateIso: string;
  referenceA4Hz: number;
  intonationPct: number;
  dynamicsPct: number;
  articulationPct: number;
  passed: boolean;
  durationSec?: number;
  weakNotes?: WeakNoteEntry[];
}

export interface LessonMarker {
  id: string;
  timeSec: number;
  category: 'Justesse' | 'Archet' | 'Doigté' | 'Nuance' | 'Note';
  note?: string;
}

export interface WorkPoint {
  id: string;
  lessonId: string;
  title: string;
  detail: string;
  measureRef?: string;
  targetMeasure?: number;
  targetPieceId?: string;
  pillar: SkillPillar;
  pillarConfidence: number;
  priorityScore: number; // 0..100 from gemini-decision-1
  priorityLabel: string;
  pinnedToDesk: boolean;
  recommendedExerciseId?: string;
  status: 'a_travailler' | 'en_cours' | 'maitrise';
  /** Date ISO à laquelle le point a été marqué comme maîtrisé. */
  validatedIso?: string;
}

export interface LessonReport {
  id: string;
  title: string;
  teacherName: string;
  dateIso: string;
  durationSec: number;
  transcript: string;
  summary: string;
  piecesWorked: string[];
  strengths: string[];
  markers: LessonMarker[];
  workPoints: WorkPoint[];
  hasLocalAudio?: boolean;
}

/** 'local_only' : données sur l'appareil seulement ; 'google_drive' : copie synchronisée sur Drive. */
export type CloudProviderId = 'local_only' | 'google_drive';

export interface AppSettings {
  referenceA4Hz: number; // Free integer 390..466 (presets 415, 432, 440, 442)
  profile: PedagogicalProfileId;
  intonationMode?: IntonationMode; // 'equal' (12-TET) or 'expressive' (Pythagorean violin)
  defaultPlayMode?: PracticePlayMode; // 'metronome' | 'wait' | 'flexible'
  calibratedMfDb: number; // Reference RMS in dBFS for mf
  /** Date du réglage du niveau sonore (absent : valeur par défaut, jamais réglée). */
  mfCalibratedIso?: string;
  pureListeningMode: boolean; // Hide live needle during phrase to train the ear
  metronomeEnabled: boolean;
  /** Accompagnement de piano (accords déduits de la mélodie) avec le modèle et les prises. */
  accompanimentEnabled?: boolean;
  droneEnabled: boolean;
  cloudProvider: CloudProviderId;
  cloudSyncEndpoint?: string;
  lastExportIso?: string;
  /** Niveau du parcours technique où l'élève a choisi de commencer (0 par défaut). */
  pathStartLevel?: number;
  /** Demander à l'élève, avant le bilan, quelle mesure lui a semblé la moins juste (oui par défaut). */
  askSelfAssessment?: boolean;
  /** Durée choisie pour la séance du jour (20 min par défaut). */
  sessionLength?: 'courte' | 'normale' | 'longue';
}
