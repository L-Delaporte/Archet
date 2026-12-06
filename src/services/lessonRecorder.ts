/**
 * Enregistrement d'un cours, indépendant de l'écran affiché.
 *
 * L'enregistreur vit ici, hors des composants : on peut passer à l'accordeur ou à un exercice
 * pendant le cours sans l'arrêter. Le formulaire (titre, professeur, notes, repères) est gardé
 * de la même façon. Toutes les 5 s, seuls les nouveaux morceaux d'audio sont sauvegardés sur
 * l'appareil (brouillon récupérable en cas de coupure).
 */
import type {LessonMarker} from '../types';
import {clearLessonDraftFromIdb, saveLessonDraftToIdb} from './mediaStore';
import {reportStorageError} from './storageHealth';
import {allowScreenOff, keepScreenOn} from './wakeLock';
import {setAppBusy} from './appUpdate';

export interface LessonComposerState {
  title: string;
  teacherName: string;
  rawNotes: string;
  isRecording: boolean;
  elapsedSec: number;
  markers: LessonMarker[];
  recordedBlob: Blob | null;
  uploadedAudioName: string | null;
}

const WAKE_HOLDER = 'cours';
const DEFAULT_TITLE = 'Cours de violon';

function initialState(): LessonComposerState {
  return {
    title: DEFAULT_TITLE,
    teacherName: '',
    rawNotes: '',
    isRecording: false,
    elapsedSec: 0,
    markers: [],
    recordedBlob: null,
    uploadedAudioName: null,
  };
}

let state: LessonComposerState = initialState();
const listeners = new Set<() => void>();

let recorder: MediaRecorder | null = null;
let stream: MediaStream | null = null;
let chunks: Blob[] = [];
let savedChunkCount = 0;
let startedAtMs = 0;
let tickTimer: ReturnType<typeof setInterval> | null = null;
let draftTimer: ReturnType<typeof setInterval> | null = null;

function setState(partial: Partial<LessonComposerState>) {
  state = {...state, ...partial};
  setAppBusy('cours', state.isRecording);
  listeners.forEach((l) => l());
}

export function getLessonComposer(): LessonComposerState {
  return state;
}

export function subscribeLessonComposer(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function updateLessonForm(
  partial: Partial<Pick<LessonComposerState, 'title' | 'teacherName' | 'rawNotes'>>,
) {
  setState(partial);
}

/** Choix du format : Opus/WebM (Chrome, Android), MP4 (Safari). */
function pickMimeType(): string {
  if (typeof MediaRecorder === 'undefined') return '';
  if (MediaRecorder.isTypeSupported('audio/webm;codecs=opus')) return 'audio/webm;codecs=opus';
  if (MediaRecorder.isTypeSupported('audio/webm')) return 'audio/webm';
  if (MediaRecorder.isTypeSupported('audio/mp4')) return 'audio/mp4';
  return '';
}

/** Écriture du brouillon en cours, pour pouvoir l'attendre avant de tout effacer. */
let pendingFlush: Promise<void> = Promise.resolve();
/** Arrêt demandé par « Tout effacer » : rien ne doit plus être écrit. */
let discarding = false;

function flushDraft(): Promise<void> {
  if (discarding) return pendingFlush;
  pendingFlush = pendingFlush.then(writeDraft);
  return pendingFlush;
}

async function writeDraft() {
  if (discarding || chunks.length <= savedChunkCount) return;
  const firstNewChunkIndex = savedChunkCount;
  const newChunks = chunks.slice(firstNewChunkIndex);
  try {
    await saveLessonDraftToIdb({
      title: state.title,
      teacherName: state.teacherName,
      elapsedSec: state.elapsedSec,
      markers: state.markers,
      mimeType: recorder?.mimeType || 'audio/webm',
      newChunks,
      firstNewChunkIndex,
    });
    // On n'avance qu'après une écriture réussie : sinon ces morceaux seront réécrits au
    // prochain passage, et le brouillon n'aura jamais de trou.
    savedChunkCount = Math.max(savedChunkCount, firstNewChunkIndex + newChunks.length);
  } catch {
    reportStorageError(
      'Le brouillon du cours en cours d’enregistrement ne peut plus être sauvegardé sur cet appareil (espace plein ?). L’enregistrement continue : gardez l’app ouverte jusqu’à la fin du cours.',
    );
  }
}

function clearTimers() {
  if (tickTimer) clearInterval(tickTimer);
  if (draftTimer) clearInterval(draftTimer);
  tickTimer = null;
  draftTimer = null;
}

/**
 * Lance l'enregistrement. Le micro est pris sans les filtres prévus pour la voix
 * (réduction de bruit, annulation d'écho, gain automatique) qui déforment le son du violon.
 * Lève une erreur si le micro est refusé.
 */
export async function startLessonRecording(): Promise<void> {
  if (state.isRecording) return;
  const media = await navigator.mediaDevices.getUserMedia({
    audio: {echoCancellation: false, noiseSuppression: false, autoGainControl: false},
  });
  const mimeType = pickMimeType();
  // 48 kbit/s : environ 21 Mo par heure, assez pour réentendre le violon correctement.
  const rec = new MediaRecorder(media, {
    ...(mimeType ? {mimeType} : {}),
    audioBitsPerSecond: 48000,
  });
  // L'ancien brouillon n'est effacé qu'une fois le nouvel enregistrement prêt à démarrer :
  // un micro refusé ne doit rien faire perdre.
  await clearLessonDraftFromIdb();
  discarding = false;
  stream = media;
  recorder = rec;
  chunks = [];
  savedChunkCount = 0;
  rec.ondataavailable = (e) => {
    if (e.data.size > 0) chunks.push(e.data);
  };
  rec.onstop = () => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    if (discarding) {
      chunks = [];
      recorder = null;
      clearTimers();
      allowScreenOff(WAKE_HOLDER);
      setState({isRecording: false, recordedBlob: null});
      return;
    }
    const blob = new Blob(chunks, {type: rec.mimeType || 'audio/webm'});
    recorder = null;
    clearTimers();
    allowScreenOff(WAKE_HOLDER);
    // Le brouillon reste sur l'appareil jusqu'à ce que le cours soit gardé.
    void flushDraft();
    setState({isRecording: false, recordedBlob: blob});
  };
  rec.start(2000);
  startedAtMs = Date.now();
  setState({
    isRecording: true,
    elapsedSec: 0,
    markers: [],
    recordedBlob: null,
    uploadedAudioName: null,
  });
  keepScreenOn(WAKE_HOLDER);
  // Le temps vient de l'horloge, pas du nombre de tics (ralentis quand l'app est en arrière-plan).
  tickTimer = setInterval(() => {
    setState({elapsedSec: Math.floor((Date.now() - startedAtMs) / 1000)});
  }, 1000);
  draftTimer = setInterval(() => void flushDraft(), 5000);
}

export function stopLessonRecording() {
  if (recorder && recorder.state !== 'inactive') recorder.stop();
  else {
    clearTimers();
    allowScreenOff(WAKE_HOLDER);
    setState({isRecording: false});
  }
}

/**
 * Arrête l'enregistrement sans rien garder, et attend la fin des écritures en cours :
 * à appeler avant d'effacer les données, sinon le brouillon peut être réécrit juste après.
 */
export async function discardLessonRecording(): Promise<void> {
  discarding = true;
  clearTimers();
  const rec = recorder;
  if (rec && rec.state !== 'inactive') {
    await new Promise<void>((resolve) => {
      rec.addEventListener('stop', () => resolve(), {once: true});
      rec.stop();
    });
  } else {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
    recorder = null;
    allowScreenOff(WAKE_HOLDER);
    setState({isRecording: false});
  }
  await pendingFlush.catch(() => undefined);
}

export function addLessonMarker(category: LessonMarker['category']) {
  setState({
    markers: [...state.markers, {id: `mk-${Date.now()}`, timeSec: state.elapsedSec, category}],
  });
}

/** Utilise un fichier audio importé (ou un brouillon récupéré) comme enregistrement du cours. */
export function setLessonAudio(
  blob: Blob,
  name: string,
  extra?: Partial<Pick<LessonComposerState, 'title' | 'teacherName' | 'elapsedSec' | 'markers'>>,
) {
  setState({recordedBlob: blob, uploadedAudioName: name, ...(extra ?? {})});
}

/** Remet le formulaire à zéro après avoir gardé le cours. */
export async function resetLessonComposer() {
  await clearLessonDraftFromIdb();
  setState({...initialState(), title: state.title || DEFAULT_TITLE, teacherName: state.teacherName});
}

/** Réservé aux tests. */
export function resetLessonComposerForTests() {
  clearTimers();
  recorder = null;
  stream = null;
  chunks = [];
  savedChunkCount = 0;
  discarding = false;
  pendingFlush = Promise.resolve();
  state = initialState();
}
