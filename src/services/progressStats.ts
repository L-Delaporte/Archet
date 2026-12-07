/**
 * Calculs des statistiques de progression (bas de l'Accueil), séparés de l'affichage
 * pour être testés.
 */
import type {PracticeSessionRecord, SkillPillar} from '../types';
import {localDayKey, passDaysById} from './techniqueProgress';

export type PillarFilter = 'all' | SkillPillar;

export interface DayPoint {
  day: string; // AAAA-MM-JJ
  phrases: number;
  intonationPct: number;
  dynamicsPct: number;
  articulationPct: number;
}

export function filterHistory(history: PracticeSessionRecord[], filter: PillarFilter) {
  return filter === 'all' ? history : history.filter((r) => r.pillar === filter);
}

/** Moyennes par jour, du plus ancien au plus récent (les `maxDays` derniers jours joués). */
export function dailyAverages(history: PracticeSessionRecord[], maxDays = 30): DayPoint[] {
  const byDay = new Map<string, PracticeSessionRecord[]>();
  history.forEach((r) => {
    const d = new Date(r.dateIso);
    if (Number.isNaN(d.getTime())) return;
    const key = localDayKey(d);
    const list = byDay.get(key) ?? [];
    list.push(r);
    byDay.set(key, list);
  });
  const avg = (list: PracticeSessionRecord[], f: (r: PracticeSessionRecord) => number) =>
    Math.round(list.reduce((s, r) => s + f(r), 0) / list.length);
  return Array.from(byDay.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .slice(-maxDays)
    .map(([day, list]) => ({
      day,
      phrases: list.length,
      intonationPct: avg(list, (r) => r.intonationPct),
      dynamicsPct: avg(list, (r) => r.dynamicsPct),
      articulationPct: avg(list, (r) => r.articulationPct),
    }));
}

/** Jours de suite où l'élève a joué, en comptant aujourd'hui ou hier. */
export function streakDays(history: PracticeSessionRecord[], now: Date = new Date()): number {
  const days = new Set(history.map((r) => localDayKey(new Date(r.dateIso))));
  const cursor = new Date(now);
  if (!days.has(localDayKey(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!days.has(localDayKey(cursor))) return 0;
  }
  let n = 0;
  while (days.has(localDayKey(cursor))) {
    n++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return n;
}

/** Nombre de jours joués par semaine visé par la série (3 jours : régulier sans être punitif). */
export const WEEKLY_TARGET_DAYS = 3;

/** Lundi (local) de la semaine de `d`, à minuit. */
function mondayOf(d: Date): Date {
  const m = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  m.setDate(m.getDate() - ((m.getDay() + 6) % 7));
  return m;
}

export interface WeeklyStreak {
  /** Semaines de suite où l'objectif a été atteint (la semaine en cours compte si elle l'est déjà). */
  weeks: number;
  /** Jours joués depuis lundi. */
  daysThisWeek: number;
  target: number;
}

/**
 * Série en semaines plutôt qu'en jours : manquer un jour ne casse rien, et la semaine en cours,
 * tant qu'elle n'est pas finie, ne fait jamais perdre la série. Une série quotidienne qui
 * retombe à zéro décourage plus qu'elle ne motive.
 * (L'historique est limité aux dernières phrases : une très longue série peut être sous-estimée.)
 */
export function weeklyStreak(
  history: PracticeSessionRecord[],
  now: Date = new Date(),
  target: number = WEEKLY_TARGET_DAYS,
): WeeklyStreak {
  const daysPerWeek = new Map<string, Set<string>>();
  history.forEach((r) => {
    const d = new Date(r.dateIso);
    if (Number.isNaN(d.getTime())) return;
    const week = localDayKey(mondayOf(d));
    const set = daysPerWeek.get(week) ?? new Set<string>();
    set.add(localDayKey(d));
    daysPerWeek.set(week, set);
  });
  const cursor = mondayOf(now);
  const daysThisWeek = daysPerWeek.get(localDayKey(cursor))?.size ?? 0;
  let weeks = daysThisWeek >= target ? 1 : 0;
  for (;;) {
    cursor.setDate(cursor.getDate() - 7);
    if ((daysPerWeek.get(localDayKey(cursor))?.size ?? 0) < target) break;
    weeks++;
  }
  return {weeks, daysThisWeek, target};
}

/** Les `count` derniers jours (le plus ancien d'abord) avec le nombre de phrases jouées. */
export function recentDays(
  history: PracticeSessionRecord[],
  count = 28,
  now: Date = new Date(),
): Array<{day: string; phrases: number}> {
  const perDay = new Map<string, number>();
  history.forEach((r) => {
    const key = localDayKey(new Date(r.dateIso));
    perDay.set(key, (perDay.get(key) ?? 0) + 1);
  });
  const out: Array<{day: string; phrases: number}> = [];
  for (let i = count - 1; i >= 0; i--) {
    const d = new Date(now);
    d.setDate(d.getDate() - i);
    const key = localDayKey(d);
    out.push({day: key, phrases: perDay.get(key) ?? 0});
  }
  return out;
}

/** Minutes jouées au micro sur les 7 derniers jours. */
export function weeklyPlayMinutes(history: PracticeSessionRecord[], now: number = Date.now()): number {
  const week = 7 * 24 * 3600 * 1000;
  const sec = history.reduce((sum, r) => {
    const t = new Date(r.dateIso).getTime();
    if (Number.isNaN(t) || now - t > week) return sum;
    return sum + (r.durationSec && r.durationSec > 0 ? r.durationSec : 30);
  }, 0);
  return Math.ceil(sec / 60);
}

/**
 * Prises réussies sur les 7 derniers jours (et nombre de prises). On compte les répétitions
 * justes plutôt que le temps passé : c'est ce qui fait progresser, et ce qu'on peut viser.
 */
export function weeklyGoodTakes(
  history: PracticeSessionRecord[],
  now: number = Date.now(),
): {good: number; total: number} {
  const week = 7 * 24 * 3600 * 1000;
  let good = 0;
  let total = 0;
  history.forEach((r) => {
    const t = new Date(r.dateIso).getTime();
    if (Number.isNaN(t) || now - t > week) return;
    total++;
    if (r.passed) good++;
  });
  return {good, total};
}

/** Exercices du parcours réussis pour la première fois dans les 7 derniers jours. */
export function exercisesValidatedThisWeek(
  completedExercises: string[],
  now: Date = new Date(),
): number {
  const from = new Date(now);
  from.setDate(from.getDate() - 6);
  const fromKey = localDayKey(from);
  let n = 0;
  passDaysById(completedExercises).forEach((days) => {
    if (days[0] && days[0] >= fromKey) n++;
  });
  return n;
}
