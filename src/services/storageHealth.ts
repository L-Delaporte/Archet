/**
 * Signale à l'interface qu'une écriture sur l'appareil a échoué (espace plein, navigation
 * privée stricte…). Sans ce signal, la donnée resterait affichée puis disparaîtrait au
 * rechargement, sans que l'élève le sache.
 */
import {useSyncExternalStore} from 'react';

let currentError: string | null = null;
const listeners = new Set<() => void>();

function emit() {
  listeners.forEach((l) => l());
}

export const STORAGE_FULL_MESSAGE =
  'L’Archet n’arrive plus à enregistrer sur cet appareil (espace de stockage plein ?). Vos dernières modifications risquent d’être perdues : libérez de la place, puis enregistrez une copie depuis les Réglages.';

export function reportStorageError(message: string = STORAGE_FULL_MESSAGE) {
  if (currentError === message) return;
  currentError = message;
  emit();
}

export function clearStorageError() {
  if (currentError === null) return;
  currentError = null;
  emit();
}

export function getStorageError(): string | null {
  return currentError;
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

export function useStorageError(): string | null {
  return useSyncExternalStore(subscribe, getStorageError, () => null);
}
