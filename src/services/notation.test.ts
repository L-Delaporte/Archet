import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import {accidentalsForNotes, keyAlterations, quarterBeatsPerMeasure, spellNote} from './notation';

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

describe('temps par mesure', () => {
  it('compte en noires, l’unité du tempo', () => {
    expect(quarterBeatsPerMeasure([4, 4])).toBe(4);
    expect(quarterBeatsPerMeasure([3, 4])).toBe(3);
    expect(quarterBeatsPerMeasure([6, 8])).toBe(3);
    expect(quarterBeatsPerMeasure([2, 2])).toBe(4);
  });
});
