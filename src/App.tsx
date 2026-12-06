import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Compass,
  Mic,
  Music,
  Play,
  Sliders,
  Tablet,
} from 'lucide-react';
import {onAuthStateChanged, type User} from 'firebase/auth';
import {
  PEDAGOGICAL_PROFILES,
  PILLAR_META,
  TECHNICAL_EXERCISES,
} from './data/curriculum';
import {auth} from './firebase';
import {
  deleteLessonFromCloud,
  deleteScoreFromCloud,
  ensureUserProfileDoc,
  saveLessonToCloud,
  saveScoreToCloud,
  saveSessionToCloud,
  signInWithGoogle,
  signOutFromCloud,
  subscribeToCloudData,
  syncUserProfileToCloud,
  updateLessonWorkPointsInCloud,
  uploadLocalDataToCloud,
} from './services/cloudSync';
import {
  loadCompletedExercises,
  loadLessonReports,
  loadPracticeHistory,
  loadRepertoire,
  loadSettings,
  removeStoredPieceMedia,
  saveCompletedExercises,
  saveLessonReports,
  savePracticeHistory,
  saveRepertoire,
  saveSettings,
} from './services/storage';
import type {
  AppSettings,
  LessonReport,
  PracticeSessionRecord,
  ScorePiece,
  WorkPoint,
} from './types';
import {DiapasonControl} from './components/DiapasonControl';
import {LessonsView} from './components/LessonsView';
import {OfflineIndicator, PWAInstallButton} from './components/PWAInstall';
import {PracticeStudio} from './components/PracticeStudio';
import {ProgressAnalytics} from './components/ProgressAnalytics';
import {RepertoireView} from './components/RepertoireView';
import {SettingsView} from './components/SettingsView';
import {TabletPupitreView} from './components/TabletPupitreView';
import {TechniqueView} from './components/TechniqueView';

type AppTab = 'pupitre' | 'technique' | 'repertoire' | 'cours' | 'reglages';

const HERO_IMAGE_PATH = `${import.meta.env.BASE_URL}src/assets/images/luthier_violin_hero_1796549061062.jpg`;

export default function App() {
  const [activeTab, setActiveTab] = useState<AppTab>('pupitre');
  const [activePiece, setActivePiece] = useState<ScorePiece | null>(null);
  const [activeLoopMeasure, setActiveLoopMeasure] = useState<number | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);

  // Check URL ?pupitre=XXXXXX on initial load so a tablet link jumps straight into Pupitre Mode
  const initialPupitreParam = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const code = params.get('pupitre');
    return code && /^\d{6}$/.test(code) ? code : null;
  }, []);
  const [tabletPupitreOpen, setTabletPupitreOpen] = useState<boolean>(
    Boolean(initialPupitreParam),
  );
  const [tabletPupitreCode, setTabletPupitreCode] = useState<string>(initialPupitreParam ?? '');

  const [settings, setSettings] = useState<AppSettings>(() => loadSettings());
  const [repertoire, setRepertoire] = useState<ScorePiece[]>(() => loadRepertoire());
  const [lessons, setLessons] = useState<LessonReport[]>(() => loadLessonReports());
  const [history, setHistory] = useState<PracticeSessionRecord[]>(() => loadPracticeHistory());
  const [completedExercises, setCompletedExercises] = useState<string[]>(() =>
    loadCompletedExercises(),
  );

  // Firebase Auth & Cloud Sync state
  const [cloudUser, setCloudUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [cloudSyncStatus, setCloudSyncStatus] = useState<'idle' | 'syncing' | 'synced' | 'error'>(
    'idle',
  );
  const [cloudError, setCloudError] = useState<string | null>(null);

  const settingsRef = useRef(settings);
  settingsRef.current = settings;
  const completedRef = useRef(completedExercises);
  completedRef.current = completedExercises;
  const repertoireRef = useRef(repertoire);
  repertoireRef.current = repertoire;
  const profileSyncTimerRef = useRef<number | null>(null);
  const isApplyingCloudRef = useRef(false);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, (user) => {
      setCloudUser(user);
      setAuthReady(true);
      if (!user) {
        setCloudSyncStatus('idle');
        setCloudError(null);
      }
    });
    return unsub;
  }, []);

  // Attach real-time Firestore listeners only once auth is ready & user signed in
  useEffect(() => {
    if (!authReady || !cloudUser?.uid) return;
    let cancelled = false;
    let unsubCloud: (() => void) | null = null;

    const uid = cloudUser.uid;
    setCloudSyncStatus('syncing');
    setCloudError(null);

    void (async () => {
      try {
        // Ensure parent /users/{uid} exists before subscribing/writing subcollections
        await ensureUserProfileDoc(uid, settingsRef.current, completedRef.current);
        if (cancelled) return;

        unsubCloud = subscribeToCloudData(uid, {
          onProfile: (partialSettings, cloudCompleted) => {
            isApplyingCloudRef.current = true;
            setSettings((prev) => {
              const next = {...prev, ...partialSettings};
              saveSettings(next);
              return next;
            });
            setCompletedExercises((prev) => {
              const merged = Array.from(new Set([...prev, ...cloudCompleted])).slice(0, 60);
              saveCompletedExercises(merged);
              return merged;
            });
            setCloudSyncStatus('synced');
            window.setTimeout(() => {
              isApplyingCloudRef.current = false;
            }, 50);
          },
          onScores: (cloudScores) => {
            if (cloudScores.length === 0) return;
            setRepertoire((prev) => {
              // Preserve local Base64 OMR preview thumbnails for matching score IDs
              const previewById = new Map<string, string>();
              prev.forEach((p) => {
                if (p.sourcePreviewDataUrl) previewById.set(p.id, p.sourcePreviewDataUrl);
              });
              const byId = new Map<string, ScorePiece>();
              prev.forEach((p) => byId.set(p.id, p));
              cloudScores.forEach((cs) => {
                byId.set(cs.id, {
                  ...cs,
                  sourcePreviewDataUrl: previewById.get(cs.id),
                });
              });
              const merged = Array.from(byId.values());
              saveRepertoire(merged);
              return merged;
            });
            setCloudSyncStatus('synced');
          },
          onLessons: (cloudLessons) => {
            if (cloudLessons.length === 0) return;
            setLessons((prev) => {
              const localAudioById = new Map<string, boolean>();
              prev.forEach((l) => {
                if (l.hasLocalAudio) localAudioById.set(l.id, true);
              });
              const byId = new Map<string, LessonReport>();
              prev.forEach((l) => byId.set(l.id, l));
              cloudLessons.forEach((cl) =>
                byId.set(cl.id, {
                  ...cl,
                  hasLocalAudio: cl.hasLocalAudio || localAudioById.get(cl.id),
                }),
              );
              const merged = Array.from(byId.values()).sort((a, b) =>
                b.dateIso.localeCompare(a.dateIso),
              );
              saveLessonReports(merged);
              return merged;
            });
            setCloudSyncStatus('synced');
          },
          onSessions: (cloudSessions) => {
            if (cloudSessions.length === 0) return;
            setHistory((prev) => {
              const byId = new Map<string, PracticeSessionRecord>();
              prev.forEach((s) => byId.set(s.id, s));
              cloudSessions.forEach((cs) => {
                const existing = byId.get(cs.id);
                byId.set(cs.id, {
                  ...cs,
                  durationSec: cs.durationSec ?? existing?.durationSec,
                  weakNotes: cs.weakNotes ?? existing?.weakNotes,
                });
              });
              const merged = Array.from(byId.values())
                .sort((a, b) => b.dateIso.localeCompare(a.dateIso))
                .slice(0, 120);
              savePracticeHistory(merged);
              return merged;
            });
            setCloudSyncStatus('synced');
          },
          onSyncError: (msg) => {
            setCloudSyncStatus('error');
            setCloudError(msg);
          },
        });
      } catch (err) {
        if (!cancelled) {
          setCloudSyncStatus('error');
          setCloudError(
            err instanceof Error ? err.message : 'Erreur de synchronisation Cloud.',
          );
        }
      }
    })();

    return () => {
      cancelled = true;
      if (unsubCloud) unsubCloud();
      if (profileSyncTimerRef.current !== null) {
        window.clearTimeout(profileSyncTimerRef.current);
      }
    };
  }, [authReady, cloudUser?.uid]);

  const scheduleProfileSync = (nextSettings: AppSettings, nextCompleted: string[]) => {
    if (!cloudUser?.uid || isApplyingCloudRef.current) return;
    if (profileSyncTimerRef.current !== null) {
      window.clearTimeout(profileSyncTimerRef.current);
    }
    const uid = cloudUser.uid;
    profileSyncTimerRef.current = window.setTimeout(() => {
      setCloudSyncStatus('syncing');
      void syncUserProfileToCloud(uid, nextSettings, nextCompleted)
        .then(() => setCloudSyncStatus('synced'))
        .catch((err) => {
          setCloudSyncStatus('error');
          setCloudError(err instanceof Error ? err.message : 'Erreur sync profil.');
        });
    }, 1100);
  };

  const profile = PEDAGOGICAL_PROFILES[settings.profile];

  const handleUpdateSettings = (partial: Partial<AppSettings>) => {
    setSettings((prev) => {
      const next = {...prev, ...partial};
      saveSettings(next);
      scheduleProfileSync(next, completedRef.current);
      return next;
    });
  };

  const handleSavePiece = (piece: ScorePiece) => {
    setRepertoire((prev) => {
      const exists = prev.some((p) => p.id === piece.id);
      const next = exists ? prev.map((p) => (p.id === piece.id ? piece : p)) : [piece, ...prev];
      saveRepertoire(next);
      return next;
    });
    if (cloudUser?.uid) {
      setCloudSyncStatus('syncing');
      void saveScoreToCloud(cloudUser.uid, piece)
        .then(() => setCloudSyncStatus('synced'))
        .catch((err) => {
          setCloudSyncStatus('error');
          setCloudError(err instanceof Error ? err.message : 'Erreur sync partition.');
        });
    }
  };

  const handleDeletePiece = (id: string) => {
    setRepertoire((prev) => {
      const next = prev.filter((p) => p.id !== id);
      saveRepertoire(next);
      return next;
    });
    removeStoredPieceMedia(id);
    if (cloudUser?.uid) {
      void deleteScoreFromCloud(cloudUser.uid, id).catch(() => {});
    }
  };

  const handleAddLesson = (report: LessonReport) => {
    setLessons((prev) => {
      const next = [report, ...prev];
      saveLessonReports(next);
      return next;
    });
    if (cloudUser?.uid) {
      setCloudSyncStatus('syncing');
      void saveLessonToCloud(cloudUser.uid, report)
        .then(() => setCloudSyncStatus('synced'))
        .catch((err) => {
          setCloudSyncStatus('error');
          setCloudError(err instanceof Error ? err.message : 'Erreur sync cours.');
        });
    }
  };

  const handleDeleteLesson = (lessonId: string) => {
    setLessons((prev) => {
      const next = prev.filter((l) => l.id !== lessonId);
      saveLessonReports(next);
      return next;
    });
    if (cloudUser?.uid) {
      void deleteLessonFromCloud(cloudUser.uid, lessonId).catch(() => {});
    }
  };

  const handleUpdateWorkPointStatus = (
    lessonId: string,
    workPointId: string,
    status: WorkPoint['status'],
  ) => {
    let updatedPoints: WorkPoint[] | null = null;
    setLessons((prev) => {
      const next = prev.map((l) => {
        if (l.id !== lessonId) return l;
        const nextWps = l.workPoints.map((wp) =>
          wp.id === workPointId ? {...wp, status} : wp,
        );
        updatedPoints = nextWps;
        return {...l, workPoints: nextWps};
      });
      saveLessonReports(next);
      return next;
    });
    if (cloudUser?.uid && updatedPoints) {
      void updateLessonWorkPointsInCloud(cloudUser.uid, lessonId, updatedPoints).catch(() => {});
    }
  };

  const handleRecordSession = (record: PracticeSessionRecord) => {
    setHistory((prev) => {
      const next = [record, ...prev].slice(0, 120);
      savePracticeHistory(next);
      return next;
    });
    if (cloudUser?.uid) {
      void saveSessionToCloud(cloudUser.uid, record).catch(() => {});
    }
    if (record.passed) {
      setCompletedExercises((prev) => {
        if (prev.includes(record.pieceId)) return prev;
        const next = [...prev, record.pieceId];
        saveCompletedExercises(next);
        scheduleProfileSync(settingsRef.current, next);
        return next;
      });
    }
  };

  const handleRestoreBackup = (data: {
    settings: AppSettings;
    repertoire: ScorePiece[];
    lessons: LessonReport[];
    history: PracticeSessionRecord[];
    completedExercises: string[];
  }) => {
    setSettings(data.settings);
    setRepertoire(data.repertoire);
    setLessons(data.lessons);
    setHistory(data.history);
    setCompletedExercises(data.completedExercises);
  };

  const handleSignInGoogle = async () => {
    await signInWithGoogle();
  };

  const handleSignOutCloud = async () => {
    await signOutFromCloud();
  };

  const handlePushLocalToCloud = async () => {
    if (!cloudUser?.uid) {
      throw new Error('Connectez-vous d’abord à votre compte Google.');
    }
    setCloudSyncStatus('syncing');
    const result = await uploadLocalDataToCloud(cloudUser.uid, {
      settings,
      completedExercises,
      repertoire: repertoireRef.current,
      lessons,
      history,
    });
    setCloudSyncStatus('synced');
    return result;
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
  ): {piece: ScorePiece | undefined; loopMeasure: number | null} => {
    if (wp.targetPieceId) {
      const repPiece = repertoire.find((p) => p.id === wp.targetPieceId);
      if (repPiece) {
        return {piece: repPiece, loopMeasure: wp.targetMeasure ?? null};
      }
    }
    const pillarExercises = TECHNICAL_EXERCISES.filter((e) => e.pillar === wp.pillar);
    const nextUncompletedInPillar = pillarExercises.find(
      (e) => !completedExercises.includes(e.id),
    );
    const directRecommended = wp.recommendedExerciseId
      ? TECHNICAL_EXERCISES.find((e) => e.id === wp.recommendedExerciseId)
      : undefined;
    const chosen =
      (directRecommended && !completedExercises.includes(directRecommended.id)
        ? directRecommended
        : nextUncompletedInPillar ?? directRecommended ?? pillarExercises[0]) ??
      repertoire[0];
    return {piece: chosen, loopMeasure: wp.targetMeasure ?? null};
  };

  const nextRecommendedTarget = useMemo((): {piece: ScorePiece; loopMeasure: number | null} => {
    const firstPoint = openDeskPoints[0];
    if (firstPoint) {
      const resolved = resolveWorkPointTarget(firstPoint);
      if (resolved.piece) {
        return {piece: resolved.piece, loopMeasure: resolved.loopMeasure};
      }
    }
    const nextUnfinished = TECHNICAL_EXERCISES.find(
      (e) => !completedExercises.includes(e.id),
    );
    return {piece: nextUnfinished ?? TECHNICAL_EXERCISES[0], loopMeasure: null};
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openDeskPoints, completedExercises, repertoire]);

  const nextRecommendedPiece = nextRecommendedTarget.piece;

  const openStudio = (piece: ScorePiece, initialLoopMeasure: number | null = null) => {
    setActiveLoopMeasure(initialLoopMeasure);
    setActivePiece(piece);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };

  const navigateTab = (tab: AppTab) => {
    setActivePiece(null);
    setActiveLoopMeasure(null);
    setActiveTab(tab);
    window.scrollTo({top: 0, behavior: 'smooth'});
  };

  const navItems: Array<{id: AppTab; label: string; icon: React.ComponentType<{className?: string}>}> = [
    {id: 'pupitre', label: 'Pupitre', icon: Compass},
    {id: 'technique', label: 'Technique', icon: Music},
    {id: 'repertoire', label: 'Répertoire', icon: BookOpen},
    {id: 'cours', label: 'Cours', icon: Mic},
    {id: 'reglages', label: 'Réglages', icon: Sliders},
  ];

  // Full-screen Tablet Pupitre Mode (iPad Safari / Android Tablet)
  if (tabletPupitreOpen) {
    return (
      <TabletPupitreView
        initialCode={tabletPupitreCode}
        onExit={() => {
          setTabletPupitreOpen(false);
          setTabletPupitreCode('');
          if (window.location.search.includes('pupitre=')) {
            const url = new URL(window.location.href);
            url.searchParams.delete('pupitre');
            window.history.replaceState({}, '', url.toString());
          }
        }}
      />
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
              onClick={() => openStudio(nextRecommendedPiece)}
              className="inline-flex min-h-[40px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#7C2D12] whitespace-nowrap shrink-0"
            >
              <Play className="h-3.5 w-3.5" />
              Pratiquer
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Container */}
      <main className="mx-auto max-w-6xl px-4 pt-6 sm:px-6 sm:pt-8">
        {activePiece ? (
          <PracticeStudio
            piece={activePiece}
            settings={settings}
            initialLoopMeasure={activeLoopMeasure}
            onUpdateSettings={handleUpdateSettings}
            onRecordSession={handleRecordSession}
            onSelectPiece={(p) => openStudio(p, null)}
            onBack={() => {
              setActivePiece(null);
              setActiveLoopMeasure(null);
            }}
          />
        ) : activeTab === 'technique' ? (
          <TechniqueView
            completedExercises={completedExercises}
            activeWorkPoints={allWorkPoints}
            onStartPiece={(p) => openStudio(p, null)}
          />
        ) : activeTab === 'repertoire' ? (
          <RepertoireView
            repertoire={repertoire}
            referenceA4Hz={settings.referenceA4Hz}
            onSavePiece={handleSavePiece}
            onDeletePiece={handleDeletePiece}
            onStartPiece={(p) => openStudio(p, null)}
          />
        ) : activeTab === 'cours' ? (
          <LessonsView
            lessons={lessons}
            repertoire={repertoire}
            completedExercises={completedExercises}
            onAddLesson={handleAddLesson}
            onDeleteLesson={handleDeleteLesson}
            onUpdateWorkPointStatus={handleUpdateWorkPointStatus}
            onStartPiece={(p, loopMeasure) => openStudio(p, loopMeasure ?? null)}
            onOpenSettings={() => navigateTab('reglages')}
          />
        ) : activeTab === 'reglages' ? (
          <SettingsView
            settings={settings}
            cloudUser={cloudUser}
            cloudSyncStatus={cloudSyncStatus}
            cloudError={cloudError}
            onSignInGoogle={handleSignInGoogle}
            onSignOutCloud={handleSignOutCloud}
            onPushLocalToCloud={handlePushLocalToCloud}
            onOpenTabletPupitre={() => setTabletPupitreOpen(true)}
            onUpdateSettings={handleUpdateSettings}
            onRestoreBackup={handleRestoreBackup}
          />
        ) : (
          /* PUPITRE DU JOUR (Home Dashboard) */
          <div className="space-y-8">
            {/* Editorial 2-Column Hero */}
            <section className="grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-stretch">
              <div className="flex flex-col justify-between rounded-2xl border border-[#E4DBCD] bg-white p-6 sm:p-8 lg:col-span-7">
                <div>
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
                    <span>Atelier de pratique</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">La = {settings.referenceA4Hz} Hz</span>
                    <span aria-hidden="true">·</span>
                    <span>Profil {profile.label}</span>
                  </div>
                  <h1 className="mt-3 font-display text-3xl font-semibold tracking-tight text-[#1C1917] sm:text-4xl text-balance">
                    Travaillez votre violon avec la précision d’un professeur.
                  </h1>
                  <p className="mt-3 max-w-xl text-sm leading-relaxed text-[#57534E] sm:text-base">
                    Analyse audio 100 % locale de la justesse, des dynamiques et des coups d’archet,
                    boucle lente automatique sur les mesures fragiles, conversion PDF sur l’appareil
                    et comptes rendus de vos vrais cours.
                  </p>
                </div>

                <div className="mt-6 space-y-2.5">
                  <button
                    type="button"
                    onClick={() =>
                      openStudio(nextRecommendedPiece, nextRecommendedTarget.loopMeasure)
                    }
                    className="flex min-h-[48px] w-full min-w-0 items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12]"
                  >
                    <Play className="h-4 w-4 shrink-0" />
                    <span className="truncate">Reprendre : {nextRecommendedPiece.title}</span>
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
                      Mode Pupitre Tablette
                    </button>
                    <PWAInstallButton className="w-full sm:col-span-2" />
                  </div>
                </div>
              </div>

              <div className="overflow-hidden rounded-2xl border border-[#E4DBCD] bg-[#F2ECE1] lg:col-span-5">
                {!heroImgFailed ? (
                  <img
                    src={HERO_IMAGE_PATH}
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

            {/* Full-Width 4-Metric Practice Strip */}
            <section className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              <button
                type="button"
                onClick={() => navigateTab('reglages')}
                className="rounded-2xl border border-[#E4DBCD] bg-white p-4 text-left transition-colors hover:bg-[#F2ECE1]/40"
              >
                <div className="text-xs text-[#57534E]">Diapason actif</div>
                <div className="mt-1 font-mono text-2xl font-semibold text-[#1C1917] tabular-nums">
                  {settings.referenceA4Hz} Hz
                </div>
                <div className="mt-0.5 text-[11px] text-[#9A3412]">Réglable au Hz près</div>
              </button>

              <button
                type="button"
                onClick={() => navigateTab('reglages')}
                className="rounded-2xl border border-[#E4DBCD] bg-white p-4 text-left transition-colors hover:bg-[#F2ECE1]/40"
              >
                <div className="text-xs text-[#57534E]">Exigence active</div>
                <div className="mt-1 font-display text-xl font-semibold text-[#1C1917]">
                  {profile.shortLabel}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-[#57534E] tabular-nums">
                  Tolérance ±{profile.centsTolerance} cents
                </div>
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
                <div className="mt-0.5 text-[11px] text-[#57534E]">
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
                  {completedExercises.length}/{TECHNICAL_EXERCISES.length}
                </div>
                <div className="mt-0.5 text-[11px] text-[#57534E]">Exercices validés</div>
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
                    <button
                      type="button"
                      onClick={() => navigateTab('cours')}
                      className="text-xs font-semibold text-[#9A3412] hover:underline whitespace-nowrap"
                    >
                      Voir mes cours
                    </button>
                  </div>

                  {openDeskPoints.length === 0 ? (
                    <div className="mt-4 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-5 text-sm text-[#57534E]">
                      Tous vos points de cours sont maîtrisés. Enregistrez votre prochaine séance
                      pour mettre à jour votre programme.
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
                                className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-[#F2ECE1]"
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
                                {resolved.loopMeasure ? `Boucler M.${resolved.loopMeasure}` : 'Pratiquer'}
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
                            <span>Just. {rec.intonationPct}%</span>
                            <span>Dyn. {rec.dynamicsPct}%</span>
                            <span
                              className={`font-semibold ${
                                rec.passed ? 'text-[#15803D]' : 'text-[#B45309]'
                              }`}
                            >
                              {rec.passed ? '✓ Validé' : '↻ À boucler'}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>

              {/* Right: Quick Diapason & Open Strings */}
              <div className="lg:col-span-5">
                <DiapasonControl
                  referenceA4Hz={settings.referenceA4Hz}
                  calibratedMfDb={settings.calibratedMfDb}
                  centsTolerance={profile.centsTolerance}
                  intonationMode={settings.intonationMode}
                  onChangeA4Hz={(hz) => handleUpdateSettings({referenceA4Hz: hz})}
                  compact
                />
              </div>
            </section>

            {/* Progression Curves & Weak-Note Cartography */}
            <ProgressAnalytics
              history={history}
              referenceA4Hz={settings.referenceA4Hz}
              intonationMode={settings.intonationMode}
            />
          </div>
        )}
      </main>

      {/* Mobile Ergonomic Bottom Thumb Tab Bar */}
      <nav
        aria-label="Navigation mobile"
        className="fixed right-0 bottom-0 left-0 z-40 border-t border-[#E4DBCD] bg-[#FFFDF9]/95 backdrop-blur-md md:hidden pb-safe"
      >
        <div className="grid h-16 grid-cols-5 items-center">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = !activePiece && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => navigateTab(item.id)}
                className={`flex min-h-[48px] flex-col items-center justify-center transition-colors ${
                  active ? 'text-[#9A3412]' : 'text-[#57534E]'
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="mt-1 text-[10px] font-medium tracking-tight">{item.label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />
    </div>
  );
}
