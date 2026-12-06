/**
 * Corbeille : ce que l'élève supprime (cours, morceaux importés) y est gardé, avec son audio
 * ou l'image de la partition, jusqu'à ce qu'il le restaure ou l'efface définitivement.
 *
 * La corbeille reste sur cet appareil (elle n'est ni dans la copie enregistrée ni sur Drive).
 */
import type {LessonReport, ScorePiece} from '../types';
import {kvGet, kvSet} from './localDb';
import {deleteLessonAudioFromIdb, deleteScorePreviewFromIdb} from './mediaStore';

export const TRASH_KEY = 'larchet_v1_trash';

interface TrashBase {
  /** Identifiant de l'entrée (différent de celui de l'élément, qui peut être supprimé deux fois). */
  id: string;
  deletedIso: string;
  label: string;
}

export type TrashEntry =
  | (TrashBase & {kind: 'lesson'; lesson: LessonReport})
  | (TrashBase & {kind: 'piece'; piece: ScorePiece});

export function loadTrash(): TrashEntry[] {
  const stored = kvGet<TrashEntry[]>(TRASH_KEY);
  return Array.isArray(stored) ? stored.filter((e) => e && (e.kind === 'lesson' || e.kind === 'piece')) : [];
}

function saveTrash(entries: TrashEntry[]) {
  kvSet(TRASH_KEY, entries);
}

function entryId(): string {
  return `trash-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function trashLesson(lesson: LessonReport): TrashEntry {
  const entry: TrashEntry = {
    id: entryId(),
    kind: 'lesson',
    deletedIso: new Date().toISOString(),
    label: lesson.title,
    lesson,
  };
  saveTrash([entry, ...loadTrash()]);
  return entry;
}

export function trashPiece(piece: ScorePiece): TrashEntry {
  const {sourcePreviewDataUrl: _heavy, ...light} = piece;
  const entry: TrashEntry = {
    id: entryId(),
    kind: 'piece',
    deletedIso: new Date().toISOString(),
    label: piece.title,
    piece: piece.sourcePreviewDataUrl ? {...light, hasStoredPreview: true} : light,
  };
  saveTrash([entry, ...loadTrash()]);
  return entry;
}

/** Sort une entrée de la corbeille (pour la restaurer) ; ses fichiers sont conservés. */
export function takeFromTrash(id: string): TrashEntry | null {
  const all = loadTrash();
  const found = all.find((e) => e.id === id) ?? null;
  if (found) saveTrash(all.filter((e) => e.id !== id));
  return found;
}

function deleteMedia(entry: TrashEntry) {
  if (entry.kind === 'lesson') void deleteLessonAudioFromIdb(entry.lesson.id);
  else void deleteScorePreviewFromIdb(entry.piece.id);
}

/**
 * Efface définitivement une entrée et ses fichiers. `stillUsedIds` : identifiants encore
 * présents dans l'app (un élément restauré puis resupprimé partage les mêmes fichiers).
 */
export function purgeTrashEntry(id: string, stillUsedIds: Set<string> = new Set()) {
  const all = loadTrash();
  const entry = all.find((e) => e.id === id);
  const rest = all.filter((e) => e.id !== id);
  saveTrash(rest);
  if (!entry) return;
  const itemId = entry.kind === 'lesson' ? entry.lesson.id : entry.piece.id;
  const sharedElsewhere =
    stillUsedIds.has(itemId) ||
    rest.some((e) => (e.kind === 'lesson' ? e.lesson.id : e.piece.id) === itemId);
  if (!sharedElsewhere) deleteMedia(entry);
}

export function emptyTrash(stillUsedIds: Set<string> = new Set()) {
  loadTrash().forEach((e) => purgeTrashEntry(e.id, stillUsedIds));
}

export function clearTrashForTests() {
  saveTrash([]);
}
