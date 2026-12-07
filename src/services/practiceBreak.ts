/**
 * Rappel de pause : après environ 25 minutes de pratique sans vraie interruption, le studio
 * propose 3 à 5 minutes de repos (épaules, main gauche, oreille). Les pauses courtes aident à
 * fixer un geste et préviennent les tensions qui mènent aux douleurs du violoniste.
 *
 * Le temps compté est celui de la pratique : une suite de prises sans interruption de plus de
 * 5 minutes. Une interruption plus longue compte déjà comme une pause. L'état vit le temps de la
 * page (il survit aux changements d'exercice) et n'est pas enregistré.
 */

export const BREAK_AFTER_MS = 25 * 60_000;
/** Une interruption plus longue que ça est une pause : le compteur repart de zéro. */
export const GAP_IS_BREAK_MS = 5 * 60_000;
/** « Plus tard » : on reposera la question après ce délai. */
export const SNOOZE_MS = 10 * 60_000;

export interface BreakState {
  /** Début de la séance de pratique en cours (null : rien joué depuis la dernière pause). */
  sessionStartMs: number | null;
  lastActivityMs: number;
  /** Pas de rappel avant cette heure. */
  quietUntilMs: number;
}

export function initialBreakState(): BreakState {
  return {sessionStartMs: null, lastActivityMs: 0, quietUntilMs: 0};
}

/** Une prise vient de se terminer, après `durationSec` de jeu. */
export function recordPractice(state: BreakState, durationSec: number, nowMs: number): BreakState {
  const takeStart = nowMs - Math.max(0, durationSec) * 1000;
  const continues = state.sessionStartMs !== null && takeStart - state.lastActivityMs <= GAP_IS_BREAK_MS;
  return {
    ...state,
    sessionStartMs: continues ? state.sessionStartMs : takeStart,
    lastActivityMs: nowMs,
  };
}

export function shouldSuggestBreak(state: BreakState, nowMs: number): boolean {
  if (state.sessionStartMs === null) return false;
  if (nowMs - state.lastActivityMs > GAP_IS_BREAK_MS) return false;
  if (nowMs < state.quietUntilMs) return false;
  return nowMs - state.sessionStartMs >= BREAK_AFTER_MS;
}

/** Minutes de pratique de la séance en cours. */
export function practiceMinutes(state: BreakState, nowMs: number): number {
  return state.sessionStartMs === null ? 0 : Math.floor((nowMs - state.sessionStartMs) / 60_000);
}

/** L'élève fait la pause : la séance suivante repart de zéro. */
export function takeBreak(state: BreakState): BreakState {
  return {...state, sessionStartMs: null};
}

export function snoozeBreak(state: BreakState, nowMs: number): BreakState {
  return {...state, quietUntilMs: nowMs + SNOOZE_MS};
}

// État partagé par la page (le studio est remonté à chaque visite).
let current = initialBreakState();
export const breakStore = {
  get: () => current,
  set: (next: BreakState) => {
    current = next;
  },
};
