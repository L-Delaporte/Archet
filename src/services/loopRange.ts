/**
 * Boucle de travail sur un fragment : une mesure, puis la mesure et sa voisine (« enchaîner »),
 * avant de revenir à toute la phrase.
 *
 * Pourquoi l'étape intermédiaire : une mesure réussie seule casse souvent au passage vers la
 * suivante. Rejouer la mesure avec sa voisine travaille ce passage avant la phrase entière.
 *
 * Les numéros de mesure ne se suivent pas forcément (levée en mesure 0, partition importée) :
 * on avance toujours dans la liste réelle des mesures, jamais par « m + 1 ».
 */
import type {ScoreNote} from '../types';

export interface LoopRange {
  start: number;
  /** Dernière mesure comprise (égale à start pour une seule mesure). */
  end: number;
}

/** Au-delà, on revient plutôt à toute la phrase. */
export const MAX_BRIDGE_MEASURES = 4;

export function measureList(notes: Pick<ScoreNote, 'measure'>[]): number[] {
  return Array.from(new Set(notes.map((n) => n.measure))).sort((a, b) => a - b);
}

/**
 * Plage valide dans cette partition, ou null (toute la phrase). Une mesure absente
 * (consigne de cours mal lue, partition modifiée) ne doit pas faire croire à une boucle.
 */
export function normalizeLoopRange(
  measures: number[],
  start: number | null | undefined,
  end?: number | null,
): LoopRange | null {
  if (start === null || start === undefined || !measures.includes(start)) return null;
  const last = end !== null && end !== undefined && measures.includes(end) && end >= start ? end : start;
  if (measures[0] === start && measures[measures.length - 1] === last) {
    // La plage couvre tout (ou le morceau n'a qu'une mesure) : c'est la phrase entière.
    return null;
  }
  return {start, end: last};
}

/** Mesure à faire répéter dans ce morceau, ou null si elle n'y existe pas (ou qu'elle est tout le morceau). */
export function loopStartIn(notes: Pick<ScoreNote, 'measure'>[], measure: number | null | undefined): number | null {
  return normalizeLoopRange(measureList(notes), measure)?.start ?? null;
}

export function notesInRange<T extends Pick<ScoreNote, 'measure'>>(notes: T[], range: LoopRange | null): T[] {
  if (!range) return notes;
  const subset = notes.filter((n) => n.measure >= range.start && n.measure <= range.end);
  return subset.length > 0 ? subset : notes;
}

export function rangeMeasureCount(measures: number[], range: LoopRange): number {
  return measures.filter((m) => m >= range.start && m <= range.end).length;
}

/**
 * Étape suivante : la plage plus la mesure qui suit (ou celle d'avant, en fin de morceau).
 * null s'il n'y a rien à ajouter ou si la plage est déjà assez longue.
 */
export function bridgeRange(measures: number[], range: LoopRange): LoopRange | null {
  if (rangeMeasureCount(measures, range) >= MAX_BRIDGE_MEASURES) return null;
  const endIdx = measures.indexOf(range.end);
  const startIdx = measures.indexOf(range.start);
  if (endIdx < 0 || startIdx < 0) return null;
  const next =
    endIdx + 1 < measures.length
      ? {start: range.start, end: measures[endIdx + 1]}
      : startIdx > 0
        ? {start: measures[startIdx - 1], end: range.end}
        : null;
  // Si la plage élargie couvre tout le morceau, autant proposer la phrase entière.
  return next ? normalizeLoopRange(measures, next.start, next.end) : null;
}

export function rangeLabel(range: LoopRange): string {
  return range.start === range.end ? `Mesure ${range.start}` : `Mesures ${range.start} à ${range.end}`;
}

export function rangeShortLabel(range: LoopRange): string {
  return range.start === range.end ? `M.${range.start}` : `M.${range.start}–${range.end}`;
}

/** « la mesure 3 » / « les mesures 3 à 4 », pour « Jouer … au micro ». */
export function rangeObjectLabel(range: LoopRange): string {
  return range.start === range.end ? `la mesure ${range.start}` : `les mesures ${range.start} à ${range.end}`;
}
