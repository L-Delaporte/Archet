/** Définition d'un exercice du parcours technique, et aides pour écrire ses notes. */
import type {DoubleStopTarget, ExerciseCheck, SkillPillar} from '../types';
import type {makeNotes} from './curriculum';
import type {MelodyOptions} from './repertoirePath';

export interface NewExercise {
  id: string;
  title: string;
  pillar: SkillPillar;
  level: number;
  order: number;
  techniqueFocus: string;
  pedagogicalGoal: string;
  steps: string[];
  keyCheckpoints?: string[];
  checks?: ExerciseCheck[];
  selfCheck?: string[];
  doubleStops?: DoubleStopTarget[];
  keySignature?: string;
  sharpsOrFlats?: number;
  timeSignature?: [number, number];
  targetBpm?: number;
  droneMidi?: number;
  notes?: Parameters<typeof makeNotes>[1];
  /** Notes en notation compacte (voir repertoirePath.ts), à la place de `notes`. */
  score?: string;
  /** Coup d'archet et doigtés par défaut de `score`. */
  scoreOptions?: Omit<MelodyOptions, 'timeSignature'>;
}

export type NoteDef = Parameters<typeof makeNotes>[1][number];

/** Suite de notes [midi, durée, doigt] : mesures et temps sont calculés (et vérifiés). */
export function bars(
  seq: Array<[number, number, string]>,
  beatsPerMeasure: number,
  extra: Partial<NoteDef> = {},
): NoteDef[] {
  let pos = 0;
  const out = seq.map(([midi, dur, f]) => {
    const m = Math.floor(pos / beatsPerMeasure + 1e-9) + 1;
    const b = Number((pos - (m - 1) * beatsPerMeasure + 1).toFixed(3));
    pos += dur;
    return {midi, dur, m, b, f, ...extra};
  });
  if (Math.abs(pos % beatsPerMeasure) > 1e-6) throw new Error('Dernière mesure incomplète');
  return out;
}

/** Chaque note jouée en « ti-ti ta » : deux croches puis une noire (2 temps). */
export function titiTa(notes: Array<[number, string]>): Array<[number, number, string]> {
  return notes.flatMap(([midi, f]): Array<[number, number, string]> => [
    [midi, 0.5, f],
    [midi, 0.5, f],
    [midi, 1, f],
  ]);
}

/** Notes par paires inégales : « long » = croche pointée + double, « court » = l'inverse. */
export function dotted(notes: Array<[number, string]>, first: 'long' | 'court'): Array<[number, number, string]> {
  return notes.map(([midi, f], i) => {
    const isFirst = i % 2 === 0;
    const long = first === 'long' ? isFirst : !isFirst;
    return [midi, long ? 0.75 : 0.25, f];
  });
}
