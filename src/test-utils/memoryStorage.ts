/** Utilitaires de test : un localStorage en mémoire pour l'environnement Node. */
export function installMemoryLocalStorage(): Map<string, string> {
  const map = new Map<string, string>();
  const storage = {
    get length() {
      return map.size;
    },
    key: (i: number) => Array.from(map.keys())[i] ?? null,
    getItem: (k: string) => (map.has(k) ? map.get(k)! : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  } as Storage;
  Object.defineProperty(globalThis, 'localStorage', {value: storage, configurable: true, writable: true});
  return map;
}
