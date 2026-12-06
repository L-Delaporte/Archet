import {lazy, type ComponentType} from 'react';
import {isStaleChunkError, reloadForNewVersion} from './staleChunk';

/**
 * React.lazy qui recharge la page une fois si le fichier demandé appartient à une ancienne
 * version du site (effacé après une mise à jour).
 */
export function lazyWithReload<T extends ComponentType<any>>(
  factory: () => Promise<{default: T}>,
) {
  return lazy(() =>
    factory().catch((err) => {
      if (isStaleChunkError(err) && reloadForNewVersion()) {
        return new Promise<{default: T}>(() => {});
      }
      throw err;
    }),
  );
}
