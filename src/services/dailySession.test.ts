import {describe, expect, it} from 'vitest';
import {REPERTOIRE_PATH} from '../data/repertoirePath';
import {TECHNICAL_EXERCISES} from '../data/techniquePath';
import type {PracticeSessionRecord, ScorePiece} from '../types';
import {buildDailySession, entriesBefore, nextSessionStep, type SessionStep} from './dailySession';
import {applyVariation, baseExerciseId, canVary, variationsFor} from './scaleVariations';
import {passToken, reviewCandidates, withPass} from './techniqueProgress';

const now = new Date(2026, 11, 22, 10);
const today = '2026-12-22';
const upTo = (level: number) => TECHNICAL_EXERCISES.filter((e) => (e.pathLevel ?? 0) <= level).map((e) => e.id);
const base = {startLevel: 0, repertoire: REPERTOIRE_PATH, history: [] as PracticeSessionRecord[], now};
const kinds = (s: SessionStep[]) => s.map((x) => x.kind);
const record = (pieceId: string, dateIso: string, passed: boolean) =>
  ({id: pieceId + dateIso, pieceId, dateIso, passed}) as PracticeSessionRecord;

describe('séance du jour', () => {
  it('commence simplement pour un débutant : un geste, un exercice à jouer, un air', () => {
    const s = buildDailySession({...base, completedExercises: []});
    expect(s[0]).toMatchObject({kind: 'nouveau', done: false});
    expect(s.some((x) => x.kind === 'nouveau' && x.piece.notes.length > 0)).toBe(true);
    expect(s.find((x) => x.kind === 'morceau')?.piece.pathLevel).toBe(0);
    expect(kinds(s)).not.toContain('gamme');
  });

  it('enchaîne échauffement, gamme, nouveau, révision et morceau à un niveau plus avancé', () => {
    const done = upTo(3).flatMap((id) => [id, passToken(id, '2026-12-01')]);
    const s = buildDailySession({...base, completedExercises: done});
    expect(kinds(s)).toEqual(['echauffement', 'gamme', 'nouveau', 'revision', 'morceau']);
    expect(s[2].piece.pathLevel).toBe(4);
    expect(s.reduce((a, x) => a + x.minutes, 0)).toBe(20);
  });

  it('respecte la durée choisie', () => {
    const done = upTo(3).flatMap((id) => [id, passToken(id, '2026-12-01')]);
    const total = (length: 'courte' | 'longue') =>
      buildDailySession({...base, completedExercises: done, length}).reduce((a, x) => a + x.minutes, 0);
    expect(total('courte')).toBe(10);
    expect(total('longue')).toBe(40);
  });

  it('ne change pas quand une étape est réussie dans la journée : elle est seulement cochée', () => {
    let done = upTo(3).flatMap((id) => [id, passToken(id, '2026-12-01')]);
    const matin = buildDailySession({...base, completedExercises: done});
    const nouveau = matin.find((x) => x.kind === 'nouveau') as SessionStep;
    done = withPass(done, nouveau.piece.id, today);
    const midi = buildDailySession({...base, completedExercises: done});
    expect(midi.map((x) => x.piece.id)).toEqual(matin.map((x) => x.piece.id));
    expect(midi.find((x) => x.kind === 'nouveau')?.done).toBe(true);
    expect(nextSessionStep(midi, nouveau.piece.id)?.kind).toBe('echauffement');
  });

  it('coche le morceau dès qu’il est joué, mais le nouvel exercice seulement s’il est réussi', () => {
    const matin = buildDailySession({...base, completedExercises: upTo(2)});
    const at = new Date(2026, 11, 22, 9).toISOString();
    const history = matin.map((x) => record(baseExerciseId(x.piece.id), at, false));
    const midi = buildDailySession({...base, completedExercises: upTo(2), history});
    expect(midi.find((x) => x.kind === 'morceau')?.done).toBe(true);
    expect(midi.find((x) => x.kind === 'nouveau')?.done).toBe(false);
  });

  it('reprend le morceau en cours de l’élève, et place le point de cours avant le nouvel exercice', () => {
    const mine = {...REPERTOIRE_PATH[0], id: 'perso', title: 'Mon morceau', pathLevel: undefined} as ScorePiece;
    const s = buildDailySession({
      ...base,
      completedExercises: upTo(1),
      repertoire: [...REPERTOIRE_PATH, mine],
      history: [record('perso', new Date(2026, 11, 20).toISOString(), false)],
      lesson: {piece: REPERTOIRE_PATH[1], loopMeasure: 3, title: 'Archet plus lent'},
    });
    expect(s.find((x) => x.kind === 'morceau')?.piece.id).toBe('perso');
    expect(kinds(s).indexOf('cours')).toBeLessThan(kinds(s).indexOf('nouveau'));
  });

  it('propose encore une séance quand tout le parcours est validé', () => {
    const s = buildDailySession({...base, completedExercises: upTo(7)});
    expect(kinds(s)).not.toContain('nouveau');
    expect(s.length).toBeGreaterThanOrEqual(3);
  });

  it('retrouve l’état du matin', () => {
    expect(entriesBefore(['a', `a@${today}`, 'b', 'b@2026-12-01', `b@${today}`, 'c'], today)).toEqual([
      'b',
      'b@2026-12-01',
      'c',
    ]);
  });
});

describe('révisions espacées', () => {
  const id = 'tech-justesse-1';
  const with_ = (...d: string[]) => [id, ...d.map((x) => passToken(id, x))];
  const due = (entries: string[], day: string) => reviewCandidates(entries, day).some((e) => e.id === id);

  it('espace de plus en plus les révisions, sans jamais abandonner un exercice maîtrisé', () => {
    expect(due(with_('2026-12-01'), '2026-12-02')).toBe(true);
    const deux = with_('2026-12-01', '2026-12-02');
    expect(due(deux, '2026-12-04')).toBe(false);
    expect(due(deux, '2026-12-05')).toBe(true);
    const trois = [...deux, passToken(id, '2026-12-05')];
    expect(due(trois, '2026-12-11')).toBe(false);
    expect(due(trois, '2026-12-12')).toBe(true);
  });

  it('laisse de côté les exercices maîtrisés bien en dessous du niveau', () => {
    const deux = with_('2026-12-01', '2026-12-02');
    expect(reviewCandidates(deux, '2026-12-20', 2, 6)).toEqual([]);
    expect(reviewCandidates(deux, '2026-12-20', 2, 3).length).toBe(1);
  });
});

describe('variantes de gammes', () => {
  const scales = TECHNICAL_EXERCISES.filter(canVary);

  it('couvre les gammes du parcours', () => {
    expect(scales.length).toBeGreaterThan(10);
    expect(variationsFor(scales[0], 1)).toEqual([]);
  });

  it('garde les mêmes notes, des mesures complètes et des liaisons fermées', () => {
    const total = (p: ScorePiece, m: number) =>
      p.notes.filter((n) => n.measure === m).reduce((a, n) => a + n.durationBeats, 0);
    scales.forEach((p) =>
      variationsFor(p, 7).forEach((v) => {
        const q = applyVariation(p, v.id);
        expect(baseExerciseId(q.id)).toBe(p.id);
        expect(q.notes.map((n) => n.midi)).toEqual(p.notes.map((n) => n.midi));
        new Set(p.notes.map((n) => n.measure)).forEach((m) => expect(total(q, m)).toBeCloseTo(total(p, m)));
        q.notes.forEach((n, i) => {
          const next = q.notes[i + 1];
          if (next && next.measure === n.measure) {
            expect(next.beatInMeasure).toBeCloseTo(n.beatInMeasure + n.durationBeats);
          }
        });
        expect(q.notes.filter((n) => n.slurStart).length).toBe(q.notes.filter((n) => n.slurEnd).length);
        expect(q.notes).not.toEqual(p.notes);
      }),
    );
  });
});
