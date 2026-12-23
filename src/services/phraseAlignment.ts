/**
 * Alignement temporel d'une prise jouée au métronome (audit A1).
 *
 * Pendant la prise, on garde toutes les trames du micro avec leur heure. Après la prise,
 * on cherche UN décalage global entre la partition et le son : retard du micro et de
 * l'analyse (fenêtre de 43 ms, tampons du navigateur) plus le temps de réaction de l'élève.
 * Les trames sont ensuite attribuées aux notes avec ce décalage.
 *
 * Choix volontaires :
 * - un seul décalage pour toute la phrase, jamais de déformation note par note : sinon une
 *   mauvaise note pourrait être « recalée » sur la bonne ;
 * - le décalage est estimé sur l'accord des hauteurs, pas sur les attaques : les clics du
 *   métronome passent dans le micro et fixeraient une estimation par attaques à zéro ;
 * - il reste plus court que la note la plus brève : un élève en retard d'une note entière
 *   dans une gamme ne doit pas être « aligné » jusqu'à la note juste ;
 * - sans preuve suffisante (peu de trames, notes répétées, prise fausse), on garde le
 *   décalage déjà appris sur cet appareil.
 *
 * Module pur, sans React : testé dans phraseAlignment.test.ts.
 */
import type {ScoreNote} from '../types';
import type {LiveAudioFrame} from './audioEngine';
import {isJudged} from './chords';

export interface NoteWindow {
  noteId: string;
  midi: number;
  /** Silence, ou double corde : le micro n'y reconnaît pas une hauteur, elle ne prouve rien. */
  isRest: boolean;
  startMs: number;
  endMs: number;
}

/** Fenêtres prévues par la partition, à partir du début de la phrase et des durées cumulées. */
export function noteWindows(notes: ScoreNote[], beatMs: number, phraseStartMs: number): NoteWindow[] {
  let t = phraseStartMs;
  return notes.map((n) => {
    const startMs = t;
    t += n.durationBeats * beatMs;
    return {noteId: n.id, midi: n.midi, isRest: !isJudged(n), startMs, endMs: t};
  });
}

/** Décalage le plus court envisagé (un élève peut aussi partir un peu en avance). */
export const MIN_SHIFT_MS = -60;
/** Décalage le plus long envisagé, quelle que soit la phrase. */
export const MAX_SHIFT_MS = 350;
const STEP_MS = 10;
/** Écart toléré, en demi-tons, pour dire qu'une trame « joue » la note attendue. */
const MATCH_SEMITONES = 0.5;
/** Trames concordantes minimales pour croire à un décalage mesuré. */
const MIN_MATCHING_FRAMES = 12;
/** Gain minimal (en part des trames chantées) sur le décalage connu pour en changer. */
const MIN_GAIN_RATIO = 0.05;

function frameMidiFloat(frame: LiveAudioFrame): number | null {
  if (frame.midi === null || !frame.frequency) return null;
  return frame.midi + frame.cents / 100;
}

/** Plage de recherche bornée par la note jouée la plus brève. */
export function shiftBounds(windows: NoteWindow[]): {min: number; max: number} {
  const shortest = windows
    .filter((w) => !w.isRest)
    .reduce((m, w) => Math.min(m, w.endMs - w.startMs), Infinity);
  if (!Number.isFinite(shortest)) return {min: 0, max: 0};
  const max = Math.max(0, Math.min(MAX_SHIFT_MS, Math.floor((shortest * 0.75) / STEP_MS) * STEP_MS));
  const min = Math.max(MIN_SHIFT_MS, -Math.floor((shortest * 0.4) / STEP_MS) * STEP_MS);
  return {min, max};
}

function windowAt(windows: NoteWindow[], t: number, shiftMs: number): NoteWindow | null {
  // Les fenêtres sont triées et contiguës : recherche dichotomique.
  let lo = 0;
  let hi = windows.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const w = windows[mid];
    if (t < w.startMs + shiftMs) hi = mid - 1;
    else if (t >= w.endMs + shiftMs) lo = mid + 1;
    else return w;
  }
  return null;
}

/** Nombre de trames dont la hauteur correspond à la note attendue avec ce décalage. */
export function matchingFrames(frames: LiveAudioFrame[], windows: NoteWindow[], shiftMs: number): number {
  let count = 0;
  for (const f of frames) {
    const m = frameMidiFloat(f);
    if (m === null) continue;
    const w = windowAt(windows, f.timestampMs, shiftMs);
    if (!w || w.isRest) continue;
    if (Math.abs(m - w.midi) <= MATCH_SEMITONES) count++;
  }
  return count;
}

export interface OffsetEstimate {
  shiftMs: number;
  /** true si le décalage vient de cette prise ; false si on a gardé le décalage connu. */
  measured: boolean;
  matchingFrames: number;
}

/**
 * Cherche le décalage qui fait le mieux concorder les hauteurs jouées et la partition.
 * `priorMs` est le décalage déjà appris sur cet appareil (0 au départ).
 */
export function estimateTakeOffset(
  frames: LiveAudioFrame[],
  windows: NoteWindow[],
  priorMs = 0,
): OffsetEstimate {
  const {min, max} = shiftBounds(windows);
  const prior = Math.min(max, Math.max(min, Math.round(priorMs / STEP_MS) * STEP_MS));
  const priorScore = matchingFrames(frames, windows, prior);
  const voiced = frames.filter((f) => frameMidiFloat(f) !== null).length;

  let best = prior;
  let bestScore = priorScore;
  for (let s = min; s <= max; s += STEP_MS) {
    const score = matchingFrames(frames, windows, s);
    // À score égal, on garde le décalage le plus proche de celui déjà connu.
    if (score > bestScore || (score === bestScore && Math.abs(s - prior) < Math.abs(best - prior))) {
      best = s;
      bestScore = score;
    }
  }

  const gain = bestScore - priorScore;
  const enoughEvidence =
    bestScore >= MIN_MATCHING_FRAMES && (best === prior || gain >= Math.max(2, voiced * MIN_GAIN_RATIO));
  if (!enoughEvidence) return {shiftMs: prior, measured: false, matchingFrames: priorScore};
  return {shiftMs: best, measured: true, matchingFrames: bestScore};
}

/** Attribue chaque trame à la note jouée à cet instant, une fois le décalage appliqué. */
export function assignFramesToNotes(
  frames: LiveAudioFrame[],
  windows: NoteWindow[],
  shiftMs: number,
): Map<string, LiveAudioFrame[]> {
  const map = new Map<string, LiveAudioFrame[]>();
  windows.forEach((w) => map.set(w.noteId, []));
  for (const f of frames) {
    const w = windowAt(windows, f.timestampMs, shiftMs);
    if (w && !w.isRest) map.get(w.noteId)!.push(f);
  }
  return map;
}

/**
 * Décalage appris sur cet appareil : moyenne glissante des décalages mesurés, pour que
 * les phrases sans preuve claire (notes répétées, prise courte) en profitent aussi.
 */
export function updateLearnedOffset(previousMs: number | undefined, measuredMs: number): number {
  if (previousMs === undefined || !Number.isFinite(previousMs)) return measuredMs;
  return Math.round(previousMs * 0.7 + measuredMs * 0.3);
}
