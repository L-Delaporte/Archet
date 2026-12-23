import React, {Suspense, useEffect, useMemo, useRef, useState, useSyncExternalStore} from 'react';
import {createPortal} from 'react-dom';
import {
  ArrowRight,
  X,
  BookOpen,
  CheckCircle2,
  Circle,
  House,
  Mic,
  Music,
  Play,
  Sliders,
  Tablet,
} from 'lucide-react';
import {PEDAGOGICAL_PROFILES, PILLAR_META, withBuiltInRepertoire} from './data/curriculum';
import {TECHNICAL_EXERCISES} from './data/techniquePath';
import {
  clampStartLevel,
  localDayKey,
  nextPathExercise,
  nextPlayableExercise,
  validatedIds,
  withPass,
} from './services/techniqueProgress';
import {
  DriveAuthError,
  deleteDriveCopy,
  disconnectDrive,
  hasValidDriveToken,
  isDriveConfigured,
  loadDriveMeta,
  preloadGoogleSignIn,
  requestDriveToken,
  syncWithDrive,
  type DriveMeta,
} from './services/driveSync';
import {
  loadCompletedExercises,
  loadLessonReports,
  loadPracticeHistory,
  loadRepertoire,
  loadSettings,
  saveCompletedExercises,
  saveLessonReports,
  savePracticeHistory,
  saveRepertoire,
  saveSettings,
  type RestoredData,
} from './services/storage';
import type {
  AppSettings,
  LessonReport,
  PracticeSessionRecord,
  ScorePiece,
  WorkPoint,
} from './types';
import {eraseAllLocalData, kvGet, kvSet} from './services/localDb';
import {HISTORY_LIMIT} from './services/syncMerge';
import {privacyPageUrl} from './services/privacy';
import {clearAllMediaFromIdb} from './services/mediaStore';
import {
  emptyTrash,
  loadTrash,
  purgeTrashEntry,
  takeFromTrash,
  trashLesson,
  trashPiece,
  type TrashEntry,
} from './services/trash';
import {
  getLessonComposer,
  discardLessonRecording,
  subscribeLessonComposer,
} from './services/lessonRecorder';
import {DiapasonControl} from './components/DiapasonControl';
import {LevelPicker, settingsForProfile} from './components/LevelPicker';
import {Modal} from './components/Modal';
import {WorkPointsHistory} from './components/WorkPointsHistory';
import {OfflineIndicator, PWAInstallButton} from './components/PWAInstall';
import {PracticeStudio} from './components/PracticeStudio';
import {ProgressAnalytics} from './components/ProgressAnalytics';
import {TechniqueView} from './components/TechniqueView';
import {lazyWithReload} from './services/lazyWithReload';
import {clearStorageError, useStorageError} from './services/storageHealth';
import {useOtherTabsOpen} from './services/tabPresence';
import {loopStartIn} from './services/loopRange';
import {buildDailySession, entriesBefore, nextSessionStep, type SessionStep} from './services/dailySession';
import {baseExerciseId} from './services/scaleVariations';
import {DailySessionCard} from './components/DailySessionCard';

// Écrans rarement ouverts : chargés seulement quand on en a besoin.
const RepertoireView = lazyWithReload(() =>
  import('./components/RepertoireView').then((m) => ({default: m.RepertoireView})),
);
const LessonsView = lazyWithReload(() =>
  import('./components/LessonsView').then((m) => ({default: m.LessonsView})),
);
const SettingsView = lazyWithReload(() =>
  import('./components/SettingsView').then((m) => ({default: m.SettingsView})),
);
const TabletPupitreView = lazyWithReload(() =>
  import('./components/TabletPupitreView').then((m) => ({default: m.TabletPupitreView})),
);

export type DriveSyncStatus = 'idle' | 'needs_auth' | 'syncing' | 'synced' | 'offline' | 'error';

type AppTab = 'pupitre' | 'technique' | 'repertoire' | 'cours' | 'reglages';

/** Carte de bienvenue du premier lancement, masquée une fois fermée (sur cet appareil). */
const WELCOME_DISMISSED_KEY = 'larchet_v1_welcome_dismissed';

import heroImageUrl from './assets/images/hero-violon.webp';
import heroImageSmallUrl from './assets/images/hero-violon-640.webp';

/** Remonte en haut de page (sans animation si l'utilisateur a demandé moins de mouvement). */
function scrollToTop() {
  const reduce =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  window.scrollTo({top: 0, behavior: reduce ? 'auto' : 'smooth'});
}

function formatClock(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function LoadingScreen() {
  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F9F6F0] text-sm text-[#57534E]">
      Chargement…
    </div>
  );
}

export default function App() {
  const storageError = useStorageError();
  const otherTabsOpen = useOtherTabsOpen();
  const [tabsWarningDismissed, setTabsWarningDismissed] = useState(false);
  const [activeTab, setActiveTab] = useState<AppTab>('pupitre');
  const [activePiece, setActivePiece] = useState<ScorePiece | null>(null);
  const [activeLoopMeasure, setActiveLoopMeasure] = useState<number | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [homeDialog, setHomeDialog] = useState<'diapason' | 'level' | 'points' | null>(null);
  // Bandeau « Annuler » après une validation ou une suppression
  const [undoToast, setUndoToast] = useState<{message: string; onUndo: () => void} | null>(null);
  const undoTimerRef = useRef<number | null>(null);
  const [welcomeDismissed, setWelcomeDismissed] = useState<boolean>(
    () => kvGet<boolean>(WELCOME_DISMISSED_KEY) === true,
  );

  // QR du téléphone lu par l'appareil photo de la tablette : ?pupitre=<offre WebRTC>.
  // L'offre ne sert qu'une fois : on la retire aussitôt de l'URL pour qu'un rechargement ne la rejoue pas.
  const initialPupitreParam = useMemo(() => {
    const url = new URL(window.location.href);
    const offer = url.searchParams.get('pupitre');
    if (offer === null) return null;
    url.searchParams.delete('pupitre');
    window.history.replaceState({}, '', url.toString());
    return /^[A-Za-z0-9_-]{20,}$/.test(offer) ? offer : '';
  }, []);
  const [tabletPupitreOpen, setTabletPupitreOpen] = useState<boolean>(
    initialPupitreParam !== null,
  );
  const [tabletPupitreCode, setTabletPupitreCode] = useState<string>(initialPupitreParam ?? '');

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [repertoire, setRepertoire] = useState<ScorePiece[]>(() => loadRepertoire());
  const [lessons, setLessons] = useState<LessonReport[]>(() => loadLessonReports());
  const [history, setHistory] = useState<PracticeSessionRecord[]>(() => loadPracticeHistory());
  const [completedExercises, setCompletedExercises] = useState<string[]>(() =>
    loadCompletedExercises(),
  );
  const [trash, setTrash] = useState<TrashEntry[]>(() => loadTrash());
  // Répertoire affiché : celui de l'élève + les airs progressifs fournis avec l'app
  const fullRepertoire = useMemo(() => withBuiltInRepertoire(repertoire), [repertoire]);
  const lessonComposer = useSyncExternalStore(subscribeLessonComposer, getLessonComposer);

  // Synchro Google Drive (optionnelle). Les données vivent d'abord sur l'appareil.
  const [driveMeta, setDriveMeta] = useState<DriveMeta>(() => loadDriveMeta());
  const [driveStatus, setDriveStatus] = useState<DriveSyncStatus>(() =>
    loadDriveMeta().connected ? 'needs_auth' : 'idle',
  );
  const [driveError, setDriveError] = useState<string | null>(null);
  const driveSyncTimerRef = useRef<number | null>(null);
  const driveSyncingRef = useRef(false);
  const driveDirtyRef = useRef(false);
  const driveMetaRef = useRef(driveMeta);
  driveMetaRef.current = driveMeta;

  const applyRestoredData = (data: RestoredData) => {
    setSettings(data.settings);
    setRepertoire(data.repertoire);
    setLessons(data.lessons);
    setHistory(data.history);
    setCompletedExercises(data.completedExercises);
  };

  /** Synchronise avec Drive. `interactive` : déclenché par un clic, peut ouvrir la fenêtre Google. */
  const runDriveSync = async (interactive: boolean): Promise<void> => {
    if (driveSyncingRef.current) {
      driveDirtyRef.current = true;
      return;
    }
    if (!hasValidDriveToken()) {
      if (!interactive) {
        setDriveStatus('needs_auth');
        return;
      }
      await requestDriveToken();
    }
    driveSyncingRef.current = true;
    driveDirtyRef.current = false;
    setDriveStatus('syncing');
    setDriveError(null);
    try {
      // L'interface est mise à jour dès que la fusion est enregistrée ici, avant l'envoi.
      await syncWithDrive(applyRestoredData);
      setDriveMeta(loadDriveMeta());
      setDriveStatus('synced');
    } catch (err) {
      if (err instanceof DriveAuthError) {
        setDriveStatus('needs_auth');
      } else {
        setDriveStatus(typeof navigator !== 'undefined' && !navigator.onLine ? 'offline' : 'error');
        setDriveError(err instanceof Error ? err.message : 'Erreur de synchronisation Google Drive.');
      }
      throw err;
    } finally {
      driveSyncingRef.current = false;
    }
    if (driveDirtyRef.current) scheduleDriveSync();
  };

  /** Après une modification locale : synchro différée si Drive est relié et la session valide. */
  const scheduleDriveSync = () => {
    if (!driveMetaRef.current.connected) return;
    if (driveSyncTimerRef.current !== null) window.clearTimeout(driveSyncTimerRef.current);
    driveSyncTimerRef.current = window.setTimeout(() => {
      driveSyncTimerRef.current = null;
      void runDriveSync(false).catch(() => {});
    }, 4000);
  };

  useEffect(() => {
    preloadGoogleSignIn();
  }, []);

  // Resynchroniser au retour sur l'app ou au retour du réseau (si la session Google est valide).
  useEffect(() => {
    const trigger = () => {
      if (!driveMetaRef.current.connected || !hasValidDriveToken()) return;
      if (document.visibilityState !== 'visible') return;
      void runDriveSync(false).catch(() => {});
    };
    window.addEventListener('online', trigger);
    document.addEventListener('visibilitychange', trigger);
    return () => {
      window.removeEventListener('online', trigger);
      document.removeEventListener('visibilitychange', trigger);
      if (driveSyncTimerRef.current !== null) window.clearTimeout(driveSyncTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleConnectDrive = async () => {
    await requestDriveToken({forceConsent: true});
    const meta = {...loadDriveMeta(), connected: true};
    driveMetaRef.current = meta;
    setDriveMeta(meta);
    await runDriveSync(true);
  };

  const handleSyncDriveNow = async () => {
    await runDriveSync(true);
  };

  const handleDisconnectDrive = () => {
    disconnectDrive();
    const meta = loadDriveMeta();
    driveMetaRef.current = meta;
    setDriveMeta(meta);
    setDriveStatus('idle');
    setDriveError(null);
  };

  const profile = PEDAGOGICAL_PROFILES[settings.profile];
  const pathStartLevel = clampStartLevel(settings.pathStartLevel);
  const [focusExerciseId, setFocusExerciseId] = useState<string | null>(null);
  const validatedCount = useMemo(() => {
    const ids = validatedIds(completedExercises);
    return TECHNICAL_EXERCISES.filter((e) => ids.has(e.id)).length;
  }, [completedExercises]);

  const handleUpdateSettings = (partial: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = {...prev, ...partial};
      saveSettings(next);
      return next;
    });
    scheduleDriveSync();
  };

  const handleSavePiece = (piece: ScorePiece) => {
    setRepertoire((prev) => {
      const exists = prev.some((p) => p.id === piece.id);
      const next = exists ? prev.map((p) => (p.id === piece.id ? piece : p)) : [piece, ...prev];
      saveRepertoire(next);
      return next;
    });
    scheduleDriveSync();
  };

  /** Affiche le bandeau « Annuler » pendant 12 s (7 s laissaient trop peu de temps pour réagir). */
  const showUndo = (message: string, onUndo: () => void) => {
    if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
    setUndoToast({message, onUndo});
    undoTimerRef.current = window.setTimeout(() => setUndoToast(null), 12_000);
  };

  const handleDeletePiece = (id: string) => {
    const piece = repertoire.find((p) => p.id === id);
    if (!piece) return;
    const entry = trashPiece(piece);
    setTrash(loadTrash());
    setRepertoire((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveRepertoire(next);
      return next;
    });
    scheduleDriveSync();
    showUndo(`« ${piece.title} » mis à la corbeille`, () => handleRestoreFromTrash(entry.id));
  };

  /** Remet un élément de la corbeille à sa place. */
  const handleRestoreFromTrash = (entryId: string) => {
    const entry = takeFromTrash(entryId);
    setTrash(loadTrash());
    if (!entry) return;
    if (entry.kind === 'lesson') {
      setLessons((prev) => {
        if (prev.some((l) => l.id === entry.lesson.id)) return prev;
        const next = [entry.lesson, ...prev].sort((a, b) => b.dateIso.localeCompare(a.dateIso));
        saveLessonReports(next);
        return next;
      });
    } else {
      setRepertoire((prev) => {
        if (prev.some((p) => p.id === entry.piece.id)) return prev;
        const next = [entry.piece, ...prev];
        saveRepertoire(next);
        return next;
      });
    }
    setUndoToast(null);
    scheduleDriveSync();
  };

  const usedItemIds = () =>
    new Set<string>([...lessons.map((l) => l.id), ...repertoire.map((p) => p.id)]);

  const handlePurgeTrashEntry = (entryId: string) => {
    purgeTrashEntry(entryId, usedItemIds());
    setTrash(loadTrash());
  };

  const handleEmptyTrash = () => {
    emptyTrash(usedItemIds());
    setTrash(loadTrash());
  };

  const handleAddLesson = (report: LessonReport) => {
    setLessons((prev) => {
      const next = [report, ...prev];
      saveLessonReports(next);
      return next;
    });
    scheduleDriveSync();
  };

  const handleDeleteLesson = (lessonId: string) => {
    const lesson = lessons.find((l) => l.id === lessonId);
    if (!lesson) return;
    const entry = trashLesson(lesson);
    setTrash(loadTrash());
    setLessons((prev) => {
      const next = prev.filter((l) => l.id !== lessonId);
      saveLessonReports(next);
      return next;
    });
    scheduleDriveSync();
    showUndo(`« ${lesson.title} » mis à la corbeille`, () => handleRestoreFromTrash(entry.id));
  };

  /** Remplace un point à retravailler (même identifiant) dans son compte rendu. */
  const replaceWorkPoint = (lessonId: string, updated: WorkPoint) => {
    setLessons((prev) => {
      const next = prev.map((l) =>
        l.id !== lessonId
          ? l
          : {...l, workPoints: l.workPoints.map((wp) => (wp.id === updated.id ? updated : wp))},
      );
      saveLessonReports(next);
      return next;
    });
    scheduleDriveSync();
  };

  const handleUpdateWorkPointStatus = (
    lessonId: string,
    workPointId: string,
    status: WorkPoint['status'],
  ) => {
    const current = lessons
      .find((l) => l.id === lessonId)
      ?.workPoints.find((wp) => wp.id === workPointId);
    if (!current || current.status === status) return;
    const updated: WorkPoint = {...current, status};
    if (status === 'maitrise') updated.validatedIso = new Date().toISOString();
    else delete updated.validatedIso;
    replaceWorkPoint(lessonId, updated);

    if (status === 'maitrise') {
      showUndo(`« ${current.title} » validé`, () => {
        replaceWorkPoint(lessonId, current);
        setUndoToast(null);
      });
    } else {
      if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
      setUndoToast(null);
    }
  };

  const handleRecordSession = (played: PracticeSessionRecord) => {
    // Une variante de gamme (autre coup d'archet, autre rythme) compte pour la gamme elle-même.
    const record = {...played, pieceId: baseExerciseId(played.pieceId)};
    setHistory((prev) => {
      const next = [record, ...prev].slice(0, HISTORY_LIMIT);
      savePracticeHistory(next);
      return next;
    });
    scheduleDriveSync();
    if (record.passed) markExercisePassed(record.pieceId);
  };

  /** Enregistre une réussite du jour : valide l'exercice et compte le jour pour la maîtrise. */
  const markExercisePassed = (exerciseId: string) => {
    setCompletedExercises((prev) => {
      const next = withPass(prev, exerciseId);
      if (next.length === prev.length) return prev;
      saveCompletedExercises(next);
      return next;
    });
    scheduleDriveSync();
  };

  /** Efface toutes les données de cet appareil puis repart d'une app neuve. */
  const handleEraseDevice = async () => {
    // Attendre que l'enregistreur ait fini d'écrire : sinon le brouillon du cours réapparaît.
    await discardLessonRecording();
    if (driveMetaRef.current.connected) disconnectDrive();
    await Promise.all([eraseAllLocalData(), clearAllMediaFromIdb()]);
    window.location.reload();
  };

  const handleDeleteDriveCopy = async () => {
    await deleteDriveCopy();
    const meta = loadDriveMeta();
    driveMetaRef.current = meta;
    setDriveMeta(meta);
    setDriveStatus('idle');
    setDriveError(null);
  };

  const handleRestoreBackup = (data: RestoredData) => {
    applyRestoredData(data);
    scheduleDriveSync();
  };

  const allWorkPoints = useMemo(
    () => lessons.flatMap((l) => l.workPoints),
    [lessons],
  );

  const openDeskPoints = useMemo(
    () =>
      allWorkPoints
        .filter((wp) => wp.status !== 'maitrise')
        .sort((a, b) => b.priorityScore - a.priorityScore),
    [allWorkPoints],
  );

  const resolveWorkPointTarget = (
    wp: WorkPoint,
    completed: string[] = completedExercises,
  ): {piece: ScorePiece | undefined; loopMeasure: number | null} => {
    if (wp.targetPieceId) {
      const repPiece = fullRepertoire.find((p) => p.id === wp.targetPieceId);
      if (repPiece) {
        return {piece: repPiece, loopMeasure: loopStartIn(repPiece.notes, wp.targetMeasure)};
      }
    }
    const pillarExercises = TECHNICAL_EXERCISES.filter(
      (e) => e.pillar === wp.pillar && e.notes.length > 0,
    );
    const nextUncompletedInPillar = nextPlayableExercise(
      completed,
      pathStartLevel,
      (e) => e.pillar === wp.pillar,
    );
    const directRecommended = wp.recommendedExerciseId
      ? TECHNICAL_EXERCISES.find((e) => e.id === wp.recommendedExerciseId && e.notes.length > 0)
      : undefined;
    const chosen =
      (directRecommended && !completed.includes(directRecommended.id)
        ? directRecommended
        : nextUncompletedInPillar ?? directRecommended ?? pillarExercises[0]) ??
      fullRepertoire[0];
    return {piece: chosen, loopMeasure: chosen ? loopStartIn(chosen.notes, wp.targetMeasure) : null};
  };

  const nextRecommendedTarget = useMemo((): {piece: ScorePiece; loopMeasure: number | null} => {
    const firstPoint = openDeskPoints[0];
    if (firstPoint) {
      const resolved = resolveWorkPointTarget(firstPoint);
      if (resolved.piece) {
        return {piece: resolved.piece, loopMeasure: resolved.loopMeasure};
      }
    }
    return {piece: nextPathExercise(completedExercises, pathStartLevel), loopMeasure: null};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDeskPoints, completedExercises, fullRepertoire, pathStartLevel]);

  // --- Séance du jour : calculée sur l'état du matin, cochée au fil des prises ---
  const today = localDayKey();
  const sessionLength = settings.sessionLength ?? 'normale';
  const dailySession = useMemo(() => {
    const point = openDeskPoints[0];
    const target = point ? resolveWorkPointTarget(point, entriesBefore(completedExercises, today)) : null;
    return buildDailySession({
      completedExercises,
      startLevel: pathStartLevel,
      repertoire: fullRepertoire,
      history,
      length: sessionLength,
      lesson:
        point && target?.piece
          ? {piece: target.piece, loopMeasure: target.loopMeasure, title: point.title}
          : null,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDeskPoints, completedExercises, pathStartLevel, fullRepertoire, history, sessionLength, today]);
  const openSessionStep = (step: SessionStep) => openStudio(step.piece, step.loopMeasure);
  const activeInSession =
    activePiece !== null && dailySession.some((s) => baseExerciseId(s.piece.id) === baseExerciseId(activePiece.id));

  // Le grand bouton suit la séance ; une fois qu'elle est finie, il continue le parcours.
  const sessionNext = nextSessionStep(dailySession);
  const nextTarget = sessionNext ?? nextRecommendedTarget;
  const nextRecommendedPiece = nextTarget.piece;

  // --- Bouton Retour du téléphone : chaque écran (onglet, studio) est une étape de l'historique ---
  const lastStudioPieceRef = useRef<{piece: ScorePiece; loop: number | null} | null>(null);
  const activeTabRef = useRef(activeTab);
  activeTabRef.current = activeTab;

  const pushScreen = (tab: AppTab, studio: boolean) => {
    window.history.pushState({larchet: true, tab, studio}, '');
  };

  useEffect(() => {
    window.history.replaceState({larchet: true, tab: 'pupitre', studio: false}, '');
    const onPop = (e: PopStateEvent) => {
      const st = e.state as {larchet?: boolean; tab?: AppTab; studio?: boolean; tablette?: boolean} | null;
      setHomeDialog(null);
      // Retour depuis le mode tablette : on quitte ce mode au lieu de quitter l'app.
      if (!st?.tablette) setTabletPupitreOpen(false);
      if (!st?.larchet) {
        setActivePiece(null);
        setActiveTab('pupitre');
        return;
      }
      setActiveTab(st.tab ?? 'pupitre');
      if (st.studio && lastStudioPieceRef.current) {
        setActivePiece(lastStudioPieceRef.current.piece);
        setActiveLoopMeasure(lastStudioPieceRef.current.loop);
      } else {
        setActivePiece(null);
        setActiveLoopMeasure(null);
      }
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  // Le mode tablette est une étape de l'historique : le bouton Retour d'Android le referme.
  useEffect(() => {
    const st = window.history.state as {tablette?: boolean} | null;
    if (tabletPupitreOpen && !st?.tablette) {
      window.history.pushState({...(st ?? {}), larchet: true, tablette: true}, '');
    }
  }, [tabletPupitreOpen]);

  const leaveStudio = () => {
    const st = window.history.state as {studio?: boolean} | null;
    if (st?.studio) {
      window.history.back();
    } else {
      setActivePiece(null);
      setActiveLoopMeasure(null);
    }
  };

  const openStudio = (piece: ScorePiece, initialLoopMeasure: number | null = null) => {
    // Exercice à cocher soi-même (tenue, doubles cordes…) : sa fiche s'ouvre dans le parcours.
    if (piece.notes.length === 0) {
      setActivePiece(null);
      setActiveLoopMeasure(null);
      if (activeTabRef.current !== 'technique') pushScreen('technique', false);
      setActiveTab('technique');
      setFocusExerciseId(piece.id);
      scrollToTop();
      return;
    }
    const alreadyInStudio = (window.history.state as {studio?: boolean} | null)?.studio === true;
    lastStudioPieceRef.current = {piece, loop: initialLoopMeasure};
    if (alreadyInStudio) {
      window.history.replaceState({larchet: true, tab: activeTabRef.current, studio: true}, '');
    } else {
      pushScreen(activeTabRef.current, true);
    }
    setActiveLoopMeasure(initialLoopMeasure);
    setActivePiece(piece);
    scrollToTop();
  };

  const navigateTab = (tab: AppTab) => {
    if (tab !== activeTabRef.current || activePiece) pushScreen(tab, false);
    setActivePiece(null);
    setActiveLoopMeasure(null);
    setActiveTab(tab);
    scrollToTop();
  };

  const isNewcomer = history.length === 0 && completedExercises.length === 0;
  const sessionCard = (
    <DailySessionCard
      steps={dailySession}
      length={sessionLength}
      onChangeLength={(length) => handleUpdateSettings({sessionLength: length})}
      onOpenStep={openSessionStep}
    />
  );

  const navItems: Array<{id: AppTab; label: string; icon: React.ComponentType<{className?: string}>}> = [
    {id: 'pupitre', label: 'Accueil', icon: House},
    {id: 'technique', label: 'Technique', icon: Music},
    {id: 'repertoire', label: 'Répertoire', icon: BookOpen},
    {id: 'cours', label: 'Cours', icon: Mic},
    {id: 'reglages', label: 'Réglages', icon: Sliders},
  ];

  // Full-screen Tablet Pupitre Mode (iPad Safari / Android Tablet)
  if (tabletPupitreOpen) {
    return (
      <Suspense fallback={<LoadingScreen />}>
        <TabletPupitreView
          initialOffer={tabletPupitreCode}
          onExit={() => {
            setTabletPupitreCode('');
            const st = window.history.state as {tablette?: boolean} | null;
            if (st?.tablette) window.history.back();
            else setTabletPupitreOpen(false);
          }}
        />
      </Suspense>
    );
  }

  return (
    <div className="min-h-screen bg-[#F9F6F0] text-[#1C1917] pb-24 md:pb-12">
      {/* Desktop Top Bar (Strict 3-Zone Contract) */}
      <header className="sticky top-0 z-30 border-b border-[#E4DBCD] bg-[#F9F6F0]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
          {/* Zone 1: Single text wordmark */}
          <button
            type="button"
            onClick={() => navigateTab('pupitre')}
            className="font-display text-xl font-semibold tracking-tight text-[#1C1917] whitespace-nowrap shrink-0"
          >
            L’Archet
          </button>

          {/* Zone 2: 5 clean single-line navigation links (desktop) */}
          <nav className="hidden items-center gap-6 md:flex" aria-label="Navigation principale">
            {navItems.map((item) => {
              const active = !activePiece && activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-current={active ? 'page' : undefined}
                  onClick={() => navigateTab(item.id)}
                  className={`border-b-2 py-1 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
                    active
                      ? 'border-[#9A3412] text-[#9A3412]'
                      : 'border-transparent text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: Single Primary Action */}
          <div className="flex items-center shrink-0">
            <button
              type="button"
              onClick={() => openStudio(nextRecommendedPiece, nextTarget.loopMeasure)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#7C2D12] whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              Pratiquer
            </button>
          </div>
        </div>
      </header>

      {lessonComposer.isRecording && (activeTab !== 'cours' || activePiece) && (
        <div className="sticky top-14 z-20 border-b border-[#B91C1C]/30 bg-[#FEF2F2]">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-2 sm:px-6">
            <span className="flex items-center gap-2 text-sm font-medium text-[#B91C1C]">
              <span className="h-2.5 w-2.5 animate-pulse rounded-full bg-[#B91C1C]" aria-hidden="true" />
              Cours en cours d’enregistrement · {formatClock(lessonComposer.elapsedSec)}
            </span>
            <button
              type="button"
              onClick={() => navigateTab('cours')}
              className="min-h-[44px] shrink-0 rounded-lg px-3 text-xs font-semibold text-[#B91C1C] underline"
            >
              Revenir au cours
            </button>
          </div>
        </div>
      )}

      {/* Main Content Container */}
      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-8">
        {storageError && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-3 rounded-xl border border-[#B91C1C]/30 bg-[#FEF2F2] px-4 py-3 text-sm text-[#7F1D1D]"
          >
            <span className="min-w-0 flex-1">{storageError}</span>
            <button
              type="button"
              onClick={clearStorageError}
              className="min-h-[44px] shrink-0 rounded-lg px-3 font-medium underline"
            >
              Compris
            </button>
          </div>
        )}
        <OfflineIndicator />
        {otherTabsOpen > 0 && !tabsWarningDismissed && (
          <div
            role="alert"
            className="mb-4 flex items-start gap-3 rounded-xl border border-[#B45309]/30 bg-[#FFFBEB] px-4 py-3 text-sm text-[#78350F]"
          >
            <span className="min-w-0 flex-1">
              L’Archet est aussi ouvert dans un autre onglet ou dans l’app installée. Gardez-en un seul
              ouvert : sinon, ce que vous faites dans l’un peut effacer ce que vous faites dans l’autre.
            </span>
            <button
              type="button"
              onClick={() => setTabsWarningDismissed(true)}
              className="min-h-[44px] shrink-0 rounded-lg px-3 font-medium underline"
            >
              Compris
            </button>
          </div>
        )}
        {activePiece ? (
          <PracticeStudio
            piece={activePiece}
            settings={settings}
            initialLoopMeasure={activeLoopMeasure}
            onUpdateSettings={handleUpdateSettings}
            onRecordSession={handleRecordSession}
            onSelectPiece={(p) => openStudio(p, null)}
            sessionNext={activeInSession ? nextSessionStep(dailySession, activePiece.id) : null}
            sessionFinished={activeInSession && sessionNext === null}
            onOpenSessionStep={openSessionStep}
            onBack={leaveStudio}
            backLabel={
              activeTab === 'technique'
                ? 'Retour au parcours'
                : activeTab === 'repertoire'
                  ? 'Retour au répertoire'
                  : activeTab === 'cours'
                    ? 'Retour aux cours'
                    : 'Retour à l’accueil'
            }
          />
        ) : activeTab === 'technique' ? (
          <TechniqueView
            repertoire={fullRepertoire}
            completedExercises={completedExercises}
            activeWorkPoints={allWorkPoints}
            onStartPiece={(p) => openStudio(p, null)}
            startLevel={pathStartLevel}
            startLevelChosen={settings.pathStartLevel !== undefined}
            onSetStartLevel={(level) => handleUpdateSettings({pathStartLevel: level})}
            onSelfValidate={markExercisePassed}
            focusExerciseId={focusExerciseId}
            onFocusHandled={() => setFocusExerciseId(null)}
            referenceA4Hz={settings.referenceA4Hz}
            calibratedMfDb={settings.calibratedMfDb}
          />
        ) : activeTab === 'repertoire' ? (
          <Suspense fallback={<p className="text-sm text-[#57534E]">Chargement du répertoire…</p>}>
          <RepertoireView
            repertoire={fullRepertoire}
            pathStartLevel={pathStartLevel}
            completedExercises={completedExercises}
            referenceA4Hz={settings.referenceA4Hz}
            onSavePiece={handleSavePiece}
            onDeletePiece={handleDeletePiece}
            onStartPiece={(p) => openStudio(p, null)}
          />
          </Suspense>
        ) : activeTab === 'cours' ? (
          <Suspense fallback={<p className="text-sm text-[#57534E]">Chargement des cours…</p>}>
          <LessonsView
            lessons={lessons}
            repertoire={fullRepertoire}
            completedExercises={completedExercises}
            onAddLesson={handleAddLesson}
            onDeleteLesson={handleDeleteLesson}
            onUpdateWorkPointStatus={handleUpdateWorkPointStatus}
            onOpenHistory={() => setHomeDialog('points')}
            onStartPiece={(p, loopMeasure) => openStudio(p, loopMeasure ?? null)}
            onOpenSettings={() => navigateTab('reglages')}
          />
          </Suspense>
        ) : activeTab === 'reglages' ? (
          <Suspense fallback={<p className="text-sm text-[#57534E]">Chargement des réglages…</p>}>
          <SettingsView
            settings={settings}
            drive={{
              configured: isDriveConfigured(),
              meta: driveMeta,
              status: driveStatus,
              error: driveError,
            }}
            onConnectDrive={handleConnectDrive}
            onSyncDriveNow={handleSyncDriveNow}
            onDisconnectDrive={handleDisconnectDrive}
            onOpenTabletPupitre={() => setTabletPupitreOpen(true)}
            onUpdateSettings={handleUpdateSettings}
            onRestoreBackup={handleRestoreBackup}
            trash={trash}
            onRestoreFromTrash={handleRestoreFromTrash}
            onPurgeTrashEntry={handlePurgeTrashEntry}
            onEmptyTrash={handleEmptyTrash}
            onEraseDevice={handleEraseDevice}
            onDeleteDriveCopy={handleDeleteDriveCopy}
          />
          </Suspense>
        ) : (
          /* PUPITRE DU JOUR (Home Dashboard) */
          <div className="space-y-8">
            {/* Bienvenue : premier lancement, tant que rien n'a été joué */}
            {!welcomeDismissed && isNewcomer && (
              <section className="rounded-2xl border border-[#9A3412]/30 bg-[#9A3412]/5 p-5 sm:p-6">
                <div className="flex items-start justify-between gap-3">
                  <div>
                    <h2 className="font-display text-xl font-semibold text-[#1C1917]">
                      Bienvenue dans L’Archet
                    </h2>
                    <p className="mt-1 text-sm text-[#57534E]">
                      Pas de compte à créer : tout est prêt. Pour bien démarrer :
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      kvSet(WELCOME_DISMISSED_KEY, true);
                      setWelcomeDismissed(true);
                    }}
                    aria-label="Fermer le message de bienvenue"
                    className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[#57534E] hover:bg-[#F2ECE1]"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-2 text-sm text-[#57534E]">
                  Vous commencez au niveau d’exigence <strong className="text-[#1C1917]">{profile.shortLabel}</strong>.{' '}
                  <button
                    type="button"
                    onClick={() => setHomeDialog('level')}
                    className="min-h-[44px] font-semibold text-[#9A3412] underline"
                  >
                    Changer
                  </button>
                </p>
                <ol className="mt-3 grid grid-cols-1 gap-3 text-sm text-[#1C1917] sm:grid-cols-3">
                  <li className="rounded-xl border border-[#E4DBCD] bg-white p-3.5">
                    <span className="font-semibold">1. Accordez votre violon.</span>{' '}
                    <span className="text-[#57534E]">
                      Touchez « Accorder mon violon » plus bas et autorisez le micro quand le
                      navigateur le demande.
                    </span>
                  </li>
                  <li className="rounded-xl border border-[#E4DBCD] bg-white p-3.5">
                    <span className="font-semibold">2. Jouez le premier exercice.</span>{' '}
                    <span className="text-[#57534E]">
                      Touchez « Commencer » : ensuite, le même bouton vous emmène toujours à l’étape suivante.
                    </span>
                  </li>
                  <li className="rounded-xl border border-[#E4DBCD] bg-white p-3.5">
                    <span className="font-semibold">3. Écoutez le bilan.</span>{' '}
                    <span className="text-[#57534E]">
                      Après chaque phrase, L’Archet vous dit ce qui était juste et quoi travailler.
                    </span>
                  </li>
                </ol>
              </section>
            )}

            {!isNewcomer && sessionCard}

            {/* Editorial 2-Column Hero */}
            <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
              <div className="flex flex-col justify-between rounded-2xl border border-[#E4DBCD] bg-white p-6 sm:p-8 lg:col-span-7">
                <div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
                    <span>Atelier de pratique</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">La = {settings.referenceA4Hz} Hz</span>
                    <span aria-hidden="true">·</span>
                    <span>Niveau {profile.label}</span>
                  </div>
                  <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-[#1C1917] sm:text-4xl text-balance">
                    Progressez au violon, pas à pas, avec une oreille qui vous écoute.
                  </h1>
                  <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#57534E] sm:text-base">
                    L’Archet écoute votre jeu et vous dit si vos notes sont justes, fait répéter au
                    ralenti les passages difficiles et vous guide du premier coup d’archet jusqu’aux
                    morceaux. Il ne remplace pas un professeur : il vous aide à bien travailler entre
                    deux cours.
                  </p>
                </div>

                <div className="mt-6 space-y-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      openStudio(nextRecommendedPiece, nextTarget.loopMeasure)
                    }
                    className="flex min-h-[48px] w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12]"
                  >
                    <Play className="h-4 w-4 shrink-0" />
                    <span className="truncate">
                      {isNewcomer ? 'Commencer' : 'Reprendre'}
                      {' : '}
                      {nextRecommendedPiece.title}
                    </span>
                  </button>
                  <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    <button
                      type="button"
                      onClick={() => navigateTab('cours')}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2.5 text-sm font-medium text-[#1C1917] transition-colors hover:bg-[#F2ECE1] whitespace-nowrap"
                    >
                      <Mic className="h-4 w-4 shrink-0 text-[#9A3412]" />
                      Enregistrer un cours
                    </button>
                    <button
                      type="button"
                      onClick={() => setTabletPupitreOpen(true)}
                      className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2.5 text-sm font-medium text-[#1C1917] transition-colors hover:bg-[#F2ECE1] whitespace-nowrap"
                    >
                      <Tablet className="h-4 w-4 shrink-0 text-[#9A3412]" />
                      Tablette sur le pupitre
                    </button>
                    <PWAInstallButton className="w-full sm:col-span-2" />
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#E4DBCD] bg-[#F2ECE1] lg:col-span-5">
                {!heroImgFailed ? (
                  <img
                    src={heroImageUrl}
                    srcSet={`${heroImageSmallUrl} 640w, ${heroImageUrl} 1100w`}
                    sizes="(min-width: 1024px) 40vw, 100vw"
                    width={1100}
                    height={614}
                    loading="lazy"
                    decoding="async"
                    alt="Violon artisanal, archet en pernambouc et partition de Bach sur un établi de luthier"
                    referrerPolicy="no-referrer"
                    onError={() => setHeroImgFailed(true)}
                    className="h-60 w-full object-cover lg:h-full"
                  />
                ) : (
                  <div className="flex h-60 w-full flex-col items-center justify-center bg-[#F2ECE1] p-6 text-center lg:h-full">
                    <Music className="h-10 w-10 text-[#9A3412]" />
                    <div className="mt-2 font-display text-lg font-semibold text-[#1C1917]">
                      L’Archet
                    </div>
                    <div className="text-xs text-[#57534E]">Compagnon de violon</div>
                  </div>
                )}
              </div>
            </section>

            {isNewcomer && sessionCard}

            {/* Full-Width 4-Metric Practice Strip */}
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <button
                type="button"
                onClick={() => setHomeDialog('diapason')}
                className="rounded-2xl border border-[#E4DBCD] bg-white p-4 text-left transition-colors hover:bg-[#F2ECE1]/40"
              >
                <div className="text-xs text-[#57534E]">Note de référence (La)</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
                  {settings.referenceA4Hz} Hz
                </div>
                <div className="mt-0.5 text-xs text-[#9A3412]">Toucher pour changer</div>
              </button>

              <button
                type="button"
                onClick={() => setHomeDialog('level')}
                className="rounded-2xl border border-[#E4DBCD] bg-white p-4 text-left transition-colors hover:bg-[#F2ECE1]/40"
              >
                <div className="text-xs text-[#57534E]">Niveau d’exigence</div>
                <div className="mt-1 font-display text-xl font-semibold text-[#1C1917]">
                  {profile.shortLabel}
                </div>
                <div className="mt-0.5 text-xs text-[#9A3412]">Toucher pour changer</div>
              </button>

              <button
                type="button"
                onClick={() => navigateTab('cours')}
                className="rounded-2xl border border-[#E4DBCD] bg-white p-4 text-left transition-colors hover:bg-[#F2ECE1]/40"
              >
                <div className="text-xs text-[#57534E]">Points de cours actifs</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
                  {openDeskPoints.length}
                </div>
                <div className="mt-0.5 text-xs text-[#57534E]">
                  Issus de {lessons.length} compte{lessons.length > 1 ? 's' : ''} rendu
                  {lessons.length > 1 ? 's' : ''}
                </div>
              </button>

              <button
                type="button"
                onClick={() => navigateTab('technique')}
                className="rounded-2xl border border-[#E4DBCD] bg-white p-4 text-left transition-colors hover:bg-[#F2ECE1]/40"
              >
                <div className="text-xs text-[#57534E]">Parcours technique</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
                  {validatedCount}/{TECHNICAL_EXERCISES.length}
                </div>
                <div className="mt-0.5 text-xs text-[#57534E]">Exercices validés</div>
              </button>
            </section>

            {/* 2-Column Workspace: Work Points from Real Lessons + Express Diapason & Recent History */}
            <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
              {/* Left: Integrated Lesson Work Points */}
              <div className="space-y-4 lg:col-span-7">
                <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <h2 className="font-display text-xl font-semibold text-[#1C1917]">
                        À retravailler d’après vos cours
                      </h2>
                      <p className="mt-0.5 text-xs text-[#57534E]">
                        Classés automatiquement par priorité et reliés aux exercices correspondants
                      </p>
                    </div>
                    <div className="flex flex-col items-end gap-1.5">
                      <button
                        type="button"
                        onClick={() => setHomeDialog('points')}
                        className="min-h-[44px] px-1 text-xs font-semibold text-[#9A3412] hover:underline whitespace-nowrap"
                      >
                        Historique
                      </button>
                      <button
                        type="button"
                        onClick={() => navigateTab('cours')}
                        className="min-h-[44px] px-1 text-xs font-semibold text-[#9A3412] hover:underline whitespace-nowrap"
                      >
                        Voir mes cours
                      </button>
                    </div>
                  </div>

                  {openDeskPoints.length === 0 ? (
                    <div className="mt-4 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-5 text-sm text-[#57534E]">
                      {lessons.length === 0
                        ? 'Vous prenez des cours ? Enregistrez-les dans l’onglet Cours : les conseils de votre professeur apparaîtront ici.'
                        : 'Tous vos points de cours sont maîtrisés. Enregistrez votre prochaine séance pour mettre à jour votre programme.'}
                    </div>
                  ) : (
                    <div className="mt-4 divide-y divide-[#E4DBCD]">
                      {openDeskPoints.slice(0, 5).map((wp) => {
                        const resolved = resolveWorkPointTarget(wp);
                        const targetPiece = resolved.piece;
                        return (
                          <div
                            key={wp.id}
                            className="flex flex-wrap items-start justify-between gap-3 py-3.5 first:pt-0 last:pb-0"
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-3">
                              <button
                                type="button"
                                onClick={() =>
                                  handleUpdateWorkPointStatus(wp.lessonId, wp.id, 'maitrise')
                                }
                                aria-label={`Marquer ${wp.title} comme maîtrisé`}
                                className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-lg hover:bg-[#F2ECE1]"
                              >
                                {wp.status === 'en_cours' ? (
                                  <CheckCircle2 className="h-5 w-5 text-[#B45309]" />
                                ) : (
                                  <Circle className="h-5 w-5 text-[#78716C]" />
                                )}
                              </button>
                              <div className="min-w-0">
                                <div className="text-sm font-semibold text-[#1C1917]">
                                  {wp.title}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
                                  <span className="font-medium text-[#9A3412]">
                                    {PILLAR_META[wp.pillar]?.shortLabel ?? wp.pillar}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{wp.priorityLabel}</span>
                                  {wp.measureRef && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span>{wp.measureRef}</span>
                                    </>
                                  )}
                                </div>
                                <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
                                  {wp.detail}
                                </p>
                              </div>
                            </div>
                            {targetPiece && (
                              <button
                                type="button"
                                onClick={() => openStudio(targetPiece, resolved.loopMeasure)}
                                className="inline-flex min-h-[40px] w-full items-center justify-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap shrink-0 sm:w-auto sm:min-w-[132px]"
                              >
                                {resolved.loopMeasure ? `Répéter la mesure ${resolved.loopMeasure}` : 'Pratiquer'}
                                <ArrowRight className="h-3.5 w-3.5 shrink-0 text-[#9A3412]" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Recent Practice Evaluations */}
                {history.length > 0 && (
                  <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
                    <h2 className="font-display text-lg font-semibold text-[#1C1917]">
                      Dernières phrases évaluées
                    </h2>
                    <div className="mt-3 divide-y divide-[#E4DBCD]">
                      {history.slice(0, 4).map((rec) => (
                        <div
                          key={rec.id}
                          className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm first:pt-0 last:pb-0"
                        >
                          <div>
                            <div className="font-medium text-[#1C1917]">{rec.pieceTitle}</div>
                            <div className="text-xs text-[#57534E]">
                              {new Date(rec.dateIso).toLocaleDateString('fr-FR')} · La{' '}
                              {rec.referenceA4Hz} Hz
                            </div>
                          </div>
                          <div className="flex items-center gap-3 font-mono text-xs tabular-nums">
                            <span>Justesse {rec.intonationPct} %</span>
                            <span>Nuances {rec.dynamicsPct} %</span>
                            <span
                              className={`font-semibold ${
                                rec.passed ? 'text-[#15803D]' : 'text-[#B45309]'
                              }`}
                            >
                              {rec.passed ? '✓ Validé' : '↻ À retravailler'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right: accordage guidé (le diapason se règle dans sa fenêtre) */}
              <div className="lg:col-span-5">
                <DiapasonControl
                  referenceA4Hz={settings.referenceA4Hz}
                  calibratedMfDb={settings.calibratedMfDb}
                  centsTolerance={profile.centsTolerance}
                  intonationMode={settings.intonationMode}
                  onChangeA4Hz={(hz) => handleUpdateSettings({referenceA4Hz: hz})}
                  compact
                  section="tuner"
                  onEditDiapason={() => setHomeDialog('diapason')}
                />
              </div>
            </section>

            {/* Progression Curves & Weak-Note Cartography */}
            <ProgressAnalytics
              history={history}
              completedExercises={completedExercises}
              referenceA4Hz={settings.referenceA4Hz}
              intonationMode={settings.intonationMode}
            />
          </div>
        )}
        {!activePiece && (
          <footer className="mt-10 border-t border-[#E4DBCD] py-5 text-xs text-[#57534E]">
            L’Archet, application gratuite pour apprendre le violon, sans compte ni publicité.{' '}
            <a href={privacyPageUrl()} className="font-semibold text-[#9A3412] underline">
              Règles de confidentialité
            </a>
          </footer>
        )}
      </main>

      {/* Mobile Ergonomic Bottom Thumb Tab Bar */}
      <nav
        aria-label="Navigation mobile"
        className="fixed right-0 bottom-0 left-0 z-40 border-t border-[#E4DBCD] bg-[#FFFDF9]/95 backdrop-blur-md md:hidden pb-safe"
      >
        {/* Écran bas (téléphone en paysage) : barre plus fine, icônes seules. */}
        <div className="grid h-16 grid-cols-5 items-center [@media(max-height:500px)]:h-12">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = !activePiece && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                aria-current={active ? 'page' : undefined}
                onClick={() => navigateTab(item.id)}
                className={`flex min-h-[48px] flex-col items-center justify-center transition-colors [@media(max-height:500px)]:min-h-[44px] ${
                  active ? 'text-[#9A3412]' : 'text-[#57534E]'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="mt-1 text-xs font-medium tracking-tight [@media(max-height:500px)]:sr-only">
                  {item.label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      {homeDialog === 'points' && (
        <Modal title="Mes points à retravailler" onClose={() => setHomeDialog(null)} wide>
          <WorkPointsHistory lessons={lessons} onSetStatus={handleUpdateWorkPointStatus} />
        </Modal>
      )}

      {/* Rendu dans <body>, comme les fenêtres : il reste utilisable quand une fenêtre est
          ouverte (le reste de l'app est alors inerte). */}
      {/* Annonce du bandeau : la zone existe toujours, seul son texte change (une zone qui
          apparaît avec son texte n'est pas lue par tous les lecteurs d'écran). */}
      {createPortal(
        <p className="sr-only" role="status">
          {undoToast ? `${undoToast.message}. Bouton Annuler disponible.` : ''}
        </p>,
        document.body,
      )}
      {undoToast &&
        createPortal(
          <div
            className="fixed inset-x-3 bottom-[calc(5rem+env(safe-area-inset-bottom))] z-[60] mx-auto flex max-w-md items-center gap-3 rounded-xl bg-[#1C1917] px-4 py-3 text-sm text-white shadow-lg md:bottom-6"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0 text-[#86EFAC]" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate">{undoToast.message}</span>
            <button
              type="button"
              onClick={() => {
                if (undoTimerRef.current) window.clearTimeout(undoTimerRef.current);
                undoToast.onUndo();
                setUndoToast(null);
              }}
              className="min-h-[44px] shrink-0 rounded-lg px-3 font-semibold text-[#FDBA74] hover:bg-white/10"
            >
              Annuler
            </button>
          </div>,
          document.body,
        )}

      {homeDialog === 'diapason' && (
        <Modal title="Diapason" onClose={() => setHomeDialog(null)}>
          <DiapasonControl
            referenceA4Hz={settings.referenceA4Hz}
            calibratedMfDb={settings.calibratedMfDb}
            centsTolerance={profile.centsTolerance}
            intonationMode={settings.intonationMode}
            onChangeA4Hz={(hz) => handleUpdateSettings({referenceA4Hz: hz})}
            compact
            section="diapason"
          />
          <button
            type="button"
            onClick={() => setHomeDialog(null)}
            className="mt-4 min-h-[48px] w-full rounded-xl bg-[#1C1917] py-3 text-sm font-semibold text-white hover:bg-[#292524]"
          >
            Terminé
          </button>
        </Modal>
      )}

      {homeDialog === 'level' && (
        <Modal title="Niveau d’exigence" onClose={() => setHomeDialog(null)}>
          <p className="text-sm text-[#57534E]">
            Choisissez ce qu’il faut réussir pour valider une phrase. Vous pourrez en changer à
            tout moment.
          </p>
          <div className="mt-3">
            <LevelPicker
              value={settings.profile}
              onSelect={(id) => {
                handleUpdateSettings(settingsForProfile(id));
                setHomeDialog(null);
              }}
            />
          </div>
        </Modal>
      )}
    </div>
  );
}
