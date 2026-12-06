import type {LessonMarker} from '../types';

const DB_NAME = 'larchet_media_v1';
const DB_VERSION = 1;
const STORE_PREVIEWS = 'score_previews';
const STORE_LESSON_AUDIO = 'lesson_audio';
const STORE_LESSON_DRAFTS = 'lesson_drafts';

export interface LessonDraftRecord {
  id: string;
  title: string;
  teacherName: string;
  elapsedSec: number;
  markers: LessonMarker[];
  mimeType: string;
  chunks: Blob[];
  updatedAt: number;
}

export interface StoredLessonAudio {
  lessonId: string;
  blob: Blob;
  mimeType: string;
  updatedAt: number;
}

function openMediaDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_PREVIEWS)) {
        db.createObjectStore(STORE_PREVIEWS);
      }
      if (!db.objectStoreNames.contains(STORE_LESSON_AUDIO)) {
        db.createObjectStore(STORE_LESSON_AUDIO, {keyPath: 'lessonId'});
      }
      if (!db.objectStoreNames.contains(STORE_LESSON_DRAFTS)) {
        db.createObjectStore(STORE_LESSON_DRAFTS, {keyPath: 'id'});
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('Erreur IndexedDB'));
  });
}

// === Score OMR Preview Images (prevents localStorage 5MB quota errors) ===

export async function saveScorePreviewToIdb(pieceId: string, dataUrl: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PREVIEWS, 'readwrite');
      tx.objectStore(STORE_PREVIEWS).put(dataUrl, pieceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Graceful no-op if IDB blocked
  }
}

export async function loadScorePreviewFromIdb(pieceId: string): Promise<string | null> {
  try {
    const db = await openMediaDb();
    return await new Promise<string | null>((resolve, reject) => {
      const tx = db.transaction(STORE_PREVIEWS, 'readonly');
      const req = tx.objectStore(STORE_PREVIEWS).get(pieceId);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteScorePreviewFromIdb(pieceId: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_PREVIEWS, 'readwrite');
      tx.objectStore(STORE_PREVIEWS).delete(pieceId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

// === Saved Lesson Audio Recordings (for clickable timestamp replay) ===

export async function saveLessonAudioToIdb(
  lessonId: string,
  blob: Blob,
  mimeType: string,
): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_LESSON_AUDIO, 'readwrite');
      const record: StoredLessonAudio = {
        lessonId,
        blob,
        mimeType,
        updatedAt: Date.now(),
      };
      tx.objectStore(STORE_LESSON_AUDIO).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function loadLessonAudioFromIdb(lessonId: string): Promise<StoredLessonAudio | null> {
  try {
    const db = await openMediaDb();
    return await new Promise<StoredLessonAudio | null>((resolve, reject) => {
      const tx = db.transaction(STORE_LESSON_AUDIO, 'readonly');
      const req = tx.objectStore(STORE_LESSON_AUDIO).get(lessonId);
      req.onsuccess = () => resolve((req.result as StoredLessonAudio | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function deleteLessonAudioFromIdb(lessonId: string): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_LESSON_AUDIO, 'readwrite');
      tx.objectStore(STORE_LESSON_AUDIO).delete(lessonId);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

// === Crash-Safe Incremental Lesson Drafts ===

const ACTIVE_DRAFT_ID = 'active-lesson-draft';

export async function saveLessonDraftToIdb(
  draft: Omit<LessonDraftRecord, 'id' | 'updatedAt'>,
): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_LESSON_DRAFTS, 'readwrite');
      const record: LessonDraftRecord = {
        ...draft,
        id: ACTIVE_DRAFT_ID,
        updatedAt: Date.now(),
      };
      tx.objectStore(STORE_LESSON_DRAFTS).put(record);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function loadLessonDraftFromIdb(): Promise<LessonDraftRecord | null> {
  try {
    const db = await openMediaDb();
    return await new Promise<LessonDraftRecord | null>((resolve, reject) => {
      const tx = db.transaction(STORE_LESSON_DRAFTS, 'readonly');
      const req = tx.objectStore(STORE_LESSON_DRAFTS).get(ACTIVE_DRAFT_ID);
      req.onsuccess = () => resolve((req.result as LessonDraftRecord | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function clearLessonDraftFromIdb(): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_LESSON_DRAFTS, 'readwrite');
      tx.objectStore(STORE_LESSON_DRAFTS).delete(ACTIVE_DRAFT_ID);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}
