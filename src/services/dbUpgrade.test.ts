import 'fake-indexeddb/auto';
import {describe, expect, it} from 'vitest';
import {flushLocalDb, initLocalDb, kvSet, resetLocalDbForTests} from './localDb';
import {loadScorePreviewFromIdb, saveScorePreviewToIdb} from './mediaStore';
import {clearStorageError, getStorageError} from './storageHealth';

/** Ce que ferait une future version de l'app, ouverte dans un autre onglet. */
function openNewerVersion(name: string, version: number): Promise<IDBDatabase | 'bloquee'> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(name, version);
    req.onblocked = () => resolve('bloquee');
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function readKey(db: IDBDatabase, store: string, key: string): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const req = db.transaction(store, 'readonly').objectStore(store).get(key);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const STORE = 'kv';

describe('mise à jour de la base par une autre version de l’app', () => {
  it('la base des réglages se libère après avoir fini ses écritures', async () => {
    await resetLocalDbForTests();
    clearStorageError();
    await initLocalDb();
    kvSet('larchet_test_cle', 'gardé');
    const newer = await openNewerVersion('larchet_data_v1', 2);
    expect(newer).not.toBe('bloquee');
    await flushLocalDb();
    // L'onglet ancien prévient l'élève (pas de rechargement possible ici, hors navigateur).
    expect(getStorageError()).toMatch(/version plus récente/);
    // L'écriture lancée juste avant a bien été faite avant de lâcher la base.
    expect(await readKey(newer as IDBDatabase, STORE, 'larchet_test_cle')).toBe('gardé');
    (newer as IDBDatabase).close();
    clearStorageError();
  });

  it('la base des médias garde une seule connexion, et la lâche quand il le faut', async () => {
    await saveScorePreviewToIdb('p1', 'data:image/png;base64,AAAA');
    expect(await loadScorePreviewFromIdb('p1')).toBe('data:image/png;base64,AAAA');
    const newer = await openNewerVersion('larchet_media_v1', 2);
    expect(newer).not.toBe('bloquee');
    (newer as IDBDatabase).close();
  });

});
