import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {afterEach, beforeEach, describe, expect, it} from 'vitest';
import {STARTER_REPERTOIRE} from '../data/curriculum';
import {installMemoryLocalStorage} from '../test-utils/memoryStorage';
import type {ScorePiece} from '../types';
import {flushLocalDb, getLocalBackend, initLocalDb, kvGet, resetLocalDbForTests} from './localDb';
import {
  applySyncedSnapshot,
  buildBackupPayload,
  getLocalSnapshot,
  KEYS,
  loadCompletedExercises,
  loadLessonReports,
  loadPracticeHistory,
  loadRepertoire,
  loadSettings,
  restoreFromBackupJson,
  saveRepertoire,
  saveSettings,
  setClockForTests,
} from './storage';
import {mergeSnapshots, scoreKey} from './syncMerge';
import {loadTrash} from './trash';

let ls: Map<string, string>;

/** Simule la fermeture puis la réouverture de l'app. */
async function relaunch() {
  await flushLocalDb();
  await resetLocalDbForTests();
  await initLocalDb();
}

function piece(id: string, title = id): ScorePiece {
  return {...STARTER_REPERTOIRE[0], id, title};
}

beforeEach(async () => {
  await resetLocalDbForTests();
  globalThis.indexedDB = new IDBFactory();
  ls = installMemoryLocalStorage();
  setClockForTests(() => '2026-12-06T10:00:00.000Z');
});

afterEach(() => setClockForTests(null));

describe('stockage local IndexedDB', () => {
  it('démarre avec le contenu par défaut sur un appareil neuf', async () => {
    expect(await initLocalDb()).toBe('indexeddb');
    expect(loadRepertoire()).toEqual(STARTER_REPERTOIRE);
    expect(loadLessonReports()).toEqual([]);
    expect(loadPracticeHistory()).toEqual([]);
    expect(loadSettings().cloudProvider).toBe('local_only');
  });

  it('conserve les données après un redémarrage', async () => {
    await initLocalDb();
    saveRepertoire([piece('ma-piece', 'Ma pièce')]);
    await relaunch();
    expect(loadRepertoire().map((p) => p.title)).toEqual(['Ma pièce']);
  });

  it('respecte un répertoire vidé volontairement', async () => {
    await initLocalDb();
    saveRepertoire([]);
    await relaunch();
    expect(loadRepertoire()).toEqual([]);
  });

  it('migre les données de l’ancienne version (localStorage) sans les effacer', async () => {
    ls.set(KEYS.repertoire, JSON.stringify([piece('ancienne', 'Pièce ancienne')]));
    ls.set(KEYS.history, JSON.stringify([{id: 's1', dateIso: '2026-11-01T00:00:00Z'}]));
    ls.set(KEYS.completedExercises, JSON.stringify(['ex1']));
    ls.set(KEYS.settings, JSON.stringify({referenceA4Hz: 442, cloudProvider: 'firebase_cloud'}));

    await initLocalDb();
    expect(loadRepertoire()[0].title).toBe('Pièce ancienne');
    expect(loadCompletedExercises()).toEqual(['ex1']);
    expect(loadSettings().referenceA4Hz).toBe(442);
    expect(loadSettings().cloudProvider).toBe('local_only');
    expect(ls.has(KEYS.repertoire)).toBe(true);

    // Une fois migré, localStorage n'est plus relu (IndexedDB fait foi).
    saveRepertoire([piece('nouvelle')]);
    await relaunch();
    expect(loadRepertoire().map((p) => p.id)).toEqual(['nouvelle']);
  });

  it('se rabat sur localStorage si IndexedDB est indisponible', async () => {
    // @ts-expect-error simulation d'un navigateur sans IndexedDB
    delete globalThis.indexedDB;
    ls.set(KEYS.completedExercises, JSON.stringify(['ex1']));
    expect(await initLocalDb()).toBe('localStorage');
    expect(getLocalBackend()).toBe('localStorage');
    expect(loadCompletedExercises()).toEqual(['ex1']);
    saveRepertoire([piece('x')]);
    expect(JSON.parse(ls.get(KEYS.repertoire)!)[0].id).toBe('x');
  });

  it('date les modifications pour la synchro', async () => {
    await initLocalDb();
    saveRepertoire([piece('a')]);
    const clock = kvGet<Record<string, {t: string; deleted?: boolean}>>(KEYS.clock)!;
    expect(clock[scoreKey('a')]).toEqual({t: '2026-12-06T10:00:00.000Z'});
    // Les pièces de démarrage disparues sont marquées supprimées.
    expect(clock[scoreKey(STARTER_REPERTOIRE[0].id)]?.deleted).toBe(true);

    saveSettings({...loadSettings(), referenceA4Hz: 415});
    expect(kvGet<Record<string, unknown>>(KEYS.clock)!.settings).toBeDefined();
  });
});

describe('fichier de sauvegarde', () => {
  it('exporte puis réimporte toutes les données', async () => {
    await initLocalDb();
    saveRepertoire([piece('a', 'Gavotte')]);
    const json = JSON.stringify(buildBackupPayload());

    saveRepertoire([]);
    const restored = restoreFromBackupJson(json);
    expect(restored.repertoire.map((p) => p.title)).toEqual(['Gavotte']);
    await relaunch();
    expect(loadRepertoire().map((p) => p.title)).toEqual(['Gavotte']);
  });

  it('accepte les sauvegardes de l’ancienne version (format 1)', async () => {
    await initLocalDb();
    const legacy = {
      schemaVersion: 1,
      exportedAt: '2026-11-01T00:00:00.000Z',
      settings: {referenceA4Hz: 432, profile: 'debutant'},
      repertoire: [piece('vieux')],
      lessons: [],
      history: [],
      completedExercises: ['e1'],
    };
    restoreFromBackupJson(JSON.stringify(legacy));
    expect(loadSettings().referenceA4Hz).toBe(432);
    expect(loadRepertoire().map((p) => p.id)).toEqual(['vieux']);
    expect(loadLessonReports()).toEqual([]);
    expect(loadCompletedExercises()).toEqual(['e1']);
  });

  it('refuse un fichier non reconnu sans rien modifier', async () => {
    await initLocalDb();
    saveRepertoire([piece('garde')]);
    expect(() => restoreFromBackupJson('{"foo":1}')).toThrow(/pas une copie/);
    expect(() => restoreFromBackupJson('pas du json')).toThrow(/abîmé/);
    expect(loadRepertoire().map((p) => p.id)).toEqual(['garde']);
  });

  it('ignore les éléments abîmés au lieu d’échouer à mi-chemin', async () => {
    await initLocalDb();
    const good = buildBackupPayload();
    const json = JSON.stringify({
      ...good,
      settings: {...good.settings, referenceA4Hz: 443},
      repertoire: [null, {title: 'sans id'}, piece('ok')],
      lessons: [{id: 'l1'}, 42],
      history: [{id: 'h1', dateIso: '2026-12-01T00:00:00.000Z', pieceId: 'ok'}, {dateIso: 'x'}],
    });
    restoreFromBackupJson(json);
    expect(loadSettings().referenceA4Hz).toBe(443);
    expect(loadRepertoire().map((p) => p.id)).toEqual(['ok']);
    expect(loadLessonReports()).toEqual([]);
    expect(loadPracticeHistory().map((h) => h.id)).toEqual(['h1']);
  });

  it('ce qui est restauré l’emporte à la synchro, même s’il n’avait pas changé ici', async () => {
    await initLocalDb();
    saveRepertoire([piece('p', 'Version de la sauvegarde')]);
    const backup = JSON.stringify(buildBackupPayload());
    // Un autre appareil a modifié la pièce après la sauvegarde (10 h), avant la restauration (11 h).
    const remote = {
      ...getLocalSnapshot(),
      repertoire: [piece('p', 'Modifiée sur la tablette')],
      clock: {[scoreKey('p')]: {t: '2026-12-06T10:30:00.000Z'}},
    };
    setClockForTests(() => '2026-12-06T11:00:00.000Z');
    restoreFromBackupJson(backup);
    const merged = mergeSnapshots(getLocalSnapshot(), remote, '2026-12-06T11:00:00.000Z');
    expect(merged.repertoire.find((x) => x.id === 'p')?.title).toBe('Version de la sauvegarde');
  });

  it('ne remplace pas la date du dernier export de cet appareil', async () => {
    await initLocalDb();
    saveSettings({...loadSettings(), lastExportIso: '2026-12-05T00:00:00.000Z'});
    const backup = {...buildBackupPayload(), settings: {...loadSettings(), lastExportIso: '2020-01-01T00:00:00.000Z'}};
    restoreFromBackupJson(JSON.stringify(backup));
    expect(loadSettings().lastExportIso).toBe('2026-12-05T00:00:00.000Z');
  });
});

describe('heure de l’appareil en retard', () => {
  it('une modification faite ici passe après tout ce qui est déjà connu', async () => {
    await initLocalDb();
    // La tablette (à l'heure) a modifié la pièce à 12 h ; ce téléphone croit qu'il est 10 h.
    applySyncedSnapshot({
      ...getLocalSnapshot(),
      repertoire: [piece('p', 'Tablette')],
      clock: {[scoreKey('p')]: {t: '2026-12-06T12:00:00.000Z'}},
    });
    saveRepertoire([piece('p', 'Corrigée sur le téléphone')]);
    const stamp = (kvGet(KEYS.clock) as Record<string, {t: string}>)[scoreKey('p')].t;
    expect(stamp > '2026-12-06T12:00:00.000Z').toBe(true);
  });
});

describe('application d’un état synchronisé', () => {
  it('écrit les données et l’horloge fusionnée sans re-dater', async () => {
    await initLocalDb();
    const snap = {
      ...getLocalSnapshot(),
      repertoire: [piece('d')],
      clock: {[scoreKey('d')]: {t: '2026-01-01T00:00:00.000Z'}},
    };
    const data = applySyncedSnapshot(snap);
    expect(data.repertoire.map((p) => p.id)).toEqual(['d']);
    expect(kvGet<Record<string, unknown>>(KEYS.clock)).toEqual(snap.clock);
  });

  it('met dans la corbeille ce qui a été supprimé sur un autre appareil', async () => {
    await initLocalDb();
    saveRepertoire([piece('garde'), piece('supprime', 'Morceau supprimé ailleurs')]);
    const snap = {...getLocalSnapshot(), repertoire: [piece('garde')]};
    applySyncedSnapshot(snap);
    const trash = loadTrash();
    expect(trash.map((e) => e.label)).toEqual(['Morceau supprimé ailleurs']);
    expect(loadRepertoire().map((p) => p.id)).toEqual(['garde']);
  });
});
