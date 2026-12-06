import {describe, expect, it} from 'vitest';
import {createTabPresence} from './tabPresence';

const settle = () => new Promise((r) => setTimeout(r, 30));

describe('plusieurs onglets ouverts', () => {
  it('chaque onglet voit l’autre, puis plus personne quand il se ferme', async () => {
    const name = `test-${Math.random()}`;
    const seenA: number[] = [];
    const seenB: number[] = [];
    const a = createTabPresence((n) => seenA.push(n), name)!;
    await settle();
    const b = createTabPresence((n) => seenB.push(n), name)!;
    await settle();
    expect(a.others()).toBe(1);
    expect(b.others()).toBe(1);
    b.close();
    await settle();
    expect(a.others()).toBe(0);
    expect(seenA).toEqual([1, 0]);
    a.close();
  });

  it('un onglet seul ne signale rien', async () => {
    const seen: number[] = [];
    const a = createTabPresence((n) => seen.push(n), `seul-${Math.random()}`)!;
    await settle();
    expect(a.others()).toBe(0);
    expect(seen).toEqual([]);
    a.close();
  });

  it('oublie un onglet fermé brutalement (sans message d’au revoir)', async () => {
    const name = `brutal-${Math.random()}`;
    const seen: number[] = [];
    const a = createTabPresence((n) => seen.push(n), name, {heartbeatMs: 20, expireMs: 60})!;
    // Onglet qui se présente puis meurt : plus aucun message, pas même « bye ».
    const dead = new BroadcastChannel(name);
    dead.postMessage({type: 'hello', id: 'mort'});
    await settle();
    expect(a.others()).toBe(1);
    dead.onmessage = null;
    dead.close();
    await new Promise((r) => setTimeout(r, 150));
    expect(a.others()).toBe(0);
    expect(seen).toEqual([1, 0]);
    a.close();
  });
});

