import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import {
  accidentalsForNotes,
  clicksDuring,
  headKey,
  keyAlterations,
  keyName,
  metronomePulse,
  quarterBeatsPerMeasure,
  rekeyNotes,
  spellNote,
  writtenWithFlat,
} from './notation';

function n(id: string, midi: number, measure = 1): ScoreNote {
  return {id, midi, measure, durationBeats: 1, dynamic: 'mf', articulation: 'detache'} as ScoreNote;
}

describe('altérations gravées', () => {
  it('n’écrit rien pour les notes de l’armure', () => {
    // Sol majeur : Fa# fait partie de l'armure.
    expect(accidentalsForNotes([n('a', 66)], 1).size).toBe(0);
  });

  it('écrit un bécarre pour Fa naturel en Sol majeur', () => {
    expect(accidentalsForNotes([n('a', 65)], 1).get('a')).toBe('n');
  });

  it('une altération vaut pour toute la mesure, puis s’annule à la barre', () => {
    // Do majeur : Fa# puis Fa# (rien), puis Fa naturel (bécarre) ; mesure suivante : Fa (rien).
    const acc = accidentalsForNotes([n('a', 66), n('b', 66), n('c', 65), n('d', 65, 2)], 0);
    expect(acc.get('a')).toBe('#');
    expect(acc.has('b')).toBe(false);
    expect(acc.get('c')).toBe('n');
    expect(acc.has('d')).toBe(false);
  });

  it('écrit aussi les altérations des notes du bas d’une double corde', () => {
    // Do majeur : La avec Fa#, puis La avec Fa# (déjà écrit dans la mesure).
    const chord = {chord: [{midi: 66}]};
    const map = accidentalsForNotes([{...n('a', 69), ...chord}, {...n('b', 69), ...chord}], 0);
    expect([...map]).toEqual([[headKey('a', 1), '#']]);
  });

  it('distingue les octaves dans la mesure', () => {
    // Fa#4 puis Fa#5 : chaque hauteur reçoit son dièse.
    const acc = accidentalsForNotes([n('a', 66), n('b', 78)], 0);
    expect(acc.get('a')).toBe('#');
    expect(acc.get('b')).toBe('#');
  });

  it('écrit en bémols dans les tonalités à bémols', () => {
    expect(spellNote(70, -1)).toMatchObject({letter: 6, alter: -1});
    // Fa majeur : Si naturel prend un bécarre.
    expect(accidentalsForNotes([n('a', 71)], -1).get('a')).toBe('n');
  });

  it('connaît les armures jusqu’à 7 altérations', () => {
    expect(keyAlterations(7)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect(keyAlterations(-2)).toEqual([0, 0, -1, 0, 0, 0, -1]);
  });
});

describe('dièse ou bémol', () => {
  it('écrit la sensible avec un dièse dans les tonalités mineures à bémols', () => {
    expect(writtenWithFlat({midi: 66}, -2)).toBe(false); // Fa# en Sol mineur
    expect(writtenWithFlat({midi: 73}, -1)).toBe(false); // Do# en Ré mineur
    expect(writtenWithFlat({midi: 70}, -1)).toBe(true); // Si♭
    expect(writtenWithFlat({midi: 63}, -2)).toBe(true); // Mi♭
    expect(writtenWithFlat({midi: 68}, -3)).toBe(true); // La♭
    expect(accidentalsForNotes([n('a', 66)], -2).get('a')).toBe('#');
  });

  it('respecte l’orthographe donnée par la partition', () => {
    const siBemol = {...n('a', 70), accidental: 'flat' as const};
    expect(accidentalsForNotes([siBemol], 0).get('a')).toBe('b');
    expect(accidentalsForNotes([n('a', 70)], 0).get('a')).toBe('#');
  });
});

describe('battue du métronome', () => {
  it('bat la noire, la noire pointée à 6/8 et la croche à 3/8', () => {
    expect(metronomePulse([4, 4])).toEqual({length: 1, count: 4});
    expect(metronomePulse([6, 8])).toEqual({length: 1.5, count: 2});
    expect(metronomePulse([3, 8])).toEqual({length: 0.5, count: 3});
  });

  it('bat aussi pendant les notes longues et les syncopes', () => {
    const clicks = (beatInMeasure: number, durationBeats: number, ts: [number, number] = [4, 4]) =>
      clicksDuring({beatInMeasure, durationBeats}, ts).map((c) => [c.offsetBeats, c.strong]);
    expect(clicks(1, 4)).toEqual([[0, true], [1, false], [2, false], [3, false]]);
    expect(clicks(1.5, 1)).toEqual([[0.5, false]]);
    expect(clicks(1.5, 0.5)).toEqual([]);
    expect(clicks(1, 1.5, [6, 8])).toEqual([[0, true]]);
  });
});

describe('temps par mesure', () => {
  it('compte en noires, l’unité du tempo', () => {
    expect(quarterBeatsPerMeasure([4, 4])).toBe(4);
    expect(quarterBeatsPerMeasure([3, 4])).toBe(3);
    expect(quarterBeatsPerMeasure([6, 8])).toBe(3);
    expect(quarterBeatsPerMeasure([2, 2])).toBe(4);
  });
});

describe('keyName', () => {
  it('nomme les tonalités de 7 bémols à 7 dièses', () => {
    expect(keyName(0)).toBe('Do majeur');
    expect(keyName(2)).toBe('Ré majeur');
    expect(keyName(2, true)).toBe('Si mineur');
    expect(keyName(-3, true)).toBe('Do mineur');
    expect(keyName(7)).toBe('Do# majeur');
  });
});

describe('rekeyNotes', () => {
  const n = (id: string, midi: number, accidental?: 'sharp' | 'flat') =>
    ({id, midi, accidental, durationBeats: 1, measure: 1, beatInMeasure: 1, dynamic: 'mf', articulation: 'detache'}) as ScoreNote;
  it('fait suivre la nouvelle armure aux notes sans altération', () => {
    // Fa et Do lus sans dièse alors que la clé en porte deux.
    expect(rekeyNotes([n('a', 77), n('b', 72), n('c', 74)], 0, 2).map((x) => x.midi)).toEqual([78, 73, 74]);
    expect(rekeyNotes([n('a', 78, 'sharp')], 1, 0)[0]).toMatchObject({midi: 77, accidental: undefined});
  });
  it('fait suivre les notes du bas d’une double corde', () => {
    // De Do majeur à Sol majeur : le Fa du bas devient Fa#, le La ne bouge pas.
    const [moved] = rekeyNotes([{...n('a', 69), chord: [{midi: 65}]}], 0, 1);
    expect([moved.midi, moved.chord?.[0].midi]).toEqual([69, 66]);
  });

  it('ne touche pas aux notes qui ont leur propre altération', () => {
    expect(rekeyNotes([n('a', 70, 'flat')], 0, 2)[0].midi).toBe(70);
  });
});
