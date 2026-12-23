import {describe, expect, it} from 'vitest';
import type {ScoreNote} from '../types';
import {measuresToCheck, rebeatMeasure} from './scoreEdit';

const n = (id: string, measure: number, beatInMeasure: number, durationBeats: number): ScoreNote => ({
  id, midi: 69, measure, beatInMeasure, durationBeats, dynamic: 'mf', articulation: 'detache',
});

describe('rebeatMeasure', () => {
  it('décale la suite de la mesure après un changement de durée', () => {
    const notes = [n('a', 1, 1, 1.5), n('b', 1, 2, 0.5), n('c', 1, 3, 2), n('d', 2, 1, 4)];
    expect(rebeatMeasure(notes, 1).map((x) => x.beatInMeasure)).toEqual([1, 2.5, 3, 1]);
  });
  it('garde le départ d’une levée', () => {
    expect(rebeatMeasure([n('a', 1, 4, 0.5), n('b', 1, 4, 0.5)], 1).map((x) => x.beatInMeasure)).toEqual([4, 4.5]);
  });
});

describe('measuresToCheck', () => {
  it('oublie une mesure une fois corrigée', () => {
    const checks = [
      {number: 1, beats: 4, expected: 4, ok: true},
      {number: 2, beats: 3, expected: 4, ok: false},
    ];
    expect(measuresToCheck([n('a', 1, 1, 4), n('b', 2, 1, 3)], checks)).toEqual([2]);
    expect(measuresToCheck([n('a', 1, 1, 4), n('b', 2, 1, 4)], checks)).toEqual([]);
  });
});
