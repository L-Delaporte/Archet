/**
 * Fusion de deux états L'Archet (cet appareil et la copie Google Drive), sans serveur.
 *
 * Chaque élément modifiable (réglages, partition, compte rendu de cours) porte dans
 * l'« horloge » la date de sa dernière modification, ou de sa suppression. À la fusion, la
 * version la plus récente l'emporte, élément par élément. Une suppression plus récente
 * qu'une modification fait donc disparaître l'élément sur tous les appareils.
 *
 * L'historique des sessions et les exercices validés ne font que grandir : on en fait l'union.
 */
import type {AppSettings, LessonReport, PracticeSessionRecord, ScorePiece} from '../types';

export interface ClockEntry {
  /** Date ISO de la dernière modification ou suppression. */
  t: string;
  deleted?: boolean;
}

export type SyncClock = Record<string, ClockEntry>;

export interface SyncSnapshot {
  schemaVersion: 2;
  exportedAt: string;
  settings: AppSettings;
  repertoire: ScorePiece[];
  lessons: LessonReport[];
  history: PracticeSessionRecord[];
  completedExercises: string[];
  clock: SyncClock;
}

// Environ 300 octets par phrase : 1 000 phrases tiennent en 300 Ko, plusieurs mois de travail.
export const HISTORY_LIMIT = 1000;
export const SETTINGS_CLOCK_KEY = 'settings';
export const scoreKey = (id: string) => `score:${id}`;
export const lessonKey = (id: string) => `lesson:${id}`;

/** Champs propres à chaque appareil, jamais écrasés par la synchro. */
const DEVICE_LOCAL_SETTINGS: Array<keyof AppSettings> = ['cloudProvider', 'lastExportIso'];

const EPOCH = '1970-01-01T00:00:00.000Z';

function stampOf(clock: SyncClock, key: string): ClockEntry {
  return clock[key] ?? {t: EPOCH};
}

/** Sérialisation stable, pour comparer deux versions d'un même objet. */
export function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    const entries = Object.entries(value as Record<string, unknown>)
      .filter(([, v]) => v !== undefined)
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableStringify(v)}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

export function comparableSettings(settings: AppSettings): string {
  const copy: Partial<AppSettings> = {...settings};
  DEVICE_LOCAL_SETTINGS.forEach((k) => delete copy[k]);
  return stableStringify(copy);
}

/**
 * Met à jour l'horloge après une modification locale d'une liste (partitions ou cours) :
 * les éléments nouveaux ou changés reçoivent la date `now`, les éléments disparus une
 * marque de suppression.
 */
export function stampListChanges<T extends {id: string}>(
  clock: SyncClock,
  keyOf: (id: string) => string,
  previous: T[],
  next: T[],
  now: string,
): SyncClock {
  const out: SyncClock = {...clock};
  const prevById = new Map(previous.map((item) => [item.id, stableStringify(item)]));
  const nextIds = new Set<string>();
  for (const item of next) {
    nextIds.add(item.id);
    const before = prevById.get(item.id);
    const key = keyOf(item.id);
    if (before === undefined || before !== stableStringify(item) || out[key]?.deleted) {
      out[key] = {t: now};
    }
  }
  for (const id of prevById.keys()) {
    if (!nextIds.has(id)) out[keyOf(id)] = {t: now, deleted: true};
  }
  return out;
}

function mergeList<T extends {id: string}>(
  keyOf: (id: string) => string,
  local: T[],
  remote: T[],
  localClock: SyncClock,
  remoteClock: SyncClock,
  outClock: SyncClock,
  purgeBefore: string,
): T[] {
  const localById = new Map(local.map((i) => [i.id, i]));
  const remoteById = new Map(remote.map((i) => [i.id, i]));

  // Toutes les clés connues de part et d'autre, y compris les suppressions.
  const prefix = keyOf('');
  const ids = new Set<string>([...localById.keys(), ...remoteById.keys()]);
  for (const clock of [localClock, remoteClock]) {
    Object.keys(clock).forEach((k) => {
      if (k.startsWith(prefix)) ids.add(k.slice(prefix.length));
    });
  }

  const keep = new Map<string, T>();
  for (const id of ids) {
    const key = keyOf(id);
    const l = stampOf(localClock, key);
    const r = stampOf(remoteClock, key);
    const localWins = l.t >= r.t; // à égalité, cet appareil l'emporte
    const winner = localWins ? l : r;
    const item = localWins ? localById.get(id) : remoteById.get(id);
    // Une marque de suppression ancienne n'a plus d'objet à protéger : on l'oublie, sinon
    // l'horloge (et la copie Drive) grossit sans fin.
    const expired = winner.deleted === true && winner.t < purgeBefore;
    if (winner.t !== EPOCH && !expired) outClock[key] = winner;
    if (!winner.deleted && item) keep.set(id, item);
    else if (!winner.deleted && !item) {
      // Le gagnant n'a pas l'objet (horloge incomplète) : on garde celui qui existe.
      const fallback = localById.get(id) ?? remoteById.get(id);
      if (fallback) keep.set(id, fallback);
    }
  }

  // Ordre : nouveautés venues de l'autre appareil d'abord, puis l'ordre local.
  const ordered: T[] = [];
  for (const item of remote) {
    if (!localById.has(item.id) && keep.has(item.id)) ordered.push(keep.get(item.id)!);
  }
  for (const item of local) {
    if (keep.has(item.id)) ordered.push(keep.get(item.id)!);
  }
  return ordered;
}

/**
 * Durée de vie d'une marque de suppression. Un appareil resté hors ligne plus longtemps
 * pourrait faire réapparaître un objet supprimé ailleurs : rien n'est perdu, il suffit
 * de le supprimer à nouveau.
 */
export const DELETION_MARK_TTL_DAYS = 180;

export function mergeSnapshots(local: SyncSnapshot, remote: SyncSnapshot, now: string): SyncSnapshot {
  const clock: SyncClock = {};
  const nowMs = Date.parse(now);
  const purgeBefore = Number.isFinite(nowMs)
    ? new Date(nowMs - DELETION_MARK_TTL_DAYS * 86_400_000).toISOString()
    : EPOCH;

  const ls = stampOf(local.clock, SETTINGS_CLOCK_KEY);
  const rs = stampOf(remote.clock, SETTINGS_CLOCK_KEY);
  const settingsSource = ls.t >= rs.t ? local.settings : remote.settings;
  const settings: AppSettings = {...local.settings, ...settingsSource};
  DEVICE_LOCAL_SETTINGS.forEach((k) => {
    (settings as unknown as Record<string, unknown>)[k] = local.settings[k];
    if (local.settings[k] === undefined) delete settings[k];
  });
  const settingsStamp = ls.t >= rs.t ? ls : rs;
  if (settingsStamp.t !== EPOCH) clock[SETTINGS_CLOCK_KEY] = settingsStamp;

  const repertoire = mergeList(scoreKey, local.repertoire, remote.repertoire, local.clock, remote.clock, clock, purgeBefore);
  const lessons = mergeList(lessonKey, local.lessons, remote.lessons, local.clock, remote.clock, clock, purgeBefore).sort(
    (a, b) => b.dateIso.localeCompare(a.dateIso),
  );

  const historyById = new Map<string, PracticeSessionRecord>();
  [...local.history, ...remote.history].forEach((h) => {
    if (!historyById.has(h.id)) historyById.set(h.id, h);
  });
  const history = Array.from(historyById.values())
    .sort((a, b) => b.dateIso.localeCompare(a.dateIso))
    .slice(0, HISTORY_LIMIT);

  const completedExercises = Array.from(
    new Set([...local.completedExercises, ...remote.completedExercises]),
  );

  return {
    schemaVersion: 2,
    exportedAt: now,
    settings,
    repertoire,
    lessons,
    history,
    completedExercises,
    clock,
  };
}

/** Deux instantanés contiennent-ils les mêmes données (hors date d'export) ? */
export function snapshotsEqual(a: SyncSnapshot, b: SyncSnapshot): boolean {
  const strip = (s: SyncSnapshot) =>
    stableStringify({...s, exportedAt: '', settings: comparableSettings(s.settings)});
  return strip(a) === strip(b);
}
