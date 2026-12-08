import {describe, expect, it} from 'vitest';
import {nextTempoStep} from './tempoLadder';

describe('tempo progressif', () => {
  it('monte par petits paliers vers le tempo cible', () => {
    expect(nextTempoStep(50, 80)).toBe(54);
    expect(nextTempoStep(100, 120)).toBe(106);
    expect(nextTempoStep(140, 200)).toBe(148);
  });

  it('s’arrête au tempo cible', () => {
    expect(nextTempoStep(78, 80)).toBe(80);
    expect(nextTempoStep(80, 80)).toBeNull();
    expect(nextTempoStep(90, 80)).toBeNull();
  });

  it('avance toujours, même à un tempo très lent', () => {
    expect(nextTempoStep(40, 41)).toBe(41);
    expect(nextTempoStep(40, 60)).toBe(42);
  });
});
