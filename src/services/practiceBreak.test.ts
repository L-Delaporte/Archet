import {describe, expect, it} from 'vitest';
import {
  initialBreakState,
  practiceMinutes,
  recordPractice,
  shouldSuggestBreak,
  snoozeBreak,
  takeBreak,
} from './practiceBreak';

const MIN = 60_000;

/** Une prise de 40 s toutes les 2 minutes pendant `minutes`. */
function practise(minutes: number, start = 0) {
  let s = initialBreakState();
  for (let t = start + 2 * MIN; t <= start + minutes * MIN; t += 2 * MIN) s = recordPractice(s, 40, t);
  return s;
}

describe('rappel de pause', () => {
  it('ne dit rien avant 25 minutes de pratique', () => {
    const s = practise(20);
    expect(shouldSuggestBreak(s, 20 * MIN)).toBe(false);
    // Première prise commencée à 1 min 20.
    expect(practiceMinutes(s, 20 * MIN)).toBe(18);
  });

  it('propose une pause après 25 minutes de prises enchaînées', () => {
    expect(shouldSuggestBreak(practise(28), 28 * MIN)).toBe(true);
  });

  it('une interruption de plus de 5 minutes compte comme une pause', () => {
    let s = practise(20);
    s = recordPractice(s, 40, 30 * MIN);
    expect(practiceMinutes(s, 30 * MIN)).toBe(0);
    expect(shouldSuggestBreak(s, 30 * MIN)).toBe(false);
  });

  it('« plus tard » repousse le rappel, « pause » remet à zéro', () => {
    const s = practise(28);
    const snoozed = snoozeBreak(s, 28 * MIN);
    expect(shouldSuggestBreak(snoozed, 30 * MIN)).toBe(false);
    let later = snoozed;
    for (let m = 30; m <= 40; m += 2) later = recordPractice(later, 40, m * MIN);
    expect(shouldSuggestBreak(later, 40 * MIN)).toBe(true);
    expect(shouldSuggestBreak(takeBreak(s), 28 * MIN)).toBe(false);
  });
});
