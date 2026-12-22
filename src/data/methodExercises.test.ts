import {describe, expect, it} from 'vitest';
import {LATER_ADDITIONS, PATH_LEVELS, TECHNICAL_EXERCISES} from './techniquePath';
import {METHOD_EXERCISES} from './methodExercises';
import {REPERTOIRE_PATH} from './repertoirePath';
import {WARMUPS} from '../services/dailySession';
import type {ScoreNote} from '../types';

const OPEN = [55, 62, 69, 76];

/** Demi-tons possibles au-dessus de la corde à vide, par doigt, en 1ère position. */
const FIRST_POSITION: Record<string, number[]> = {
  '0': [0],
  '1': [1, 2],
  '2': [3, 4],
  '3': [4, 5, 6],
  '4': [6, 7, 8],
};

/** Suit la position écrite et relève les doigtés impossibles en 1ère position. */
function impossibleFingers(notes: ScoreNote[]): string[] {
  let position = '1ère';
  return notes
    .filter((n) => {
      if (n.position) position = n.position;
      if (n.isRest || !n.finger || position !== '1ère') return false;
      return !OPEN.some((o) => FIRST_POSITION[n.finger!]?.includes(n.midi - o));
    })
    .map((n) => `${n.id} midi ${n.midi} doigt ${n.finger}`);
}

const added = TECHNICAL_EXERCISES.filter((e) => METHOD_EXERCISES.some((m) => m.id === e.id));

describe('exercices inspirés des méthodes', () => {
  it('sont tous dans le parcours, sans doublon, et jamais bloquants pour qui a déjà avancé', () => {
    const ids = TECHNICAL_EXERCISES.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(added).toHaveLength(METHOD_EXERCISES.length);
    METHOD_EXERCISES.forEach((e) => expect(LATER_ADDITIONS.has(e.id)).toBe(true));
  });

  it('ont tous des étapes, et une auto-évaluation quand le micro ne peut pas juger', () => {
    added.forEach((e) => {
      expect(e.steps?.length ?? 0, e.id).toBeGreaterThanOrEqual(4);
      if (e.notes.length === 0) expect(e.selfCheck?.length ?? 0, e.id).toBeGreaterThanOrEqual(3);
    });
  });

  it('chaque niveau annonce ses objectifs et touche au moins trois piliers', () => {
    PATH_LEVELS.forEach((l) => {
      expect(l.goals.length).toBeGreaterThanOrEqual(3);
      const pillars = new Set(TECHNICAL_EXERCISES.filter((e) => e.pathLevel === l.level).map((e) => e.pillar));
      expect(pillars.size, l.title).toBeGreaterThanOrEqual(3);
    });
  });

  it('les échauffements de la séance existent', () => {
    WARMUPS.forEach((id) => expect(TECHNICAL_EXERCISES.some((e) => e.id === id), id).toBe(true));
  });
});

describe('notes jouables', () => {
  it('doigtés possibles, tessiture du violon et liaisons fermées', () => {
    [...added, ...REPERTOIRE_PATH].forEach((p) => {
      expect(impossibleFingers(p.notes), p.id).toEqual([]);
      let open = false;
      p.notes.forEach((n) => {
        if (!n.isRest) expect(n.midi >= 55 && n.midi <= 96, `${p.id} ${n.id}`).toBe(true);
        if (n.slurStart) {
          expect(open, `${p.id} ${n.id}`).toBe(false);
          open = true;
        }
        if (n.slurEnd) open = false;
      });
      expect(open, p.id).toBe(false);
    });
  });
});
