/**
 * Garde l'écran allumé (Screen Wake Lock) tant qu'au moins une partie de l'app le demande :
 * studio, accordeur, enregistrement d'un cours. Le navigateur relâche ce verrou quand l'app
 * passe en arrière-plan : on le redemande dès qu'elle revient au premier plan.
 */

interface WakeLockSentinelLike {
  release: () => Promise<void>;
  addEventListener?: (type: 'release', cb: () => void) => void;
}

type WakeLockNavigator = Navigator & {
  wakeLock?: {request: (type: 'screen') => Promise<WakeLockSentinelLike>};
};

const holders = new Set<string>();
const listeners = new Set<() => void>();
let sentinel: WakeLockSentinelLike | null = null;
let requesting = false;
let visibilityHooked = false;

function notify() {
  listeners.forEach((l) => l());
}

export function isWakeLockSupported(): boolean {
  return typeof navigator !== 'undefined' && !!(navigator as WakeLockNavigator).wakeLock;
}

export function isScreenKeptOn(): boolean {
  return sentinel !== null;
}

export function subscribeWakeLock(cb: () => void): () => void {
  listeners.add(cb);
  return () => listeners.delete(cb);
}

async function acquire() {
  if (sentinel || requesting || holders.size === 0 || !isWakeLockSupported()) return;
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  requesting = true;
  try {
    const s = await (navigator as WakeLockNavigator).wakeLock!.request('screen');
    if (holders.size === 0) {
      await s.release().catch(() => {});
    } else {
      sentinel = s;
      s.addEventListener?.('release', () => {
        if (sentinel === s) sentinel = null;
        notify();
      });
    }
  } catch {
    sentinel = null;
  } finally {
    requesting = false;
    notify();
  }
}

async function releaseIfUnused() {
  if (holders.size > 0 || !sentinel) return;
  const s = sentinel;
  sentinel = null;
  await s.release().catch(() => {});
  notify();
}

function hookVisibility() {
  if (visibilityHooked || typeof document === 'undefined') return;
  visibilityHooked = true;
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void acquire();
  });
}

/** Demande que l'écran reste allumé pour `holder` (ex. « studio »). */
export function keepScreenOn(holder: string) {
  hookVisibility();
  holders.add(holder);
  void acquire();
}

/** Retire la demande de `holder` ; l'écran peut s'éteindre si plus personne ne la fait. */
export function allowScreenOff(holder: string) {
  holders.delete(holder);
  void releaseIfUnused();
}
