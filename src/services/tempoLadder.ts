/**
 * Tempo progressif (Sage 2022) : une phrase réussie sous le tempo cible propose un palier
 * un peu plus rapide, jusqu'au tempo cible, pour ne pas rester bloqué au tempo lent.
 */

/** Palier : environ 6 % plus vite, au moins 2 et au plus 8 battements par minute. */
export function nextTempoStep(currentBpm: number, targetBpm: number): number | null {
  if (currentBpm >= targetBpm) return null;
  const step = Math.max(2, Math.min(8, Math.round(currentBpm * 0.06)));
  // On garde des valeurs paires, plus faciles à retenir, sauf pour atteindre la cible.
  const next = Math.round((currentBpm + step) / 2) * 2;
  return Math.min(targetBpm, Math.max(currentBpm + 1, next));
}
