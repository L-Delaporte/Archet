import {
  DEFAULT_SETTINGS,
  INITIAL_LESSON_REPORTS,
  STARTER_REPERTOIRE,
} from '../data/curriculum';
import type {
  AppSettings,
  LessonReport,
  PracticeSessionRecord,
  ScorePiece,
} from '../types';
import {deleteScorePreviewFromIdb, saveScorePreviewToIdb} from './mediaStore';

const KEYS = {
  settings: 'larchet_v1_settings',
  repertoire: 'larchet_v1_repertoire',
  lessons: 'larchet_v1_lessons',
  history: 'larchet_v1_history',
  completedExercises: 'larchet_v1_completed_exercises',
} as const;

function safeParse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function safeSetItem(key: string, value: string) {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Prevent QuotaExceededError from crashing UI
  }
}

export function loadSettings(): AppSettings {
  const stored = safeParse<Partial<AppSettings>>(
    localStorage.getItem(KEYS.settings),
    {},
  );
  return {
    ...DEFAULT_SETTINGS,
    intonationMode: 'equal',
    defaultPlayMode: 'metronome',
    ...stored,
  };
}

export function saveSettings(settings: AppSettings) {
  safeSetItem(KEYS.settings, JSON.stringify(settings));
}

export function loadRepertoire(): ScorePiece[] {
  const stored = safeParse<ScorePiece[] | null>(
    localStorage.getItem(KEYS.repertoire),
    null,
  );
  if (!stored || stored.length === 0) {
    return STARTER_REPERTOIRE;
  }
  return stored;
}

/**
 * Saves repertoire metadata to localStorage while offloading heavy base64 OMR preview
 * images to IndexedDB so localStorage never saturates its 5 MB browser cap.
 */
export function saveRepertoire(pieces: ScorePiece[]) {
  const lightPieces: ScorePiece[] = pieces.map((piece) => {
    if (piece.sourcePreviewDataUrl) {
      void saveScorePreviewToIdb(piece.id, piece.sourcePreviewDataUrl);
      const {sourcePreviewDataUrl: _stripped, ...rest} = piece;
      return {...rest, hasStoredPreview: true};
    }
    return piece;
  });
  safeSetItem(KEYS.repertoire, JSON.stringify(lightPieces));
}

export function removeStoredPieceMedia(pieceId: string) {
  void deleteScorePreviewFromIdb(pieceId);
}

export function loadLessonReports(): LessonReport[] {
  const stored = safeParse<LessonReport[] | null>(
    localStorage.getItem(KEYS.lessons),
    null,
  );
  if (!stored || stored.length === 0) {
    return INITIAL_LESSON_REPORTS;
  }
  return stored;
}

export function saveLessonReports(reports: LessonReport[]) {
  safeSetItem(KEYS.lessons, JSON.stringify(reports));
}

export function loadPracticeHistory(): PracticeSessionRecord[] {
  return safeParse<PracticeSessionRecord[]>(
    localStorage.getItem(KEYS.history),
    [],
  );
}

export function savePracticeHistory(records: PracticeSessionRecord[]) {
  safeSetItem(KEYS.history, JSON.stringify(records.slice(0, 120)));
}

export function loadCompletedExercises(): string[] {
  return safeParse<string[]>(localStorage.getItem(KEYS.completedExercises), []);
}

export function saveCompletedExercises(ids: string[]) {
  safeSetItem(KEYS.completedExercises, JSON.stringify(Array.from(new Set(ids))));
}

export interface FullBackupPayload {
  schemaVersion: 1;
  exportedAt: string;
  settings: AppSettings;
  repertoire: ScorePiece[];
  lessons: LessonReport[];
  history: PracticeSessionRecord[];
  completedExercises: string[];
}

export function buildBackupPayload(): FullBackupPayload {
  return {
    schemaVersion: 1,
    exportedAt: new Date().toISOString(),
    settings: loadSettings(),
    repertoire: loadRepertoire(),
    lessons: loadLessonReports(),
    history: loadPracticeHistory(),
    completedExercises: loadCompletedExercises(),
  };
}

export function restoreFromBackupJson(jsonText: string): FullBackupPayload {
  const parsed = JSON.parse(jsonText) as Partial<FullBackupPayload>;
  if (!parsed || parsed.schemaVersion !== 1 || !parsed.settings) {
    throw new Error('Format de sauvegarde L’Archet non reconnu.');
  }
  const mergedSettings: AppSettings = {...DEFAULT_SETTINGS, ...parsed.settings};
  const repertoire = Array.isArray(parsed.repertoire) ? parsed.repertoire : STARTER_REPERTOIRE;
  const lessons = Array.isArray(parsed.lessons) ? parsed.lessons : INITIAL_LESSON_REPORTS;
  const history = Array.isArray(parsed.history) ? parsed.history : [];
  const completedExercises = Array.isArray(parsed.completedExercises)
    ? parsed.completedExercises
    : [];

  saveSettings(mergedSettings);
  saveRepertoire(repertoire);
  saveLessonReports(lessons);
  savePracticeHistory(history);
  saveCompletedExercises(completedExercises);

  return {
    schemaVersion: 1,
    exportedAt: parsed.exportedAt ?? new Date().toISOString(),
    settings: mergedSettings,
    repertoire,
    lessons,
    history,
    completedExercises,
  };
}
