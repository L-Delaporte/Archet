/**
 * Orthographe des notes sur la portée : position, et altération à graver (♯, ♭ ou ♮)
 * selon l'armure et les altérations déjà écrites dans la mesure.
 */
import type {ScoreNote} from '../types';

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

/** Écrit la note avec des dièses dans une tonalité à dièses, avec des bémols sinon. */
export function spellNote(midi: number, sharpsOrFlats: number): SpelledNote {
  const pc = ((midi % 12) + 12) % 12;
  const octave = Math.floor(midi / 12) - 1;
  const useFlats = sharpsOrFlats < 0;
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

/**
 * Altérations à graver devant chaque note : seulement quand la note diffère de ce que
 * l'armure (ou une altération plus tôt dans la même mesure, à la même hauteur) laisse
 * entendre. C'est là qu'apparaissent les bécarres : Fa♮ en Sol majeur, ou Fa♮ après un Fa♯.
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
    if (note.isRest || note.midi <= 0) continue;
    const {step, letter, alter} = spellNote(note.midi, sharpsOrFlats);
    const expected = inMeasure.get(step) ?? key[letter];
    if (alter !== expected) {
      result.set(note.id, alter === 1 ? '#' : alter === -1 ? 'b' : 'n');
      inMeasure.set(step, alter);
    }
  }
  return result;
}

export const ACCIDENTAL_GLYPH: Record<Accidental, string> = {'#': '♯', b: '♭', n: '♮'};

/** Temps (en noires) d'une mesure : 3/4 → 3, 6/8 → 3, 2/2 → 4. C'est l'unité du tempo de l'app. */
export function quarterBeatsPerMeasure([count, unit]: [number, number]): number {
  return Math.max(1, Math.round((count * 4) / unit));
}
