import React, {useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowRight,
  Bookmark,
  CheckCircle2,
  Circle,
  Clock,
  FileAudio,
  Sparkles,
  Headphones,
  Mic,
  Play,
  RefreshCw,
  ShieldCheck,
  Square,
  Trash2,
} from 'lucide-react';
import {PILLAR_META} from '../data/curriculum';
import {TECHNICAL_EXERCISES} from '../data/techniquePath';
import {validatedIds} from '../services/techniqueProgress';
import {
  clearLessonDraftFromIdb,
  deleteLessonAudioFromIdb,
  type LessonDraftRecord,
  loadLessonAudioFromIdb,
  loadLessonDraftFromIdb,
  saveLessonAudioToIdb,
  saveLessonDraftToIdb,
} from '../services/mediaStore';
import {useActiveGeminiApiKey} from '../services/geminiKey';
import {AiInfoButton} from './AiInfoButton';
import {
  analyzeLessonWithGemini,
  createGeminiClients,
  describeGeminiFailure,
} from '../services/geminiTeacher';
import type {
  LessonMarker,
  LessonReport,
  ScorePiece,
  SkillPillar,
  WorkPoint,
} from '../types';

interface LessonsViewProps {
  lessons: LessonReport[];
  repertoire: ScorePiece[];
  completedExercises: string[];
  onAddLesson: (report: LessonReport) => void;
  onDeleteLesson: (lessonId: string) => void;
  onUpdateWorkPointStatus: (
    lessonId: string,
    workPointId: string,
    status: WorkPoint['status'],
  ) => void;
  onStartPiece: (piece: ScorePiece, initialLoopMeasure?: number | null) => void;
  /** Ouvre les réglages (pour ajouter la clé Gemini). */
  onOpenSettings?: () => void;
  /** Ouvre l'historique des points à retravailler (à faire / validés). */
  onOpenHistory?: () => void;
}

const MARKER_CATEGORIES: LessonMarker['category'][] = [
  'Justesse',
  'Archet',
  'Doigté',
  'Nuance',
];

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

function parseMeasureNumber(measureRef?: string): number | null {
  if (!measureRef) return null;
  const match = measureRef.match(/\d+/);
  if (!match) return null;
  const num = Number(match[0]);
  return Number.isFinite(num) && num >= 1 ? num : null;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const res = typeof reader.result === 'string' ? reader.result : '';
      const comma = res.indexOf(',');
      resolve(comma >= 0 ? res.slice(comma + 1) : res);
    };
    reader.onerror = () => reject(new Error('Impossible de lire le fichier audio.'));
    reader.readAsDataURL(blob);
  });
}

export const LessonsView: React.FC<LessonsViewProps> = ({
  lessons,
  repertoire,
  completedExercises,
  onAddLesson,
  onDeleteLesson,
  onUpdateWorkPointStatus,
  onStartPiece,
  onOpenSettings,
  onOpenHistory,
}) => {
  const [title, setTitle] = useState('Cours de violon');
  const [teacherName, setTeacherName] = useState('');
  const [rawNotes, setRawNotes] = useState('');
  const [isRecording, setIsRecording] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [markers, setMarkers] = useState<LessonMarker[]>([]);
  const [recordedBlob, setRecordedBlob] = useState<Blob | null>(null);
  const [uploadedAudioName, setUploadedAudioName] = useState<string | null>(null);
  const [recoveredDraft, setRecoveredDraft] = useState<LessonDraftRecord | null>(null);
  const [isAnalyzing, setIsAnalyzing] = useState(false);
  const geminiApiKey = useActiveGeminiApiKey();
  const hasGeminiKey = geminiApiKey.length > 0;
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [expandedLessonId, setExpandedLessonId] = useState<string | null>(
    lessons[0]?.id ?? null,
  );

  // Integrated lesson audio replay URL & element ref (loaded on demand from IndexedDB)
  const [activeAudioUrl, setActiveAudioUrl] = useState<string | null>(null);
  const [activeAudioLessonId, setActiveAudioLessonId] = useState<string | null>(null);
  const lessonAudioElRef = useRef<HTMLAudioElement | null>(null);

  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const wakeLockRef = useRef<{release: () => Promise<void>} | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const timerRef = useRef<number | null>(null);
  const draftSaveTimerRef = useRef<number | null>(null);
  const audioInputRef = useRef<HTMLInputElement | null>(null);

  // Latest values ref for periodic crash-safe IndexedDB flush
  const draftMetaRef = useRef({title, teacherName, elapsedSec, markers, mimeType: 'audio/webm'});
  draftMetaRef.current = {
    title,
    teacherName,
    elapsedSec,
    markers,
    mimeType: mediaRecorderRef.current?.mimeType || 'audio/webm',
  };

  // Prochain exercice jouable non validé, par domaine, dans l'ordre du parcours
  const nextStageByPillar = useMemo(() => {
    const map: Record<string, string> = {};
    const pillars: SkillPillar[] = [
      'justesse',
      'demanche',
      'vibrato',
      'archet_dynamiques',
      'gammes',
      'main_gauche',
    ];
    pillars.forEach((pillar) => {
      const done = validatedIds(completedExercises);
      const list = TECHNICAL_EXERCISES.filter((e) => e.pillar === pillar && e.notes.length > 0);
      const next = list.find((e) => !done.has(e.id)) ?? list[list.length - 1];
      if (next) map[pillar] = next.id;
    });
    return map;
  }, [completedExercises]);

  // Check for interrupted crash-safe recording draft on mount
  useEffect(() => {
    void loadLessonDraftFromIdb().then((draft) => {
      if (draft && draft.chunks && draft.chunks.length > 0) {
        setRecoveredDraft(draft);
      }
    });
  }, []);

  // Load saved audio for the currently expanded lesson from IndexedDB
  useEffect(() => {
    let cancelled = false;
    if (!expandedLessonId) {
      setActiveAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      setActiveAudioLessonId(null);
      return;
    }

    void loadLessonAudioFromIdb(expandedLessonId).then((stored) => {
      if (cancelled) return;
      setActiveAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return stored ? URL.createObjectURL(stored.blob) : null;
      });
      setActiveAudioLessonId(stored ? expandedLessonId : null);
    });

    return () => {
      cancelled = true;
    };
  }, [expandedLessonId]);

  useEffect(() => {
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      if (draftSaveTimerRef.current) window.clearInterval(draftSaveTimerRef.current);
      if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
        mediaRecorderRef.current.stop();
      }
      void wakeLockRef.current?.release().catch(() => {});
    };
  }, []);

  const acquireWakeLock = async () => {
    try {
      const nav = navigator as Navigator & {
        wakeLock?: {request: (type: 'screen') => Promise<{release: () => Promise<void>}>};
      };
      if (nav.wakeLock) {
        wakeLockRef.current = await nav.wakeLock.request('screen');
        setWakeLockActive(true);
      }
    } catch {
      setWakeLockActive(false);
    }
  };

  const releaseWakeLock = async () => {
    if (wakeLockRef.current) {
      try {
        await wakeLockRef.current.release();
      } catch {
        // ignore
      }
      wakeLockRef.current = null;
    }
    setWakeLockActive(false);
  };

  const handleRestoreDraft = () => {
    if (!recoveredDraft) return;
    const blob = new Blob(recoveredDraft.chunks, {
      type: recoveredDraft.mimeType || 'audio/webm',
    });
    setTitle(recoveredDraft.title || 'Cours récupéré');
    setTeacherName(recoveredDraft.teacherName || '');
    setElapsedSec(recoveredDraft.elapsedSec || 0);
    setMarkers(recoveredDraft.markers || []);
    setRecordedBlob(blob);
    setUploadedAudioName('Brouillon récupéré');
    setRecoveredDraft(null);
  };

  const handleDiscardDraft = async () => {
    await clearLessonDraftFromIdb();
    setRecoveredDraft(null);
  };

  const handleStartRecording = async () => {
    setErrorMsg(null);
    setRecordedBlob(null);
    setUploadedAudioName(null);
    setMarkers([]);
    setElapsedSec(0);
    await clearLessonDraftFromIdb();
    setRecoveredDraft(null);

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
      });
      const mimeType = MediaRecorder.isTypeSupported('audio/webm;codecs=opus')
        ? 'audio/webm;codecs=opus'
        : MediaRecorder.isTypeSupported('audio/webm')
          ? 'audio/webm'
          : MediaRecorder.isTypeSupported('audio/mp4')
            ? 'audio/mp4'
            : '';

      // 32 kbps voice-optimized Opus (~14 MB/hour -> reliable for full 45-60 min violin lessons)
      const recorder = new MediaRecorder(stream, {
        ...(mimeType ? {mimeType} : {}),
        audioBitsPerSecond: 32000,
      });

      chunksRef.current = [];
      recorder.ondataavailable = (e) => {
        if (e.data.size > 0) chunksRef.current.push(e.data);
      };
      recorder.onstop = () => {
        stream.getTracks().forEach((t) => t.stop());
        const blob = new Blob(chunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        setRecordedBlob(blob);
        void releaseWakeLock();
      };

      recorder.start(2000);
      mediaRecorderRef.current = recorder;
      setIsRecording(true);
      await acquireWakeLock();

      timerRef.current = window.setInterval(() => {
        setElapsedSec((prev) => prev + 1);
      }, 1000);

      // Crash-safe incremental backup to IndexedDB every 5 seconds
      draftSaveTimerRef.current = window.setInterval(() => {
        if (chunksRef.current.length > 0) {
          const meta = draftMetaRef.current;
          void saveLessonDraftToIdb({
            title: meta.title,
            teacherName: meta.teacherName,
            elapsedSec: meta.elapsedSec,
            markers: meta.markers,
            mimeType: meta.mimeType,
            chunks: [...chunksRef.current],
          });
        }
      }, 5000);
    } catch {
      setErrorMsg(
        'Accès au microphone refusé ou indisponible. Vous pouvez importer un mémo audio ou saisir vos notes de cours ci-dessous.',
      );
    }
  };

  const handleStopRecording = () => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (draftSaveTimerRef.current) {
      window.clearInterval(draftSaveTimerRef.current);
      draftSaveTimerRef.current = null;
    }
    if (mediaRecorderRef.current && mediaRecorderRef.current.state !== 'inactive') {
      mediaRecorderRef.current.stop();
    }
    setIsRecording(false);
  };

  const handleAddMarker = (category: LessonMarker['category']) => {
    setMarkers((prev) => [
      ...prev,
      {
        id: `mk-${Date.now()}`,
        timeSec: elapsedSec,
        category,
      },
    ]);
  };

  const handleAudioFileUpload = (file: File | undefined) => {
    if (!file) return;
    if (file.size > 26 * 1024 * 1024) {
      setErrorMsg(
        'Ce fichier audio est trop lourd (plus de 26 Mo). Pour un cours long, utilisez plutôt le bouton « Enregistrer un cours » de L’Archet, qui prend beaucoup moins de place.',
      );
      return;
    }
    setErrorMsg(null);
    setRecordedBlob(file);
    setUploadedAudioName(file.name);
  };

  /** Enregistre le cours (audio sur l’appareil) et remet le formulaire à zéro. */
  const storeLesson = async (report: LessonReport) => {
    if (recordedBlob) {
      await saveLessonAudioToIdb(report.id, recordedBlob, recordedBlob.type || 'audio/webm');
      report.hasLocalAudio = true;
    }
    await clearLessonDraftFromIdb();

    onAddLesson(report);
    setExpandedLessonId(report.id);
    setRecordedBlob(null);
    setUploadedAudioName(null);
    setRawNotes('');
    setMarkers([]);
    setElapsedSec(0);
  };

  /** Sans IA : on garde l’enregistrement, les repères et les notes, sans compte rendu. */
  const handleSaveLessonWithoutAi = async () => {
    if (!recordedBlob && !rawNotes.trim()) {
      setErrorMsg('Enregistrez un cours, importez un fichier audio ou saisissez quelques notes.');
      return;
    }
    setIsAnalyzing(true);
    setErrorMsg(null);
    const notes = rawNotes.trim();
    try {
      await storeLesson({
        id: `lesson-${Date.now()}`,
        title: title.trim() || 'Cours de violon',
        teacherName: teacherName.trim() || 'Professeur',
        dateIso: new Date().toISOString(),
        durationSec: elapsedSec,
        transcript: notes,
        summary: notes
          ? notes.length > 220
            ? `${notes.slice(0, 220).trimEnd()}…`
            : notes
          : 'Cours enregistré. Réécoutez-le et vos repères ci-dessous.',
        piecesWorked: [],
        strengths: [],
        markers,
        workPoints: [],
      });
    } catch {
      setErrorMsg('Le cours n’a pas pu être enregistré sur cet appareil. Réessayez.');
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleAnalyzeLesson = async () => {
    if (!recordedBlob && !rawNotes.trim()) {
      setErrorMsg('Enregistrez un cours, importez un fichier audio ou saisissez quelques notes.');
      return;
    }
    setIsAnalyzing(true);
    setErrorMsg(null);

    try {
      let audioBase64: string | undefined;
      let audioMimeType: string | undefined;

      if (recordedBlob) {
        audioBase64 = await blobToBase64(recordedBlob);
        audioMimeType = recordedBlob.type || 'audio/webm';
      }

      const report = await analyzeLessonWithGemini(createGeminiClients(geminiApiKey), {
        title: title.trim() || 'Cours de violon',
        teacherName: teacherName.trim() || 'Professeur',
        durationSec: elapsedSec,
        audioBase64,
        audioMimeType,
        rawNotes: rawNotes.trim(),
        markers,
        repertoireSummary: repertoire.map((r) => ({id: r.id, title: r.title})),
        nextStageByPillar,
      });
      await storeLesson(report);
    } catch (err) {
      setErrorMsg(`Le compte rendu n’a pas pu être préparé. ${describeGeminiFailure(err)}`);
    } finally {
      setIsAnalyzing(false);
    }
  };

  const handleDeleteLessonWithAudio = (lessonId: string) => {
    void deleteLessonAudioFromIdb(lessonId);
    onDeleteLesson(lessonId);
  };

  const handleSeekToMarker = (timeSec: number) => {
    const el = lessonAudioElRef.current;
    if (!el) return;
    el.currentTime = Math.max(0, timeSec);
    void el.play().catch(() => {});
  };

  /**
   * Smart work-point resolution:
   * 1) Specific piece from user's repertoire (with parsed measure number for auto-loop!)
   * 2) Recommended exercise or student's actual next uncompleted stage in that pillar (1..6)
   */
  const resolveWorkPointTarget = (
    wp: WorkPoint,
  ): {piece: ScorePiece | undefined; loopMeasure: number | null; label: string} => {
    const loopMeasure = wp.targetMeasure ?? parseMeasureNumber(wp.measureRef);

    if (wp.targetPieceId) {
      const repPiece = repertoire.find((r) => r.id === wp.targetPieceId);
      if (repPiece) {
        return {
          piece: repPiece,
          loopMeasure,
          label: loopMeasure ? `Boucler M.${loopMeasure}` : 'Ouvrir le morceau',
        };
      }
    }

    // Also try matching repertoire piece title inside workPoint title/detail
    const textHaystack = `${wp.title} ${wp.detail}`.toLowerCase();
    const matchedRep = repertoire.find((r) => {
      const clean = r.title.toLowerCase().trim();
      return clean.length >= 5 && textHaystack.includes(clean);
    });
    if (matchedRep) {
      return {
        piece: matchedRep,
        loopMeasure,
        label: loopMeasure ? `Boucler M.${loopMeasure}` : 'Ouvrir le morceau',
      };
    }

    // Otherwise use student's actual next stage in that technical pillar
    const nextStageId = nextStageByPillar[wp.pillar];
    const target =
      TECHNICAL_EXERCISES.find((e) => e.id === nextStageId) ??
      TECHNICAL_EXERCISES.find((e) => e.id === wp.recommendedExerciseId) ??
      TECHNICAL_EXERCISES.find((e) => e.pillar === wp.pillar) ??
      repertoire[0];

    return {
      piece: target,
      loopMeasure: null,
      label: target?.pathLevel !== undefined ? `Niveau ${target.pathLevel}` : 'Pratiquer',
    };
  };

  const cycleStatus = (lessonId: string, wp: WorkPoint) => {
    const next: WorkPoint['status'] =
      wp.status === 'a_travailler'
        ? 'en_cours'
        : wp.status === 'en_cours'
          ? 'maitrise'
          : 'a_travailler';
    onUpdateWorkPointStatus(lessonId, wp.id, next);
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl text-balance">
          Mes cours
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#57534E]">
          Enregistrez votre cours avec votre professeur (jusqu’à une heure). Pendant
          l’enregistrement, l’écran reste allumé et rien n’est perdu en cas de coupure. Vous
          pourrez ensuite réécouter les moments importants et travailler les exercices conseillés.
        </p>
        {onOpenHistory && (
          <button
            type="button"
            onClick={onOpenHistory}
            className="mt-2 text-sm font-semibold text-[#9A3412] hover:underline"
          >
            Voir tous mes points à retravailler (à faire et validés)
          </button>
        )}
      </div>

      {/* Crash-safe recovered recording draft banner */}
      {recoveredDraft && !isRecording && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#B45309]/40 bg-[#B45309]/5 p-4">
          <div>
            <div className="text-sm font-semibold text-[#B45309]">
              Enregistrement de cours récupéré ({formatDuration(recoveredDraft.elapsedSec)})
            </div>
            <p className="text-xs text-[#1C1917]">
              Une séance interrompue (« {recoveredDraft.title} ») a été sauvegardée localement sur
              cet appareil.
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleRestoreDraft}
              className="min-h-[40px] rounded-xl bg-[#9A3412] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7C2D12]"
            >
              Restaurer l’audio
            </button>
            <button
              type="button"
              onClick={handleDiscardDraft}
              className="min-h-[40px] rounded-xl border border-[#E4DBCD] bg-white px-3 py-2 text-xs font-medium text-[#57534E] hover:bg-[#F2ECE1]"
            >
              Ignorer
            </button>
          </div>
        </div>
      )}

      {/* Live Lesson Recorder & Notes Composer */}
      <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <label className="block">
            <span className="text-xs font-medium text-[#57534E]">Intitulé de la séance</span>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ex. Cours hebdomadaire — Concerto de Vivaldi"
              className="mt-1 w-full rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2.5 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-[#57534E]">Professeur (optionnel)</span>
            <input
              type="text"
              value={teacherName}
              onChange={(e) => setTeacherName(e.target.value)}
              placeholder="Ex. Claire Moreau"
              className="mt-1 w-full rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2.5 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
            />
          </label>
        </div>

        <div className="mt-5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4">
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-3">
              {isRecording ? (
                <button
                  type="button"
                  onClick={handleStopRecording}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#B91C1C] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#991B1B]"
                >
                  <Square className="h-4 w-4" />
                  Terminer l’enregistrement
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isAnalyzing}
                  onClick={handleStartRecording}
                  className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#9A3412] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12] disabled:opacity-50"
                >
                  <Mic className="h-4 w-4" />
                  Enregistrer un cours
                </button>
              )}

              <input
                ref={audioInputRef}
                type="file"
                accept="audio/*"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  void handleAudioFileUpload(file);
                }}
                className="hidden"
              />
              {!isRecording && (
                <button
                  type="button"
                  onClick={() => audioInputRef.current?.click()}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap"
                >
                  <FileAudio className="h-4 w-4 text-[#9A3412]" />
                  Importer un audio
                </button>
              )}
            </div>

            <div className="flex items-center gap-3">
              {isRecording && (
                <span className="inline-flex items-center gap-1 text-xs font-medium text-[#15803D]">
                  <ShieldCheck className="h-4 w-4" />
                  {wakeLockActive ? 'Écran maintenu · Sauvegarde auto' : 'Sauvegarde auto 5 s'}
                </span>
              )}
              <div className="flex items-center gap-2 font-mono text-lg font-semibold text-[#1C1917] tabular-nums">
                <Clock className="h-4 w-4 text-[#57534E]" />
                {formatDuration(elapsedSec)}
              </div>
            </div>
          </div>

          {isRecording && (
            <div className="mt-4 border-t border-[#E4DBCD] pt-3">
              <div className="text-xs font-medium text-[#57534E]">
                Marqueurs rapides en direct (cliquables ensuite pour réécouter ce moment exact) :
              </div>
              <div className="mt-2 flex flex-wrap gap-2">
                {MARKER_CATEGORIES.map((cat) => (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => handleAddMarker(cat)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                  >
                    <Bookmark className="h-3.5 w-3.5 text-[#9A3412]" />
                    + {cat}
                  </button>
                ))}
              </div>
              {markers.length > 0 && (
                <div className="mt-2.5 flex flex-wrap gap-x-3 gap-y-1 text-xs text-[#57534E]">
                  {markers.map((m) => (
                    <span key={m.id} className="font-mono tabular-nums">
                      [{formatDuration(m.timeSec)}] {m.category}
                    </span>
                  ))}
                </div>
              )}
            </div>
          )}

          {recordedBlob && !isRecording && (
            <div className="mt-3 text-xs font-medium text-[#15803D]">
              ✓ Audio prêt ({uploadedAudioName ?? formatDuration(elapsedSec)} ·{' '}
              {(recordedBlob.size / (1024 * 1024)).toFixed(2)} Mo) — sera conservé localement pour
              réécoute aux marqueurs.
            </div>
          )}
        </div>

        <div className="mt-4">
          <label className="block">
            <span className="text-xs font-medium text-[#57534E]">
              Notes complémentaires ou remarques du professeur (utilisable aussi sans audio)
            </span>
            <textarea
              rows={3}
              value={rawNotes}
              onChange={(e) => setRawNotes(e.target.value)}
              placeholder="Ex. Travailler le démanché mesure 12 en gardant le pouce détendu, surveiller le Do# trop bas sur la corde de La, et faire un vrai staccato au milieu de l'archet…"
              className="mt-1.5 w-full rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5 text-sm text-[#1C1917] placeholder:text-[#78716C] focus:border-[#9A3412] focus:outline-none"
            />
          </label>
        </div>

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 px-4 py-3 text-sm text-[#B91C1C]">
            {errorMsg}
          </div>
        )}

        {hasGeminiKey ? (
          <div className="mt-4 flex flex-wrap items-center justify-end gap-2">
            <button
              type="button"
              disabled={isRecording || isAnalyzing || (!recordedBlob && !rawNotes.trim())}
              onClick={() => void handleSaveLessonWithoutAi()}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2.5 text-sm font-medium text-[#1C1917] transition-colors hover:bg-[#F2ECE1] disabled:opacity-45"
            >
              Garder sans compte rendu
            </button>
            <button
              type="button"
              disabled={isRecording || isAnalyzing || (!recordedBlob && !rawNotes.trim())}
              onClick={handleAnalyzeLesson}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#1C1917] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#292524] disabled:opacity-45"
            >
              {isAnalyzing ? (
                <>
                  <RefreshCw className="h-4 w-4 animate-spin" />
                  Écoute du cours et préparation du compte rendu…
                </>
              ) : (
                'Obtenir le compte rendu du cours'
              )}
            </button>
          </div>
        ) : (
          <div className="mt-4 space-y-3">
            <div className="flex justify-end">
              <button
                type="button"
                disabled={isRecording || isAnalyzing || (!recordedBlob && !rawNotes.trim())}
                onClick={() => void handleSaveLessonWithoutAi()}
                className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#1C1917] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#292524] disabled:opacity-45"
              >
                {isAnalyzing ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Enregistrement…
                  </>
                ) : (
                  'Garder ce cours'
                )}
              </button>
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3.5">
              <p className="flex items-start gap-2 text-xs leading-relaxed text-[#57534E]">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-[#9A3412]" />
                Avec l’aide de l’IA (facultative), vous obtiendriez aussi un résumé du cours et la
                liste des points à retravailler.
              </p>
              <AiInfoButton onOpenSettings={onOpenSettings} />
            </div>
          </div>
        )}
      </div>

      {/* Lesson Reports History */}
      <div className="space-y-4">
        <h2 className="font-display text-xl font-semibold text-[#1C1917]">
          Historique des cours ({lessons.length})
        </h2>

        {lessons.map((lesson) => {
          const isOpen = expandedLessonId === lesson.id;
          const dateFormatted = new Date(lesson.dateIso).toLocaleDateString('fr-FR', {
            day: 'numeric',
            month: 'long',
            year: 'numeric',
          });
          const openPointsCount = lesson.workPoints.filter((w) => w.status !== 'maitrise').length;
          const hasPlayableAudio = activeAudioLessonId === lesson.id && Boolean(activeAudioUrl);

          return (
            <div
              key={lesson.id}
              className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6"
            >
              <div className="flex flex-wrap items-start justify-between gap-3">
                <button
                  type="button"
                  onClick={() => setExpandedLessonId(isOpen ? null : lesson.id)}
                  className="min-w-0 flex-1 text-left"
                >
                  <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
                    <span>{dateFormatted}</span>
                    <span aria-hidden="true">·</span>
                    <span>{lesson.teacherName}</span>
                    {lesson.durationSec > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-mono tabular-nums">
                          {Math.max(1, Math.round(lesson.durationSec / 60))} min
                        </span>
                      </>
                    )}
                    {lesson.workPoints.length > 0 && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="font-medium text-[#9A3412]">
                          {openPointsCount} point{openPointsCount > 1 ? 's' : ''} actif
                          {openPointsCount > 1 ? 's' : ''}
                        </span>
                      </>
                    )}
                    {lesson.hasLocalAudio && (
                      <>
                        <span aria-hidden="true">·</span>
                        <span className="inline-flex items-center gap-1 text-[#15803D]">
                          <Headphones className="h-3.5 w-3.5" />
                          Audio local
                        </span>
                      </>
                    )}
                  </div>
                  <h3 className="mt-1 font-display text-xl font-semibold text-[#1C1917]">
                    {lesson.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">{lesson.summary}</p>
                </button>

                <button
                  type="button"
                  onClick={() => handleDeleteLessonWithAudio(lesson.id)}
                  aria-label={`Supprimer ${lesson.title}`}
                  className="flex h-10 w-10 items-center justify-center rounded-xl text-[#78716C] hover:bg-[#B91C1C]/10 hover:text-[#B91C1C]"
                >
                  <Trash2 className="h-4 w-4" />
                </button>
              </div>

              {isOpen && (
                <div className="mt-5 space-y-5 border-t border-[#E4DBCD] pt-5">
                  {/* Integrated Audio Player + Clickable Timestamped Markers */}
                  {(hasPlayableAudio || lesson.markers.length > 0) && (
                    <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                          <Headphones className="h-4 w-4 text-[#9A3412]" />
                          Réécoute ciblée & Repères horodatés
                        </span>
                        {!hasPlayableAudio && (
                          <span className="text-[11px] text-[#57534E]">
                            Audio non présent sur cet appareil
                          </span>
                        )}
                      </div>

                      {hasPlayableAudio && activeAudioUrl && (
                        <audio
                          ref={lessonAudioElRef}
                          controls
                          src={activeAudioUrl}
                          className="mt-3 w-full"
                        />
                      )}

                      {lesson.markers.length > 0 && (
                        <div className="mt-3 flex flex-wrap gap-2">
                          {lesson.markers.map((mk) => (
                            <button
                              key={mk.id}
                              type="button"
                              disabled={!hasPlayableAudio}
                              onClick={() => handleSeekToMarker(mk.timeSec)}
                              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-medium text-[#1C1917] transition-colors hover:border-[#9A3412] hover:text-[#9A3412] disabled:cursor-default disabled:opacity-75"
                            >
                              {hasPlayableAudio && <Play className="h-3 w-3 text-[#9A3412]" />}
                              <span className="font-mono font-semibold tabular-nums text-[#9A3412]">
                                [{formatDuration(mk.timeSec)}]
                              </span>
                              <span>{mk.category}</span>
                              {mk.note && <span className="text-[#57534E]">· {mk.note}</span>}
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  {/* Pieces worked & Strengths (absents d’un cours gardé sans IA) */}
                  {(lesson.piecesWorked.length > 0 || lesson.strengths.length > 0) && (
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                    <div>
                      <div className="text-xs font-semibold text-[#57534E]">Morceaux abordés</div>
                      <div className="mt-1.5 text-sm text-[#1C1917]">
                        {lesson.piecesWorked.length > 0
                          ? lesson.piecesWorked.join(' · ')
                          : 'Non précisé'}
                      </div>
                    </div>
                    <div>
                      <div className="text-xs font-semibold text-[#15803D]">Points forts</div>
                      <ul className="mt-1.5 space-y-1 text-sm text-[#1C1917]">
                        {lesson.strengths.map((s, idx) => (
                          <li key={idx}>• {s}</li>
                        ))}
                      </ul>
                    </div>
                  </div>
                  )}

                  {/* Work Points classified & smartly linked */}
                  {lesson.workPoints.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-[#9A3412]">
                      Points à retravailler intégrés à votre pratique
                    </div>
                    <div className="mt-2.5 divide-y divide-[#E4DBCD] rounded-xl border border-[#E4DBCD] bg-[#F9F6F0]">
                      {lesson.workPoints.map((wp) => {
                        const resolved = resolveWorkPointTarget(wp);
                        const done = wp.status === 'maitrise';
                        return (
                          <div
                            key={wp.id}
                            className="flex flex-wrap items-start justify-between gap-3 p-4"
                          >
                            <div className="flex min-w-0 flex-1 items-start gap-3">
                              <button
                                type="button"
                                onClick={() => cycleStatus(lesson.id, wp)}
                                aria-label="Changer l'état du point à retravailler"
                                className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-lg hover:bg-[#E4DBCD]/50"
                              >
                                {done ? (
                                  <CheckCircle2 className="h-5 w-5 text-[#15803D]" />
                                ) : (
                                  <Circle
                                    className={`h-5 w-5 ${
                                      wp.status === 'en_cours'
                                        ? 'text-[#B45309]'
                                        : 'text-[#78716C]'
                                    }`}
                                  />
                                )}
                              </button>
                              <div className="min-w-0">
                                <div
                                  className={`text-sm font-semibold ${
                                    done ? 'text-[#78716C] line-through' : 'text-[#1C1917]'
                                  }`}
                                >
                                  {wp.title}
                                </div>
                                <div className="mt-0.5 flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
                                  <span className="font-medium text-[#9A3412]">
                                    {PILLAR_META[wp.pillar]?.shortLabel ?? wp.pillar}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                  <span>{wp.priorityLabel}</span>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums">
                                    Priorité {wp.priorityScore}/100
                                  </span>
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

                            {resolved.piece && !done && (
                              <button
                                type="button"
                                onClick={() =>
                                  onStartPiece(resolved.piece!, resolved.loopMeasure)
                                }
                                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap shrink-0"
                              >
                                {resolved.label}
                                <ArrowRight className="h-3.5 w-3.5 text-[#9A3412]" />
                              </button>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  )}

                  {/* Transcript excerpt */}
                  {lesson.transcript && (
                    <details className="rounded-xl border border-[#E4DBCD] bg-[#FFFDF9] p-3.5">
                      <summary className="cursor-pointer text-xs font-medium text-[#57534E]">
                        Voir la transcription et les notes du cours
                      </summary>
                      <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-[#57534E]">
                        {lesson.transcript}
                      </p>
                    </details>
                  )}
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
};
