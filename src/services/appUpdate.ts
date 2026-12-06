/**
 * Mise à jour de l'app sans couper l'élève.
 *
 * Quand une nouvelle version est publiée, le service worker la télécharge puis attend. On ne
 * l'installe (ce qui recharge la page) que lorsque rien d'important n'est en cours : pas de
 * cours en train d'être enregistré, pas de phrase en train d'être jouée ou analysée.
 */

const busyHolders = new Set<string>();
let pendingApply: (() => void) | null = null;
let pollTimer: ReturnType<typeof setInterval> | null = null;

/** Signale qu'une activité ne doit pas être interrompue (`busy` vrai) ou qu'elle est finie. */
export function setAppBusy(holder: string, busy: boolean) {
  if (busy) busyHolders.add(holder);
  else busyHolders.delete(holder);
  if (!busy) tryApplyUpdate();
}

export function isAppBusy(): boolean {
  return busyHolders.size > 0;
}

function tryApplyUpdate() {
  if (!pendingApply || isAppBusy()) return;
  const apply = pendingApply;
  pendingApply = null;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
  apply();
}

/** Appelé quand une nouvelle version attend : l'installe dès que l'app est libre. */
export function whenIdleApplyUpdate(apply: () => void) {
  pendingApply = apply;
  tryApplyUpdate();
  if ((pendingApply as (() => void) | null) !== null && !pollTimer) {
    pollTimer = setInterval(tryApplyUpdate, 5000);
  }
}

/** Réservé aux tests. */
export function resetAppUpdateForTests() {
  busyHolders.clear();
  pendingApply = null;
  if (pollTimer) clearInterval(pollTimer);
  pollTimer = null;
}
