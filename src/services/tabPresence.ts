/**
 * Détecte L'Archet ouvert dans plusieurs onglets (ou navigateur + app installée).
 *
 * Chaque onglet garde ses données en mémoire et les réécrit : deux onglets ouverts
 * peuvent effacer mutuellement ce qui vient d'être fait dans l'autre. On ne bloque rien,
 * mais on prévient l'élève pour qu'il n'en garde qu'un.
 */
import {useSyncExternalStore} from 'react';

type Message = {type: 'hello' | 'here' | 'bye'; id: string};

export interface TabPresence {
  /** Autres onglets ouverts en ce moment. */
  others: () => number;
  close: () => void;
}

export interface PresenceTiming {
  /** Intervalle entre deux signes de vie. */
  heartbeatMs: number;
  /** Un onglet muet plus longtemps que ça est considéré comme fermé (fermeture brutale). */
  expireMs: number;
}

const DEFAULT_TIMING: PresenceTiming = {heartbeatMs: 4000, expireMs: 10_000};

export function createTabPresence(
  onChange: (others: number) => void,
  channelName = 'larchet-onglets',
  timing: PresenceTiming = DEFAULT_TIMING,
): TabPresence | null {
  if (typeof BroadcastChannel === 'undefined') return null;
  const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const peers = new Map<string, number>();
  const channel = new BroadcastChannel(channelName);
  const post = (type: Message['type']) => channel.postMessage({type, id} satisfies Message);
  let lastCount = 0;
  const notify = () => {
    if (peers.size !== lastCount) {
      lastCount = peers.size;
      onChange(peers.size);
    }
  };

  channel.onmessage = (e: MessageEvent<Message>) => {
    const msg = e.data;
    if (!msg || msg.id === id) return;
    if (msg.type === 'bye') peers.delete(msg.id);
    else {
      if (msg.type === 'hello' && !peers.has(msg.id)) post('here');
      peers.set(msg.id, Date.now());
    }
    notify();
  };
  post('hello');

  const timer = setInterval(() => {
    post('here');
    const now = Date.now();
    peers.forEach((seen, peer) => {
      if (now - seen > timing.expireMs) peers.delete(peer);
    });
    notify();
  }, timing.heartbeatMs);

  return {
    others: () => peers.size,
    close: () => {
      clearInterval(timer);
      post('bye');
      channel.close();
    },
  };
}

// --- État partagé pour l'interface ---
let othersOpen = 0;
const listeners = new Set<() => void>();
let started = false;

/** À appeler une fois au démarrage de l'app. */
export function startTabPresence() {
  if (started || typeof window === 'undefined') return;
  started = true;
  const presence = createTabPresence((n) => {
    othersOpen = n;
    listeners.forEach((l) => l());
  });
  if (presence) window.addEventListener('pagehide', () => presence.close());
}

export function useOtherTabsOpen(): number {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    () => othersOpen,
    () => 0,
  );
}
