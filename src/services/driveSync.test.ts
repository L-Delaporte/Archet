import 'fake-indexeddb/auto';
import {IDBFactory} from 'fake-indexeddb';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {STARTER_REPERTOIRE} from '../data/curriculum';
import {installMemoryLocalStorage} from '../test-utils/memoryStorage';
import type {ScorePiece} from '../types';
import {DriveAuthError, loadDriveMeta, setDriveTokenForTests, SYNC_FILE_NAME, syncWithDrive} from './driveSync';
import {initLocalDb, resetLocalDbForTests} from './localDb';
import {getLocalSnapshot, loadRepertoire, saveRepertoire, setClockForTests} from './storage';

/** Faux Google Drive : dossier appDataFolder en mémoire, mêmes URLs que l'API v3. */
class FakeDrive {
  files = new Map<string, {name: string; content: string; modifiedTime: string}>();
  private seq = 0;
  requests: string[] = [];
  /** Appelé après chaque téléchargement d'une copie : simule un autre appareil qui écrit. */
  afterRead: (() => void) | null = null;

  fetch = vi.fn(async (input: string, init: RequestInit = {}) => {
    const url = new URL(input);
    const method = init.method ?? 'GET';
    this.requests.push(`${method} ${url.pathname}`);
    const auth = (init.headers as Record<string, string>)?.Authorization;
    if (auth !== 'Bearer jeton-test') return new Response('', {status: 401});

    if (method === 'GET' && url.pathname === '/drive/v3/files') {
      expect(url.searchParams.get('spaces')).toBe('appDataFolder');
      const files = [...this.files.entries()]
        .filter(([, f]) => f.name === SYNC_FILE_NAME)
        .sort(([, a], [, b]) => b.modifiedTime.localeCompare(a.modifiedTime))
        .map(([id, f]) => ({id, modifiedTime: f.modifiedTime}));
      return Response.json({files});
    }
    if (method === 'GET' && url.pathname === '/drive/v3/about') {
      return Response.json({user: {displayName: 'Violoniste', emailAddress: 'violon@example.com'}});
    }
    const fileMatch = url.pathname.match(/^\/(?:upload\/)?drive\/v3\/files\/([^/]+)$/);
    if (method === 'GET' && fileMatch) {
      const f = this.files.get(fileMatch[1]);
      const res = f ? new Response(f.content) : new Response('', {status: 404});
      const hook = this.afterRead;
      this.afterRead = null;
      hook?.();
      return res;
    }
    if (method === 'PATCH' && fileMatch) {
      const f = this.files.get(fileMatch[1])!;
      f.content = String(init.body);
      f.modifiedTime = new Date(Date.now() + this.seq++).toISOString();
      return Response.json({id: fileMatch[1]});
    }
    if (method === 'DELETE' && fileMatch) {
      this.files.delete(fileMatch[1]);
      return new Response(null, {status: 204});
    }
    if (method === 'POST' && url.pathname === '/upload/drive/v3/files') {
      const body = String(init.body);
      const parts = body.split(/--larchet-[a-z0-9]+/).filter((p) => p.includes('{'));
      const meta = JSON.parse(parts[0].slice(parts[0].indexOf('{')));
      expect(meta.parents).toEqual(['appDataFolder']);
      const content = parts[1].slice(parts[1].indexOf('{')).trim();
      const id = `f${++this.seq}`;
      this.files.set(id, {name: meta.name, content, modifiedTime: new Date(Date.now() + this.seq).toISOString()});
      return Response.json({id});
    }
    return new Response('', {status: 400});
  });

  addRaw(id: string, content: unknown, modifiedTime: string) {
    this.files.set(id, {name: SYNC_FILE_NAME, content: JSON.stringify(content), modifiedTime});
  }

  only() {
    expect(this.files.size).toBe(1);
    return JSON.parse([...this.files.values()][0].content);
  }
}

function piece(id: string, title = id): ScorePiece {
  return {...STARTER_REPERTOIRE[0], id, title};
}

let drive: FakeDrive;

beforeEach(async () => {
  await resetLocalDbForTests();
  globalThis.indexedDB = new IDBFactory();
  installMemoryLocalStorage();
  await initLocalDb();
  drive = new FakeDrive();
  vi.stubGlobal('fetch', drive.fetch);
  setDriveTokenForTests('jeton-test');
  let tick = 0;
  setClockForTests(() => new Date(Date.UTC(2026, 11, 6, 10, 0, tick++)).toISOString());
});

afterEach(() => {
  vi.unstubAllGlobals();
  setDriveTokenForTests(null);
  setClockForTests(null);
});

describe('synchro Google Drive', () => {
  it('crée le fichier dans appDataFolder à la première synchro', async () => {
    saveRepertoire([piece('a', 'Menuet')]);
    const res = await syncWithDrive();
    expect(res.uploaded).toBe(true);
    expect(res.changedLocally).toBe(false);
    expect(drive.only().repertoire.map((p: ScorePiece) => p.title)).toEqual(['Menuet']);
    expect(loadDriveMeta()).toMatchObject({connected: true, accountEmail: 'violon@example.com'});
  });

  it('récupère sur cet appareil ce qu’un autre appareil a envoyé', async () => {
    // L'autre appareil a ajouté une pièce et supprimé les pièces de démarrage.
    const other = getLocalSnapshot();
    const remote = {
      ...other,
      repertoire: [piece('tablette', 'Pièce de la tablette')],
      clock: {
        'score:tablette': {t: '2026-12-07T00:00:00.000Z'},
        ...Object.fromEntries(
          STARTER_REPERTOIRE.map((p) => [`score:${p.id}`, {t: '2026-12-07T00:00:00.000Z', deleted: true}]),
        ),
      },
    };
    drive.addRaw('distant', remote, '2026-12-07T00:00:00.000Z');

    const res = await syncWithDrive();
    expect(res.changedLocally).toBe(true);
    expect(loadRepertoire().map((p) => p.id)).toEqual(['tablette']);
  });

  it('ne renvoie rien si Drive est déjà à jour', async () => {
    await syncWithDrive();
    drive.requests = [];
    const res = await syncWithDrive();
    expect(res.uploaded).toBe(false);
    expect(drive.requests.some((r) => r.startsWith('PATCH') || r.startsWith('POST'))).toBe(false);
  });

  it('n’écrase pas ce qu’un autre appareil vient d’envoyer pendant la synchro', async () => {
    const base = getLocalSnapshot();
    drive.addRaw('distant', base, '2026-12-05T00:00:00.000Z');
    saveRepertoire([...loadRepertoire(), piece('ici', 'Pièce de ce téléphone')]);
    // Entre le téléchargement et l'envoi, la tablette ajoute sa pièce sur Drive.
    drive.afterRead = () => {
      drive.addRaw(
        'distant',
        {...base, repertoire: [...base.repertoire, piece('tablette')], clock: {...base.clock, 'score:tablette': {t: '2026-12-06T09:00:00.000Z'}}},
        '2026-12-06T09:00:00.000Z',
      );
    };
    await syncWithDrive();
    const ids = drive.only().repertoire.map((p: ScorePiece) => p.id);
    expect(ids).toEqual(expect.arrayContaining(['ici', 'tablette']));
    expect(loadRepertoire().map((p) => p.id)).toContain('tablette');
  });

  it('fusionne puis supprime les doublons créés par deux appareils', async () => {
    const base = getLocalSnapshot();
    drive.addRaw('f-a', {...base, repertoire: [piece('a')], clock: {'score:a': {t: '2026-12-05T00:00:00.000Z'}}}, '2026-12-05T00:00:00.000Z');
    drive.addRaw('f-b', {...base, repertoire: [piece('b')], clock: {'score:b': {t: '2026-12-05T00:00:01.000Z'}}}, '2026-12-05T00:00:01.000Z');
    await syncWithDrive();
    const ids = drive.only().repertoire.map((p: ScorePiece) => p.id);
    expect(ids).toEqual(expect.arrayContaining(['a', 'b']));
  });

  it('n’écrase jamais la copie Drive si son téléchargement échoue', async () => {
    drive.addRaw('distant', {...getLocalSnapshot(), repertoire: [piece('precieux')]}, '2026-12-01T00:00:00.000Z');
    const realFetch = drive.fetch.getMockImplementation()!;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init: RequestInit = {}) => {
        if (new URL(input).pathname === '/drive/v3/files/distant' && (init.method ?? 'GET') === 'GET') {
          return new Response('', {status: 503});
        }
        return realFetch(input, init);
      }),
    );
    await expect(syncWithDrive()).rejects.toThrow();
    expect(drive.only().repertoire.map((p: ScorePiece) => p.id)).toEqual(['precieux']);
  });

  it('remplace une copie Drive réellement illisible', async () => {
    drive.files.set('abime', {name: SYNC_FILE_NAME, content: '{pas du json', modifiedTime: '2026-12-01T00:00:00.000Z'});
    await syncWithDrive();
    expect(drive.only().schemaVersion).toBe(2);
  });

  it('refuse de toucher une copie venue d’une version plus récente de l’app', async () => {
    drive.addRaw('futur', {schemaVersion: 99, settings: {}}, '2026-12-01T00:00:00.000Z');
    await expect(syncWithDrive()).rejects.toThrow(/plus récente/);
    expect(drive.only().schemaVersion).toBe(99);
  });

  it('met l’interface à jour avant l’envoi, même si l’envoi échoue', async () => {
    drive.addRaw('distant', {...getLocalSnapshot(), repertoire: [piece('venu-dailleurs')]}, '2026-12-01T00:00:00.000Z');
    const realFetch = drive.fetch.getMockImplementation()!;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string, init: RequestInit = {}) => {
        if ((init.method ?? 'GET') === 'PATCH') return new Response('', {status: 500});
        return realFetch(input, init);
      }),
    );
    saveRepertoire([piece('local')]);
    const seen: string[][] = [];
    await expect(syncWithDrive((data) => seen.push(data.repertoire.map((p) => p.id)))).rejects.toThrow();
    expect(seen).toHaveLength(1);
    expect(seen[0]).toEqual(expect.arrayContaining(['venu-dailleurs', 'local']));
  });

  it('signale une session expirée pour redemander la connexion', async () => {
    setDriveTokenForTests('jeton-perime');
    await expect(syncWithDrive()).rejects.toBeInstanceOf(DriveAuthError);
    setDriveTokenForTests(null);
    await expect(syncWithDrive()).rejects.toBeInstanceOf(DriveAuthError);
  });
});
