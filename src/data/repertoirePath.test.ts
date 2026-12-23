import {describe, expect, it} from 'vitest';
import {firstPositionFinger, melody, noteToMidi, REPERTOIRE_PATH} from './repertoirePath';

describe('répertoire progressif', () => {
  it('convertit les noms de notes', () => {
    expect(noteToMidi('A4')).toBe(69);
    expect(noteToMidi('G3')).toBe(55);
    expect(noteToMidi('F#5')).toBe(78);
    expect(noteToMidi('Bb4')).toBe(70);
  });

  it('calcule les doigtés de 1re position', () => {
    expect(firstPositionFinger(62)).toBe('0');
    expect(firstPositionFinger(66)).toBe('2'); // Fa# sur Ré
    expect(firstPositionFinger(72)).toBe('2'); // Do sur La (2 bas)
    expect(firstPositionFinger(74)).toBe('3');
    expect(firstPositionFinger(83)).toBe('4');
  });

  it('place les notes dans les bonnes mesures', () => {
    const n = melody('t', 'D4/q. E4/e F#4/h | G4/w', {timeSignature: [4, 4]});
    expect(n.map((x) => [x.measure, x.beatInMeasure])).toEqual([
      [1, 1],
      [1, 2.5],
      [1, 3],
      [2, 1],
    ]);
    expect(() => melody('t', 'D4/q | E4/w', {timeSignature: [4, 4]})).toThrow();
  });

  it('lit doigtés, liaisons, notes piquées, nuances et changements de position', () => {
    const n = melody('t', '!p (A4/e:4 B4/e) C#5/e* r/e | !f @3 E5/q:2 @1 E5/q:0', {
      timeSignature: [2, 4],
    });
    expect(n.map((x) => x.finger ?? null)).toEqual(['4', '1', '2', null, '2', '0']);
    expect(n.map((x) => x.dynamic)).toEqual(['p', 'p', 'p', 'p', 'f', 'f']);
    expect(n.map((x) => x.articulation).slice(0, 3)).toEqual(['legato', 'legato', 'staccato']);
    expect([n[0].slurStart, n[1].slurEnd]).toEqual([true, true]);
    expect(n.map((x) => x.position ?? null)).toEqual([null, null, null, null, '3ème', '1ère']);
    expect(n.map((x) => Boolean(x.shiftCue))).toEqual([false, false, false, false, true, true]);
    expect(melody('t', 'D5/t E5/t D5/s D5/e. D5/s D5/q', {timeSignature: [5, 8]})).toHaveLength(6);
  });

  it('refuse une notation fautive', () => {
    const ts: [number, number] = [2, 4];
    expect(() => melody('t', '(D4/q E4/q', {timeSignature: ts})).toThrow(/liaison/);
    expect(() => melody('t', 'D4/q) E4/q', {timeSignature: ts})).toThrow(/liaison/);
    expect(() => melody('t', '!ff D4/h', {timeSignature: ts})).toThrow(/nuance/);
    expect(() => melody('t', 'D4/q:7 E4/q', {timeSignature: ts})).toThrow(/illisible/);
  });

  it('couvre chaque niveau du parcours de 0 à 7, avec des identifiants uniques', () => {
    const levels = new Set(REPERTOIRE_PATH.map((p) => p.pathLevel));
    [0, 1, 2, 3, 4, 5, 6, 7].forEach((l) => expect(levels.has(l)).toBe(true));
    const ids = REPERTOIRE_PATH.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    REPERTOIRE_PATH.forEach((p) => {
      expect(p.notes.length).toBeGreaterThan(8);
      p.notes.forEach((n) => expect(n.midi === 0 || n.midi >= 55).toBe(true));
    });
  });
});
