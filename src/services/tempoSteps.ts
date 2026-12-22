import {tempoToValidate} from './techniqueProgress';
import type {ScorePiece} from '../types';

/**
 * Palier de tempo suivant après une prise réussie trop lente : environ 10 % de plus à la fois,
 * jusqu'au tempo qui valide. Null quand ce tempo est déjà atteint.
 */
export function nextTempoStep(piece: ScorePiece, playedBpm: number): number | null {
  const goal = tempoToValidate(piece);
  if (playedBpm >= goal) return null;
  return Math.min(goal, Math.max(playedBpm + 4, Math.round(playedBpm * 1.1)));
}
