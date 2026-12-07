import {describe, expect, it} from 'vitest';
import {
  answerTrial,
  initialStaircase,
  isFinished,
  makeTrial,
  MAX_TRIALS,
  MIN_CENTS,
  thresholdCents,
} from './earTraining';

describe('entraînement de l’oreille', () => {
  it('réduit l’écart après deux bonnes réponses, l’agrandit après une erreur', () => {
    let s = initialStaircase(40);
    s = answerTrial(s, true);
    expect(s.diffCents).toBe(40);
    s = answerTrial(s, true);
    expect(s.diffCents).toBe(30);
    s = answerTrial(s, false);
    expect(s.diffCents).toBe(40);
    expect(s.reversals).toEqual([30]);
  });

  it('ne descend pas sous le plus petit écart', () => {
    let s = initialStaircase(3);
    for (let i = 0; i < 20; i++) s = answerTrial(s, true);
    expect(s.diffCents).toBe(MIN_CENTS);
  });

  it('converge vers le seuil d’un élève simulé', () => {
    // Élève qui entend tout au-dessus de 10 cents et répond au hasard en dessous.
    let seed = 7;
    const rand = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    let s = initialStaircase();
    while (!isFinished(s)) s = answerTrial(s, s.diffCents >= 10 || rand() < 0.5);
    const t = thresholdCents(s);
    expect(t).not.toBeNull();
    expect(t!).toBeGreaterThan(5);
    expect(t!).toBeLessThan(20);
  });

  it('s’arrête au bout du nombre d’essais prévu', () => {
    let s = initialStaircase();
    for (let i = 0; i < MAX_TRIALS; i++) s = answerTrial(s, i % 3 !== 0);
    expect(isFinished(s)).toBe(true);
  });

  it('fabrique un essai avec l’écart demandé, au diapason choisi', () => {
    const values = [0.5, 0.2];
    const t = makeTrial(10, 442, () => values.shift() ?? 0);
    // 62 + floor(0,5 × 15) = 69 : La 4 à 442 Hz, second son plus haut.
    expect(t.baseFreq).toBeCloseTo(442, 5);
    expect(t.secondIsHigher).toBe(true);
    expect(1200 * Math.log2(t.secondFreq / t.baseFreq)).toBeCloseTo(10, 5);
  });
});
