import {describe, expect, it} from 'vitest';
import {HOLD_FRAMES, NoteMatcher, pickNextNote, READING_LEVELS, summarizeRound, WRONG_FRAMES} from './noteReading';

describe('lecture de notes', () => {
  it('ne propose jamais deux fois la même note de suite', () => {
    const pool = [55, 62, 69, 76];
    let prev: number | null = null;
    for (let i = 0; i < 50; i++) {
      const n = pickNextNote(pool, prev);
      expect(n).not.toBe(prev);
      expect(pool).toContain(n);
      prev = n;
    }
  });

  it('valide la note seulement quand elle est tenue', () => {
    const m = new NoteMatcher(69);
    for (let i = 1; i < HOLD_FRAMES; i++) expect(m.feed(69, 0.9)).toBeNull();
    expect(m.feed(69, 0.9)).toEqual({kind: 'reussi'});
  });

  it('ignore une note traversée et les trames peu claires', () => {
    const m = new NoteMatcher(69);
    for (let i = 0; i < HOLD_FRAMES - 1; i++) m.feed(69, 0.9);
    expect(m.feed(69, 0.3)).toBeNull();
    expect(m.feed(69, 0.9)).toBeNull();
  });

  it('refuse la bonne note à la mauvaise octave et la signale une fois', () => {
    const m = new NoteMatcher(69);
    const events = Array.from({length: WRONG_FRAMES + 5}, () => m.feed(57, 0.9)).filter(Boolean);
    expect(events).toEqual([{kind: 'autre_note', midi: 57}]);
  });

  it('résume une série : moyenne et notes lentes', () => {
    const s = summarizeRound([
      {midi: 55, ms: 1000},
      {midi: 62, ms: 1000},
      {midi: 69, ms: 4000},
      {midi: 69, ms: 3000},
    ]);
    expect(s.averageSec).toBe(2.3);
    expect(s.slowest).toEqual([69]);
  });

  it('chaque niveau reste dans la tessiture de la 1re position', () => {
    READING_LEVELS.forEach((l) => l.pool.forEach((m) => expect(m >= 55 && m <= 83).toBe(true)));
  });
});
