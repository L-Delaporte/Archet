import {describe, expect, it} from 'vitest';
import type {ScorePiece} from '../types';
import {nextTempoStep} from './tempoSteps';

const piece = {targetBpm: 100} as ScorePiece;

describe('paliers de tempo', () => {
  it('monte d’environ 10 % à la fois', () => {
    expect(nextTempoStep(piece, 60)).toBe(66);
    expect(nextTempoStep({targetBpm: 60} as ScorePiece, 40)).toBe(44);
  });
  it('s’arrête au tempo qui valide', () => {
    expect(nextTempoStep(piece, 86)).toBe(90);
    expect(nextTempoStep(piece, 90)).toBeNull();
  });
});
