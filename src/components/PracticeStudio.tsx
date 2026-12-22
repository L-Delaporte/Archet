import React, {Suspense, useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Ear,
  Eye,
  Gauge,
  Headphones,
  Mic,
  Play,
  RefreshCw,
  Repeat,
  Square,
  Tablet,
  Volume2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {PEDAGOGICAL_PROFILES, PILLAR_META} from '../data/curriculum';
import {baseExerciseId} from '../services/scaleVariations';
import {STEP_LABELS, type SessionStep} from '../services/dailySession';
import {PATH_LEVELS, TECHNICAL_EXERCISES} from '../data/techniquePath';
import {checkExerciseRequirements, tempoToValidate} from '../services/techniqueProgress';
import {GlossaryText} from './GlossaryText';
import {useWakeLock} from '../hooks/useWakeLock';
import {setAppBusy} from '../services/appUpdate';
import {
  bridgeRange,
  measureList,
  normalizeLoopRange,
  notesInRange,
  rangeLabel,
  rangeObjectLabel,
  type LoopRange,
} from '../services/loopRange';
import {
  computeTargetCentsError,
  isMinorKey,
  type LiveAudioFrame,
  midiToFreq,
  midiToFrenchLabel,
  PhraseTakeRecorder,
  ViolinAudioMonitor,
  violinSynth,
} from '../services/audioEngine';
import {evaluatePhraseLocallyOffline, checkPhraseAgainstProfile} from '../services/offlineEvaluator';
import {buildPhraseTelemetry, computeNoteMetrics, FORTE_MIN_DB, measuredBpm, PIANO_MAX_DB} from '../services/phraseMetrics';
import {choosePhrasePriorities} from '../services/phrasePriorities';
import {isChord, isJudged, samePitches, slurredFromPrevious, soundsLikeChord, voicesOf} from '../services/chords';
import {assignFramesToNotes, estimateTakeOffset, noteWindows, updateLearnedOffset, type NoteWindow} from '../services/phraseAlignment';
import {loadTakeOffsetMs, saveTakeOffsetMs} from '../services/storage';
import {nextTempoStep} from '../services/tempoLadder';
import {harmonizeRange} from '../services/accompaniment';
import {describeLiveCents, describeLiveVolume, livePitchForNote} from '../services/liveDescriptions';
import {
  breakStore,
  practiceMinutes,
  recordPractice,
  shouldSuggestBreak,
  snoozeBreak,
  takeBreak,
} from '../services/practiceBreak';
import {describeMicError} from '../services/micErrors';
import {getActiveGeminiApiKey} from '../services/geminiKey';
import {describeAiFailure, loadGemini, withTimeout} from '../services/geminiLazy';
import {
  type PupitreLiveState,
  type PupitreRemoteCommand,
  type PupitreStatus,
  PupitreSyncClient,
} from '../services/pupitreSync';
import {lazyWithReload} from '../services/lazyWithReload';

// Lecteur de QR code : chargé seulement quand on relie une tablette.
const QrScanner = lazyWithReload(() => import('./QrScanner').then((m) => ({default: m.QrScanner})));
import type {
  AppSettings,
  NotePerformanceMetric,
  PhraseTelemetry,
  PracticePlayMode,
  PracticeSessionRecord,
  ScoreNote,
  ScorePiece,
  TeacherEvaluation,
  WeakNoteEntry,
} from '../types';
import {EngravedScore} from './EngravedScore';
import {clicksDuring, metronomePulse, writtenWithFlat} from '../services/notation';

interface PracticeStudioProps {
  piece: ScorePiece;
  settings: AppSettings;
  initialLoopMeasure?: number | null;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
  onRecordSession: (record: PracticeSessionRecord) => void;
  onSelectPiece?: (piece: ScorePiece) => void;
  onBack: () => void;
  /** Libellé du bouton de retour (« Retour au parcours », « Retour au répertoire »…). */
  backLabel?: string;
  /** Étape suivante de la séance du jour, quand ce morceau en fait partie. */
  sessionNext?: SessionStep | null;
  /** Vrai quand ce morceau était la dernière étape de la séance. */
  sessionFinished?: boolean;
  onOpenSessionStep?: (step: SessionStep) => void;
}

type StudioPhase = 'idle' | 'countdown' | 'listening' | 'evaluating' | 'results';

export const PracticeStudio: React.FC<PracticeStudioProps> = ({
  piece,
  settings,
  initialLoopMeasure = null,
  onUpdateSettings,
  onRecordSession,
  onSelectPiece,
  onBack,
  backLabel = 'Retour',
  sessionNext = null,
  sessionFinished = false,
  onOpenSessionStep,
}) => {
  const profile = PEDAGOGICAL_PROFILES[settings.profile];
  const intonationMode = settings.intonationMode ?? 'equal';
  const pieceIsMinor = isMinorKey(piece.keySignature);

  const [bpm, setBpm] = useState(piece.targetBpm);
  const [playMode, setPlayMode] = useState<PracticePlayMode>(
    settings.defaultPlayMode ?? 'metronome',
  );
  const [phase, setPhase] = useState<StudioPhase>('idle');
  const [countdownBeat, setCountdownBeat] = useState(0);
  const [activeNoteIndex, setActiveNoteIndex] = useState(-1);
  const [isPlayingRef, setIsPlayingRef] = useState(false);
  const [droneActive, setDroneActive] = useState(profile.autoDrone);
  // Fragment travaillé (une mesure, ou la mesure et ses voisines) ; null = toute la phrase.
  const [loopRange, setLoopRange] = useState<LoopRange | null>(() =>
    normalizeLoopRange(measureList(piece.notes), initialLoopMeasure),
  );
  const loopMeasure = loopRange?.start ?? null;
  const loopEndMeasure = loopRange?.end ?? null;
  const [consecutiveLoopPasses, setConsecutiveLoopPasses] = useState(0);
  // Phrase entière réussie au micro en regardant l'aiguille : on propose de la rejouer à l'oreille.
  const [suggestEarOnly, setSuggestEarOnly] = useState(false);
  // Phrase réussie sous le tempo cible : palier suivant proposé.
  const [tempoStepOffer, setTempoStepOffer] = useState<number | null>(null);
  // Accompagnement seul, en boucle, pour jouer avec lui (sans analyse).
  const [isPlayingAccompLoop, setIsPlayingAccompLoop] = useState(false);
  const accompLoopRef = useRef(false);
  accompLoopRef.current = isPlayingAccompLoop;
  // Accompagnement coupé, autre pièce, autre tempo ou autre plage : la boucle s'arrête
  // (sinon elle continuerait avec d'anciens réglages, ou sans bouton pour l'arrêter).
  useEffect(() => {
    if (!accompLoopRef.current) return;
    violinSynth.stopSequence();
    setIsPlayingAccompLoop(false);
  }, [settings.accompanimentEnabled, piece.id, bpm, loopRange]);
  const [loopReadyToChain, setLoopReadyToChain] = useState(false);
  const [liveFrame, setLiveFrame] = useState<LiveAudioFrame | null>(null);
  // Écart en direct par rapport à la note attendue, comme dans le bilan.
  const livePitch = liveFrame
    ? livePitchForNote(
        liveFrame,
        activeNoteIndex >= 0 ? piece.notes[activeNoteIndex] : null,
        {
          referenceA4Hz: settings.referenceA4Hz,
          intonationMode,
          sharpsOrFlats: piece.sharpsOrFlats,
          minor: pieceIsMinor,
        },
        activeNoteIndex > 0 ? piece.notes[activeNoteIndex - 1] : null,
      )
    : null;
  /** Dernière trame reçue, même quand l'affichage n'est pas rafraîchi (limité à ~15 Hz). */
  const liveFrameRef = useRef<LiveAudioFrame | null>(null);
  const lastLiveFrameRenderRef = useRef(0);
  const [waitHintText, setWaitHintText] = useState<string | null>(null);
  const [isCalibrating, setIsCalibrating] = useState(false);
  const [calibrationMsg, setCalibrationMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [lastMetrics, setLastMetrics] = useState<NotePerformanceMetric[]>([]);
  const [evaluation, setEvaluation] = useState<TeacherEvaluation | null>(null);
  const profileCheck = evaluation ? checkPhraseAgainstProfile(evaluation, profile) : null;
  /** Mesures de la dernière prise, pour choisir les priorités du bilan. */
  const [lastTelemetry, setLastTelemetry] = useState<PhraseTelemetry | null>(null);
  /** Réponse de l'élève avant le bilan : mesure jugée la moins juste, « aucune », ou passé. */
  const [selfAnswer, setSelfAnswer] = useState<number | 'aucune' | 'passe' | null>(null);
  /** Minutes de pratique quand une pause est conseillée (affichée dans le bilan, jamais pendant une prise). */
  const [breakMinutes, setBreakMinutes] = useState<number | null>(null);
  const focus = useMemo(
    () =>
      evaluation && lastTelemetry
        ? choosePhrasePriorities(lastTelemetry, profile.centsTolerance, evaluation)
        : null,
    [evaluation, lastTelemetry, profile.centsTolerance],
  );
  const takeMeasures = useMemo(
    () => Array.from(new Set((lastTelemetry?.noteMetrics ?? []).map((n) => n.measure))).sort((a, b) => a - b),
    [lastTelemetry],
  );
  const askSelfAssessment =
    settings.askSelfAssessment !== false &&
    selfAnswer === null &&
    lastTelemetry !== null &&
    lastTelemetry.playMode !== 'wait' &&
    !lastTelemetry.isLoopAttempt &&
    takeMeasures.length >= 2 &&
    takeMeasures.length <= 12;
  /** Ce que l'élève a entendu, comparé à ce que le micro a relevé. */
  const selfComparison = useMemo(() => {
    if (!evaluation || !focus || selfAnswer === null || selfAnswer === 'passe') return null;
    const flagged =
      focus.priorities.find((p) => p.measure !== undefined)?.measure ??
      (evaluation.shouldLoopMeasure.decision ? evaluation.weakestMeasure : null);
    if (selfAnswer === 'aucune') {
      return flagged === null
        ? 'Bien entendu : le micro n’a rien relevé de faux non plus.'
        : `Vous n’avez rien remarqué, mais le micro a relevé un écart en mesure ${flagged} : réécoutez votre prise à cet endroit.`;
    }
    if (flagged === selfAnswer) return `Bien entendu : le micro a lui aussi repéré la mesure ${selfAnswer}.`;
    if (flagged === null) {
      return `Vous pensiez à la mesure ${selfAnswer} ; pour le micro, elle est correcte. Réécoutez votre prise pour comparer.`;
    }
    return `Vous pensiez à la mesure ${selfAnswer} ; le micro a surtout entendu un écart en mesure ${flagged}. Réécoutez votre prise à cet endroit.`;
  }, [evaluation, focus, selfAnswer]);
  // Résultat de la dernière prise au regard de l'exercice (tempo, prise entière, critères propres)
  const simulatedTakeRef = useRef(false);
  const [exerciseResult, setExerciseResult] = useState<{validates: boolean; missing: string[]} | null>(
    null,
  );

  // Student's own recorded phrase take for side-by-side ear comparison
  const [takeAudioUrl, setTakeAudioUrl] = useState<string | null>(null);
  // L'enregistrement de la prise est libéré en quittant le studio.
  const takeAudioUrlRef = useRef<string | null>(null);
  takeAudioUrlRef.current = takeAudioUrl;
  useEffect(() => () => {
    if (takeAudioUrlRef.current) URL.revokeObjectURL(takeAudioUrlRef.current);
  }, []);
  const [isPlayingTake, setIsPlayingTake] = useState(false);
  const takeAudioElRef = useRef<HTMLAudioElement | null>(null);

  // Real-time Tablet Pupitre Sync (Host) + QR code
  const [pupitreSharing, setPupitreSharing] = useState(false);
  // Offre WebRTC à faire scanner par la tablette (URL …/?pupitre=…)
  const [pupitreOfferUrl, setPupitreOfferUrl] = useState<string | null>(null);
  const [pupitreQrDataUrl, setPupitreQrDataUrl] = useState<string | null>(null);
  const [pupitreStatus, setPupitreStatus] = useState<PupitreStatus>('disconnected');
  const [pupitreError, setPupitreError] = useState<string | null>(null);
  const [scanningTabletAnswer, setScanningTabletAnswer] = useState(false);
  const [copiedLink, setCopiedLink] = useState(false);
  const tabletConnected = pupitreStatus === 'connected' || pupitreStatus === 'reconnecting';

  const monitorRef = useRef<ViolinAudioMonitor | null>(null);
  /**
   * Numéro de la prise en cours. Il change à chaque arrêt, changement d'exercice ou sortie
   * du studio : une prise dont le micro s'ouvre après coup (autorisation lente) est abandonnée.
   */
  const takeTokenRef = useRef(0);
  const mountedRef = useRef(true);
  const [isStartingTake, setIsStartingTake] = useState(false);
  // Garde synchrone : deux touchers dans la même image lisent encore l'ancien état React.
  const startingTakeRef = useRef(false);
  const takeRecorderRef = useRef<PhraseTakeRecorder | null>(null);
  const timersRef = useRef<number[]>([]);
  const capturedSamplesRef = useRef<Map<string, LiveAudioFrame[]>>(new Map());
  const currentNoteIdRef = useRef<string | null>(null);
  const phraseStartTimeRef = useRef<number>(0);
  // Mode métronome : toutes les trames de la prise et les fenêtres prévues par la partition,
  // pour attribuer les trames aux notes après coup, une fois le décalage du micro mesuré.
  const takeTimelineRef = useRef<LiveAudioFrame[]>([]);
  const metronomeWindowsRef = useRef<NoteWindow[] | null>(null);

  // Adaptive / Wait-Mode cursor state refs
  const waitStateRef = useRef<{
    active: boolean;
    mode: PracticePlayMode;
    notes: ScoreNote[];
    localIdx: number;
    noteEnteredMs: number;
    inTuneSinceMs: number | null;
    nextNoteMatchFrames: number;
    beatMs: number;
    /** Note répétée (même hauteur que la précédente) : on attend un nouveau coup d'archet. */
    needsReattack?: boolean;
    /** Double corde en mode Attente : temps pendant lequel on l'a entendue sonner. */
    chordHeardMs: number;
    lastFrameMs: number;
    /** La double corde d'avant sonne encore : ce son n'est pas à compter pour la note en cours. */
    chordStillRinging?: boolean;
  } | null>(null);

  const pupitreClientRef = useRef<PupitreSyncClient | null>(null);
  const lastLiveFramePushRef = useRef<number>(0);
  const remoteHandlerRef = useRef<(cmd: PupitreRemoteCommand, value: unknown) => void>(() => {});

  const activeNotes = useMemo(() => {
    return notesInRange(piece.notes, loopRange);
  }, [piece.notes, loopRange]);

  const measureNumbers = useMemo(
    () => Array.from(new Set(piece.notes.map((n) => n.measure))).sort((a, b) => a - b),
    [piece.notes],
  );

  // Exercices voisins dans le parcours technique (ordre des niveaux)
  const pillarProgression = useMemo(() => {
    if (piece.source !== 'technique') {
      return {prev: null as ScorePiece | null, next: null as ScorePiece | null, total: 0};
    }
    const list = TECHNICAL_EXERCISES;
    const idx = list.findIndex((e) => e.id === baseExerciseId(piece.id));
    return {
      prev: idx > 0 ? list[idx - 1] : null,
      next: idx >= 0 && idx < list.length - 1 ? list[idx + 1] : null,
      total: list.length,
    };
  }, [piece.id, piece.source]);

  useEffect(() => {
    // Changer d'exercice arrête la prise en cours : micro, minuteurs, curseur.
    takeTokenRef.current++;
    clearAllTimers();
    waitStateRef.current = null;
    void takeRecorderRef.current?.stop();
    takeRecorderRef.current = null;
    monitorRef.current?.stop();
    monitorRef.current = null;
    currentNoteIdRef.current = null;
    setActiveNoteIndex(-1);
    liveFrameRef.current = null;
    setLiveFrame(null);
    startingTakeRef.current = false;
    setIsStartingTake(false);
    const initialRange = normalizeLoopRange(measureList(piece.notes), initialLoopMeasure);
    setBpm(
      initialRange !== null
        ? Math.max(44, Math.round(piece.targetBpm * profile.loopTempoRatio))
        : piece.targetBpm,
    );
    setLoopRange(initialRange);
    setConsecutiveLoopPasses(0);
    setLoopReadyToChain(false);
    setEvaluation(null);
    setExerciseResult(null);
    setLastMetrics([]);
    setPhase('idle');
    setWaitHintText(null);
    setErrorMsg(null);
    setTakeAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [piece.id, piece.targetBpm, initialLoopMeasure, profile.loopTempoRatio]);

  // Le bourdon se tait pendant la prise : le micro ne doit entendre que le violon.
  const takeInProgress = phase === 'countdown' || phase === 'listening';
  useEffect(() => {
    if (droneActive && !takeInProgress) {
      violinSynth.startDrone(
        piece.droneMidi ?? 69,
        settings.referenceA4Hz,
        intonationMode,
        piece.sharpsOrFlats,
      );
    } else {
      violinSynth.stopDrone();
    }
    return () => {
      violinSynth.stopDrone();
    };
  }, [
    droneActive,
    takeInProgress,
    piece.droneMidi,
    settings.referenceA4Hz,
    intonationMode,
    piece.sharpsOrFlats,
  ]);

  // Écran allumé tant que le studio est ouvert. Pas de mise à jour de l'app (qui recharge la
  // page) tant que l'élève est dans le studio : prise, bilan à lire, tablette jumelée…
  // Elle s'installera dès qu'il en sortira.
  useWakeLock('studio', true);
  useEffect(() => {
    setAppBusy('studio', true);
    return () => setAppBusy('studio', false);
  }, []);

  // Nuances jugées : proposer de régler le niveau sonore s'il ne l'a jamais été.
  const needsLevelSetup =
    !settings.mfCalibratedIso &&
    (piece.checks?.includes('dynamics') ||
      new Set(piece.notes.filter((n) => !n.isRest).map((n) => n.dynamic)).size > 1);

  // QR de l'offre WebRTC (correction d'erreur basse : le code reste petit et lisible)
  useEffect(() => {
    if (!pupitreOfferUrl) {
      setPupitreQrDataUrl(null);
      return;
    }
    void import('qrcode')
      .then(({default: QRCode}) =>
        QRCode.toDataURL(pupitreOfferUrl, {
          width: 320,
          margin: 2,
          errorCorrectionLevel: 'L',
          color: {dark: '#1C1917', light: '#FFFDF9'},
        }),
      )
      .then((dataUrl) => setPupitreQrDataUrl(dataUrl))
      .catch(() => setPupitreQrDataUrl(null));
  }, [pupitreOfferUrl]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      takeTokenRef.current++;
      clearAllTimers();
      monitorRef.current?.stop();
      violinSynth.stopSequence();
      violinSynth.stopDrone();
      pupitreClientRef.current?.disconnect();
      pupitreClientRef.current = null;
      if (takeAudioElRef.current) {
        takeAudioElRef.current.pause();
      }
    };
  }, []);

  function clearAllTimers() {
    timersRef.current.forEach((id) => window.clearTimeout(id));
    timersRef.current = [];
  }

  const handlePlayReference = (notesOverride?: ScoreNote[], bpmOverride?: number) => {
    if (isPlayingTake && takeAudioElRef.current) {
      takeAudioElRef.current.pause();
      setIsPlayingTake(false);
    }
    if (isPlayingRef) {
      violinSynth.stopSequence();
      setIsPlayingRef(false);
      setActiveNoteIndex(-1);
      return;
    }
    const targetNotes = notesOverride ?? activeNotes;
    const targetTempo = bpmOverride ?? bpm;
    setIsPlayingRef(true);
    setIsPlayingAccompLoop(false);
    violinSynth.playNotesSequence({
      notes: targetNotes,
      bpm: targetTempo,
      referenceA4Hz: settings.referenceA4Hz,
      intonationMode,
      sharpsOrFlats: piece.sharpsOrFlats,
      minor: pieceIsMinor,
      chords: settings.accompanimentEnabled
        ? harmonizeRange(piece.notes, targetNotes, piece.sharpsOrFlats, pieceIsMinor)
        : undefined,
      onNoteIndex: (localIdx) => {
        if (localIdx < 0) {
          setActiveNoteIndex(-1);
        } else {
          const noteId = targetNotes[localIdx]?.id;
          const globalIdx = piece.notes.findIndex((n) => n.id === noteId);
          setActiveNoteIndex(globalIdx);
        }
      },
      onComplete: () => {
        setIsPlayingRef(false);
        setActiveNoteIndex(-1);
      },
    });
  };

  /** Accompagnement seul, en boucle sur la phrase ou la plage choisie, pour jouer avec lui. */
  const handleToggleAccompLoop = () => {
    if (isPlayingAccompLoop) {
      violinSynth.stopSequence();
      setIsPlayingAccompLoop(false);
      return;
    }
    if (isPlayingRef) {
      setIsPlayingRef(false);
      setActiveNoteIndex(-1);
    }
    violinSynth.playAccompanimentLoop({
      chords: harmonizeRange(piece.notes, activeNotes, piece.sharpsOrFlats, pieceIsMinor),
      bpm,
      referenceA4Hz: settings.referenceA4Hz,
      countIn: metronomePulse(piece.timeSignature),
    });
    setIsPlayingAccompLoop(true);
  };

  const handleTogglePlayOwnTake = () => {
    if (!takeAudioUrl) return;
    if (isPlayingRef) {
      violinSynth.stopSequence();
      setIsPlayingRef(false);
      setActiveNoteIndex(-1);
    }
    if (!takeAudioElRef.current) {
      takeAudioElRef.current = new Audio(takeAudioUrl);
      takeAudioElRef.current.onended = () => setIsPlayingTake(false);
    } else if (takeAudioElRef.current.src !== takeAudioUrl) {
      takeAudioElRef.current.src = takeAudioUrl;
    }

    if (isPlayingTake) {
      takeAudioElRef.current.pause();
      takeAudioElRef.current.currentTime = 0;
      setIsPlayingTake(false);
    } else {
      takeAudioElRef.current.currentTime = 0;
      void takeAudioElRef.current.play().then(() => setIsPlayingTake(true)).catch(() => {});
    }
  };

  const handleCalibrateMf = async () => {
    setErrorMsg(null);
    setCalibrationMsg('Jouez une corde à vide, ni fort ni doucement, pendant 2 secondes…');
    setIsCalibrating(true);
    const dbSamples: number[] = [];
    try {
      const monitor = new ViolinAudioMonitor({
        referenceA4Hz: settings.referenceA4Hz,
        calibratedMfDb: settings.calibratedMfDb,
        onFrame: (frame) => {
          if (frame.rmsDb > -65) dbSamples.push(frame.rmsDb);
        },
      });
      await monitor.start();
      window.setTimeout(() => {
        monitor.stop();
        setIsCalibrating(false);
        if (dbSamples.length >= 5) {
          dbSamples.sort((a, b) => a - b);
          const medianDb = Number(dbSamples[Math.floor(dbSamples.length / 2)].toFixed(1));
          onUpdateSettings({calibratedMfDb: medianDb, mfCalibratedIso: new Date().toISOString()});
          setCalibrationMsg('C’est réglé : les nuances (piano, forte) seront jugées par rapport à votre son.');
        } else {
          setCalibrationMsg('Signal trop faible : rapprochez le micro et réessayez.');
        }
      }, 2000);
    } catch (err) {
      setIsCalibrating(false);
      setCalibrationMsg(null);
      setErrorMsg(describeMicError(err));
    }
  };

  /**
   * Mode métronome : recale toute la prise d'un seul décalage (retard du micro, réaction),
   * mesuré sur l'accord des hauteurs, puis attribue les trames aux notes. Les autres modes
   * suivent déjà l'élève en direct.
   */
  function alignedSamples(notes: ScoreNote[]): Map<string, LiveAudioFrame[]> {
    const windows = metronomeWindowsRef.current;
    metronomeWindowsRef.current = null;
    if (playMode !== 'metronome' || !windows) return capturedSamplesRef.current;
    const ids = new Set(notes.map((n) => n.id));
    const learned = loadTakeOffsetMs();
    const estimate = estimateTakeOffset(takeTimelineRef.current, windows, learned ?? 0);
    // Avec le piano sans écouteurs, ses accords (souvent la note de la mélodie, pile à l'heure)
    // tireraient le retard appris vers zéro : on aligne la prise, sans rien apprendre.
    if (estimate.measured && !settings.accompanimentEnabled) {
      saveTakeOffsetMs(updateLearnedOffset(learned, estimate.shiftMs));
    }
    const map = assignFramesToNotes(takeTimelineRef.current, windows, estimate.shiftMs);
    takeTimelineRef.current = [];
    for (const id of [...map.keys()]) if (!ids.has(id)) map.delete(id);
    return map;
  }

  function computeMetricsFromSamples(
    notes: ScoreNote[],
    samplesMap: Map<string, LiveAudioFrame[]>,
  ): PhraseTelemetry {
    const noteMetrics = computeNoteMetrics(notes, samplesMap, {
      toleranceCents: profile.centsTolerance,
      referenceA4Hz: settings.referenceA4Hz,
      intonationMode,
      sharpsOrFlats: piece.sharpsOrFlats,
      minor: pieceIsMinor,
      calibratedMfDb: settings.calibratedMfDb,
    });
    // En mode souple, c'est l'élève qui mène : on retient le tempo vraiment joué, pas le curseur.
    const played = playMode === 'flexible' ? measuredBpm(notes, samplesMap) : null;
    return buildTelemetryEnvelope(noteMetrics, played ?? undefined);
  }

  function buildTelemetryEnvelope(noteMetrics: NotePerformanceMetric[], playedBpm: number = bpm): PhraseTelemetry {
    return buildPhraseTelemetry(noteMetrics, {
      piece,
      settings,
      toleranceCents: profile.centsTolerance,
      intonationMode,
      playMode,
      playedBpm,
      loopMeasure,
      loopEndMeasure,
    });
  }

  function applyTeacherEvaluation(teacherEval: TeacherEvaluation, telemetry: PhraseTelemetry) {
    setEvaluation(teacherEval);
    setPhase('results');

    const passed = checkPhraseAgainstProfile(teacherEval, profile).passed;
    const exerciseCheck = checkExerciseRequirements({
      piece,
      phrasePassed: passed,
      evaluation: teacherEval,
      noteMetrics: telemetry.noteMetrics,
      playedBpm: telemetry.playedBpm,
      playMode: telemetry.playMode ?? playMode,
      isLoop: telemetry.isLoopAttempt,
    });
    // Un essai sans micro sert à découvrir le bilan : il ne valide jamais l'exercice.
    if (simulatedTakeRef.current) {
      exerciseCheck.validates = false;
      exerciseCheck.missing = ['jouez l’exercice au micro : un essai sans micro ne compte pas'];
    }
    setExerciseResult(exerciseCheck);
    // Pardue & McPherson 2019 : l'aiguille crée une dépendance. Une fois la phrase réussie
    // avec elle, on invite à la rejouer sans, pour que l'oreille prenne le relais.
    const realFullTake = passed && !simulatedTakeRef.current && loopMeasure === null;
    // En mode Attente, l'aiguille reste affichée (elle guide la note attendue).
    setSuggestEarOnly(realFullTake && playMode !== 'wait' && !settings.pureListeningMode);
    // Seul le mode métronome impose le tempo : en mode souple, c'est l'élève qui le mène.
    setTempoStepOffer(realFullTake && playMode === 'metronome' ? nextTempoStep(bpm, piece.targetBpm) : null);
    if (loopMeasure !== null) {
      if (passed) {
        setConsecutiveLoopPasses((prev) => {
          const next = prev + 1;
          if (next >= profile.requiredConsecutivePasses) {
            setLoopReadyToChain(true);
          }
          return next;
        });
      } else {
        setConsecutiveLoopPasses(0);
        setLoopReadyToChain(false);
      }
    } else {
      setLoopReadyToChain(false);
    }

    const durationSec =
      phraseStartTimeRef.current > 0
        ? Math.max(4, Math.round((performance.now() - phraseStartTimeRef.current) / 1000))
        : Math.max(6, Math.round((activeNotes.reduce((a, n) => a + n.durationBeats, 0) * 60) / bpm));

    if (!simulatedTakeRef.current) {
      const now = Date.now();
      const next = recordPractice(breakStore.get(), durationSec, now);
      breakStore.set(next);
      setBreakMinutes(shouldSuggestBreak(next, now) ? practiceMinutes(next, now) : null);
    }

    const weakNotes: WeakNoteEntry[] = telemetry.noteMetrics
      .filter((n) => n.status !== 'juste' && n.detectedSamples > 0 && !n.issue)
      .sort((a, b) => Math.abs(b.measuredCentsError) - Math.abs(a.measuredCentsError))
      .slice(0, 4)
      .map((n) => ({
        noteLabel: n.expectedNoteLabel,
        midi: n.expectedMidi,
        centsError: Math.round(n.measuredCentsError),
      }));

    // Un essai sans micro sert à découvrir le bilan : il n'entre ni dans l'historique ni dans les séries.
    if (simulatedTakeRef.current) return;
    onRecordSession({
      id: `sess-${Date.now()}`,
      pieceId: piece.id,
      pieceTitle: piece.title,
      pillar: piece.pillar,
      dateIso: new Date().toISOString(),
      referenceA4Hz: settings.referenceA4Hz,
      intonationPct: teacherEval.intonation.normalized,
      dynamicsPct: teacherEval.dynamics.normalized,
      articulationPct: teacherEval.articulation.normalized,
      // Seule une prise qui remplit toutes les conditions de l'exercice le valide.
      passed: exerciseCheck.validates,
      durationSec,
      weakNotes,
    });
  }

  /** Vrai si la prise a été abandonnée (arrêt, autre exercice, studio quitté) pendant un `await`. */
  const isTakeSuperseded = (token: number) => token !== takeTokenRef.current || !mountedRef.current;

  async function submitTelemetryToTeacher(telemetry: PhraseTelemetry, token = takeTokenRef.current) {
    setPhase('evaluating');
    setLastTelemetry(telemetry);
    setSelfAnswer(null);
    setErrorMsg(null);
    setLastMetrics(telemetry.noteMetrics);

    // Sans clé Gemini ou hors ligne : évaluation 100 % locale, la pratique n’est jamais bloquée
    const apiKey = getActiveGeminiApiKey();
    if (!apiKey || (typeof navigator !== 'undefined' && !navigator.onLine)) {
      const localEval = evaluatePhraseLocallyOffline(telemetry, profile.centsTolerance);
      applyTeacherEvaluation(localEval, telemetry);
      return;
    }

    // La décision de validation reste calculée sur l'appareil : la même prise doit donner le
    // même résultat avec ou sans connexion. L'IA apporte les notes détaillées et le texte.
    const localEval = evaluatePhraseLocallyOffline(telemetry, profile.centsTolerance);
    try {
      const {createGeminiClients, evaluatePhraseWithGemini} = await loadGemini();
      const data = await withTimeout(
        evaluatePhraseWithGemini(createGeminiClients(apiKey), telemetry, {
          shouldLoop: localEval.shouldLoopMeasure.decision,
          dynamicsOk: localEval.dynamicsRespected.decision,
          articulationOk: localEval.articulationRespected.decision,
        }),
        15_000,
      );
      // Le bilan d'un exercice quitté entre-temps ne doit pas s'afficher sur le nouveau.
      if (isTakeSuperseded(token)) return;
      applyTeacherEvaluation(data, telemetry);
    } catch (err) {
      // Repli automatique sur l’évaluation locale (réseau, quota, clé refusée…)
      console.warn('Évaluation Gemini indisponible, repli local :', await describeAiFailure(err));
      if (isTakeSuperseded(token)) return;
      applyTeacherEvaluation(localEval, telemetry);
    }
  }

  const finishLivePhrase = useCallback(
    async (notesToEvaluate: ScoreNote[]) => {
      const token = takeTokenRef.current;
      clearAllTimers();
      waitStateRef.current = null;
      setWaitHintText(null);
      currentNoteIdRef.current = null;
      setActiveNoteIndex(-1);
      liveFrameRef.current = null;
      setLiveFrame(null);

      // Finalize student take audio recording
      const recorder = takeRecorderRef.current;
      takeRecorderRef.current = null;
      const recordedBlob = await (recorder?.stop() ?? Promise.resolve(null));
      if (token !== takeTokenRef.current || !mountedRef.current) return;
      if (recordedBlob && recordedBlob.size > 0) {
        const nextUrl = URL.createObjectURL(recordedBlob);
        setTakeAudioUrl((prev) => {
          if (prev) URL.revokeObjectURL(prev);
          return nextUrl;
        });
      }

      monitorRef.current?.stop();
      monitorRef.current = null;

      const telemetry = computeMetricsFromSamples(notesToEvaluate, alignedSamples(notesToEvaluate));
      void submitTelemetryToTeacher(telemetry, token);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [piece, settings, bpm, loopMeasure, loopEndMeasure, profile, playMode, intonationMode],
  );

  const handleStopListening = () => {
    takeTokenRef.current++;
    startingTakeRef.current = false;
    setIsStartingTake(false);
    clearAllTimers();
    waitStateRef.current = null;
    setWaitHintText(null);
    void takeRecorderRef.current?.stop();
    takeRecorderRef.current = null;
    monitorRef.current?.stop();
    monitorRef.current = null;
    currentNoteIdRef.current = null;
    setActiveNoteIndex(-1);
    liveFrameRef.current = null;
    setLiveFrame(null);
    setPhase('idle');
  };
  const stopListeningRef = useRef(handleStopListening);
  stopListeningRef.current = handleStopListening;

  const advanceAdaptiveCursor = useCallback(
    (nextLocalIdx: number) => {
      const st = waitStateRef.current;
      if (!st || !st.active) return;

      // Auto-skip rests in wait/flexible modes
      let idx = nextLocalIdx;
      while (idx < st.notes.length && (st.notes[idx].isRest || st.notes[idx].midi <= 0)) {
        idx++;
      }

      if (idx >= st.notes.length) {
        st.active = false;
        void finishLivePhrase(st.notes);
        return;
      }

      const previous = idx > 0 ? st.notes[idx - 1] : null;
      st.localIdx = idx;
      st.noteEnteredMs = performance.now();
      st.inTuneSinceMs = null;
      st.nextNoteMatchFrames = 0;
      st.chordHeardMs = 0;
      st.lastFrameMs = 0;

      const note = st.notes[idx];
      // Deux fois la même note sous une liaison : c'est une note tenue, pas un nouveau coup d'archet.
      const tied = Boolean(previous?.slurStart && note.slurEnd);
      // Après une autre double corde, le micro ne reconnaît pas le changement : il attend l'attaque.
      const chordAfterChord = Boolean(previous && isChord(previous) && isChord(note));
      st.needsReattack = chordAfterChord
        ? !slurredFromPrevious(st.notes, idx)
        : Boolean(previous && samePitches(previous, note) && !tied);
      st.chordStillRinging = Boolean(previous && isChord(previous) && isJudged(note));
      currentNoteIdRef.current = note.id;
      const globalIdx = piece.notes.findIndex((n) => n.id === note.id);
      setActiveNoteIndex(globalIdx);
      if (st.mode === 'wait') {
        const label = voicesOf(note)
          .map((v) => midiToFrenchLabel(v.midi, writtenWithFlat(v, piece.sharpsOrFlats)))
          .reverse()
          .join(' + ');
        setWaitHintText(
          isChord(note)
            ? `Jouez ensemble : ${label} (écoutez : le micro ne juge pas les doubles cordes)`
            : st.needsReattack ? `Rejouez ${label} : un nouveau coup d’archet` : `Jouez et tenez juste : ${label}`,
        );
      } else {
        setWaitHintText(null);
      }
    },
    [piece.notes, piece.sharpsOrFlats, finishLivePhrase],
  );

  /** Passage fait uniquement de doubles cordes : une prise n'aurait rien à noter. */
  const nothingToJudge = () => {
    if (activeNotes.some(isJudged) || !activeNotes.some(isChord)) return false;
    setErrorMsg(
      'Ce passage n’a que des doubles cordes ou des accords : le micro n’entend qu’une note à la fois et ne peut pas le noter. Écoutez le modèle, puis comparez à l’oreille.',
    );
    return true;
  };

  const handleStartLivePhrase = async () => {
    // Un double toucher pendant que le navigateur demande le micro ne doit pas ouvrir deux micros.
    if (startingTakeRef.current || takeInProgress) return;
    if (nothingToJudge()) return;
    const token = ++takeTokenRef.current;
    lastLiveFrameRenderRef.current = 0;
    setErrorMsg(null);
    setEvaluation(null);
    setLastMetrics([]);
    setLoopReadyToChain(false);
    setWaitHintText(null);
    violinSynth.stopSequence();
    setIsPlayingRef(false);
    setIsPlayingAccompLoop(false);
    if (isPlayingTake && takeAudioElRef.current) {
      takeAudioElRef.current.pause();
      setIsPlayingTake(false);
    }

    capturedSamplesRef.current = new Map();
    activeNotes.forEach((n) => capturedSamplesRef.current.set(n.id, []));
    takeTimelineRef.current = [];
    metronomeWindowsRef.current = null;
    const tol = profile.centsTolerance;
    const beatMs = (60 / bpm) * 1000;

    try {
      const monitor = new ViolinAudioMonitor({
        referenceA4Hz: settings.referenceA4Hz,
        calibratedMfDb: settings.calibratedMfDb,
        onInterrupted: () => {
          // Une prise coupée par un appel ou un écran verrouillé donnerait un bilan absurde.
          if (token !== takeTokenRef.current || !mountedRef.current) return;
          stopListeningRef.current();
          setErrorMsg(
            'La prise a été interrompue (appel, écran verrouillé ou autre app qui utilise le micro). Rien n’a été noté : relancez-la quand vous êtes prêt.',
          );
        },
        onFrame: (frame) => {
          // Le micro envoie ~60 trames/s : on garde tout pour l'analyse, mais on ne redessine
          // le studio que ~15 fois par seconde (sinon la partition entière est recalculée à chaque trame).
          liveFrameRef.current = frame;
          if (frame.timestampMs - lastLiveFrameRenderRef.current >= 66 || frame.onsetDetected) {
            lastLiveFrameRenderRef.current = frame.timestampMs;
            setLiveFrame(frame);
          }
          const ws = waitStateRef.current;
          if (ws?.active && ws.chordStillRinging) {
            const note = ws.notes[ws.localIdx];
            const elapsed = frame.timestampMs - ws.noteEnteredMs;
            if (
              frame.onsetDetected ||
              !soundsLikeChord(frame, null) ||
              frame.midi === note?.midi ||
              elapsed >= Math.max(1500, (note?.durationBeats ?? 1) * ws.beatMs * 1.5)
            ) {
              ws.chordStillRinging = false;
            }
          }
          const nid = currentNoteIdRef.current;
          if (nid && !(ws?.active && ws.chordStillRinging)) {
            capturedSamplesRef.current.get(nid)?.push(frame);
          }
          if (metronomeWindowsRef.current) takeTimelineRef.current.push(frame);

          // Adaptive Wait Mode & Flexible Rubato Score Following
          if (!ws || !ws.active) return;
          const currentNote = ws.notes[ws.localIdx];
          if (!currentNote) return;

          const now = frame.timestampMs;
          const elapsedOnNoteMs = now - ws.noteEnteredMs;
          const expectedDurMs = currentNote.durationBeats * ws.beatMs;

          if (ws.mode === 'wait' && isChord(currentNote)) {
            // Le micro ne peut pas la juger : on avance quand elle a sonné le temps écrit.
            const before = ws.localIdx > 0 ? ws.notes[ws.localIdx - 1] : null;
            const sounding = soundsLikeChord(frame, before);
            // La précédente tenue plus longtemps qu'écrit ne compte pas pour celle-ci. Un coup
            // d'archet trop lié pour être entendu ne doit pas bloquer : on repart après un temps.
            if (!sounding || frame.onsetDetected || elapsedOnNoteMs >= Math.max(1500, expectedDurMs * 1.5)) {
              ws.needsReattack = false;
            }
            if (ws.lastFrameMs > 0 && sounding && !ws.needsReattack) {
              ws.chordHeardMs += Math.min(100, now - ws.lastFrameMs);
            }
            ws.lastFrameMs = now;
            if (ws.chordHeardMs >= Math.max(350, Math.min(3000, expectedDurMs * 0.9))) {
              advanceAdaptiveCursor(ws.localIdx + 1);
            }
          } else if (ws.mode === 'wait') {
            if (ws.chordStillRinging) return;
            // Même note que la précédente : la tenir ne suffit pas, il faut la rejouer. Sans
            // nouveau coup d'archet détecté, on avance quand même après sa durée écrite.
            if (ws.needsReattack) {
              if (frame.onsetDetected) ws.needsReattack = false;
              else if (elapsedOnNoteMs < expectedDurMs) return;
              else ws.needsReattack = false;
            }
            if (frame.frequency) {
              const err = computeTargetCentsError({
                measuredFreq: frame.frequency,
                expectedMidi: currentNote.midi,
                referenceA4Hz: settings.referenceA4Hz,
                intonationMode,
                sharpsOrFlats: piece.sharpsOrFlats,
                minor: pieceIsMinor,
              });
              const waitTol = Math.max(14, tol * 1.25);
              if (Math.abs(err) <= waitTol) {
                if (ws.inTuneSinceMs === null) {
                  ws.inTuneSinceMs = now;
                } else if (now - ws.inTuneSinceMs >= 220) {
                  advanceAdaptiveCursor(ws.localIdx + 1);
                }
              } else {
                ws.inTuneSinceMs = null;
                const dirHint = err > 0 ? 'trop haut ↓' : 'trop bas ↑';
                setWaitHintText(
                  `${midiToFrenchLabel(currentNote.midi, writtenWithFlat(currentNote, piece.sharpsOrFlats))} attendu (${dirHint})`,
                );
              }
            } else {
              ws.inTuneSinceMs = null;
            }
          } else if (ws.mode === 'flexible') {
            // Flexible rubato score follower:
            // 1. After 55% of nominal duration, if violinist transitions cleanly to the next note's pitch (or strong onset on same pitch), advance smoothly.
            // 2. Hard cap at 1.65x nominal duration so missed notes never stall forever.
            const nextNote = ws.notes[ws.localIdx + 1];
            // Une double corde peut faire entendre la note suivante par accident : on attend plus.
            const early = isChord(currentNote) ? 0.72 : 0.55;
            if (elapsedOnNoteMs >= expectedDurMs * early && nextNote && !nextNote.isRest) {
              if (isChord(nextNote) && !samePitches(nextNote, currentNote)) {
                // Pas de hauteur à reconnaître : la note simple a cessé, ou un coup d'archet repart
                // (sous une liaison il n'y en a pas : on suit la durée écrite).
                const left = !isChord(currentNote)
                  ? soundsLikeChord(frame, currentNote)
                  : slurredFromPrevious(ws.notes, ws.localIdx + 1)
                    ? elapsedOnNoteMs >= expectedDurMs
                    : frame.onsetDetected;
                ws.nextNoteMatchFrames = left ? ws.nextNoteMatchFrames + 1 : 0;
                if (elapsedOnNoteMs >= expectedDurMs * 0.72 && ws.nextNoteMatchFrames >= (isChord(currentNote) ? 1 : 3)) {
                  advanceAdaptiveCursor(ws.localIdx + 1);
                  return;
                }
              } else if (samePitches(nextNote, currentNote)) {
                // Note tenue par une liaison : aucun coup d'archet à attendre, on suit la durée écrite.
                const held = Boolean(currentNote.slurStart && nextNote.slurEnd);
                if (
                  held
                    ? elapsedOnNoteMs >= expectedDurMs
                    : frame.onsetDetected && elapsedOnNoteMs >= expectedDurMs * 0.72
                ) {
                  advanceAdaptiveCursor(ws.localIdx + 1);
                  return;
                }
              } else if (frame.frequency) {
                const errNext = Math.abs(
                  computeTargetCentsError({
                    measuredFreq: frame.frequency,
                    expectedMidi: nextNote.midi,
                    referenceA4Hz: settings.referenceA4Hz,
                    intonationMode,
                    sharpsOrFlats: piece.sharpsOrFlats,
                    minor: pieceIsMinor,
                  }),
                );
                if (errNext <= 45) {
                  ws.nextNoteMatchFrames++;
                  if (ws.nextNoteMatchFrames >= 3) {
                    advanceAdaptiveCursor(ws.localIdx + 1);
                    return;
                  }
                } else {
                  ws.nextNoteMatchFrames = 0;
                }
              }
            }
            if (elapsedOnNoteMs >= Math.max(450, expectedDurMs * 1.55)) {
              advanceAdaptiveCursor(ws.localIdx + 1);
            }
          }
        },
      });
      startingTakeRef.current = true;
      setIsStartingTake(true);
      try {
        await monitor.start();
      } finally {
        // Une ouverture déjà abandonnée ne doit pas lever la garde d'une prise plus récente.
        if (token === takeTokenRef.current) {
          startingTakeRef.current = false;
          if (mountedRef.current) setIsStartingTake(false);
        }
      }
      // Entre-temps, l'élève a arrêté, changé d'exercice ou quitté le studio : on referme le micro.
      if (token !== takeTokenRef.current || !mountedRef.current) {
        monitor.stop();
        return;
      }
      monitorRef.current = monitor;

      // Start recording the violinist's own audio take on the same mic stream
      const stream = monitor.getStream();
      if (stream) {
        const rec = new PhraseTakeRecorder();
        rec.start(stream);
        takeRecorderRef.current = rec;
      }
    } catch (err) {
      if (token !== takeTokenRef.current || !mountedRef.current) return;
      setErrorMsg(
        `${describeMicError(err)} En attendant, « Essai guidé sans micro » permet de découvrir le bilan.`,
      );
      return;
    }

    phraseStartTimeRef.current = performance.now();

    // Wait mode starts immediately without countdown!
    if (playMode === 'wait') {
      setPhase('listening');
      setCountdownBeat(0);
      waitStateRef.current = {
        active: true,
        mode: 'wait',
        notes: activeNotes,
        localIdx: 0,
        noteEnteredMs: performance.now(),
        inTuneSinceMs: null,
        nextNoteMatchFrames: 0,
        chordHeardMs: 0,
        lastFrameMs: 0,
        beatMs,
      };
      advanceAdaptiveCursor(0);
      return;
    }

    const pulse = metronomePulse(piece.timeSignature);
    const pulseMs = pulse.length * beatMs;
    const phraseStartMs = pulse.count * pulseMs;
    setPhase('countdown');
    const scheduleOriginMs = performance.now();
    if (playMode === 'metronome') {
      // Heures prévues par la partition (pas celles où chaque minuteur s'est déclenché).
      metronomeWindowsRef.current = noteWindows(activeNotes, beatMs, scheduleOriginMs + phraseStartMs);
    }

    for (let b = 0; b < pulse.count; b++) {
      const tid = window.setTimeout(() => {
        setCountdownBeat(b + 1);
        if (settings.metronomeEnabled) violinSynth.playClick(b === 0);
      }, b * pulseMs);
      timersRef.current.push(tid);
    }

    const startListenTid = window.setTimeout(() => {
      setPhase('listening');
      setCountdownBeat(0);
      phraseStartTimeRef.current = performance.now();

      if (playMode === 'flexible') {
        waitStateRef.current = {
          active: true,
          mode: 'flexible',
          notes: activeNotes,
          localIdx: 0,
          noteEnteredMs: performance.now(),
          inTuneSinceMs: null,
          nextNoteMatchFrames: 0,
          chordHeardMs: 0,
          lastFrameMs: 0,
          beatMs,
        };
        advanceAdaptiveCursor(0);
      }
    }, phraseStartMs);
    timersRef.current.push(startListenTid);

    if (playMode === 'metronome' && settings.accompanimentEnabled) {
      harmonizeRange(piece.notes, activeNotes, piece.sharpsOrFlats, pieceIsMinor).forEach((c) => {
        const tid = window.setTimeout(
          () => violinSynth.playPianoChord(c.midis, c.durationBeats * beatMs / 1000, settings.referenceA4Hz),
          phraseStartMs + c.startBeat * beatMs,
        );
        timersRef.current.push(tid);
      });
    }

    if (playMode === 'metronome') {
      let offsetMs = phraseStartMs;
      activeNotes.forEach((note) => {
        const durMs = note.durationBeats * beatMs;
        const globalIdx = piece.notes.findIndex((n) => n.id === note.id);
        const tNote = window.setTimeout(() => {
          currentNoteIdRef.current = note.isRest ? null : note.id;
          setActiveNoteIndex(globalIdx);
        }, offsetMs);
        timersRef.current.push(tNote);
        // Le métronome bat aussi pendant les notes longues et les syncopes.
        if (settings.metronomeEnabled) {
          clicksDuring(note, piece.timeSignature).forEach(({offsetBeats, strong}) => {
            timersRef.current.push(
              window.setTimeout(() => violinSynth.playClick(strong), offsetMs + offsetBeats * beatMs),
            );
          });
        }
        offsetMs += durMs;
      });

      // On écoute un peu après la dernière note : le son arrive avec le retard du micro.
      const learnedLagMs = Math.max(0, Math.min(350, loadTakeOffsetMs() ?? 0));
      const endTid = window.setTimeout(() => {
        void finishLivePhrase(activeNotes);
      }, offsetMs + 150 + learnedLagMs);
      timersRef.current.push(endTid);
    }
  };

  const handleGuidedAttemptWithoutMic = async () => {
    setErrorMsg(null);
    if (nothingToJudge()) return;
    setEvaluation(null);
    setLoopReadyToChain(false);
    const tol = profile.centsTolerance;
    const targetWeakMeasure =
      loopMeasure ?? measureNumbers[Math.min(1, measureNumbers.length - 1)] ?? 1;
    const improving = loopMeasure !== null;

    const playableNotes = activeNotes.filter(isJudged);
    // Soufflets simulés : le son monte (ou descend) de note en note, comme un vrai crescendo.
    let hairpinStep = 0;
    const noteMetrics: NotePerformanceMetric[] = playableNotes.map((note, idx) => {
      const inHairpin = note.dynamic === 'cresc' || note.dynamic === 'decresc';
      hairpinStep = inHairpin && playableNotes[idx - 1]?.dynamic === note.dynamic ? hairpinStep + 1 : inHairpin ? 1 : 0;
      const isWeakSpot = !improving && note.measure === targetWeakMeasure && idx % 2 === 0;
      const cents = isWeakSpot
        ? -(tol + 9 + (idx % 5))
        : Number((((idx % 3) - 1) * (improving ? 3.5 : 5.5)).toFixed(1));
      const dynTargetDb =
        note.dynamic === 'p'
          ? -6.5
          : note.dynamic === 'f'
            ? 5.8
            : note.dynamic === 'cresc'
              ? 0.4 + 2.2 * hairpinStep
              : note.dynamic === 'decresc'
                ? 4 - 2.2 * hairpinStep
                : 0.4;
      const measuredDb = isWeakSpot ? 0.5 : dynTargetDb;
      const silenceRatio =
        note.articulation === 'staccato' || note.articulation === 'spiccato'
          ? isWeakSpot
            ? 0.14
            : 0.48
          : note.articulation === 'legato'
            ? 0.05
            : 0.18;
      const attackScore = note.articulation === 'martele' ? (isWeakSpot ? 0.35 : 0.78) : 0.55;
      const absErr = Math.abs(cents);
      const status: NotePerformanceMetric['status'] =
        absErr <= tol ? 'juste' : absErr <= tol * 1.7 ? 'ajuster' : 'faux';

      return {
        noteId: note.id,
        measure: note.measure,
        expectedMidi: note.midi,
        expectedNoteLabel: midiToFrenchLabel(note.midi, writtenWithFlat(note, piece.sharpsOrFlats)),
        measuredCentsError: cents,
        pitchStabilityCents: isWeakSpot ? 12.4 : 4.2,
        vibratoRateHz: note.vibratoTarget ? 5.4 : 0,
        vibratoWidthCents: note.vibratoTarget ? 26 : 0,
        expectedDynamic: note.dynamic,
        measuredRelativeDb: measuredDb,
        expectedArticulation: note.articulation,
        attackSlopeScore: attackScore,
        interNoteSilenceRatio: silenceRatio,
        spectralFluxScore: note.articulation === 'martele' ? 0.65 : 0.3,
        detectedSamples: 24,
        status,
        ...(note.finger === '0' ? {openString: true} : {}),
      };
    });

    const telemetry = buildTelemetryEnvelope(noteMetrics);
    simulatedTakeRef.current = true;
    try {
      await submitTelemetryToTeacher(telemetry);
    } finally {
      simulatedTakeRef.current = false;
    }
  };

  /**
   * Seul point d'entrée pour changer de fragment : le compteur de réussites et l'invitation
   * à enchaîner appartiennent au fragment précédent, ils repartent de zéro.
   */
  const selectLoop = (range: LoopRange | null) => {
    setLoopRange(range);
    setErrorMsg(null);
    setConsecutiveLoopPasses(0);
    setLoopReadyToChain(false);
  };

  const loopRangeFor = (measureNum: number) => normalizeLoopRange(measureNumbers, measureNum);

  const handleActivateSmartLoop = (measureNum: number) => {
    const range = loopRangeFor(measureNum);
    if (!range) return;
    const slowBpm = Math.max(44, Math.round(piece.targetBpm * profile.loopTempoRatio));
    selectLoop(range);
    setBpm(slowBpm);
    handlePlayReference(notesInRange(piece.notes, range), slowBpm);
  };

  const handleExitLoop = () => {
    selectLoop(null);
    setBpm(piece.targetBpm);
  };

  /** Mesure réussie : on la rejoue avec sa voisine, au même tempo lent, pour travailler le passage. */
  const nextBridge = loopRange ? bridgeRange(measureNumbers, loopRange) : null;
  const handleBridgeToNextMeasure = () => {
    if (!nextBridge) return;
    selectLoop(nextBridge);
    setEvaluation(null);
    setPhase('idle');
    handlePlayReference(notesInRange(piece.notes, nextBridge), bpm);
  };

  const handleChainBackToFullPhrase = () => {
    const returnTempo = Math.round(piece.targetBpm * 0.9);
    selectLoop(null);
    setBpm(returnTempo);
    setEvaluation(null);
    setPhase('idle');
    handlePlayReference(piece.notes, returnTempo);
  };

  // Stable entre deux rendus : la partition (mémorisée) ne se redessine pas à chaque trame du micro.
  const handleSelectScoreNote = useCallback(
    (note: ScoreNote) => {
      if (note.isRest || note.midi <= 0) return;
      violinSynth.playNote(
        note,
        {
          referenceA4Hz: settings.referenceA4Hz,
          intonationMode,
          sharpsOrFlats: piece.sharpsOrFlats,
          minor: pieceIsMinor,
        },
        0.9,
      );
    },
    [settings.referenceA4Hz, intonationMode, piece.sharpsOrFlats, pieceIsMinor],
  );

  const buildPupitreLiveState = useCallback(
    (frameOverride?: LiveAudioFrame | null): PupitreLiveState => {
      const f = frameOverride !== undefined ? frameOverride : liveFrameRef.current;
      const fPitch = f
        ? livePitchForNote(
            f,
            activeNoteIndex >= 0 ? piece.notes[activeNoteIndex] : null,
            {
              referenceA4Hz: settings.referenceA4Hz,
              intonationMode,
              sharpsOrFlats: piece.sharpsOrFlats,
              minor: pieceIsMinor,
            },
            activeNoteIndex > 0 ? piece.notes[activeNoteIndex - 1] : null,
          )
        : null;
      const {sourcePreviewDataUrl: _ignored, ...cleanPiece} = piece;
      return {
        piece: cleanPiece,
        activeNoteIndex,
        loopMeasure,
        loopEndMeasure,
        bpm,
        referenceA4Hz: settings.referenceA4Hz,
        phase,
        countdownBeat,
        pureListeningMode: settings.pureListeningMode,
        droneActive,
        isPlayingRef,
        noteMetrics: lastMetrics,
        evaluationSummary: evaluation
          ? {
              teacherFeedback: evaluation.teacherFeedback,
              shouldLoop: evaluation.shouldLoopMeasure.decision,
              weakestMeasure: evaluation.weakestMeasure,
              intonationPct: evaluation.intonation.normalized,
              dynamicsPct: evaluation.dynamics.normalized,
              articulationPct: evaluation.articulation.normalized,
              stabilityPct: evaluation.stability.normalized,
            }
          : null,
        liveTuner:
          f && f.frequency
            ? {
                noteLabel: f.noteLabel,
                cents: fPitch?.cents ?? f.cents,
                otherNote: fPitch?.otherNote ?? false,
                unjudged: fPitch === null,
                relativeDb: f.relativeDb,
                toleranceCents: profile.centsTolerance,
              }
            : null,
        updatedAt: Date.now(),
      };
    },
    [
      piece,
      activeNoteIndex,
      loopMeasure,
      loopEndMeasure,
      bpm,
      settings.referenceA4Hz,
      settings.pureListeningMode,
      phase,
      countdownBeat,
      droneActive,
      isPlayingRef,
      lastMetrics,
      evaluation,
      intonationMode,
      profile.centsTolerance,
    ],
  );

  // Keep remote command handler pointing to latest closures
  useEffect(() => {
    remoteHandlerRef.current = (command, value) => {
      if (command === 'play_reference') {
        handlePlayReference();
      } else if (command === 'start_phrase') {
        if (phase !== 'listening' && phase !== 'countdown' && phase !== 'evaluating') {
          void handleStartLivePhrase();
        }
      } else if (command === 'stop') {
        handleStopListening();
        violinSynth.stopSequence();
        setIsPlayingRef(false);
      } else if (command === 'select_measure') {
        if (value === null) {
          handleExitLoop();
        } else if (typeof value === 'number') {
          selectLoop(loopRangeFor(value));
        }
      } else if (command === 'toggle_drone') {
        setDroneActive((d) => !d);
      } else if (command === 'adjust_bpm' && typeof value === 'number') {
        setBpm(Math.max(40, Math.min(140, Math.round(value))));
      }
    };
  });

  // Push structural studio state changes immediately to connected tablets
  useEffect(() => {
    if (!pupitreSharing || !pupitreClientRef.current) return;
    pupitreClientRef.current.pushHostState(buildPupitreLiveState());
  }, [
    pupitreSharing,
    piece,
    activeNoteIndex,
    loopMeasure,
    bpm,
    settings.referenceA4Hz,
    settings.pureListeningMode,
    phase,
    countdownBeat,
    droneActive,
    isPlayingRef,
    lastMetrics,
    evaluation,
    buildPupitreLiveState,
  ]);

  // Throttle live tuner frame updates (~9 Hz) during active listening
  useEffect(() => {
    if (!pupitreSharing || !pupitreClientRef.current || phase !== 'listening') return;
    const now = Date.now();
    if (now - lastLiveFramePushRef.current < 110) return;
    lastLiveFramePushRef.current = now;
    pupitreClientRef.current.pushHostState(buildPupitreLiveState(liveFrame));
  }, [pupitreSharing, phase, liveFrame, buildPupitreLiveState]);

  const stopPupitreSharing = () => {
    pupitreClientRef.current?.disconnect();
    pupitreClientRef.current = null;
    setPupitreSharing(false);
    setPupitreOfferUrl(null);
    setPupitreQrDataUrl(null);
    setScanningTabletAnswer(false);
    setPupitreStatus('disconnected');
  };

  const startPupitreSharing = async () => {
    pupitreClientRef.current?.disconnect();
    setPupitreError(null);
    setPupitreOfferUrl(null);
    setScanningTabletAnswer(false);
    const client = new PupitreSyncClient('host', {
      onStatusChange: (status) => setPupitreStatus(status),
      onRemoteCommand: (evt) => {
        remoteHandlerRef.current(evt.command, evt.value);
      },
      onError: (message) => {
        if (pupitreClientRef.current !== client) return;
        pupitreClientRef.current = null;
        setPupitreSharing(false);
        setPupitreError(message);
        setPupitreOfferUrl(null);
        setScanningTabletAnswer(false);
      },
    });
    pupitreClientRef.current = client;
    setPupitreSharing(true);
    try {
      const url = await client.createOffer(buildPupitreLiveState());
      if (pupitreClientRef.current === client) setPupitreOfferUrl(url);
    } catch (e) {
      if (pupitreClientRef.current !== client) return;
      client.disconnect();
      pupitreClientRef.current = null;
      setPupitreSharing(false);
      setPupitreError(e instanceof Error ? e.message : 'Impossible de préparer le jumelage.');
    }
  };

  const handleTabletAnswerScanned = async (text: string) => {
    const client = pupitreClientRef.current;
    if (!client) throw new Error('Le jumelage a expiré : recommencez.');
    await client.acceptAnswer(text);
    setScanningTabletAnswer(false);
  };

  const handleCopyPupitreLink = async () => {
    if (!pupitreOfferUrl) return;
    try {
      await navigator.clipboard.writeText(pupitreOfferUrl);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2000);
    } catch {
      // Fallback silent
    }
  };

  // Nuances et coups d'archet ne sont jugés que s'ils sont écrits sur la partition.
  const writtenNotes = piece.notes.filter(isJudged);
  const chordCount = piece.notes.filter(isChord).length;
  const dynamicsWritten = writtenNotes.some((n) => n.dynamic !== 'mf');
  const articulationWritten = writtenNotes.some((n) => n.articulation !== 'detache');
  const rubricItems = evaluation
    ? [
        {label: 'Justesse', data: evaluation.intonation, evaluated: true},
        {label: 'Nuances', data: evaluation.dynamics, evaluated: dynamicsWritten},
        {label: 'Coups d’archet', data: evaluation.articulation, evaluated: articulationWritten},
        {label: 'Régularité', data: evaluation.stability, evaluated: true},
      ]
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-[#57534E] transition-colors hover:text-[#1C1917]"
          >
            <ArrowLeft className="h-4 w-4" />
            {backLabel}
          </button>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl text-balance">
            {piece.title}
          </h1>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#57534E]">
            <span>{PILLAR_META[piece.pillar].label}</span>
            {piece.pathLevel !== undefined && (
              <>
                <span aria-hidden="true">·</span>
                <span className="font-semibold text-[#9A3412]">
                  Niveau {piece.pathLevel} · {PATH_LEVELS[piece.pathLevel]?.title}
                </span>
              </>
            )}
            <span aria-hidden="true">·</span>
            <span>{piece.keySignature}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums">La = {settings.referenceA4Hz} Hz</span>
            <span aria-hidden="true">·</span>
            <span>{intonationMode === 'expressive' ? 'Justesse « comme un violoniste »' : 'Justesse « comme le piano »'}</span>
            <span aria-hidden="true">·</span>
            <span>Exigence {profile.shortLabel}</span>
          </div>
        </div>

        {onSelectPiece && (pillarProgression.prev || pillarProgression.next) && (
          <div className="flex w-full items-center gap-2 sm:w-auto shrink-0">
            {pillarProgression.prev && (
              <button
                type="button"
                onClick={() => onSelectPiece(pillarProgression.prev!)}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap sm:flex-initial"
              >
                <ArrowLeft className="h-3.5 w-3.5 shrink-0 text-[#57534E]" />
                Précédent
              </button>
            )}
            {pillarProgression.next && (
              <button
                type="button"
                onClick={() => onSelectPiece(pillarProgression.next!)}
                className="inline-flex min-h-[40px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap sm:flex-initial"
              >
                Suivant
                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#9A3412]" />
              </button>
            )}
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
        <div className="space-y-4 lg:col-span-8">
          <div className="rounded-2xl border border-[#E4DBCD] bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <div className="text-xs font-medium text-[#9A3412]">
                  Objectif pédagogique{piece.techniqueFocus ? ` · ${piece.techniqueFocus}` : ''}
                </div>
                <p className="mt-1 text-sm leading-relaxed text-[#1C1917]">
                  <GlossaryText text={piece.pedagogicalGoal} />
                </p>
                {chordCount > 0 && (
                  <p className="mt-2 text-xs leading-relaxed text-[#57534E]">
                    {chordCount === 1
                      ? 'Ce morceau contient une double corde ou un accord. L’app l’affiche et la joue, mais le micro ne la note pas'
                      : `Ce morceau contient ${chordCount} doubles cordes ou accords. L’app les affiche et les joue, mais le micro ne les note pas`}{' '}
                    : il n’entend qu’une note à la fois.
                  </p>
                )}
                {piece.steps && piece.steps.length > 0 && (
                  <details className="mt-2.5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
                    <summary className="cursor-pointer text-xs font-semibold text-[#1C1917]">
                      Comment faire, pas à pas
                    </summary>
                    <ol className="mt-2 list-decimal space-y-1 pl-4 text-xs leading-relaxed text-[#1C1917]">
                      {piece.steps.map((step, idx) => (
                        <li key={idx}>
                          <GlossaryText text={step} />
                        </li>
                      ))}
                    </ol>
                  </details>
                )}
                {piece.source === 'technique' && (
                  <p className="mt-2 text-xs text-[#57534E]">
                    Pour valider : jouer l’exercice en entier, au tempo {tempoToValidate(piece)} au moins
                    {piece.checks && piece.checks.length > 0 ? ', en soignant ce qu’il travaille' : ''}.
                  </p>
                )}
                {piece.keyCheckpoints && piece.keyCheckpoints.length > 0 && (
                  <ul className="mt-2.5 grid grid-cols-1 gap-1 text-xs text-[#57534E] sm:grid-cols-3 sm:gap-3">
                    {piece.keyCheckpoints.map((cp, idx) => (
                      <li key={idx} className="leading-snug">
                        • {cp}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
              {loopMeasure !== null && (
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs font-semibold text-[#9A3412] tabular-nums">
                    {loopRange ? rangeLabel(loopRange) : ''} en boucle · {consecutiveLoopPasses}/
                    {profile.requiredConsecutivePasses} validé
                  </span>
                  <button
                    type="button"
                    onClick={handleExitLoop}
                    className="min-h-[44px] rounded-lg border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-1 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap"
                  >
                    Revenir à toute la phrase
                  </button>
                </div>
              )}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-1.5 border-t border-[#E4DBCD] pt-3">
              <span className="mr-1 text-xs text-[#57534E]">Travailler toute la phrase ou une mesure :</span>
              <button
                type="button"
                onClick={handleExitLoop}
                className={`min-h-[44px] rounded-lg px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  loopMeasure === null
                    ? 'bg-[#1C1917] text-white'
                    : 'bg-[#F2ECE1] text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                Phrase entière
              </button>
              {measureNumbers.map((m) => (
                <button
                  key={m}
                  aria-label={`Mesure ${m}`}
                  type="button"
                  onClick={() => selectLoop(loopRangeFor(m))}
                  aria-pressed={loopMeasure !== null && loopEndMeasure !== null && m >= loopMeasure && m <= loopEndMeasure}
                  className={`inline-flex min-h-[44px] min-w-[46px] items-center justify-center rounded-lg px-2.5 py-1 font-mono text-xs font-medium transition-colors tabular-nums whitespace-nowrap ${
                    loopMeasure !== null && loopEndMeasure !== null && m >= loopMeasure && m <= loopEndMeasure
                      ? 'bg-[#9A3412] text-white'
                      : 'bg-[#F2ECE1] text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  {m}
                </button>
              ))}
            </div>
          </div>

          <div>
            <EngravedScore
              piece={piece}
              activeNoteIndex={activeNoteIndex}
              loopMeasure={loopMeasure}
              loopEndMeasure={loopEndMeasure}
              noteMetrics={lastMetrics}
              onSelectNote={handleSelectScoreNote}
            />
            <p className="mt-2 text-xs text-[#57534E]">
              Astuce : touchez n’importe quelle note sur la portée pour entendre sa hauteur juste au
              diapason La = {settings.referenceA4Hz} Hz
              {intonationMode === 'expressive' ? ' (intonation violoniste expressive)' : ''}.
            </p>
          </div>

          {(phase === 'countdown' || phase === 'listening') && (
            <div className="rounded-2xl border border-[#9A3412]/30 bg-white p-4">
              {phase === 'countdown' ? (
                <div className="flex items-center justify-between">
                  <span className="text-sm font-medium text-[#1C1917]">
                    Préparez l’archet — décompte en cours…
                  </span>
                  <span className="font-mono text-2xl font-semibold text-[#9A3412] tabular-nums">
                    {countdownBeat} / {metronomePulse(piece.timeSignature).count}
                  </span>
                </div>
              ) : (
                <div className="space-y-2.5">
                  {waitHintText && (
                    <div className="flex items-center justify-between gap-2 rounded-xl bg-[#9A3412]/10 px-3.5 py-2 text-xs font-semibold text-[#9A3412]">
                      <span>{waitHintText}</span>
                      {playMode === 'wait' && (
                        <button
                          type="button"
                          onClick={() => {
                            const ws = waitStateRef.current;
                            if (ws) advanceAdaptiveCursor(ws.localIdx + 1);
                          }}
                          className="min-h-[44px] rounded-lg px-2 underline hover:text-[#7C2D12] whitespace-nowrap"
                        >
                          Passer cette note
                        </button>
                      )}
                    </div>
                  )}

                  {settings.pureListeningMode && playMode !== 'wait' ? (
                    <div className="flex items-center gap-2 text-sm font-medium text-[#1C1917]">
                      <Ear className="h-4 w-4 text-[#9A3412]" />
                      Aiguille cachée : fiez-vous à votre oreille, le bilan arrive en fin de
                      phrase.
                    </div>
                  ) : (
                    <div className="grid grid-cols-3 gap-3 text-center">
                      <div className="rounded-xl bg-[#F9F6F0] p-2.5">
                        <div className="text-xs text-[#57534E]">Note perçue</div>
                        <div className="mt-0.5 font-mono text-base font-semibold text-[#1C1917] tabular-nums">
                          {livePitch && liveFrame ? liveFrame.noteLabel : '—'}
                        </div>
                      </div>
                      <div className="rounded-xl bg-[#F9F6F0] p-2.5">
                        <div className="text-xs text-[#57534E]">Justesse</div>
                        <div className="mt-0.5 text-base font-semibold text-[#1C1917]">
                          {livePitch
                            ? livePitch.otherNote
                              ? 'Autre note'
                              : describeLiveCents(livePitch.cents, profile.centsTolerance)
                            : '—'}
                        </div>
                        {livePitch && !livePitch.otherNote ? (
                          <div className="font-mono text-[11px] text-[#78716C] tabular-nums" title="En cents : centièmes de demi-ton">
                            {livePitch.cents > 0 ? '+' : ''}
                            {livePitch.cents} cents
                          </div>
                        ) : null}
                      </div>
                      <div className="rounded-xl bg-[#F9F6F0] p-2.5">
                        <div className="text-xs text-[#57534E]">Volume</div>
                        <div className="mt-0.5 text-base font-semibold text-[#1C1917]">
                          {liveFrame ? describeLiveVolume(liveFrame.relativeDb) : '—'}
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}

          {phase === 'evaluating' && (
            <div className="flex items-center gap-3 rounded-2xl border border-[#E4DBCD] bg-white p-5">
              <RefreshCw className="h-5 w-5 animate-spin text-[#9A3412]" />
              <div>
                <div className="text-sm font-semibold text-[#1C1917]">
                  Le professeur analyse votre phrase…
                </div>
                <p className="text-xs text-[#57534E]">
                  Évaluation calibrée de la justesse, des dynamiques et de l’articulation selon le
                  profil {profile.label}.
                </p>
              </div>
            </div>
          )}

          {errorMsg && (
            <div role="alert" className="rounded-2xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 p-4 text-sm text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          {/* Annonce pour les lecteurs d'écran : la zone existe toujours, seul son texte change. */}
          <p className="sr-only" aria-live="polite">
            {phase === 'evaluating'
              ? 'Analyse de la prise en cours.'
              : phase === 'results' && evaluation
                ? askSelfAssessment
                  ? 'Prise terminée. Avant le bilan : quelle mesure était la moins juste ?'
                  : `Bilan prêt. ${focus?.priorities[0]?.title ?? focus?.strength ?? ''}`
                : ''}
          </p>
          {phase === 'results' && evaluation && (
            <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
              {/* Auto-chain banner when smart loop passes required consecutive times */}
              {loopReadyToChain && loopRange !== null && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#15803D]/30 bg-[#15803D]/5 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-[#15803D]">
                      {rangeLabel(loopRange)} réussie{loopRange.start !== loopRange.end ? 's' : ''}
                      {consecutiveLoopPasses > 1 ? ` ${consecutiveLoopPasses} fois de suite` : ''}
                    </div>
                    <p className="text-xs text-[#1C1917]">
                      {nextBridge
                        ? `Travaillez maintenant le passage : ${rangeLabel(nextBridge).toLowerCase()}, au même tempo. Ou rejouez toute la phrase à 90 % du tempo.`
                        : 'Rejouez-la maintenant dans toute la phrase, à 90 % du tempo, pour ancrer les enchaînements.'}
                    </p>
                  </div>
                  <div className="flex flex-wrap gap-2">
                    {nextBridge && (
                      <button
                        type="button"
                        onClick={handleBridgeToNextMeasure}
                        className="inline-flex min-h-[42px] items-center gap-2 rounded-xl bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] whitespace-nowrap shrink-0"
                      >
                        Enchaîner : {rangeLabel(nextBridge).toLowerCase()}
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={handleChainBackToFullPhrase}
                      className={`inline-flex min-h-[42px] items-center gap-2 rounded-xl px-4 py-2 text-xs font-semibold whitespace-nowrap shrink-0 ${
                        nextBridge
                          ? 'border border-[#15803D]/40 bg-white text-[#15803D] hover:bg-[#15803D]/5'
                          : 'bg-[#15803D] text-white hover:bg-[#166534]'
                      }`}
                    >
                      Toute la phrase
                      {!nextBridge && <ArrowRight className="h-4 w-4" />}
                    </button>
                  </div>
                </div>
              )}

              {tempoStepOffer !== null && tempoStepOffer > bpm && !loopReadyToChain && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#15803D]/30 bg-[#15803D]/5 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-[#15803D]">Réussie à {bpm}</div>
                    <p className="text-xs text-[#1C1917]">
                      Montez d’un petit palier vers le tempo visé ({piece.targetBpm}) : c’est en
                      avançant par étapes qu’on ne reste pas bloqué au tempo lent.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      setBpm(tempoStepOffer);
                      setTempoStepOffer(null);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] whitespace-nowrap shrink-0"
                  >
                    Passer à {tempoStepOffer}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                </div>
              )}

              {suggestEarOnly && !settings.pureListeningMode && !loopReadyToChain && (
                <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#15803D]/30 bg-[#15803D]/5 px-4 py-3">
                  <div>
                    <div className="text-sm font-semibold text-[#15803D]">Réussie avec l’aiguille</div>
                    <p className="text-xs text-[#1C1917]">
                      Rejouez-la maintenant sans regarder l’écran : votre oreille doit pouvoir juger
                      seule. Le bilan dira si c’était juste.
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      onUpdateSettings({pureListeningMode: true});
                      setSuggestEarOnly(false);
                    }}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#15803D] px-4 py-2 text-xs font-semibold text-white hover:bg-[#166534] whitespace-nowrap shrink-0"
                  >
                    <Ear className="h-4 w-4" />
                    Cacher l’aiguille
                  </button>
                </div>
              )}

              {breakMinutes !== null && (
                <div className="mb-4 rounded-xl border border-[#1D4ED8]/25 bg-[#1D4ED8]/5 px-4 py-3" role="status">
                  <div className="text-sm font-semibold text-[#1E3A8A]">
                    Vous jouez depuis {breakMinutes} minutes : c’est le moment d’une pause.
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#1C1917]">
                    Posez le violon 3 à 5 minutes, relâchez les épaules, ouvrez et fermez la main
                    gauche. Le geste se fixe aussi pendant le repos, et les pauses évitent les tensions.
                  </p>
                  <p className="mt-1 text-xs font-medium leading-relaxed text-[#1E3A8A]">
                    Une douleur (poignet, épaule, cou, mâchoire) n’est jamais normale : arrêtez-vous,
                    et si elle revient, parlez-en à votre professeur.
                  </p>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        breakStore.set(takeBreak(breakStore.get()));
                        setBreakMinutes(null);
                      }}
                      className="min-h-[44px] rounded-lg bg-[#1E3A8A] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#1E40AF]"
                    >
                      Je fais une pause
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        breakStore.set(snoozeBreak(breakStore.get(), Date.now()));
                        setBreakMinutes(null);
                      }}
                      className="min-h-[44px] rounded-lg border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
                    >
                      Plus tard
                    </button>
                  </div>
                </div>
              )}

              {askSelfAssessment ? (
                <div>
                  <h2 className="font-display text-xl font-semibold text-[#1C1917]">Avant le bilan</h2>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#1C1917]">
                    Selon vous, quelle mesure était la moins juste ? S’écouter avant de lire le
                    verdict, c’est ce qui fait progresser le plus vite.
                  </p>
                  <div className="mt-3 flex flex-wrap gap-2">
                    {takeMeasures.map((m) => (
                      <button
                        key={m}
                        type="button"
                        onClick={() => setSelfAnswer(m)}
                        className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2 text-sm font-semibold text-[#1C1917] hover:border-[#9A3412] hover:text-[#9A3412]"
                      >
                        Mesure {m}
                      </button>
                    ))}
                    <button
                      type="button"
                      onClick={() => setSelfAnswer('aucune')}
                      className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-sm font-semibold text-[#15803D] hover:border-[#15803D]"
                    >
                      Tout m’a semblé juste
                    </button>
                  </div>
                  <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs">
                    <button
                      type="button"
                      onClick={() => setSelfAnswer('passe')}
                      className="min-h-[44px] font-semibold text-[#9A3412] underline-offset-2 hover:underline"
                    >
                      Voir le bilan directement
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setSelfAnswer('passe');
                        onUpdateSettings({askSelfAssessment: false});
                      }}
                      className="min-h-[44px] text-[#57534E] underline-offset-2 hover:underline"
                    >
                      Ne plus me poser la question
                    </button>
                  </div>
                </div>
              ) : (
              <>
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2 text-xs font-semibold">
                    {evaluation.shouldLoopMeasure.decision ? (
                      <>
                        <AlertTriangle className="h-4 w-4 text-[#B45309]" />
                        <span className="text-[#B45309]">
                          Mesure {evaluation.weakestMeasure} à reprendre
                        </span>
                      </>
                    ) : profileCheck && profileCheck.missing.length > 0 ? (
                      <>
                        <AlertTriangle className="h-4 w-4 text-[#B45309]" />
                        <span className="text-[#B45309]">
                          Justesse validée · {profileCheck.missing.join(' et ')} à soigner pour
                          valider au niveau {profile.shortLabel}
                        </span>
                      </>
                    ) : exerciseResult && !exerciseResult.validates && exerciseResult.missing.length > 0 ? (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-[#B45309]" />
                        <span className="text-[#B45309]">Phrase réussie · encore un effort pour valider l’étape</span>
                      </>
                    ) : (
                      <>
                        <CheckCircle2 className="h-4 w-4 text-[#15803D]" />
                        <span className="text-[#15803D]">
                          {piece.source === 'technique' ? 'Étape validée' : 'Phrase validée'}
                        </span>
                      </>
                    )}
                    {evaluation.isOfflineLocal && (
                      <>
                        <span aria-hidden="true" className="text-[#57534E]">
                          ·
                        </span>
                        <span className="inline-flex items-center gap-1 font-normal text-[#57534E]">
                          <WifiOff className="h-3.5 w-3.5" />
                          Évaluation locale (sans IA)
                        </span>
                      </>
                    )}
                  </div>
                  <h2 className="mt-1.5 font-display text-xl font-semibold text-[#1C1917]">
                    Bilan du professeur
                  </h2>
                  {selfComparison && (
                    <p className="mt-2 rounded-lg bg-[#F2ECE1] px-3 py-2 text-sm leading-snug text-[#1C1917]">
                      {selfComparison}
                    </p>
                  )}
                  {focus?.strength && (
                    <p className="mt-2 flex items-start gap-1.5 text-sm font-medium text-[#15803D]">
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                      {focus.strength}
                    </p>
                  )}
                  {focus && focus.priorities.length > 0 ? (
                    <div className="mt-3 rounded-xl border border-[#9A3412]/25 bg-[#9A3412]/5 p-3.5">
                      <div className="text-xs font-semibold uppercase tracking-wide text-[#9A3412]">
                        {focus.priorities.length > 1 ? 'À travailler maintenant, dans l’ordre' : 'À travailler maintenant'}
                      </div>
                      <ol className="mt-2 space-y-3">
                        {focus.priorities.map((p, idx) => {
                          const note = p.noteId ? piece.notes.find((n) => n.id === p.noteId) : undefined;
                          return (
                            <li key={p.kind + idx} className="text-sm leading-snug text-[#1C1917]">
                              <div className="font-semibold">
                                {focus.priorities.length > 1 ? `${idx + 1}. ` : ''}
                                {p.title}
                              </div>
                              <div className="mt-0.5">{p.action}</div>
                              {(note || (p.measure !== undefined && !evaluation.shouldLoopMeasure.decision && loopMeasure === null)) && (
                                <div className="mt-2 flex flex-wrap gap-2">
                                  {note && (
                                    <button
                                      type="button"
                                      onClick={() => handleSelectScoreNote(note)}
                                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
                                    >
                                      <Volume2 className="h-3.5 w-3.5 text-[#9A3412]" />
                                      Entendre la note juste
                                    </button>
                                  )}
                                  {p.measure !== undefined && !evaluation.shouldLoopMeasure.decision && loopMeasure === null && (
                                    <button
                                      type="button"
                                      onClick={() => handleActivateSmartLoop(p.measure!)}
                                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
                                    >
                                      <Repeat className="h-3.5 w-3.5 text-[#9A3412]" />
                                      Travailler la mesure {p.measure} lentement
                                    </button>
                                  )}
                                </div>
                              )}
                            </li>
                          );
                        })}
                      </ol>
                    </div>
                  ) : focus ? (
                    <p className="mt-2 text-sm text-[#1C1917]">
                      Rien à corriger sur cette prise : gardez ce son et ce placement.
                    </p>
                  ) : null}
                  {/* Le texte local répète le score : la carte de priorités le remplace. Celui de l'IA reste. */}
                  {!(evaluation.isOfflineLocal && focus) && (
                    <p className="mt-3 text-sm leading-relaxed text-[#57534E]">
                      {evaluation.teacherFeedback}
                    </p>
                  )}
                  {!evaluation.shouldLoopMeasure.decision &&
                    exerciseResult &&
                    exerciseResult.missing.length > 0 && (
                      <div className="mt-3 rounded-xl border border-[#B45309]/30 bg-[#B45309]/5 px-3.5 py-2.5 text-xs text-[#1C1917]">
                        <div className="font-semibold text-[#B45309]">Pour valider cette étape :</div>
                        <ul className="mt-1 space-y-0.5">
                          {exerciseResult.missing.map((m) => (
                            <li key={m}>• {m.charAt(0).toUpperCase() + m.slice(1)}.</li>
                          ))}
                        </ul>
                      </div>
                    )}
                </div>

                {evaluation.shouldLoopMeasure.decision ? (
                  <button
                    type="button"
                    onClick={() => handleActivateSmartLoop(evaluation.weakestMeasure)}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#7C2D12] whitespace-nowrap shrink-0 sm:w-auto"
                  >
                    <Repeat className="h-4 w-4 shrink-0" />
                    Répéter lentement la mesure {evaluation.weakestMeasure}
                  </button>
                ) : onSelectPiece && pillarProgression.next && (exerciseResult?.validates ?? false) ? (
                  <button
                    type="button"
                    onClick={() => onSelectPiece(pillarProgression.next!)}
                    className="inline-flex min-h-[44px] w-full max-w-full items-center justify-center gap-2 rounded-xl bg-[#15803D] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#166534] shrink-0 sm:w-auto"
                  >
                    <span className="truncate">
                      Exercice suivant · {pillarProgression.next.title}
                    </span>
                    <ArrowRight className="h-4 w-4 shrink-0" />
                  </button>
                ) : null}
              </div>

              {(sessionNext || sessionFinished) && (
                <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-3">
                  <span className="min-w-0 text-xs leading-relaxed text-[#57534E]">
                    {sessionNext ? (
                      <>
                        <span className="font-semibold text-[#1C1917]">Séance du jour.</span> Ensuite :{' '}
                        {STEP_LABELS[sessionNext.kind].toLowerCase()}, {sessionNext.piece.title}
                      </>
                    ) : (
                      <span className="font-semibold text-[#15803D]">
                        Séance du jour terminée. Bravo, vous pouvez poser le violon.
                      </span>
                    )}
                  </span>
                  {sessionNext && onOpenSessionStep && (
                    <button
                      type="button"
                      onClick={() => onOpenSessionStep(sessionNext)}
                      className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-xl border border-[#9A3412]/40 bg-white px-3.5 py-2 text-xs font-semibold text-[#9A3412] hover:bg-[#9A3412]/5"
                    >
                      Étape suivante
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              )}

              {activeNotes.some(isChord) && (
                <p className="mt-3 text-xs leading-relaxed text-[#57534E]">
                  Ce bilan ne porte que sur les notes seules : les doubles cordes et les accords de ce passage
                  n’ont pas été notés. Réécoutez votre prise et comparez-les au modèle.
                </p>
              )}

              {/* Side-by-side Ear Comparison: Own Recorded Take vs Tuned Reference */}
              {takeAudioUrl && (
                <div className="mt-4 flex flex-wrap items-center gap-2.5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3">
                  <span className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                    <Headphones className="h-4 w-4 text-[#9A3412]" />
                    Comparaison auditive :
                  </span>
                  <button
                    type="button"
                    onClick={handleTogglePlayOwnTake}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                      isPlayingTake
                        ? 'bg-[#1C1917] text-white'
                        : 'border border-[#E4DBCD] bg-white text-[#1C1917] hover:bg-[#F2ECE1]'
                    }`}
                  >
                    {isPlayingTake ? (
                      <>
                        <Square className="h-3.5 w-3.5" />
                        Arrêter ma prise
                      </>
                    ) : (
                      <>
                        <Play className="h-3.5 w-3.5 text-[#9A3412]" />
                        Réécouter ma prise
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => handlePlayReference()}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap"
                  >
                    <Volume2 className="h-3.5 w-3.5 text-[#9A3412]" />
                    {isPlayingRef ? 'Arrêter la référence' : 'Comparer à la référence'}
                  </button>
                </div>
              )}

              <details className="group mt-4 rounded-xl border border-[#E4DBCD] bg-white">
                <summary className="flex min-h-[44px] cursor-pointer list-none items-center justify-between gap-2 px-3.5 py-2 text-sm font-semibold text-[#57534E] hover:text-[#1C1917]">
                  Détail de la prise : scores et toutes les notes
                  <ChevronDown className="h-4 w-4 transition-transform group-open:rotate-180" />
                </summary>
                <div className="border-t border-[#E4DBCD] px-3.5 pb-3.5">
              <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                {rubricItems.map((item) => {
                  if (!item.evaluated) {
                    return (
                      <div
                        key={item.label}
                        className="rounded-xl border border-dashed border-[#E4DBCD] bg-[#F9F6F0] p-3"
                      >
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-xs font-medium text-[#57534E]">{item.label}</span>
                          <span className="font-mono text-base font-semibold text-[#78716C]">—</span>
                        </div>
                        <div className="mt-2 text-[11px] leading-snug text-[#78716C]">
                          Rien d’indiqué sur la partition
                        </div>
                      </div>
                    );
                  }
                  const pct = item.data.normalized;
                  const tone =
                    pct >= 75
                      ? 'text-[#15803D] bg-[#15803D]'
                      : pct >= 50
                        ? 'text-[#B45309] bg-[#B45309]'
                        : 'text-[#B91C1C] bg-[#B91C1C]';
                  const [textTone, barTone] = tone.split(' ');
                  return (
                    <div
                      key={item.label}
                      className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3"
                    >
                      <div className="flex items-baseline justify-between gap-2">
                        <span className="text-xs font-medium text-[#57534E]">{item.label}</span>
                        <span className={`font-mono text-base font-semibold tabular-nums ${textTone}`}>
                          {pct} %
                        </span>
                      </div>
                      <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#E4DBCD]">
                        <div className={`h-full rounded-full ${barTone}`} style={{width: `${pct}%`}} />
                      </div>
                    </div>
                  );
                })}
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 border-t border-[#E4DBCD] pt-4 sm:grid-cols-2">
                <div className="space-y-2">
                  <div className="text-xs font-semibold text-[#57534E]">Vérifications calibrées</div>
                  <div className="flex items-center justify-between text-sm">
                    <span>Respect des dynamiques</span>
                    <span
                      className={`font-medium ${
                        evaluation.dynamicsRespected.decision ? 'text-[#15803D]' : 'text-[#B45309]'
                      }`}
                    >
                      {!dynamicsWritten
                        ? 'Non indiquées'
                        : evaluation.dynamicsRespected.decision
                          ? '✓ Respectées'
                          : '▲ À accentuer'}
                    </span>
                  </div>
                  <div className="flex items-center justify-between text-sm">
                    <span>Coup d’archet / Articulation</span>
                    <span
                      className={`font-medium ${
                        evaluation.articulationRespected.decision
                          ? 'text-[#15803D]'
                          : 'text-[#B45309]'
                      }`}
                    >
                      {!articulationWritten
                        ? 'Non indiqué'
                        : evaluation.articulationRespected.decision
                          ? '✓ Conforme'
                          : '▲ À préciser'}
                    </span>
                  </div>
                  {/* Le bilan local donne des fiabilités fixes : on ne les affiche pas comme une mesure. */}
                  {!evaluation.isOfflineLocal && (
                    <div className="flex items-center justify-between text-sm">
                      <span>Fiabilité de l’analyse</span>
                      <span className="font-mono text-[#57534E] tabular-nums">
                        {Math.round(evaluation.recommendedAction.confidence * 100)} %
                      </span>
                    </div>
                  )}
                  <div className="flex items-center justify-between text-sm">
                    <span>Action recommandée</span>
                    <span className="font-medium text-[#9A3412]">
                      {evaluation.shouldLoopMeasure.decision ? 'Répétition ciblée' : 'Étape suivante'}
                    </span>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="text-xs font-semibold text-[#57534E]">Notes à surveiller</div>
                  <ul className="space-y-1 text-sm text-[#1C1917]">
                    {evaluation.specificTips.map((tip, idx) => (
                      <li key={idx} className="leading-snug">
                        • {tip}
                      </li>
                    ))}
                  </ul>
                </div>
              </div>
                </div>
              </details>
              </>
              )}
            </div>
          )}
        </div>

        <div className="space-y-4 lg:col-span-4">
          <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5">
            <h2 className="font-display text-lg font-semibold text-[#1C1917]">Pupitre de travail</h2>

            {/* 3 Play Modes: Métronome / Mode Attente / Souple */}
            <div className="mt-3">
              <div className="text-xs font-medium text-[#57534E]">Comment avance la partition</div>
              <div className="mt-1.5 grid grid-cols-3 gap-1 rounded-xl bg-[#F2ECE1] p-1">
                {(
                  [
                    {id: 'metronome', label: 'Métronome'},
                    {id: 'wait', label: 'Attente'},
                    {id: 'flexible', label: 'Souple'},
                  ] as const
                ).map((mode) => (
                  <button
                    key={mode.id}
                    type="button"
                    disabled={phase === 'listening' || phase === 'countdown'}
                    aria-pressed={playMode === mode.id}
                    onClick={() => setPlayMode(mode.id)}
                    className={`min-h-[44px] rounded-lg px-2 py-1 text-xs font-semibold transition-colors whitespace-nowrap ${
                      playMode === mode.id
                        ? 'bg-white text-[#9A3412] shadow-sm'
                        : 'text-[#57534E] hover:text-[#1C1917]'
                    }`}
                  >
                    {mode.label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs leading-snug text-[#57534E]">
                {playMode === 'wait'
                  ? 'Le curseur attend que chaque note soit tenue juste avant d’avancer.'
                  : playMode === 'flexible'
                    ? 'Suit votre jeu : avance dès que vous changez de note.'
                    : 'Avance régulièrement à la vitesse choisie.'}
              </p>
            </div>

            {needsLevelSetup && (
              <div className="mt-4 rounded-xl border border-[#B45309]/30 bg-[#B45309]/5 p-3 text-xs leading-relaxed text-[#1C1917]">
                Cet exercice demande des nuances (piano, forte). Pour qu’elles soient bien jugées,
                réglez d’abord votre niveau sonore : 2 secondes sur une corde à vide.
                <button
                  type="button"
                  disabled={isCalibrating || takeInProgress}
                  onClick={handleCalibrateMf}
                  className="mt-2 flex min-h-[40px] w-full items-center justify-center rounded-lg bg-[#B45309] px-3 py-2 text-xs font-semibold text-white hover:bg-[#92400E] disabled:opacity-60"
                >
                  {isCalibrating ? 'Écoute de votre son…' : 'Régler mon niveau sonore'}
                </button>
              </div>
            )}

            <div className="mt-4 space-y-2.5">
              {phase === 'countdown' || phase === 'listening' ? (
                <button
                  type="button"
                  onClick={handleStopListening}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#292524]"
                >
                  <Square className="h-4 w-4" />
                  Arrêter l’écoute
                </button>
              ) : (
                <button
                  type="button"
                  disabled={phase === 'evaluating' || isStartingTake}
                  onClick={handleStartLivePhrase}
                  className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12] disabled:opacity-50"
                >
                  <Mic className="h-4 w-4" />
                  {loopRange !== null
                    ? `Jouer ${rangeObjectLabel(loopRange)} au micro`
                    : playMode === 'wait'
                      ? 'Jouer au micro (la partition attend chaque note)'
                      : 'Jouer la phrase au micro'}
                </button>
              )}

              <button
                type="button"
                onClick={() => handlePlayReference()}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2.5 text-sm font-medium text-[#1C1917] transition-colors hover:bg-[#F2ECE1]"
              >
                {isPlayingRef ? (
                  <>
                    <Square className="h-4 w-4 text-[#9A3412]" />
                    Arrêter la référence
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 text-[#9A3412]" />
                    Écouter le modèle ({bpm} battements/min)
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={phase === 'evaluating' || phase === 'listening' || phase === 'countdown'}
                onClick={handleGuidedAttemptWithoutMic}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-xs font-medium text-[#57534E] transition-colors hover:bg-[#F9F6F0] hover:text-[#1C1917] disabled:opacity-50"
              >
                <Gauge className="h-3.5 w-3.5" />
                Essai guidé sans micro (tester le bilan)
              </button>
            </div>

            <div className="mt-5 border-t border-[#E4DBCD] pt-4">
              <div className="flex items-center justify-between text-xs">
                <span className="font-medium text-[#57534E]">Vitesse (battements par minute)</span>
                <span className="font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                  {bpm}{' '}
                  <span className="font-normal text-[#57534E]">(but : {piece.targetBpm})</span>
                </span>
              </div>
              <input
                type="range"
                min={40}
                max={140}
                step={2}
                value={bpm}
                onChange={(e) => setBpm(Number(e.target.value))}
                aria-label="Tempo en battements par minute"
                className="mt-2 h-2 w-full cursor-pointer accent-[#9A3412]"
              />
              <div className="mt-2 grid grid-cols-3 gap-1.5">
                {[0.65, 0.8, 1].map((ratio) => {
                  const val = Math.round(piece.targetBpm * ratio);
                  return (
                    <button
                      key={ratio}
                      type="button"
                      onClick={() => setBpm(val)}
                      className="min-h-[44px] w-full min-w-0 truncate rounded-lg bg-[#F2ECE1] px-1.5 py-1 text-center font-mono text-xs text-[#1C1917] hover:bg-[#E4DBCD] tabular-nums"
                    >
                      {Math.round(ratio * 100)} % ({val})
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mt-5 space-y-2.5 border-t border-[#E4DBCD] pt-4">
              <button
                type="button"
                aria-pressed={droneActive}
                onClick={() => setDroneActive((d) => !d)}
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                  droneActive
                    ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412]'
                    : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917]'
                }`}
              >
                <span className="flex items-center gap-2 font-medium">
                  <Volume2 className="h-4 w-4" />
                  Note tenue (bourdon) : {midiToFrenchLabel(piece.droneMidi ?? 69, writtenWithFlat({midi: piece.droneMidi ?? 69}, piece.sharpsOrFlats))}
                </span>
                <span className="text-xs font-semibold">{droneActive ? 'Actif' : 'Inactif'}</span>
              </button>

              <button
                type="button"
                aria-pressed={settings.metronomeEnabled}
                onClick={() =>
                  onUpdateSettings({metronomeEnabled: !settings.metronomeEnabled})
                }
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                  settings.metronomeEnabled
                    ? 'border-[#1C1917] bg-[#1C1917]/5 text-[#1C1917]'
                    : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#57534E]'
                }`}
              >
                <span className="font-medium">Métronome</span>
                <span className="text-xs font-semibold">
                  {settings.metronomeEnabled ? 'Actif' : 'Inactif'}
                </span>
              </button>
              <button
                type="button"
                aria-pressed={!!settings.accompanimentEnabled}
                onClick={() => onUpdateSettings({accompanimentEnabled: !settings.accompanimentEnabled})}
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                  settings.accompanimentEnabled
                    ? 'border-[#1C1917] bg-[#1C1917]/5 text-[#1C1917]'
                    : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#57534E]'
                }`}
              >
                <span className="font-medium">Accompagnement au piano</span>
                <span className="text-xs font-semibold">
                  {settings.accompanimentEnabled ? 'Actif' : 'Inactif'}
                </span>
              </button>
              {settings.accompanimentEnabled && (
                <div className="space-y-2 px-1">
                  <p className="text-xs text-[#57534E]">
                    Des accords simples, déduits de la mélodie (pas la partie de piano du compositeur).
                    Ils jouent avec le modèle et pendant les prises au métronome.
                  </p>
                  <button
                    type="button"
                    disabled={takeInProgress}
                    onClick={handleToggleAccompLoop}
                    className="inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-50"
                  >
                    {isPlayingAccompLoop ? <Square className="h-4 w-4" /> : <Repeat className="h-4 w-4 text-[#9A3412]" />}
                    {isPlayingAccompLoop
                      ? 'Arrêter l’accompagnement'
                      : `Jouer avec lui en boucle${loopRange ? ` (${rangeLabel(loopRange).toLowerCase()})` : ''}`}
                  </button>
                </div>
              )}
              {(settings.metronomeEnabled || droneActive || settings.accompanimentEnabled) && (
                <p className="px-1 text-xs text-[#57534E]">
                  Le micro entend aussi{' '}
                  {[
                    droneActive ? 'le bourdon' : null,
                    settings.metronomeEnabled ? 'le métronome' : null,
                    settings.accompanimentEnabled ? 'le piano' : null,
                  ]
                    .filter(Boolean)
                    .join(', ')
                    .replace(/, ([^,]*)$/, ' et $1')}{' '}
                  : avec des écouteurs, le bilan est plus fiable.
                </p>
              )}

              <button
                type="button"
                aria-pressed={settings.pureListeningMode}
                onClick={() =>
                  onUpdateSettings({pureListeningMode: !settings.pureListeningMode})
                }
                className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3.5 py-2.5 text-sm transition-colors ${
                  settings.pureListeningMode
                    ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412]'
                    : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917]'
                }`}
              >
                <span className="flex items-center gap-2 font-medium">
                  {settings.pureListeningMode ? (
                    <Ear className="h-4 w-4" />
                  ) : (
                    <Eye className="h-4 w-4" />
                  )}
                  Jouer à l’oreille (cacher l’aiguille)
                </span>
                <span className="text-xs font-semibold">
                  {settings.pureListeningMode ? 'Actif' : 'Inactif'}
                </span>
              </button>

              <button
                type="button"
                disabled={isCalibrating || takeInProgress}
                onClick={handleCalibrateMf}
                className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2.5 text-sm text-[#1C1917] hover:bg-[#F9F6F0] disabled:opacity-60"
              >
                <span className="font-medium">
                  {isCalibrating ? 'Écoute de votre son…' : 'Régler mon niveau sonore'}
                </span>
                <span className="text-xs text-[#57534E]">
                  {settings.mfCalibratedIso ? 'Réglé' : 'À faire'}
                </span>
              </button>

              {droneActive && (
                <p className="text-[12px] leading-snug text-[#57534E]">
                  Le bourdon se tait pendant que vous jouez au micro, pour que seul votre violon
                  soit écouté.
                </p>
              )}
              {calibrationMsg && (
                <p className="text-xs text-[#57534E]">{calibrationMsg}</p>
              )}
            </div>
          </div>

          {/* Live Tablet Pupitre Pairing Card with QR Code */}
          <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
                <Tablet className="h-4 w-4" />
                Afficher sur une tablette
              </div>
              {pupitreSharing && (
                <span
                  className={`inline-flex items-center gap-1 text-xs font-semibold ${
                    pupitreStatus === 'connected' ? 'text-[#15803D]' : 'text-[#B45309]'
                  }`}
                >
                  {pupitreStatus === 'connected' ? (
                    <Wifi className="h-3.5 w-3.5" />
                  ) : (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                  )}
                  {pupitreStatus === 'connected'
                    ? 'Tablette reliée'
                    : pupitreStatus === 'reconnecting'
                      ? 'Liaison fragile…'
                      : pupitreStatus === 'connecting'
                        ? 'Liaison…'
                        : 'En attente'}
                </span>
              )}
            </div>

            {pupitreError && (
              <div className="mt-3 rounded-xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 p-3 text-xs text-[#B91C1C]">
                {pupitreError}
              </div>
            )}

            {!pupitreSharing ? (
              <>
                <p className="mt-2 text-xs leading-relaxed text-[#57534E]">
                  Posez une tablette sur votre pupitre : la partition s’y affiche en grand et suit
                  votre jeu. Il suffit que le téléphone et la tablette soient sur le même Wi-Fi,
                  puis de scanner deux codes, l’un après l’autre.
                </p>
                <button
                  type="button"
                  onClick={() => void startPupitreSharing()}
                  className="mt-3 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2.5 text-xs font-semibold text-[#1C1917] transition-colors hover:bg-[#F2ECE1]"
                >
                  <Tablet className="h-4 w-4 text-[#9A3412]" />
                  {pupitreError ? 'Recommencer le jumelage' : 'Partager vers une tablette'}
                </button>
              </>
            ) : tabletConnected ? (
              <div className="mt-3 space-y-3">
                <p className="text-xs leading-relaxed text-[#57534E]">
                  La tablette affiche la partition et suit votre jeu. Gardez les deux appareils
                  sur le même Wi-Fi ; si la liaison se coupe, refaites le jumelage.
                </p>
                <button
                  type="button"
                  onClick={stopPupitreSharing}
                  className="flex min-h-[40px] w-full items-center justify-center rounded-xl border border-[#E4DBCD] bg-[#F2ECE1] px-3 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#E4DBCD]"
                >
                  Arrêter le partage
                </button>
              </div>
            ) : scanningTabletAnswer ? (
              <div className="mt-3">
                <Suspense fallback={<p className="text-xs text-[#57534E]">Ouverture de l’appareil photo…</p>}>
                <QrScanner
                  title="Étape 2 · Scanner la tablette"
                  hint="Visez le QR code affiché par la tablette."
                  onResult={handleTabletAnswerScanned}
                  onCancel={() => setScanningTabletAnswer(false)}
                />
                </Suspense>
              </div>
            ) : (
              <div className="mt-3 space-y-3">
                <div className="flex flex-col items-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3 text-center">
                  <div className="mb-2 text-xs font-semibold text-[#1C1917]">
                    Étape 1 · Scannez ce code avec la tablette
                  </div>
                  {pupitreQrDataUrl ? (
                    <img
                      src={pupitreQrDataUrl}
                      alt="QR code de jumelage du pupitre tablette"
                      className="h-48 w-48 rounded-lg border border-[#E4DBCD] bg-[#FFFDF9] p-1"
                    />
                  ) : (
                    <div className="flex h-48 w-48 items-center justify-center">
                      <RefreshCw className="h-6 w-6 animate-spin text-[#9A3412]" />
                    </div>
                  )}
                  <div className="mt-2 text-xs leading-relaxed text-[#57534E]">
                    Sur la tablette, visez ce code avec l’appareil photo, ou ouvrez L’Archet et touchez « Tablette sur le pupitre ».
                  </div>
                </div>

                <button
                  type="button"
                  disabled={!pupitreOfferUrl || pupitreStatus === 'connecting'}
                  onClick={() => setScanningTabletAnswer(true)}
                  className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2.5 text-xs font-semibold text-white hover:bg-[#7C2D12] disabled:opacity-50"
                >
                  {pupitreStatus === 'connecting' ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Liaison avec la tablette…
                    </>
                  ) : (
                    <>
                      <Camera className="h-4 w-4" />
                      Étape 2 · Scanner le code de la tablette
                    </>
                  )}
                </button>

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={!pupitreOfferUrl}
                    onClick={handleCopyPupitreLink}
                    className="flex min-h-[40px] w-full min-w-0 items-center justify-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#F9F6F0] disabled:opacity-50 whitespace-nowrap"
                  >
                    {copiedLink ? (
                      <>
                        <Check className="h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                        Lien copié
                      </>
                    ) : (
                      <>
                        <Copy className="h-3.5 w-3.5 shrink-0 text-[#9A3412]" />
                        Copier le lien
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={stopPupitreSharing}
                    className="flex min-h-[40px] w-full items-center justify-center rounded-xl border border-[#E4DBCD] bg-[#F2ECE1] px-3 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#E4DBCD] whitespace-nowrap"
                  >
                    Annuler
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
      {/* Téléphone : le bouton principal reste sous le pouce, au-dessus de la barre d'onglets.
          my-0 : le parent espace ses enfants (space-y), la barre flottait sinon 24 px trop haut. */}
      <div className="studio-thumb-bar fixed inset-x-0 z-30 my-0 border-t border-[#E4DBCD] bg-[#FFFDF9]/95 px-3 py-2 backdrop-blur-md lg:hidden">
        {phase === 'countdown' || phase === 'listening' ? (
          <button
            type="button"
            onClick={handleStopListening}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] px-4 py-3 text-sm font-semibold text-white"
          >
            <Square className="h-4 w-4" />
            Arrêter l’écoute
          </button>
        ) : (
          <button
            type="button"
            disabled={phase === 'evaluating' || isStartingTake}
            onClick={handleStartLivePhrase}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-4 py-3 text-sm font-semibold text-white disabled:opacity-50"
          >
            <Mic className="h-4 w-4" />
            {phase === 'evaluating'
              ? 'Analyse de votre jeu…'
              : loopRange !== null
                ? `Jouer ${rangeObjectLabel(loopRange)} au micro`
                : 'Jouer au micro'}
          </button>
        )}
      </div>
      <div className="h-16 lg:hidden" aria-hidden="true" />
    </div>
  );
};
