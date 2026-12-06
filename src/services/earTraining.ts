/**
 * Entraînement de l'oreille : deux sons, le second est-il plus haut ou plus bas ?
 *
 * L'écart s'adapte (« escalier » 2 bonnes réponses → plus petit, 1 erreur → plus grand), ce qui
 * garde l'élève autour de 70 % de réussite : assez dur pour progresser, jamais décourageant.
 * Le seuil estimé (en cents) est la moyenne géométrique des derniers points de retournement.
 */

export const START_CENTS = 40;
export const MIN_CENTS = 2;
export const MAX_CENTS = 100;
/** Facteur appliqué à l'écart : ×0,75 après deux réussites, ÷0,75 après une erreur. */
export const STEP_FACTOR = 0.75;
export const MAX_TRIALS = 30;
export const MAX_REVERSALS = 8;
const REVERSALS_FOR_THRESHOLD = 6;

export interface StaircaseState {
  diffCents: number;
  /** Réussites de suite depuis le dernier changement d'écart. */
  streak: number;
  trials: number;
  correct: number;
  /** Écarts aux points où l'escalier change de sens. */
  reversals: number[];
  lastMove: 'down' | 'up' | null;
}

export function initialStaircase(startCents = START_CENTS): StaircaseState {
  return {diffCents: startCents, streak: 0, trials: 0, correct: 0, reversals: [], lastMove: null};
}

export function answerTrial(state: StaircaseState, wasCorrect: boolean): StaircaseState {
  const next: StaircaseState = {
    ...state,
    trials: state.trials + 1,
    correct: state.correct + (wasCorrect ? 1 : 0),
    reversals: [...state.reversals],
  };
  let move: 'down' | 'up' | null = null;
  if (wasCorrect) {
    next.streak = state.streak + 1;
    if (next.streak >= 2) {
      move = 'down';
      next.streak = 0;
    }
  } else {
    move = 'up';
    next.streak = 0;
  }
  if (move) {
    if (state.lastMove && state.lastMove !== move) next.reversals.push(state.diffCents);
    next.lastMove = move;
    const factor = move === 'down' ? STEP_FACTOR : 1 / STEP_FACTOR;
    next.diffCents = Math.min(MAX_CENTS, Math.max(MIN_CENTS, state.diffCents * factor));
  }
  return next;
}

export function isFinished(state: StaircaseState): boolean {
  return state.trials >= MAX_TRIALS || state.reversals.length >= MAX_REVERSALS;
}

/** Seuil estimé en cents (arrondi), ou null s'il n'y a pas encore assez de retournements. */
export function thresholdCents(state: StaircaseState): number | null {
  if (state.reversals.length < 2) return null;
  const last = state.reversals.slice(-REVERSALS_FOR_THRESHOLD);
  const logMean = last.reduce((sum, c) => sum + Math.log(c), 0) / last.length;
  return Math.round(Math.exp(logMean));
}

/** Ce que représente un écart, en mots simples. */
export function describeCents(cents: number): string {
  if (cents >= 50) return 'un quart de ton ou plus : une note nettement fausse';
  if (cents >= 20) return 'une note fausse qui s’entend bien';
  if (cents >= 10) return 'ce qu’un professeur fait corriger';
  if (cents >= 5) return 'une finesse d’oreille de musicien';
  return 'une oreille très fine';
}

export interface EarTrial {
  baseFreq: number;
  secondFreq: number;
  secondIsHigher: boolean;
}

/** Notes de départ : celles de la 1re position (Ré 4 à Mi 5), au diapason de l'élève. */
export function makeTrial(diffCents: number, referenceA4Hz = 440, rand: () => number = Math.random): EarTrial {
  const midi = 62 + Math.floor(rand() * 15);
  const baseFreq = referenceA4Hz * 2 ** ((midi - 69) / 12);
  const secondIsHigher = rand() < 0.5;
  const secondFreq = baseFreq * 2 ** (((secondIsHigher ? 1 : -1) * diffCents) / 1200);
  return {baseFreq, secondFreq, secondIsHigher};
}
