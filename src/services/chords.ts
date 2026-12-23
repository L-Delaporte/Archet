/**
 * Doubles cordes et accords. La note du haut est la note principale (`midi`) : une ancienne
 * version de l'app, sur un autre appareil, continue à lire la partition. Les autres notes sont
 * dans `chord`, de haut en bas.
 *
 * Le micro du Studio n'entend qu'une hauteur à la fois : ces notes sont affichées et jouées par
 * le modèle, mais jamais notées.
 */
import type {ChordNote, ScoreNote} from '../types';

/** Sol 3, corde à vide la plus grave, et la limite haute du manche. */
const LOWEST = 55;
const HIGHEST = 105;

export const isChord = (note: ScoreNote): boolean => !note.isRest && (note.chord?.length ?? 0) > 0;

/** Note que le micro peut juger : ni silence, ni double corde. */
export const isJudged = (note: ScoreNote): boolean => !note.isRest && note.midi > 0 && !isChord(note);

/** Toutes les notes à jouer ensemble, de haut en bas. */
export function voicesOf(note: ScoreNote): ChordNote[] {
  if (note.isRest || note.midi <= 0) return [];
  const {midi, accidental, finger} = note;
  return [{midi, ...(accidental ? {accidental} : {}), ...(finger ? {finger} : {})}, ...(note.chord ?? [])];
}

/** Donne ces notes à jouer ensemble : la plus haute devient la note principale, quatre au plus. */
export function withVoices(note: ScoreNote, voices: ChordNote[]): ScoreNote {
  const sorted = voices
    .filter((v, i) => v.midi >= LOWEST && v.midi <= HIGHEST && voices.findIndex((o) => o.midi === v.midi) === i)
    .sort((a, b) => b.midi - a.midi)
    .slice(0, 4);
  if (sorted.length === 0) return note;
  const {chord: _chord, accidental: _accidental, finger: _finger, ...rest} = note;
  const [{midi, accidental, finger}, ...others] = sorted;
  return {
    ...rest,
    midi,
    ...(accidental ? {accidental} : {}),
    ...(finger ? {finger} : {}),
    ...(others.length > 0 ? {chord: others} : {}),
  };
}

export const samePitches = (a: ScoreNote, b: ScoreNote): boolean => {
  const x = voicesOf(a);
  const y = voicesOf(b);
  return x.length > 0 && x.length === y.length && x.every((v, i) => v.midi === y[i].midi);
};

/** Rapport de fréquences de chaque intervalle quand il sonne pur, c'est-à-dire sans battement. */
const PURE_RATIOS = [1, 16 / 15, 9 / 8, 6 / 5, 5 / 4, 4 / 3, 45 / 32, 3 / 2, 8 / 5, 5 / 3, 9 / 5, 15 / 8];

export function pureRatio(semitones: number): number {
  const octaves = Math.floor(semitones / 12);
  return PURE_RATIOS[semitones - octaves * 12] * 2 ** octaves;
}

/**
 * Fréquences de notes jouées ensemble, accordées entre elles sans battement. Le tempérament égal
 * ne convient pas ici : sa tierce majeure est trop grande de 14 cents et bat nettement. La note
 * `anchor` (une corde à vide, ou la mélodie) garde la fréquence donnée.
 */
export function pureFrequencies(midis: number[], anchor: number, anchorFreq: number): number[] {
  const bass = Math.min(...midis);
  const bassFreq = anchorFreq / pureRatio(anchor - bass);
  return midis.map((m) => bassFreq * pureRatio(m - bass));
}

const OPEN_STRINGS = [55, 62, 69, 76];

/**
 * Note sur laquelle les autres s'accordent : une corde à vide, que le doigt ne peut pas corriger,
 * sinon celle du haut. Sans doigté écrit, un Sol 3, Ré 4, La 4 ou Mi 5 sous une autre note est
 * presque toujours joué à vide.
 */
export function anchorOf(note: ScoreNote): number {
  const open = voicesOf(note).filter((v) => v.finger === '0' || (!v.finger && OPEN_STRINGS.includes(v.midi)));
  return open.length > 0 ? open[open.length - 1].midi : note.midi;
}

/** Place des têtes d'un accord sur la portée, de haut en bas. */
export interface HeadPlace {
  /** Décalage de la tête : −1 à gauche de la hampe, 1 à droite, 0 à sa place. */
  shift: -1 | 0 | 1;
  /** Colonne de l'altération : 0 contre la tête, 1 un cran plus à gauche… */
  column: number;
}

/**
 * Deux notes voisines (seconde, ou Sol et Sol#) ne tiennent pas l'une sur l'autre : la plus haute se grave à
 * droite. Deux altérations trop proches se mettent sur deux colonnes. `steps` de haut en bas.
 */
export function placeHeads(steps: number[], stemUp: boolean, hasAccidental: boolean[] = []): HeadPlace[] {
  const places: HeadPlace[] = steps.map(() => ({shift: 0, column: 0}));
  const order = steps.map((_, i) => i);
  // Hampe vers le haut : on part de la note du bas, à gauche de la hampe ; vers le bas, l'inverse.
  if (stemUp) order.reverse();
  for (let k = 1; k < order.length; k++) {
    const [before, here] = [order[k - 1], order[k]];
    if (Math.abs(steps[before] - steps[here]) <= 1 && places[before].shift === 0) places[here].shift = stemUp ? 1 : -1;
  }
  const lastInColumn: number[] = [];
  steps.forEach((step, i) => {
    if (!hasAccidental[i]) return;
    let column = 0;
    while (lastInColumn[column] !== undefined && lastInColumn[column] - step < 6) column++;
    places[i].column = column;
    lastInColumn[column] = step;
  });
  return places;
}

/** La note `index` s'enchaîne dans le même coup d'archet que la précédente (liaison écrite). */
export function slurredFromPrevious(notes: ScoreNote[], index: number): boolean {
  let open = false;
  for (let i = 0; i < index; i++) {
    if (notes[i].slurEnd) open = false;
    if (notes[i].slurStart) open = true;
  }
  return open;
}

/** Son plus faible que ça (dB sous le mf calibré) : personne ne joue. */
const SILENT_DB = -26;

/**
 * Cette trame du micro fait-elle entendre une double corde ? On sait seulement que ça sonne et
 * que ce n'est pas la fin de la note simple d'avant, encore tenue.
 */
export function soundsLikeChord(frame: {midi: number | null; relativeDb: number}, previous: ScoreNote | null): boolean {
  if (frame.relativeDb < SILENT_DB) return false;
  return !(previous && isJudged(previous) && frame.midi === previous.midi);
}
