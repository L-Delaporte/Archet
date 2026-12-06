/**
 * Synchronisation optionnelle avec le Google Drive de l'utilisateur, directement depuis le
 * navigateur (aucun serveur L'Archet).
 *
 * - Connexion : Google Identity Services, modèle « jeton » (OAuth 2 dans une fenêtre Google).
 * - Portée demandée : drive.appdata uniquement. L'app ne voit que son propre dossier caché
 *   (« appDataFolder ») et n'a aucun accès aux autres fichiers du Drive.
 * - Contenu : un fichier JSON unique, larchet-sync.json, fusionné à chaque synchro.
 *
 * L'identifiant client OAuth est public ; il est fourni au build par VITE_GOOGLE_CLIENT_ID.
 */
import {kvGet, kvSet} from './localDb';
import {applySyncedSnapshot, getLocalSnapshot, parseSnapshot, type RestoredData} from './storage';
import {mergeSnapshots, snapshotsEqual, type SyncSnapshot} from './syncMerge';

export const DRIVE_SCOPE = 'https://www.googleapis.com/auth/drive.appdata';
export const SYNC_FILE_NAME = 'larchet-sync.json';
const GIS_SRC = 'https://accounts.google.com/gsi/client';
const DRIVE_API = 'https://www.googleapis.com/drive/v3';
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3';
const META_KEY = 'larchet_v1_drive';

export interface DriveMeta {
  connected: boolean;
  lastSyncIso?: string;
  accountEmail?: string;
  accountName?: string;
}

export class DriveAuthError extends Error {}

// --- Types minimaux de Google Identity Services ---
interface GisTokenResponse {
  access_token?: string;
  expires_in?: number | string;
  error?: string;
  error_description?: string;
}
interface GisTokenClient {
  requestAccessToken(overrides?: {prompt?: string; login_hint?: string}): void;
}
interface GisOAuth2 {
  initTokenClient(config: {
    client_id: string;
    scope: string;
    callback: (resp: GisTokenResponse) => void;
    error_callback?: (err: {type?: string; message?: string}) => void;
  }): GisTokenClient;
  revoke(token: string, done?: () => void): void;
}
declare global {
  interface Window {
    google?: {accounts?: {oauth2?: GisOAuth2}};
  }
}

export function getGoogleClientId(): string {
  const id = (import.meta.env?.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? '';
  return id.trim();
}

export function isDriveConfigured(): boolean {
  return getGoogleClientId().length > 0;
}

export function loadDriveMeta(): DriveMeta {
  return kvGet<DriveMeta>(META_KEY) ?? {connected: false};
}

function saveDriveMeta(meta: DriveMeta) {
  kvSet(META_KEY, meta);
}

// --- Jeton d'accès (en mémoire seulement, valable ~1 h) ---
let accessToken: string | null = null;
let accessTokenExpiresAt = 0;
let gisLoading: Promise<GisOAuth2> | null = null;

export function hasValidDriveToken(): boolean {
  return accessToken !== null && Date.now() < accessTokenExpiresAt - 60_000;
}

function loadGis(): Promise<GisOAuth2> {
  if (window.google?.accounts?.oauth2) return Promise.resolve(window.google.accounts.oauth2);
  if (gisLoading) return gisLoading;
  gisLoading = new Promise<GisOAuth2>((resolve, reject) => {
    const script = document.createElement('script');
    script.src = GIS_SRC;
    script.async = true;
    script.onload = () => {
      const oauth2 = window.google?.accounts?.oauth2;
      if (oauth2) resolve(oauth2);
      else reject(new Error('La connexion à Google n’a pas pu s’ouvrir. Vérifiez votre connexion Internet et réessayez.'));
    };
    script.onerror = () => {
      gisLoading = null;
      reject(new Error('Impossible de joindre Google. Vérifiez votre connexion Internet.'));
    };
    document.head.appendChild(script);
  });
  return gisLoading;
}

/**
 * Charge le script Google à l'avance. Safari (iPad, iPhone) bloque la fenêtre de connexion
 * si elle s'ouvre trop longtemps après le toucher : le script doit déjà être là au clic.
 */
export function preloadGoogleSignIn(): void {
  if (!isDriveConfigured() || typeof document === 'undefined') return;
  void loadGis().catch(() => {});
}

/**
 * Ouvre la fenêtre Google pour obtenir un jeton. À appeler depuis un clic de l'utilisateur,
 * sinon le navigateur bloque la fenêtre.
 */
export async function requestDriveToken(options: {forceConsent?: boolean} = {}): Promise<void> {
  const clientId = getGoogleClientId();
  if (!clientId) {
    throw new Error('La copie sur Google Drive n’est pas disponible pour le moment.');
  }
  const oauth2 = await loadGis();
  const meta = loadDriveMeta();
  await new Promise<void>((resolve, reject) => {
    const client = oauth2.initTokenClient({
      client_id: clientId,
      scope: DRIVE_SCOPE,
      callback: (resp) => {
        if (resp.error || !resp.access_token) {
          reject(new DriveAuthError(resp.error_description || 'Accès à Google Drive refusé.'));
          return;
        }
        accessToken = resp.access_token;
        accessTokenExpiresAt = Date.now() + Number(resp.expires_in ?? 3600) * 1000;
        resolve();
      },
      error_callback: (err) => {
        reject(
          new DriveAuthError(
            err?.type === 'popup_closed'
              ? 'Fenêtre Google fermée avant la fin de la connexion.'
              : err?.type === 'popup_failed_to_open'
                ? 'Le navigateur a bloqué la fenêtre Google. Autorisez les fenêtres pour ce site.'
                : 'Connexion Google interrompue.',
          ),
        );
      },
    });
    client.requestAccessToken({
      prompt: options.forceConsent || !meta.connected ? 'consent' : '',
      login_hint: meta.accountEmail,
    });
  });
}

async function driveFetch(url: string, init: RequestInit = {}): Promise<Response> {
  if (!hasValidDriveToken()) throw new DriveAuthError('Session Google expirée.');
  const res = await fetch(url, {
    ...init,
    headers: {...(init.headers ?? {}), Authorization: `Bearer ${accessToken}`},
  });
  if (res.status === 401) {
    accessToken = null;
    throw new DriveAuthError('Accès Google Drive expiré.');
  }
  if (res.status === 403) {
    throw new Error('Google Drive refuse l’accès pour le moment (quota ou autorisation). Réessayez plus tard.');
  }
  if (!res.ok) {
    throw new Error('Google Drive ne répond pas pour le moment. Réessayez dans un instant.');
  }
  return res;
}

interface DriveFileInfo {
  id: string;
  modifiedTime?: string;
}

async function listSyncFiles(): Promise<DriveFileInfo[]> {
  const params = new URLSearchParams({
    spaces: 'appDataFolder',
    q: `name = '${SYNC_FILE_NAME}' and trashed = false`,
    fields: 'files(id,modifiedTime)',
    orderBy: 'modifiedTime desc',
    pageSize: '10',
  });
  const res = await driveFetch(`${DRIVE_API}/files?${params}`);
  const body = (await res.json()) as {files?: DriveFileInfo[]};
  return body.files ?? [];
}

/** Version de copie la plus récente que cette version de l'app sait lire. */
const MAX_SCHEMA_VERSION = 2;

/**
 * Télécharge et lit une copie Drive. Renvoie null seulement si le fichier est réellement
 * illisible (JSON abîmé, pas une copie de L'Archet) : il pourra alors être remplacé.
 * Toute erreur de réseau ou d'accès est relancée, pour ne jamais écraser une copie valide
 * qu'on n'a simplement pas réussi à télécharger.
 */
/** Même liste de copies, chacune à la même date de modification. */
function sameFiles(a: DriveFileInfo[], b: DriveFileInfo[]): boolean {
  return a.length === b.length && a.every((f, i) => f.id === b[i].id && f.modifiedTime === b[i].modifiedTime);
}

async function readSyncFile(id: string): Promise<SyncSnapshot | null> {
  const res = await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}?alt=media`);
  const text = await res.text();
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  const version = (raw as {schemaVersion?: unknown} | null)?.schemaVersion;
  if (typeof version === 'number' && version > MAX_SCHEMA_VERSION) {
    throw new Error(
      'La copie sur Google Drive vient d’une version plus récente de L’Archet. Rechargez la page pour mettre l’app à jour, puis synchronisez.',
    );
  }
  try {
    return parseSnapshot(raw);
  } catch {
    return null;
  }
}

async function uploadFile(content: string, existingId: string | null): Promise<string> {
  if (existingId) {
    const res = await driveFetch(
      `${DRIVE_UPLOAD}/files/${encodeURIComponent(existingId)}?uploadType=media&fields=id`,
      {method: 'PATCH', headers: {'Content-Type': 'application/json'}, body: content},
    );
    return ((await res.json()) as {id: string}).id;
  }
  const boundary = `larchet-${Math.random().toString(36).slice(2)}`;
  const metadata = {name: SYNC_FILE_NAME, parents: ['appDataFolder'], mimeType: 'application/json'};
  const body =
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n` +
    `--${boundary}\r\nContent-Type: application/json\r\n\r\n${content}\r\n--${boundary}--`;
  const res = await driveFetch(`${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`, {
    method: 'POST',
    headers: {'Content-Type': `multipart/related; boundary=${boundary}`},
    body,
  });
  return ((await res.json()) as {id: string}).id;
}

async function deleteFile(id: string): Promise<void> {
  try {
    await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(id)}`, {method: 'DELETE'});
  } catch {
    // Un doublon restant sera fusionné puis supprimé à la prochaine synchro.
  }
}

async function fetchAccount(): Promise<{email?: string; name?: string}> {
  try {
    const res = await driveFetch(`${DRIVE_API}/about?fields=user(displayName,emailAddress)`);
    const body = (await res.json()) as {user?: {displayName?: string; emailAddress?: string}};
    return {email: body.user?.emailAddress, name: body.user?.displayName};
  } catch {
    return {};
  }
}

export interface DriveSyncResult {
  data: RestoredData;
  changedLocally: boolean;
  uploaded: boolean;
  syncedAt: string;
}

/**
 * Une synchro complète : télécharge la copie Drive, la fusionne avec cet appareil,
 * enregistre le résultat ici et le renvoie sur Drive si besoin.
 */
export async function syncWithDrive(
  /**
   * Appelé dès que la fusion est enregistrée sur cet appareil, avant l'envoi vers Drive :
   * l'interface doit se mettre à jour tout de suite, même si l'envoi échoue ensuite, sinon
   * la prochaine sauvegarde repartirait de l'ancien état et effacerait ce qui vient d'arriver.
   */
  onLocalDataChanged?: (data: RestoredData) => void,
): Promise<DriveSyncResult> {
  const now = new Date().toISOString();
  let files = await listSyncFiles();
  let local = getLocalSnapshot();
  let data: RestoredData | null = null;
  let needsUpload = false;

  for (let attempt = 0; ; attempt++) {
    // Normalement un seul fichier ; s'il y en a plusieurs (deux appareils connectés en même
    // temps la première fois), on les fusionne tous puis on ne garde que le plus récent.
    let remote: SyncSnapshot | null = null;
    for (const f of files) {
      const snap = await readSyncFile(f.id);
      // Fichier illisible : il sera remplacé par la version fusionnée.
      if (snap) remote = remote ? mergeSnapshots(remote, snap, now) : snap;
    }

    local = getLocalSnapshot();
    const merged = remote ? mergeSnapshots(local, remote, now) : local;
    if (!snapshotsEqual(merged, local)) {
      data = applySyncedSnapshot(merged);
      onLocalDataChanged?.(data);
    }

    needsUpload = !remote || !snapshotsEqual(merged, remote) || files.length > 1;
    if (!needsUpload) break;

    // Drive ne sait pas refuser une écriture si le fichier a changé entre-temps. On vérifie
    // donc juste avant d'envoyer : si un autre appareil vient d'écrire, on refait la fusion
    // avec sa version plutôt que de l'écraser.
    const latest = await listSyncFiles();
    if (attempt < 2 && !sameFiles(files, latest)) {
      files = latest;
      continue;
    }
    await uploadFile(JSON.stringify({...merged, exportedAt: now}), latest[0]?.id ?? files[0]?.id ?? null);
    for (const extra of latest.slice(1)) await deleteFile(extra.id);
    break;
  }

  const meta = loadDriveMeta();
  let account: {email?: string; name?: string} = {email: meta.accountEmail, name: meta.accountName};
  if (!meta.accountEmail) account = await fetchAccount();
  saveDriveMeta({connected: true, lastSyncIso: now, accountEmail: account.email, accountName: account.name});

  return {
    data: data ?? {
      settings: local.settings,
      repertoire: local.repertoire,
      lessons: local.lessons,
      history: local.history,
      completedExercises: local.completedExercises,
    },
    changedLocally: data !== null,
    uploaded: needsUpload,
    syncedAt: now,
  };
}

/** Coupe la synchro sur cet appareil. Les données locales et la copie Drive restent intactes. */
export function disconnectDrive() {
  accessToken = null;
  accessTokenExpiresAt = 0;
  saveDriveMeta({connected: false});
}

/**
 * Supprime la copie L'Archet du Google Drive (le fichier caché de l'app), retire
 * l'autorisation donnée à L'Archet, puis coupe la synchro sur cet appareil.
 */
export async function deleteDriveCopy(): Promise<void> {
  if (!hasValidDriveToken()) await requestDriveToken();
  const files = await listSyncFiles();
  for (const f of files) {
    await driveFetch(`${DRIVE_API}/files/${encodeURIComponent(f.id)}`, {method: 'DELETE'});
  }
  const token = accessToken;
  if (token) {
    try {
      const gis = await loadGis();
      gis.revoke(token);
    } catch {
      // L'autorisation pourra être retirée depuis le compte Google.
    }
  }
  disconnectDrive();
}

/** Réservé aux tests. */
export function setDriveTokenForTests(token: string | null, expiresInSec = 3600) {
  accessToken = token;
  accessTokenExpiresAt = token ? Date.now() + expiresInSec * 1000 : 0;
}
