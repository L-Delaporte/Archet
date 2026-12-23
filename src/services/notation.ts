/**
 * Orthographe des notes sur la portée : position, et altération à graver (♯, ♭ ou ♮)
 * selon l'armure et les altérations déjà écrites dans la mesure.
 */
import type {ChordNote, ScoreNote} from '../types';
import {voicesOf, withVoices} from './chords';

export type Accidental = '#' | 'b' | 'n';

const PC_TO_DIATONIC_SHARP = [0, 0, 1, 1, 2, 3, 3, 4, 4, 5, 5, 6];
const PC_TO_DIATONIC_FLAT = [0, 1, 1, 2, 2, 3, 4, 4, 5, 5, 6, 6];
const PC_IS_BLACK = [false, true, false, true, false, false, true, false, true, false, true, false];

/** Lettres (0 = Do … 6 = Si) dans l'ordre d'apparition des dièses et des bémols de l'armure. */
const SHARP_ORDER = [3, 0, 4, 1, 5, 2, 6]; // Fa Do Sol Ré La Mi Si
const FLAT_ORDER = [6, 2, 5, 1, 4, 0, 3]; // Si Mi La Ré Sol Do Fa

export interface SpelledNote {
  /** Position sur la portée en clé de sol (0 = ligne du bas, Mi 4). */
  step: number;
  /** Lettre de la note, 0 = Do … 6 = Si. */
  letter: number;
  /** Altération de la note : +1 dièse, -1 bémol, 0 naturelle. */
  alter: number;
}

/** Touche noire → rang de la note diésée dans le cycle des quintes (Fa# = 6 … La# = 10). */
const SHARP_FIFTHS: Record<number, number> = {6: 6, 1: 7, 8: 8, 3: 9, 10: 10};

/**
 * Faut-il écrire cette note avec un bémol ? L'orthographe donnée par la partition passe d'abord.
 * Sinon : dièses dans les tonalités à dièses, et dans les tonalités à bémols, des bémols sauf pour
 * les notes proches du ton, comme la sensible (Fa# en Sol mineur, Do# en Ré mineur).
 */
export function writtenWithFlat(
  note: {midi: number; accidental?: 'sharp' | 'flat'},
  sharpsOrFlats: number,
): boolean {
  if (note.accidental) return note.accidental === 'flat';
  if (sharpsOrFlats >= 0) return false;
  const pc = ((note.midi % 12) + 12) % 12;
  return (SHARP_FIFTHS[pc] ?? 0) > sharpsOrFlats + 9;
}

/** Position et altération d'une note sur la portée. */
export function spellNote(
  midi: number,
  sharpsOrFlats: number,
  accidental?: 'sharp' | 'flat',
): SpelledNote {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const useFlats = writtenWithFlat({midi, accidental}, sharpsOrFlats);
  const letter = useFlats ? PC_TO_DIATONIC_FLAT[pc] : PC_TO_DIATONIC_SHARP[pc];
  const alter = PC_IS_BLACK[pc] ? (useFlats ? -1 : 1) : 0;
  return {step: (octave - 4) * 7 + (letter - 2), letter, alter};
}

/** Altération donnée par l'armure à chaque lettre. */
export function keyAlterations(sharpsOrFlats: number): number[] {
  const alters = [0, 0, 0, 0, 0, 0, 0];
  const n = Math.min(7, Math.abs(Math.round(sharpsOrFlats)));
  const order = sharpsOrFlats > 0 ? SHARP_ORDER : FLAT_ORDER;
  for (let i = 0; i < n; i++) alters[order[i]] = sharpsOrFlats > 0 ? 1 : -1;
  return alters;
}

/** Repère d'une tête de note : celui de la note, ou `note/1`, `note/2`… pour les autres d'un accord. */
export const headKey = (noteId: string, voice: number): string => (voice === 0 ? noteId : `${noteId}/${voice}`);

/**
 * Altérations à graver devant chaque note : seulement quand la note diffère de ce que
 * l'armure (ou une altération plus tôt dans la même mesure, à la même hauteur) laisse
 * entendre. C'est là qu'apparaissent les bécarres : Fa♮ en Sol majeur, ou Fa♮ après un Fa♯.
 * Les autres notes d'une double corde ont la clé de `headKey`.
 */
export function accidentalsForNotes(notes: ScoreNote[], sharpsOrFlats: number): Map<string, Accidental> {
  const key = keyAlterations(sharpsOrFlats);
  const result = new Map<string, Accidental>();
  let currentMeasure: number | null = null;
  // Altération en vigueur dans la mesure, par position sur la portée.
  let inMeasure = new Map<number, number>();

  for (const note of notes) {
    if (note.measure !== currentMeasure) {
      currentMeasure = note.measure;
      inMeasure = new Map();
    }
    voicesOf(note).forEach((voice, i) => {
      const {step, letter, alter} = spellNote(voice.midi, sharpsOrFlats, voice.accidental);
      const expected = inMeasure.get(step) ?? key[letter];
      if (alter !== expected) {
        result.set(headKey(note.id, i), alter === 1 ? '#' : alter === -1 ? 'b' : 'n');
        inMeasure.set(step, alter);
      }
    });
  }
  return result;
}

export const ACCIDENTAL_GLYPH: Record<Accidental, string> = {'#': '♯', b: '♭', n: '♮'};

/** Temps (en noires) d'une mesure : 3/4 → 3, 6/8 → 3, 2/2 → 4. C'est l'unité du tempo de l'app. */
export function quarterBeatsPerMeasure([count, unit]: [number, number]): number {
  return Math.max(1, Math.round((count * 4) / unit));
}

/**
 * Battue du métronome : durée d'un battement (en noires) et nombre de battements par mesure.
 * À 6/8, 9/8 et 12/8 on bat la noire pointée ; à 3/8, la croche ; sinon la noire.
 */
export function metronomePulse([count, unit]: [number, number]): {length: number; count: number} {
  if (unit === 8 && count > 3 && count % 3 === 0) return {length: 1.5, count: count / 3};
  if (unit === 8 && !Number.isInteger(count / 2)) return {length: 0.5, count};
  return {length: 1, count: quarterBeatsPerMeasure([count, unit])};
}

/** Battements qui tombent pendant une note, même longue ou syncopée (décalage en noires). */
export function clicksDuring(
  note: {beatInMeasure: number; durationBeats: number},
  timeSignature: [number, number],
): Array<{offsetBeats: number; strong: boolean}> {
  const {length} = metronomePulse(timeSignature);
  const from = note.beatInMeasure - 1;
  const clicks: Array<{offsetBeats: number; strong: boolean}> = [];
  for (let k = Math.ceil(from / length - 1e-3); k * length < from + note.durationBeats - 1e-3; k++) {
    clicks.push({offsetBeats: Math.max(0, k * length - from), strong: k === 0});
  }
  return clicks;
}

// Tonalités de 7 bémols à 7 dièses, majeures puis mineures relatives.
const MAJOR = ['Dob', 'Solb', 'Réb', 'Lab', 'Mib', 'Sib', 'Fa', 'Do', 'Sol', 'Ré', 'La', 'Mi', 'Si', 'Fa#', 'Do#'];
const MINOR = ['Lab', 'Mib', 'Sib', 'Fa', 'Do', 'Sol', 'Ré', 'La', 'Mi', 'Si', 'Fa#', 'Do#', 'Sol#', 'Ré#', 'La#'];

/** Nom de la tonalité d'après l'armure : 2 dièses → « Ré majeur » ou « Si mineur ». */
export function keyName(sharpsOrFlats: number, minor = false): string {
  const i = Math.max(-7, Math.min(7, Math.round(sharpsOrFlats))) + 7;
  return minor ? `${MINOR[i]} mineur` : `${MAJOR[i]} majeur`;
}

/**
 * Corrige l'armure d'une partition lue : les notes qui suivaient l'ancienne armure suivent la
 * nouvelle, celles qui ont leur propre altération ne bougent pas.
 */
export function rekeyNotes(notes: ScoreNote[], from: number, to: number): ScoreNote[] {
  const before = keyAlterations(from);
  const after = keyAlterations(to);
  const rekey = <T extends ChordNote>(n: T): T => {
    const {letter, alter} = spellNote(n.midi, from, n.accidental);
    if (alter !== before[letter] || before[letter] === after[letter]) return n;
    const next = after[letter];
    return {...n, midi: n.midi - alter + next, accidental: next > 0 ? 'sharp' : next < 0 ? 'flat' : undefined};
  };
  return notes.map((n) => {
    if (n.isRest || n.midi <= 0) return n;
    return n.chord ? withVoices(n, voicesOf(n).map(rekey)) : rekey(n);
  });
}
