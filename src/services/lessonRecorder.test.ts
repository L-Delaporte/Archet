import 'fake-indexeddb/auto';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {clearAllMediaFromIdb, loadLessonDraftFromIdb} from './mediaStore';
import {
  discardLessonRecording,
  getLessonComposer,
  resetLessonComposerForTests,
  startLessonRecording,
  stopLessonRecording,
} from './lessonRecorder';

/** Enregistreur simulé : comme un vrai, il livre le dernier morceau puis « stop » plus tard. */
class FakeRecorder extends EventTarget {
  static isTypeSupported = () => true;
  state: 'inactive' | 'recording' = 'inactive';
  mimeType = 'audio/webm';
  ondataavailable: ((e: {data: Blob}) => void) | null = null;
  onstop: (() => void) | null = null;
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    setTimeout(() => {
      this.ondataavailable?.({data: new Blob([new Uint8Array([1, 2, 3])])});
      this.onstop?.();
      this.dispatchEvent(new Event('stop'));
    }, 5);
  }
}

beforeEach(() => {
  resetLessonComposerForTests();
  vi.stubGlobal('MediaRecorder', FakeRecorder);
  vi.stubGlobal('navigator', {
    mediaDevices: {getUserMedia: async () => ({getTracks: () => [{stop() {}}]})},
  });
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await clearAllMediaFromIdb();
});

describe('enregistrement d’un cours', () => {
  it('un arrêt normal garde le brouillon sur l’appareil', async () => {
    await startLessonRecording();
    stopLessonRecording();
    await new Promise((r) => setTimeout(r, 60));
    expect(getLessonComposer().recordedBlob).not.toBeNull();
    expect(await loadLessonDraftFromIdb()).not.toBeNull();
  });

  it('« Tout effacer » pendant l’enregistrement : aucun brouillon ne réapparaît', async () => {
    await startLessonRecording();
    await discardLessonRecording();
    await clearAllMediaFromIdb();
    await new Promise((r) => setTimeout(r, 60));
    expect(getLessonComposer().isRecording).toBe(false);
    expect(getLessonComposer().recordedBlob).toBeNull();
    expect(await loadLessonDraftFromIdb()).toBeNull();
  });
});
