import {describe, expect, it} from 'vitest';
import {
  dailyAverages,
  exercisesValidatedThisWeek,
  filterHistory,
  recentDays,
  streakDays,
  weeklyGoodTakes,
  weeklyPlayMinutes,
  weeklyStreak,
} from './progressStats';
import type {PracticeSessionRecord} from '../types';

function rec(dateIso: string, pct: number, pillar: PracticeSessionRecord['pillar'] = 'justesse'): PracticeSessionRecord {
  return {
    id: `${dateIso}-${pct}`,
    pieceId: 'x',
    pieceTitle: 'X',
    pillar,
    dateIso,
    referenceA4Hz: 440,
    intonationPct: pct,
    dynamicsPct: pct,
    articulationPct: pct,
    passed: pct >= 70,
    durationSec: 60,
  };
}

describe('statistiques de progression', () => {
  const now = new Date(2026, 11, 6, 18, 0, 0);
  const history = [
    rec(new Date(2026, 11, 6, 10).toISOString(), 80),
    rec(new Date(2026, 11, 6, 11).toISOString(), 60, 'repertoire'),
    rec(new Date(2026, 11, 5, 10).toISOString(), 50),
    rec(new Date(2026, 10, 20, 10).toISOString(), 40),
  ];

  it('fait une moyenne par jour, dans l’ordre', () => {
    const days = dailyAverages(history);
    expect(days.map((d) => d.day)).toEqual(['2026-11-20', '2026-12-05', '2026-12-06']);
    expect(days[2]).toMatchObject({phrases: 2, intonationPct: 70});
  });

  it('filtre par domaine', () => {
    expect(filterHistory(history, 'repertoire')).toHaveLength(1);
    expect(filterHistory(history, 'all')).toHaveLength(4);
  });

  it('compte les jours de suite et les 28 derniers jours', () => {
    expect(streakDays(history, now)).toBe(2);
    const days = recentDays(history, 28, now);
    expect(days).toHaveLength(28);
    expect(days[27]).toEqual({day: '2026-12-06', phrases: 2});
    expect(days.filter((d) => d.phrases > 0)).toHaveLength(3);
  });

  it('compte les prises réussies de la semaine plutôt que le temps passé', () => {
    expect(weeklyGoodTakes(history, now.getTime())).toEqual({good: 1, total: 3});
    expect(weeklyGoodTakes([], now.getTime())).toEqual({good: 0, total: 0});
  });

  it('additionne le temps de jeu de la semaine', () => {
    expect(weeklyPlayMinutes(history, now.getTime())).toBe(3);
  });

  it('compte les exercices réussis pour la première fois cette semaine', () => {
    const done = ['a', 'a@2026-12-04', 'a@2026-12-06', 'b', 'b@2026-11-01', 'b@2026-12-05'];
    expect(exercisesValidatedThisWeek(done, now)).toBe(1);
  });
});

describe('série en semaines', () => {
  const day = (d: number, m = 11) => rec(new Date(2026, m, d, 10).toISOString(), 80);
  // Semaines du lundi au dimanche : 16-22 nov. (2 jours), 23-29 nov. (4 jours), 30 nov.-6 déc. (3 jours).
  const history = [day(17, 10), day(19, 10), day(23, 10), day(24, 10), day(26, 10), day(28, 10), day(1), day(3), day(5)];
  const wednesday = new Date(2026, 11, 9, 18);

  it('la semaine en cours, pas encore finie, ne casse pas la série', () => {
    expect(weeklyStreak([...history, day(7), day(8)], wednesday)).toEqual({weeks: 2, daysThisWeek: 2, target: 3});
  });

  it('la semaine en cours compte dès que l’objectif est atteint', () => {
    expect(weeklyStreak([...history, day(7), day(8), day(9)], wednesday).weeks).toBe(3);
  });

  it('plusieurs phrases le même jour ne comptent qu’une fois', () => {
    const sameDay = [rec(new Date(2026, 11, 7, 9).toISOString(), 80), rec(new Date(2026, 11, 7, 20).toISOString(), 80)];
    expect(weeklyStreak(sameDay, wednesday)).toMatchObject({weeks: 0, daysThisWeek: 1});
  });

  it('une semaine sous l’objectif termine la série', () => {
    const gap = history.filter((r) => !r.dateIso.startsWith('2026-11-2'));
    expect(weeklyStreak(gap, wednesday).weeks).toBe(1);
  });
});
