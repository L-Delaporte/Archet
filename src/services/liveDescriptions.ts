/**
 * Ce que le studio et la tablette affichent en direct, en mots simples et avec les mêmes
 * références que le bilan (audit A16 et U17) : l'écart est mesuré par rapport à la note
 * attendue par la partition, dans le mode d'intonation choisi, avec la même tolérance.
 */
import type {IntonationMode, ScoreNote} from '../types';
import {computeTargetCentsError, type LiveAudioFrame} from './audioEngine';
import {isChord} from './chords';
import {FORTE_MIN_DB, MAUVAISE_NOTE_CENTS, PIANO_MAX_DB} from './phraseMetrics';

/** Écart de justesse en mots, avec les seuils du bilan (juste, à ajuster, faux). */
export function describeLiveCents(cents: number, tolerance: number): string {
  const abs = Math.abs(cents);
  if (abs <= tolerance) return 'Juste';
  const dir = cents > 0 ? 'haut' : 'bas';
  return abs > tolerance * 1.7 ? `Trop ${dir}` : `Un peu ${dir}`;
}

/** Volume comparé au niveau sonore réglé (mf), mêmes seuils que le bilan. */
export function describeLiveVolume(relativeDb: number): string {
  if (relativeDb <= PIANO_MAX_DB) return 'Doux (p)';
  if (relativeDb >= FORTE_MIN_DB) return 'Fort (f)';
  return 'Moyen (mf)';
}

export interface LivePitch {
  /** Écart en cents (par rapport à la note attendue s'il y en a une). */
  cents: number;
  /** Une autre note que celle attendue est jouée. */
  otherNote: boolean;
}

type PitchCtx = {referenceA4Hz: number; intonationMode: IntonationMode; sharpsOrFlats: number; minor?: boolean};

function errorAgainst(frame: LiveAudioFrame, note: ScoreNote, ctx: PitchCtx): number | null {
  if (!frame.frequency || note.isRest || note.midi <= 0) return null;
  return computeTargetCentsError({
    measuredFreq: frame.frequency,
    expectedMidi: note.midi,
    referenceA4Hz: ctx.referenceA4Hz,
    intonationMode: ctx.intonationMode,
    sharpsOrFlats: ctx.sharpsOrFlats,
    minor: ctx.minor,
  });
}

/**
 * `previous` : la note d'avant. Au métronome, le curseur avance avec l'horloge, et le son
 * arrive un peu après (retard du micro) : la note précédente encore jouée n'est pas une
 * « autre note ».
 *
 * Rien à dire (null) pendant une double corde, ni juste après si l'on ne reconnaît pas la note :
 * le micro n'entend qu'une hauteur, qui peut n'être aucune des deux.
 */
export function livePitchForNote(
  frame: LiveAudioFrame,
  expected: ScoreNote | null | undefined,
  ctx: PitchCtx,
  previous?: ScoreNote | null,
): LivePitch | null {
  if (!frame.frequency || (expected && isChord(expected))) return null;
  if (!expected || expected.isRest || expected.midi <= 0) return {cents: frame.cents, otherNote: false};
  const err = errorAgainst(frame, expected, ctx)!;
  if (Math.abs(err) <= MAUVAISE_NOTE_CENTS) return {cents: Math.round(err), otherNote: false};
  if (previous && isChord(previous)) return null;
  const prevErr = previous ? errorAgainst(frame, previous, ctx) : null;
  if (prevErr !== null && Math.abs(prevErr) <= MAUVAISE_NOTE_CENTS) return {cents: Math.round(prevErr), otherNote: false};
  return {cents: frame.cents, otherNote: true};
}
