/**
 * Clé API Gemini personnelle de l’utilisateur.
 *
 * Stockée uniquement dans le localStorage de cet appareil, sous sa propre clé : elle ne
 * fait pas partie des réglages (AppSettings), donc elle n’est ni exportée dans la
 * sauvegarde .json ni synchronisée dans le cloud.
 */
import {useSyncExternalStore} from 'react';

export const GEMINI_KEY_STORAGE_KEY = 'larchet_v1_gemini_api_key';

/** Page de Google AI Studio où l’utilisateur crée sa clé. */
export const GEMINI_KEY_CREATE_URL = 'https://aistudio.google.com/apikey';

const listeners = new Set<() => void>();

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

export function getGeminiApiKey(): string {
  try {
    return storage()?.getItem(GEMINI_KEY_STORAGE_KEY)?.trim() ?? '';
  } catch {
    return '';
  }
}

export function hasGeminiApiKey(): boolean {
  return getGeminiApiKey().length > 0;
}

/** Enregistre la clé (une chaîne vide l’efface) et prévient les composants abonnés. */
export function setGeminiApiKey(value: string) {
  const key = value.trim();
  const s = storage();
  try {
    if (key) s?.setItem(GEMINI_KEY_STORAGE_KEY, key);
    else s?.removeItem(GEMINI_KEY_STORAGE_KEY);
  } catch {
    // Stockage indisponible (navigation privée stricte) : on ignore
  }
  listeners.forEach((l) => l());
}

export function clearGeminiApiKey() {
  setGeminiApiKey('');
}

/** Masque la clé pour l’affichage : « AIza…3xQ9 ». */
export function maskGeminiApiKey(key: string): string {
  const k = key.trim();
  if (k.length <= 8) return '•'.repeat(k.length);
  return `${k.slice(0, 4)}…${k.slice(-4)}`;
}

/** Vérification de forme uniquement (les clés Google commencent par « AIza »). */
export function looksLikeGeminiApiKey(value: string): boolean {
  return /^AIza[0-9A-Za-z_-]{30,}$/.test(value.trim());
}

export function subscribeGeminiApiKey(listener: () => void): () => void {
  listeners.add(listener);
  const onStorage = (e: StorageEvent) => {
    if (e.key === GEMINI_KEY_STORAGE_KEY || e.key === GEMINI_ENABLED_STORAGE_KEY) listener();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

/** Clé courante, mise à jour en direct quand elle change dans les réglages. */
export function useGeminiApiKey(): string {
  return useSyncExternalStore(subscribeGeminiApiKey, getGeminiApiKey, () => '');
}

/**
 * Interrupteur « Aide de l’IA » : permet de désactiver l’IA sans effacer la clé.
 * Propre à l’appareil, comme la clé. Activé par défaut (sans clé, l’IA reste inactive).
 */
export const GEMINI_ENABLED_STORAGE_KEY = 'larchet_v1_gemini_enabled';

export function isGeminiEnabled(): boolean {
  try {
    return storage()?.getItem(GEMINI_ENABLED_STORAGE_KEY) !== 'false';
  } catch {
    return true;
  }
}

export function setGeminiEnabled(enabled: boolean) {
  try {
    storage()?.setItem(GEMINI_ENABLED_STORAGE_KEY, enabled ? 'true' : 'false');
  } catch {
    // Stockage indisponible : on ignore
  }
  listeners.forEach((l) => l());
}

/** Clé à utiliser pour les appels : vide si aucune clé ou si l’IA est désactivée. */
export function getActiveGeminiApiKey(): string {
  return isGeminiEnabled() ? getGeminiApiKey() : '';
}

export function useGeminiEnabled(): boolean {
  return useSyncExternalStore(subscribeGeminiApiKey, isGeminiEnabled, () => true);
}

/** Clé active (voir getActiveGeminiApiKey), mise à jour en direct. */
export function useActiveGeminiApiKey(): string {
  return useSyncExternalStore(subscribeGeminiApiKey, getActiveGeminiApiKey, () => '');
}
