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

  it('couvre chaque niveau du parcours de 0 à 6, avec des identifiants uniques', () => {
    const levels = new Set(REPERTOIRE_PATH.map((p) => p.pathLevel));
    [0, 1, 2, 3, 4, 5, 6].forEach((l) => expect(levels.has(l)).toBe(true));
    const ids = REPERTOIRE_PATH.map((p) => p.id);
    expect(new Set(ids).size).toBe(ids.length);
    REPERTOIRE_PATH.forEach((p) => {
      expect(p.notes.length).toBeGreaterThan(8);
      p.notes.forEach((n) => expect(n.midi === 0 || n.midi >= 55).toBe(true));
    });
  });
});
