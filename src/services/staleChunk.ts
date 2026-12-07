/**
 * Après une mise à jour du site, une page restée ouverte (ou servie par l'ancien service
 * worker) peut réclamer un fichier de l'ancienne version, effacé du serveur : le navigateur
 * répond « Failed to fetch dynamically imported module ». Recharger la page charge la
 * nouvelle version, qui a ses propres fichiers.
 */
import {flushLocalDb} from './localDb';

const RELOAD_KEY = 'larchet_v1_stale_reload_at';

export function isStaleChunkError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  return /Failed to fetch dynamically imported module|Importing a module script failed|error loading dynamically imported module|Unable to preload/i.test(
    msg,
  );
}

/**
 * Recharge la page une fois. Renvoie false si un rechargement a déjà eu lieu il y a moins
 * de 30 s (le fichier manque vraiment : on évite de boucler).
 */
export function reloadForNewVersion(): boolean {
  try {
    const last = Number(sessionStorage.getItem(RELOAD_KEY) ?? 0);
    if (Date.now() - last < 30_000) return false;
    sessionStorage.setItem(RELOAD_KEY, String(Date.now()));
  } catch {
    // sessionStorage indisponible (navigation privée stricte) : on recharge quand même.
  }
  // Les dernières écritures sont mises sur disque avant le rechargement.
  void flushLocalDb().finally(() => window.location.reload());
  return true;
}
