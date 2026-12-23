/** Corrections d'une partition lue : durées, temps dans la mesure, mesures à vérifier. */
import type {ScoreNote} from '../types';
import type {MeasureCheck} from './omr/assemble';

/** Recale le temps de chaque note d'une mesure après une correction de durée, un ajout ou un retrait. */
export function rebeatMeasure(notes: ScoreNote[], measure: number): ScoreNote[] {
  let beat: number | null = null;
  return notes.map((n) => {
    if (n.measure !== measure) return n;
    const at = beat ?? n.beatInMeasure;
    beat = Math.round((at + n.durationBeats) * 1e4) / 1e4;
    return at === n.beatInMeasure ? n : {...n, beatInMeasure: at};
  });
}

/** Mesures lues avec une durée fausse et pas encore corrigées. */
export function measuresToCheck(notes: ScoreNote[], checks: MeasureCheck[]): number[] {
  const doubtful = checks.filter((c) => !c.ok);
  if (doubtful.length === 0) return [];
  const sums = new Map<number, number>();
  for (const n of notes) sums.set(n.measure, (sums.get(n.measure) ?? 0) + n.durationBeats);
  return doubtful.filter((c) => Math.abs((sums.get(c.number) ?? 0) - c.expected) > 0.02).map((c) => c.number);
}
