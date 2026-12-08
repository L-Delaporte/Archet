import {describe, expect, it} from 'vitest';
import {LATER_ADDITIONS, PATH_LEVELS, TECHNICAL_EXERCISES} from '../data/techniquePath';
import type {NotePerformanceMetric, ScorePiece} from '../types';
import {
  checkExerciseRequirements,
  currentLevel,
  exerciseState,
  exercisesOfLevel,
  levelProgress,
  nextPathExercise,
  nextPlayableExercise,
  passDaysById,
  interleavedReview,
  MASTERED_REVIEW_AFTER_DAYS,
  reviewCandidates,
  validatedIds,
  withPass,
} from './techniqueProgress';

const byId = (id: string) => TECHNICAL_EXERCISES.find((e) => e.id === id) as ScorePiece;

describe('contenu du parcours', () => {
  it('place chaque exercice dans un niveau, avec une explication pas à pas', () => {
    const ids = new Set<string>();
    TECHNICAL_EXERCISES.forEach((e) => {
      expect(ids.has(e.id)).toBe(false);
      ids.add(e.id);
      expect(e.pathLevel).toBeGreaterThanOrEqual(0);
      expect(e.pathLevel).toBeLessThan(PATH_LEVELS.length);
      expect(e.steps?.length ?? 0).toBeGreaterThan(0);
      if (e.notes.length === 0) expect(e.selfCheck?.length ?? 0).toBeGreaterThan(0);
    });
    PATH_LEVELS.forEach(({level}) => {
      expect(TECHNICAL_EXERCISES.some((e) => e.pathLevel === level)).toBe(true);
    });
  });

  it('remplit exactement chaque mesure selon la signature', () => {
    TECHNICAL_EXERCISES.forEach((e) => {
      const beatsPerMeasure = (e.timeSignature[0] * 4) / e.timeSignature[1];
      const byMeasure = new Map<number, number>();
      e.notes.forEach((n) => {
        byMeasure.set(n.measure, (byMeasure.get(n.measure) ?? 0) + n.durationBeats);
        // la note commence à sa place et ne déborde pas de la mesure
        expect(n.beatInMeasure - 1 + n.durationBeats).toBeLessThanOrEqual(beatsPerMeasure + 1e-9);
      });
      byMeasure.forEach((total, m) => {
        expect({id: e.id, m, total}).toEqual({id: e.id, m, total: beatsPerMeasure});
      });
    });
  });

  it('ne demande pas de vibrato à un exercice sans note vibrée', () => {
    TECHNICAL_EXERCISES.filter((e) => e.checks?.includes('vibrato')).forEach((e) => {
      expect(e.notes.some((n) => n.vibratoTarget)).toBe(true);
    });
  });
});

describe('progression', () => {
  it('commence par le niveau 0 et suit l’ordre des niveaux', () => {
    expect(nextPathExercise([], 0).pathLevel).toBe(0);
    expect(nextPathExercise([], 0).id).toBe(TECHNICAL_EXERCISES[0].id);
    const level0 = TECHNICAL_EXERCISES.filter((e) => e.pathLevel === 0).map((e) => e.id);
    expect(nextPathExercise(level0, 0).pathLevel).toBe(1);
    expect(currentLevel(level0, 0)).toBe(1);
  });

  it('respecte le point de départ choisi', () => {
    expect(nextPathExercise([], 3).pathLevel).toBe(3);
    const lv = levelProgress([], 3);
    expect(lv.slice(0, 3).every((l) => l.status === 'passe')).toBe(true);
    expect(lv[3].status).toBe('en_cours');
    expect(lv[4].status).toBe('a_venir');
  });

  it('recommande un exercice jouable, jamais un exercice à cocher', () => {
    const next = nextPlayableExercise([], 0);
    expect(next?.notes.length).toBeGreaterThan(0);
  });

  it('distingue validé et maîtrisé (2 jours différents)', () => {
    let entries = withPass([], 'tech-justesse-1', '2026-12-01');
    let v = validatedIds(entries);
    expect(exerciseState('tech-justesse-1', v, passDaysById(entries))).toBe('valide');
    entries = withPass(entries, 'tech-justesse-1', '2026-12-01');
    expect(exerciseState('tech-justesse-1', validatedIds(entries), passDaysById(entries))).toBe('valide');
    entries = withPass(entries, 'tech-justesse-1', '2026-12-03');
    v = validatedIds(entries);
    expect(exerciseState('tech-justesse-1', v, passDaysById(entries))).toBe('maitrise');
    // les jetons de jours ne comptent pas comme des exercices
    expect(v.size).toBe(1);
  });

  it('propose de revoir les exercices validés un autre jour', () => {
    const entries = withPass([], 'tech-justesse-1', '2026-12-01');
    expect(reviewCandidates(entries, '2026-12-01')).toEqual([]);
    expect(reviewCandidates(entries, '2026-12-02').map((e) => e.id)).toEqual(['tech-justesse-1']);
  });
});

describe('révision mélangée des acquis', () => {
  const playable = TECHNICAL_EXERCISES.filter((e) => e.notes.length > 0);
  const pillars = [...new Set(playable.map((e) => e.pillar))];
  const onePerPillar = pillars.slice(0, 3).map((p) => playable.find((e) => e.pillar === p)!);

  it('mélange des familles différentes', () => {
    let entries: string[] = [];
    onePerPillar.forEach((e) => (entries = withPass(entries, e.id, '2026-12-01')));
    const sameFamily = playable.filter((e) => e.pillar === onePerPillar[0].pillar).slice(1, 3);
    sameFamily.forEach((e) => (entries = withPass(entries, e.id, '2026-12-01')));
    const review = interleavedReview(entries, '2026-12-02');
    expect(review.length).toBe(4);
    expect(new Set(review.slice(0, 3).map((e) => e.pillar)).size).toBe(3);
    for (let i = 1; i < review.length; i++) expect(review[i].pillar).not.toBe(review[i - 1].pillar);
  });

  it('ramène un acquis maîtrisé oublié depuis une semaine, pas avant', () => {
    const ex = onePerPillar[0];
    let entries = withPass([], ex.id, '2026-11-20');
    entries = withPass(entries, ex.id, '2026-11-21');
    expect(interleavedReview(entries, '2026-11-25')).toEqual([]);
    const later = `2026-11-${21 + MASTERED_REVIEW_AFTER_DAYS}`;
    expect(interleavedReview(entries, later).map((e) => e.id)).toEqual([ex.id]);
  });
});

describe('conditions de validation d’un exercice', () => {
  const evalOk = {
    articulation: {normalized: 90} as never,
    dynamics: {normalized: 90} as never,
  };
  const base = {
    phrasePassed: true,
    evaluation: evalOk,
    noteMetrics: [] as NotePerformanceMetric[],
    playMode: 'metronome' as const,
    isLoop: false,
  };

  it('valide une prise entière au tempo', () => {
    const piece = byId('tech-justesse-1');
    expect(checkExerciseRequirements({...base, piece, playedBpm: piece.targetBpm}).validates).toBe(true);
  });

  it('refuse une boucle d’une mesure, un tempo trop lent ou le mode attente', () => {
    const piece = byId('tech-justesse-1');
    expect(checkExerciseRequirements({...base, piece, playedBpm: piece.targetBpm, isLoop: true}).validates).toBe(false);
    expect(checkExerciseRequirements({...base, piece, playedBpm: 44}).validates).toBe(false);
    expect(
      checkExerciseRequirements({...base, piece, playedBpm: piece.targetBpm, playMode: 'wait'}).validates,
    ).toBe(false);
  });

  it('exige le vibrato sur un exercice de vibrato', () => {
    const piece = byId('tech-vibrato-1');
    const metric = (noteId: string, rate: number) =>
      ({noteId, detectedSamples: 10, vibratoRateHz: rate}) as NotePerformanceMetric;
    const without = piece.notes.map((n) => metric(n.id, 0));
    const withVib = piece.notes.map((n) => metric(n.id, 5.5));
    expect(
      checkExerciseRequirements({...base, piece, playedBpm: piece.targetBpm, noteMetrics: without}).validates,
    ).toBe(false);
    expect(
      checkExerciseRequirements({...base, piece, playedBpm: piece.targetBpm, noteMetrics: withVib}).validates,
    ).toBe(true);
  });

  it('exige les coups d’archet sur un exercice d’archet', () => {
    const piece = byId('tech-archet-2');
    const weak = {...evalOk, articulation: {normalized: 40} as never};
    const res = checkExerciseRequirements({...base, piece, playedBpm: piece.targetBpm, evaluation: weak});
    expect(res.validates).toBe(false);
    expect(res.missing.length).toBe(1);
  });
});

describe('exercices ajoutés après coup', () => {
  it('les variations rythmiques des niveaux 0 et 1 ne renvoient pas un élève du niveau 3 aux cordes à vide', () => {
    const niveau3 = TECHNICAL_EXERCISES.filter((e) => e.pathLevel === 3 && !LATER_ADDITIONS.has(e.id));
    const eleve = [
      ...TECHNICAL_EXERCISES.filter((e) => (e.pathLevel ?? 0) <= 2 && !LATER_ADDITIONS.has(e.id)).map((e) => e.id),
      niveau3[0].id,
    ];
    expect(currentLevel(eleve, 0)).toBe(3);
    expect(nextPathExercise(eleve, 0).pathLevel).toBe(3);
    const lv = levelProgress(eleve, 0);
    expect(lv.find((l) => l.level === 0)?.status).toBe('termine');
    expect(lv.find((l) => l.level === 1)?.status).toBe('termine');
  });


  // Élève qui avait tout validé jusqu'au niveau 5, et commencé le 6, avant l'ajout des exercices.
  const niveau6 = TECHNICAL_EXERCISES.filter((e) => e.pathLevel === 6);
  const ancien = [
    ...TECHNICAL_EXERCISES.filter((e) => (e.pathLevel ?? 0) <= 5 && !LATER_ADDITIONS.has(e.id)).map((e) => e.id),
    niveau6[0].id,
  ];

  it('ne font pas reculer le niveau en cours', () => {
    expect(currentLevel(ancien, 0)).toBe(6);
    const lv = levelProgress(ancien, 0);
    expect(lv.find((l) => l.level === 2)?.status).toBe('termine');
  });

  it('ne deviennent pas « le prochain exercice » d’un niveau dépassé', () => {
    expect(nextPathExercise(ancien, 0).id).toBe(niveau6[1].id);
  });

  it('restent proposés à qui est encore à leur niveau', () => {
    const fin5 = TECHNICAL_EXERCISES.filter((e) => (e.pathLevel ?? 0) <= 5 && !LATER_ADDITIONS.has(e.id)).map(
      (e) => e.id,
    );
    expect(currentLevel(fin5, 0)).toBe(5);
    expect(nextPathExercise(fin5, 0).id).toBe('path-5-sol-mineur-2oct');
  });

  it('restent dans le parcours d’un élève qui n’a pas encore atteint leur niveau', () => {
    const debutant = TECHNICAL_EXERCISES.filter((e) => (e.pathLevel ?? 0) <= 1).map((e) => e.id);
    const lv = levelProgress(debutant, 0);
    expect(lv.find((l) => l.level === 2)?.total).toBe(exercisesOfLevel(2).length);
    expect(exercisesOfLevel(2).some((e) => e.id === 'path-2-resonance')).toBe(true);
  });
});

