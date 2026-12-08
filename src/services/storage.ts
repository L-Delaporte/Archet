import {DEFAULT_SETTINGS, STARTER_REPERTOIRE} from '../data/curriculum';
import type {
  AppSettings,
  LessonReport,
  PracticeSessionRecord,
  ScorePiece,
} from '../types';
import {kvGet, kvSet, kvSetMany} from './localDb';
import {trashLesson, trashPiece} from './trash';
import {deleteScorePreviewFromIdb, saveScorePreviewToIdb} from './mediaStore';
import {reportStorageError} from './storageHealth';
import {
  comparableSettings,
  HISTORY_LIMIT,
  lessonKey,
  scoreKey,
  SETTINGS_CLOCK_KEY,
  stampListChanges,
  type SyncClock,
  type SyncSnapshot,
} from './syncMerge';

/** Noms de clés hérités de l'ancienne version (localStorage), conservés dans IndexedDB. */
export const KEYS = {
  settings: 'larchet_v1_settings',
  repertoire: 'larchet_v1_repertoire',
  lessons: 'larchet_v1_lessons',
  history: 'larchet_v1_history',
  completedExercises: 'larchet_v1_completed_exercises',
  clock: 'larchet_v1_sync_clock',
} as const;

let clockNow: () => string = () => new Date().toISOString();

/** Réservé aux tests : fixe l'heure utilisée pour dater les modifications. */
export function setClockForTests(fn: (() => string) | null) {
  clockNow = fn ?? (() => new Date().toISOString());
}

/**
 * Date d'une modification faite ici : l'heure de l'appareil, mais toujours après tout ce
 * que l'horloge connaît déjà. Un téléphone qui retarde ne perd ainsi jamais ses nouvelles
 * modifications face à des modifications plus anciennes reçues d'un autre appareil.
 */
function stampNow(): string {
  const now = clockNow();
  let latest = now;
  for (const entry of Object.values(loadClock())) {
    if (entry && typeof entry.t === 'string' && entry.t > latest) latest = entry.t;
  }
  if (latest === now) return now;
  const ms = Date.parse(latest);
  return Number.isFinite(ms) ? new Date(ms + 1).toISOString() : now;
}

function loadClock(): SyncClock {
  const c = kvGet<SyncClock>(KEYS.clock);
  return c && typeof c === 'object' ? c : {};
}

function normalizeSettings(stored: Partial<AppSettings> | undefined): AppSettings {
  const merged: AppSettings = {
    ...DEFAULT_SETTINGS,
    intonationMode: 'equal',
    defaultPlayMode: 'metronome',
    ...(stored ?? {}),
  };
  // Anciennes valeurs (compte Firebase…) : retour au stockage local.
  if (merged.cloudProvider !== 'local_only' && merged.cloudProvider !== 'google_drive') {
    merged.cloudProvider = 'local_only';
  }
  return merged;
}

export function loadSettings(): AppSettings {
  return normalizeSettings(kvGet<Partial<AppSettings>>(KEYS.settings));
}

export function saveSettings(settings: AppSettings) {
  const previous = loadSettings();
  const entries: Array<[string, unknown]> = [[KEYS.settings, settings]];
  if (comparableSettings(previous) !== comparableSettings(settings)) {
    entries.push([KEYS.clock, {...loadClock(), [SETTINGS_CLOCK_KEY]: {t: stampNow()}}]);
  }
  kvSetMany(entries);
}

export function loadRepertoire(): ScorePiece[] {
  const stored = kvGet<ScorePiece[]>(KEYS.repertoire);
  return Array.isArray(stored) ? stored : STARTER_REPERTOIRE;
}

function toLightPieces(pieces: ScorePiece[]): ScorePiece[] {
  return pieces.map((piece) => {
    if (piece.sourcePreviewDataUrl) {
      saveScorePreviewToIdb(piece.id, piece.sourcePreviewDataUrl).catch(() =>
        reportStorageError(
          `L’image de la partition « ${piece.title} » n’a pas pu être enregistrée sur cet appareil (espace plein ?). Les notes du morceau sont gardées.`,
        ),
      );
      const {sourcePreviewDataUrl: _stripped, ...rest} = piece;
      return {...rest, hasStoredPreview: true};
    }
    return piece;
  });
}

/**
 * Enregistre le répertoire. Les images d'aperçu (base64, lourdes) partent dans la base
 * média séparée ; la liste elle-même reste légère.
 */
export function saveRepertoire(pieces: ScorePiece[]) {
  const light = toLightPieces(pieces);
  const clock = stampListChanges(loadClock(), scoreKey, loadRepertoire(), light, stampNow());
  kvSetMany([
    [KEYS.repertoire, light],
    [KEYS.clock, clock],
  ]);
}

export function removeStoredPieceMedia(pieceId: string) {
  void deleteScorePreviewFromIdb(pieceId);
}

export function loadLessonReports(): LessonReport[] {
  const stored = kvGet<LessonReport[]>(KEYS.lessons);
  // Pas de cours d'exemple : un nouvel élève commence avec une liste vide.
  return Array.isArray(stored) ? stored : [];
}

export function saveLessonReports(reports: LessonReport[]) {
  const clock = stampListChanges(loadClock(), lessonKey, loadLessonReports(), reports, stampNow());
  kvSetMany([
    [KEYS.lessons, reports],
    [KEYS.clock, clock],
  ]);
}

export function loadPracticeHistory(): PracticeSessionRecord[] {
  const stored = kvGet<PracticeSessionRecord[]>(KEYS.history);
  return Array.isArray(stored) ? stored : [];
}

export function savePracticeHistory(records: PracticeSessionRecord[]) {
  kvSet(KEYS.history, records.slice(0, HISTORY_LIMIT));
}

export function loadCompletedExercises(): string[] {
  const stored = kvGet<string[]>(KEYS.completedExercises);
  return Array.isArray(stored) ? stored : [];
}

export function saveCompletedExercises(ids: string[]) {
  kvSet(KEYS.completedExercises, Array.from(new Set(ids)));
}

// === Instantanés : sauvegarde fichier et synchro Google Drive ===

export type FullBackupPayload = SyncSnapshot;

export interface RestoredData {
  settings: AppSettings;
  repertoire: ScorePiece[];
  lessons: LessonReport[];
  history: PracticeSessionRecord[];
  completedExercises: string[];
}

/** État complet de cet appareil, tel qu'il est exporté ou envoyé sur Drive. */
export function getLocalSnapshot(): SyncSnapshot {
  return {
    schemaVersion: 2,
    exportedAt: clockNow(),
    settings: loadSettings(),
    repertoire: loadRepertoire(),
    lessons: loadLessonReports(),
    history: loadPracticeHistory(),
    completedExercises: loadCompletedExercises(),
    clock: loadClock(),
  };
}

export function buildBackupPayload(): FullBackupPayload {
  return getLocalSnapshot();
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null;
}

/** Morceau utilisable : un fichier abîmé ne doit pas faire échouer la restauration à mi-chemin. */
function isValidPiece(x: unknown): x is ScorePiece {
  return isRecord(x) && typeof x.id === 'string' && typeof x.title === 'string' && Array.isArray(x.notes);
}

/** Cours ou séance utilisable (identifiant et date, nécessaires à la fusion et au tri). */
function isValidDated<T>(x: T): x is T {
  return isRecord(x) && typeof x.id === 'string' && typeof x.dateIso === 'string';
}

/**
 * Lit un fichier de sauvegarde (format 1 de l'ancienne version ou format 2) sans rien écrire.
 * Lève une erreur en français si le contenu n'est pas reconnu.
 */
export function parseSnapshot(input: unknown): SyncSnapshot {
  const parsed = input as Omit<Partial<SyncSnapshot>, 'schemaVersion'> & {schemaVersion?: number};
  if (
    !parsed ||
    typeof parsed !== 'object' ||
    (parsed.schemaVersion !== 1 && parsed.schemaVersion !== 2) ||
    !parsed.settings ||
    typeof parsed.settings !== 'object'
  ) {
    throw new Error('Ce fichier n’est pas une copie de L’Archet. Choisissez le fichier « larchet-sauvegarde-… » enregistré depuis l’app.');
  }
  return {
    schemaVersion: 2,
    exportedAt: typeof parsed.exportedAt === 'string' ? parsed.exportedAt : clockNow(),
    settings: normalizeSettings(parsed.settings),
    repertoire: Array.isArray(parsed.repertoire) ? parsed.repertoire.filter(isValidPiece) : STARTER_REPERTOIRE,
    lessons: Array.isArray(parsed.lessons) ? parsed.lessons.filter(isValidDated) : [],
    history: Array.isArray(parsed.history) ? parsed.history.filter(isValidDated).slice(0, HISTORY_LIMIT) : [],
    completedExercises: Array.isArray(parsed.completedExercises)
      ? parsed.completedExercises.filter((x): x is string => typeof x === 'string')
      : [],
    clock: parsed.clock && typeof parsed.clock === 'object' ? parsed.clock : {},
  };
}

/**
 * Restaure un fichier de sauvegarde choisi par l'utilisateur : son contenu remplace celui de
 * l'appareil, et compte comme une modification récente (il l'emportera à la prochaine synchro).
 */
export function restoreFromBackupJson(jsonText: string): FullBackupPayload {
  let raw: unknown;
  try {
    raw = JSON.parse(jsonText);
  } catch {
    throw new Error('Ce fichier est abîmé ou n’est pas une copie de L’Archet. Choisissez le fichier « larchet-sauvegarde-… » enregistré depuis l’app.');
  }
  const snap = parseSnapshot(raw);
  const localDeviceFields = loadSettings();
  const settings: AppSettings = {
    ...snap.settings,
    cloudProvider: localDeviceFields.cloudProvider,
    lastExportIso: localDeviceFields.lastExportIso,
  };
  if (settings.lastExportIso === undefined) delete settings.lastExportIso;

  saveSettings(settings);
  saveRepertoire(snap.repertoire);
  saveLessonReports(snap.lessons);
  savePracticeHistory(snap.history);
  saveCompletedExercises(snap.completedExercises);
  // Une restauration est un choix délibéré : tout ce qu'elle remet en place prend la date
  // d'aujourd'hui, pour l'emporter à la prochaine synchro sur les autres appareils, même
  // pour les éléments identiques à ceux de cet appareil (que saveRepertoire ne re-date pas).
  const now = stampNow();
  const clock: SyncClock = {...loadClock(), [SETTINGS_CLOCK_KEY]: {t: now}};
  loadRepertoire().forEach((p) => (clock[scoreKey(p.id)] = {t: now}));
  loadLessonReports().forEach((l) => (clock[lessonKey(l.id)] = {t: now}));
  kvSet(KEYS.clock, clock);
  return getLocalSnapshot();
}

/** Applique le résultat d'une fusion sans re-dater les éléments (l'horloge fusionnée fait foi). */
export function applySyncedSnapshot(snap: SyncSnapshot): RestoredData {
  // Ce qui a été supprimé sur un autre appareil passe par la corbeille de celui-ci : l'audio
  // et les images restent récupérables ici, au lieu de rester orphelins sans rien pour les retrouver.
  const keptLessons = new Set(snap.lessons.map((l) => l.id));
  const keptPieces = new Set(snap.repertoire.map((p) => p.id));
  loadLessonReports()
    .filter((l) => !keptLessons.has(l.id))
    .forEach((l) => trashLesson(l));
  loadRepertoire()
    .filter((p) => !keptPieces.has(p.id))
    .forEach((p) => trashPiece(p));

  const light = toLightPieces(snap.repertoire);
  kvSetMany([
    [KEYS.settings, snap.settings],
    [KEYS.repertoire, light],
    [KEYS.lessons, snap.lessons],
    [KEYS.history, snap.history.slice(0, HISTORY_LIMIT)],
    [KEYS.completedExercises, Array.from(new Set(snap.completedExercises))],
    [KEYS.clock, snap.clock],
  ]);
  return {
    settings: loadSettings(),
    repertoire: loadRepertoire(),
    lessons: loadLessonReports(),
    history: loadPracticeHistory(),
    completedExercises: loadCompletedExercises(),
  };
}

/**
 * Décalage entre la partition et le son du micro, appris pendant les prises au métronome
 * (voir phraseAlignment.ts). Propre à cet appareil (micro, navigateur) : il n'entre ni dans
 * les réglages, ni dans la sauvegarde, ni dans la synchro.
 */
export const TAKE_OFFSET_KEY = 'larchet_v1_take_offset_ms';

export function loadTakeOffsetMs(): number | undefined {
  const v = kvGet<number>(TAKE_OFFSET_KEY);
  return typeof v === 'number' && Number.isFinite(v) ? v : undefined;
}

export function saveTakeOffsetMs(ms: number | undefined) {
  kvSet(TAKE_OFFSET_KEY, ms === undefined ? null : Math.round(ms));
}
