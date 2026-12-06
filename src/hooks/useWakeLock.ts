import {useEffect, useSyncExternalStore} from 'react';
import {allowScreenOff, isScreenKeptOn, keepScreenOn, subscribeWakeLock} from '../services/wakeLock';

/** Garde l'écran allumé tant que `active` est vrai et que le composant est affiché. */
export function useWakeLock(holder: string, active: boolean): boolean {
  useEffect(() => {
    if (!active) return;
    keepScreenOn(holder);
    return () => allowScreenOff(holder);
  }, [holder, active]);
  return useSyncExternalStore(subscribeWakeLock, isScreenKeptOn, () => false);
}
