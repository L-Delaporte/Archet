import 'fake-indexeddb/auto';
import {beforeEach, describe, expect, it} from 'vitest';
import {
  closeMediaDbSilentlyForTests,
  loadScorePreviewFromIdb,
  saveScorePreviewToIdb,
  clearAllMediaFromIdb,
  clearLessonDraftFromIdb,
  loadLessonAudioFromIdb,
  loadLessonDraftFromIdb,
  saveLessonAudioToIdb,
  saveLessonDraftToIdb,
} from './mediaStore';

const meta = {title: 'Cours', teacherName: 'Prof', elapsedSec: 12, markers: [], mimeType: 'audio/webm'};

async function blobText(b: Blob) {
  return await b.text();
}

describe('brouillon de cours', () => {
  beforeEach(async () => {
    await clearLessonDraftFromIdb();
  });

  it("n'ajoute que les nouveaux morceaux et les relit dans l'ordre", async () => {
    await saveLessonDraftToIdb({...meta, newChunks: [new Blob(['a']), new Blob(['b'])], firstNewChunkIndex: 0});
    await saveLessonDraftToIdb({...meta, elapsedSec: 20, newChunks: [new Blob(['c'])], firstNewChunkIndex: 2});
    const draft = await loadLessonDraftFromIdb();
    expect(draft?.elapsedSec).toBe(20);
    expect(draft?.chunks).toHaveLength(3);
    const texts = await Promise.all((draft?.chunks ?? []).map(blobText));
    expect(texts.join('')).toBe('abc');
  });

  it('se vide entièrement', async () => {
    await saveLessonDraftToIdb({...meta, newChunks: [new Blob(['a'])], firstNewChunkIndex: 0});
    await clearLessonDraftFromIdb();
    expect(await loadLessonDraftFromIdb()).toBeNull();
  });

  it("efface toute la base média d'un coup", async () => {
    await saveLessonAudioToIdb('l1', new Blob(['x']), 'audio/webm');
    expect(await loadLessonAudioFromIdb('l1')).not.toBeNull();
    await clearAllMediaFromIdb();
    expect(await loadLessonAudioFromIdb('l1')).toBeNull();
  });
});

describe('connexion à la base des médias', () => {
  it('la base des médias se rouvre si le navigateur a fermé la connexion', async () => {
    await saveScorePreviewToIdb('p2', 'data:image/png;base64,BBBB');
    await closeMediaDbSilentlyForTests();
    await saveScorePreviewToIdb('p3', 'data:image/png;base64,CCCC');
    expect(await loadScorePreviewFromIdb('p3')).toBe('data:image/png;base64,CCCC');
  });
});
