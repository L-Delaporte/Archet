import {describe, expect, it} from 'vitest';
import {
  dailyAverages,
  exercisesValidatedThisWeek,
  filterHistory,
  recentDays,
  streakDays,
  weeklyPlayMinutes,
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

  it('additionne le temps de jeu de la semaine', () => {
    expect(weeklyPlayMinutes(history, now.getTime())).toBe(3);
  });

  it('compte les exercices réussis pour la première fois cette semaine', () => {
    const done = ['a', 'a@2026-12-04', 'a@2026-12-06', 'b', 'b@2026-11-01', 'b@2026-12-05'];
    expect(exercisesValidatedThisWeek(done, now)).toBe(1);
  });
});
