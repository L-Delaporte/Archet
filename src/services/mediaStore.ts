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

/** Une seule connexion, gardée ouverte (on en ouvrait une nouvelle à chaque lecture). */
let mediaDb: Promise<IDBDatabase> | null = null;

function openMediaDb(): Promise<IDBDatabase> {
  if (!mediaDb) {
    mediaDb = openMediaDbOnce().catch((err) => {
      mediaDb = null;
      throw err;
    });
    return mediaDb;
  }
  // Le navigateur peut fermer la connexion sans prévenir (iPhone après l'arrière-plan) :
  // une transaction sur une connexion fermée échoue tout de suite, on rouvre alors la base.
  return mediaDb.then((db) => {
    try {
      db.transaction(STORE_PREVIEWS, 'readonly');
      return db;
    } catch {
      mediaDb = null;
      return openMediaDb();
    }
  });
}

/** Réservé aux tests : ferme la connexion comme le ferait le navigateur, sans prévenir. */
export async function closeMediaDbSilentlyForTests(): Promise<void> {
  if (mediaDb) (await mediaDb).close();
}

function openMediaDbOnce(): Promise<IDBDatabase> {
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
    req.onsuccess = () => {
      const db = req.result;
      // Une version plus récente de l'app (autre onglet) doit pouvoir transformer la base.
      const forget = () => {
        db.close();
        mediaDb = null;
      };
      db.onversionchange = forget;
      db.onclose = forget;
      resolve(db);
    };
    req.onerror = () => reject(req.error ?? new Error('Erreur IndexedDB'));
  });
}

// === Score OMR Preview Images (prevents localStorage 5MB quota errors) ===

export async function saveScorePreviewToIdb(pieceId: string, dataUrl: string): Promise<void> {
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_PREVIEWS, 'readwrite');
    tx.objectStore(STORE_PREVIEWS).put(dataUrl, pieceId);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Écriture annulée'));
  });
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
      tx.onabort = () => reject(tx.error ?? new Error('Écriture annulée'));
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
    tx.onabort = () => reject(tx.error ?? new Error('Écriture annulée'));
  });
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
      tx.onabort = () => reject(tx.error ?? new Error('Écriture annulée'));
    });
  } catch {
    // ignore
  }
}

// === Brouillon de cours, sauvegardé au fil de l'enregistrement ===
//
// Le brouillon tient en un petit enregistrement de description (titre, repères, nombre de
// morceaux) et un enregistrement par morceau d'audio. Chaque sauvegarde n'écrit que les
// nouveaux morceaux : l'audio déjà sauvegardé n'est jamais réécrit.

const ACTIVE_DRAFT_ID = 'active-lesson-draft';
const DRAFT_CHUNK_PREFIX = 'draft-chunk-';

function draftChunkId(index: number): string {
  return `${DRAFT_CHUNK_PREFIX}${String(index).padStart(6, '0')}`;
}

interface DraftChunkRecord {
  id: string;
  index: number;
  blob: Blob;
}

type DraftMetaRecord = Omit<LessonDraftRecord, 'chunks'> & {chunkCount: number; chunks?: Blob[]};

/**
 * Sauvegarde le brouillon : la description, et seulement les morceaux d'audio à partir de
 * `firstNewChunkIndex` (ceux d'avant sont déjà sur l'appareil).
 */
export async function saveLessonDraftToIdb(
  draft: Omit<LessonDraftRecord, 'id' | 'updatedAt' | 'chunks'> & {
  newChunks: Blob[];
  firstNewChunkIndex: number;
  },
): Promise<void> {
  const db = await openMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_LESSON_DRAFTS, 'readwrite');
    const store = tx.objectStore(STORE_LESSON_DRAFTS);
    draft.newChunks.forEach((blob, i) => {
      const index = draft.firstNewChunkIndex + i;
      const rec: DraftChunkRecord = {id: draftChunkId(index), index, blob};
      store.put(rec);
    });
    const meta: DraftMetaRecord = {
      id: ACTIVE_DRAFT_ID,
      title: draft.title,
      teacherName: draft.teacherName,
      elapsedSec: draft.elapsedSec,
      markers: draft.markers,
      mimeType: draft.mimeType,
      chunkCount: draft.firstNewChunkIndex + draft.newChunks.length,
      updatedAt: Date.now(),
    };
    store.put(meta);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Écriture annulée'));
  });
}

export async function loadLessonDraftFromIdb(): Promise<LessonDraftRecord | null> {
  try {
    const db = await openMediaDb();
    const all = await new Promise<unknown[]>((resolve, reject) => {
      const tx = db.transaction(STORE_LESSON_DRAFTS, 'readonly');
      const req = tx.objectStore(STORE_LESSON_DRAFTS).getAll();
      req.onsuccess = () => resolve((req.result as unknown[]) ?? []);
      req.onerror = () => reject(req.error);
    });
    const meta = all.find(
      (r): r is DraftMetaRecord => (r as {id?: string})?.id === ACTIVE_DRAFT_ID,
    );
    if (!meta) return null;
    // Ancien format : tout l'audio dans la description.
    if (Array.isArray(meta.chunks) && meta.chunks.length > 0) {
      const {chunkCount: _c, ...rest} = meta;
      return {...rest, chunks: meta.chunks};
    }
    const chunks = all
      .filter((r): r is DraftChunkRecord =>
        typeof (r as {id?: string})?.id === 'string' &&
        (r as {id: string}).id.startsWith(DRAFT_CHUNK_PREFIX),
      )
      .filter((r) => r.index < meta.chunkCount)
      .sort((a, b) => a.index - b.index)
      .map((r) => r.blob);
    const {chunkCount: _c, chunks: _old, ...rest} = meta;
    return {...rest, chunks};
  } catch {
    return null;
  }
}

export async function clearLessonDraftFromIdb(): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(STORE_LESSON_DRAFTS, 'readwrite');
      tx.objectStore(STORE_LESSON_DRAFTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Écriture annulée'));
    });
  } catch {
    // ignore
  }
}

/** Efface toute la base média (aperçus, audio des cours, brouillon). */
export async function clearAllMediaFromIdb(): Promise<void> {
  try {
    const db = await openMediaDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(
        [STORE_PREVIEWS, STORE_LESSON_AUDIO, STORE_LESSON_DRAFTS],
        'readwrite',
      );
      tx.objectStore(STORE_PREVIEWS).clear();
      tx.objectStore(STORE_LESSON_AUDIO).clear();
      tx.objectStore(STORE_LESSON_DRAFTS).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error ?? new Error('Écriture annulée'));
    });
  } catch {
    // ignore
  }
}
