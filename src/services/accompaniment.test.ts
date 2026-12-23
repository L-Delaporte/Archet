import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import {harmonize, harmonizeRange, scalePitchClasses, tonicPitchClass} from './accompaniment';
import {TECHNICAL_EXERCISES} from '../data/techniquePath';
import {isMinorKey} from './audioEngine';

function bar(measure: number, midis: number[]): ScoreNote[] {
  return midis.map((midi, i) => ({
    id: `${measure}-${i}`,
    midi,
    durationBeats: 1,
    measure,
    beatInMeasure: i + 1,
    dynamic: 'mf',
    articulation: 'detache',
  }));
}

describe('accompagnement déduit de la mélodie', () => {
  it('trouve la tonique d’après l’armure', () => {
    expect(tonicPitchClass(0, false)).toBe(0); // Do
    expect(tonicPitchClass(1, false)).toBe(7); // Sol
    expect(tonicPitchClass(2, false)).toBe(2); // Ré
    expect(tonicPitchClass(-1, false)).toBe(5); // Fa
    expect(tonicPitchClass(-1, true)).toBe(2); // Ré mineur
    expect(tonicPitchClass(0, true)).toBe(9); // La mineur
  });

  it('compte toutes les notes d’une double corde, pas seulement celle du haut', () => {
    // En haut, Ré seul irait aussi bien avec I (Sol) qu'avec V (Ré) ; en bas, Fa# et La disent V.
    const top = bar(1, [74, 74, 74, 74]);
    const chords = top.map((n, i) => ({...n, chord: [{midi: i % 2 ? 66 : 69}]}));
    const end = bar(2, [67, 67, 67, 67]);
    expect(harmonize([...top, ...end], 1, false)[0].degree).toBe('I');
    expect(harmonize([...chords, ...end], 1, false)[0].degree).toBe('V');
  });

  it('harmonise une mélodie simple en Sol : I, IV, V, I', () => {
    const notes = [
      ...bar(1, [67, 71, 74, 71]), // Sol Si Ré Si → I
      ...bar(2, [72, 76, 79, 76]), // Do Mi Sol Mi → IV
      ...bar(3, [74, 66, 69, 66]), // Ré Fa# La Fa# → V
      ...bar(4, [67, 67, 67, 67]),
    ];
    const chords = harmonize(notes, 1, false);
    expect(chords.map((c) => c.degree)).toEqual(['I', 'IV', 'V', 'I']);
    expect(chords[1]).toMatchObject({startBeat: 4, durationBeats: 4});
    expect(chords[0].midis[0]).toBe(55); // basse Sol 2
  });

  it('finit toujours sur la tonique', () => {
    const chords = harmonize([...bar(1, [67, 71, 74, 71]), ...bar(2, [74, 66, 69, 72])], 1, false);
    expect(chords[chords.length - 1].degree).toBe('I');
  });

  it('reste dans la tonalité sur tout le parcours', () => {
    for (const ex of TECHNICAL_EXERCISES.filter((e) => e.notes.length > 0)) {
      const minor = isMinorKey(ex.keySignature);
      const scale = scalePitchClasses(ex.sharpsOrFlats, minor);
      for (const c of harmonize(ex.notes, ex.sharpsOrFlats, minor)) {
        c.midis.forEach((m) => expect(scale.has(m % 12)).toBe(true));
      }
    }
  });

  it('garde l’accord de la pièce sur une boucle de mesures, sans forcer la tonique', () => {
    const notes = [
      ...bar(1, [67, 71, 74, 71]),
      ...bar(2, [72, 76, 79, 76]),
      ...bar(3, [74, 66, 69, 66]),
      ...bar(4, [67, 67, 67, 67]),
    ];
    const loop = notes.filter((n) => n.measure === 2 || n.measure === 3);
    const chords = harmonizeRange(notes, loop, 1, false);
    expect(chords.map((c) => c.degree)).toEqual(['IV', 'V']);
    expect(chords.map((c) => c.startBeat)).toEqual([0, 4]);
  });
});
