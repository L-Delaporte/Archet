import {beforeEach, describe, expect, it, vi} from 'vitest';

vi.mock('./mediaStore', () => ({
  deleteLessonAudioFromIdb: vi.fn(async () => {}),
  deleteScorePreviewFromIdb: vi.fn(async () => {}),
}));

import {deleteLessonAudioFromIdb, deleteScorePreviewFromIdb} from './mediaStore';
import {
  clearTrashForTests,
  emptyTrash,
  loadTrash,
  purgeTrashEntry,
  takeFromTrash,
  trashLesson,
  trashPiece,
} from './trash';
import type {LessonReport, ScorePiece} from '../types';

const lesson = {id: 'lesson-1', title: 'Cours du mardi', workPoints: []} as unknown as LessonReport;
const piece = {
  id: 'pdf-1',
  title: 'Gavotte',
  notes: [],
  sourcePreviewDataUrl: 'data:image/jpeg;base64,xxx',
} as unknown as ScorePiece;

describe('corbeille', () => {
  beforeEach(() => {
    clearTrashForTests();
    vi.clearAllMocks();
  });

  it('garde un cours supprimé et le rend tel quel', () => {
    const entry = trashLesson(lesson);
    expect(loadTrash()).toHaveLength(1);
    const back = takeFromTrash(entry.id);
    expect(back?.kind).toBe('lesson');
    expect(back && back.kind === 'lesson' ? back.lesson : null).toEqual(lesson);
    expect(loadTrash()).toHaveLength(0);
    expect(deleteLessonAudioFromIdb).not.toHaveBeenCalled();
  });

  it("garde un morceau sans recopier l'image lourde", () => {
    const entry = trashPiece(piece);
    expect(entry.kind === 'piece' && entry.piece.sourcePreviewDataUrl).toBeFalsy();
    expect(entry.kind === 'piece' && entry.piece.hasStoredPreview).toBe(true);
  });

  it("efface les fichiers seulement à l'effacement définitif", () => {
    const e1 = trashLesson(lesson);
    trashPiece(piece);
    purgeTrashEntry(e1.id);
    expect(deleteLessonAudioFromIdb).toHaveBeenCalledWith('lesson-1');
    emptyTrash();
    expect(deleteScorePreviewFromIdb).toHaveBeenCalledWith('pdf-1');
    expect(loadTrash()).toHaveLength(0);
  });

  it("ne supprime pas l'audio d'un cours encore présent dans l'app", () => {
    const e1 = trashLesson(lesson);
    purgeTrashEntry(e1.id, new Set(['lesson-1']));
    expect(deleteLessonAudioFromIdb).not.toHaveBeenCalled();
  });
});
