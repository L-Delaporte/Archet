/**
 * Stockage local de L'Archet : une base IndexedDB clé → valeur, chargée en mémoire au
 * démarrage pour que les lectures restent synchrones (les composants React lisent les
 * données dans leurs initialiseurs de state).
 *
 * - Les écritures mettent à jour le cache immédiatement puis sont persistées en arrière-plan,
 *   dans l'ordre, dans IndexedDB.
 * - Au premier lancement, les données de l'ancienne version (localStorage, clés larchet_v1_*)
 *   sont copiées dans IndexedDB. L'ancienne copie n'est pas effacée, par sécurité.
 * - Si IndexedDB est indisponible (navigation privée stricte, vieux navigateur), on se
 *   rabat sur localStorage, puis sur la mémoire seule.
 */
import {reportStorageError} from './storageHealth';
import {isAppBusy} from './appUpdate';

const DB_NAME = 'larchet_data_v1';
const DB_VERSION = 1;
const STORE = 'kv';

/** Clés historiques écrites en localStorage par les versions précédentes. */
export const LEGACY_LOCAL_STORAGE_KEYS = [
  'larchet_v1_settings',
  'larchet_v1_repertoire',
  'larchet_v1_lessons',
  'larchet_v1_history',
  'larchet_v1_completed_exercises',
] as const;

const MIGRATION_FLAG = 'larchet_v1_migrated_to_idb';

export type LocalBackend = 'indexeddb' | 'localStorage' | 'memory';

const cache = new Map<string, unknown>();
let db: IDBDatabase | null = null;
let backend: LocalBackend = 'memory';
let initialized = false;
let writeChain: Promise<void> = Promise.resolve();

function getLocalStorage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB indisponible'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      if (!req.result.objectStoreNames.contains(STORE)) {
        req.result.createObjectStore(STORE);
      }
    };
    req.onsuccess = () => {
      const database = req.result;
      database.onversionchange = () => releaseForUpgrade(database);
      resolve(database);
    };
    req.onerror = () => reject(req.error ?? new Error('Erreur IndexedDB'));
    req.onblocked = () => reject(new Error('IndexedDB bloquée'));
  });
}

/**
 * Une version plus récente de l'app, ouverte dans un autre onglet, doit transformer la base :
 * elle attend que cet onglet-ci lâche la sienne (sinon elle reste bloquée au démarrage).
 * On finit les écritures en cours, on ferme, puis on recharge pour passer à la nouvelle version.
 */
function releaseForUpgrade(database: IDBDatabase) {
  void writeChain.finally(() => {
    database.close();
    if (db === database) db = null;
    if (typeof window !== 'undefined' && !isAppBusy()) {
      window.location.reload();
    } else {
      reportStorageError(
        'Une version plus récente de L’Archet vient de s’ouvrir dans un autre onglet. Rechargez cette page : ce que vous faites ici ne peut plus être enregistré.',
      );
    }
  });
}

function readAll(database: IDBDatabase): Promise<Array<[string, unknown]>> {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    const keysReq = store.getAllKeys();
    const valuesReq = store.getAll();
    tx.oncomplete = () => {
      const keys = keysReq.result as IDBValidKey[];
      const values = valuesReq.result as unknown[];
      resolve(keys.map((k, i) => [String(k), values[i]]));
    };
    tx.onerror = () => reject(tx.error);
  });
}

function writeEntries(
  database: IDBDatabase,
  entries: Array<[string, unknown | undefined]>,
): Promise<void> {
  return new Promise((resolve, reject) => {
    const tx = database.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    for (const [key, value] of entries) {
      if (value === undefined) store.delete(key);
      else store.put(value, key);
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('Transaction annulée'));
  });
}

function readLegacyLocalStorage(): Array<[string, unknown]> {
  const ls = getLocalStorage();
  if (!ls) return [];
  const out: Array<[string, unknown]> = [];
  for (const key of LEGACY_LOCAL_STORAGE_KEYS) {
    const raw = ls.getItem(key);
    if (raw === null) continue;
    try {
      out.push([key, JSON.parse(raw)]);
    } catch {
      // Valeur corrompue : on l'ignore plutôt que de bloquer le démarrage.
    }
  }
  return out;
}

/**
 * Ouvre la base, migre les anciennes données si besoin et charge tout en mémoire.
 * À appeler (et attendre) avant le premier rendu de l'application.
 */
export async function initLocalDb(): Promise<LocalBackend> {
  if (initialized) return backend;
  cache.clear();
  try {
    db = await openDb();
    const entries = await readAll(db);
    entries.forEach(([k, v]) => cache.set(k, v));

    const ls = getLocalStorage();
    const alreadyMigrated = ls?.getItem(MIGRATION_FLAG) === '1';
    if (!alreadyMigrated) {
      const legacy = readLegacyLocalStorage().filter(([k]) => !cache.has(k));
      if (legacy.length > 0) {
        await writeEntries(db, legacy);
        legacy.forEach(([k, v]) => cache.set(k, v));
      }
      try {
        ls?.setItem(MIGRATION_FLAG, '1');
      } catch {
        // Quota plein : la migration sera simplement retentée (sans écraser) au prochain lancement.
      }
    }
    backend = 'indexeddb';
  } catch {
    db = null;
    const legacy = readLegacyLocalStorage();
    legacy.forEach(([k, v]) => cache.set(k, v));
    // Les clés non historiques (ex. horloge de synchro) sont aussi lues depuis localStorage.
    const ls = getLocalStorage();
    if (ls) {
      for (let i = 0; i < ls.length; i++) {
        const key = ls.key(i);
        if (!key || !key.startsWith('larchet_') || cache.has(key) || key === MIGRATION_FLAG) {
          continue;
        }
        try {
          cache.set(key, JSON.parse(ls.getItem(key) ?? 'null'));
        } catch {
          // ignore
        }
      }
    }
    backend = ls ? 'localStorage' : 'memory';
  }
  initialized = true;
  void requestPersistentStorage();
  return backend;
}

/** Demande au navigateur de ne pas effacer nos données sous pression d'espace disque. */
async function requestPersistentStorage(): Promise<void> {
  try {
    if (typeof navigator !== 'undefined' && navigator.storage?.persist) {
      const already = await navigator.storage.persisted?.();
      if (!already) await navigator.storage.persist();
    }
  } catch {
    // Non bloquant.
  }
}

export function getLocalBackend(): LocalBackend {
  return backend;
}

export function kvGet<T>(key: string): T | undefined {
  return cache.get(key) as T | undefined;
}

export function kvHas(key: string): boolean {
  return cache.has(key);
}

function persist(entries: Array<[string, unknown | undefined]>) {
  if (backend === 'indexeddb' && db) {
    const database = db;
    writeChain = writeChain
      .then(() => writeEntries(database, entries))
      .catch((err) => {
        console.error('Écriture IndexedDB impossible', err);
        reportStorageError();
      });
    return;
  }
  if (backend === 'localStorage') {
    const ls = getLocalStorage();
    for (const [key, value] of entries) {
      try {
        if (value === undefined) ls?.removeItem(key);
        else ls?.setItem(key, JSON.stringify(value));
      } catch {
        // QuotaExceededError : ne jamais faire planter l'interface, mais prévenir l'élève.
        reportStorageError();
      }
    }
  }
}

/** Écrit plusieurs clés d'un coup (une seule transaction IndexedDB). */
export function kvSetMany(entries: Array<[string, unknown]>) {
  entries.forEach(([k, v]) => cache.set(k, v));
  persist(entries);
}

export function kvSet(key: string, value: unknown) {
  kvSetMany([[key, value]]);
}

export function kvDelete(key: string) {
  cache.delete(key);
  persist([[key, undefined]]);
}

/**
 * Efface toutes les données de L'Archet sur cet appareil (base, anciennes clés
 * localStorage larchet_*). La page doit être rechargée ensuite.
 */
export async function eraseAllLocalData(): Promise<void> {
  const keys = Array.from(cache.keys());
  cache.clear();
  await writeChain.catch(() => {});
  if (db) {
    const database = db;
    await new Promise<void>((resolve) => {
      const tx = database.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
      tx.onabort = () => resolve();
    });
  }
  const ls = getLocalStorage();
  if (ls) {
    const toRemove: string[] = [];
    for (let i = 0; i < ls.length; i++) {
      const key = ls.key(i);
      if (key && key.startsWith('larchet_')) toRemove.push(key);
    }
    keys.forEach((k) => {
      if (k.startsWith('larchet_')) toRemove.push(k);
    });
    new Set(toRemove).forEach((k) => {
      try {
        ls.removeItem(k);
      } catch {
        // ignore
      }
    });
    // Sans ce repère, les anciennes clés seraient recopiées au prochain lancement : il n'y en a plus.
    try {
      ls.setItem(MIGRATION_FLAG, '1');
    } catch {
      // ignore
    }
  }
}

/** Attend que toutes les écritures en attente soient sur disque. */
export function flushLocalDb(): Promise<void> {
  return writeChain;
}

/** Réservé aux tests : oublie l'état chargé pour simuler un nouveau lancement. */
export async function resetLocalDbForTests(): Promise<void> {
  await writeChain;
  db?.close();
  db = null;
  cache.clear();
  backend = 'memory';
  initialized = false;
  writeChain = Promise.resolve();
}
