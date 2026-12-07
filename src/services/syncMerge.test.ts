import {describe, expect, it} from 'vitest';
import {DEFAULT_SETTINGS, INITIAL_LESSON_REPORTS, STARTER_REPERTOIRE} from '../data/curriculum';
import type {PracticeSessionRecord, ScorePiece} from '../types';
import {
  HISTORY_LIMIT,
  lessonKey,
  mergeSnapshots,
  scoreKey,
  snapshotsEqual,
  stableStringify,
  stampListChanges,
  type SyncSnapshot,
} from './syncMerge';

const T1 = '2026-12-01T10:00:00.000Z';
const T2 = '2026-12-02T10:00:00.000Z';
const T3 = '2026-12-03T10:00:00.000Z';
const NOW = '2026-12-06T10:00:00.000Z';

function piece(id: string, title = id): ScorePiece {
  return {...STARTER_REPERTOIRE[0], id, title};
}

function session(id: string, dateIso: string): PracticeSessionRecord {
  return {
    id,
    pieceId: 'p',
    pieceTitle: 'P',
    pillar: 'justesse',
    dateIso,
    referenceA4Hz: 440,
    intonationPct: 80,
    dynamicsPct: 70,
    articulationPct: 75,
    passed: true,
  };
}

function snap(partial: Partial<SyncSnapshot>): SyncSnapshot {
  return {
    schemaVersion: 2,
    exportedAt: T1,
    settings: {...DEFAULT_SETTINGS},
    repertoire: [],
    lessons: [],
    history: [],
    completedExercises: [],
    clock: {},
    ...partial,
  };
}

describe('stableStringify', () => {
  it('ignore l’ordre des clés et les valeurs undefined', () => {
    expect(stableStringify({b: 1, a: {d: undefined, c: [1, 2]}})).toBe(
      stableStringify({a: {c: [1, 2]}, b: 1}),
    );
  });
});

describe('stampListChanges', () => {
  it('date les ajouts et modifications, marque les suppressions', () => {
    const before = [piece('a'), piece('b')];
    const after = [piece('a', 'A modifié'), piece('c')];
    const clock = stampListChanges({[scoreKey('a')]: {t: T1}}, scoreKey, before, after, NOW);
    expect(clock[scoreKey('a')]).toEqual({t: NOW});
    expect(clock[scoreKey('c')]).toEqual({t: NOW});
    expect(clock[scoreKey('b')]).toEqual({t: NOW, deleted: true});
  });

  it('ne touche pas aux éléments inchangés', () => {
    const list = [piece('a')];
    const clock = stampListChanges({[scoreKey('a')]: {t: T1}}, scoreKey, list, [piece('a')], NOW);
    expect(clock[scoreKey('a')]).toEqual({t: T1});
  });
});

describe('mergeSnapshots', () => {
  it('garde la version la plus récente de chaque partition', () => {
    const local = snap({repertoire: [piece('a', 'local')], clock: {[scoreKey('a')]: {t: T2}}});
    const remote = snap({repertoire: [piece('a', 'drive')], clock: {[scoreKey('a')]: {t: T3}}});
    expect(mergeSnapshots(local, remote, NOW).repertoire[0].title).toBe('drive');
    expect(mergeSnapshots(remote, local, NOW).repertoire[0].title).toBe('drive');
  });

  it('fait l’union des partitions ajoutées sur chaque appareil', () => {
    const local = snap({repertoire: [piece('a')], clock: {[scoreKey('a')]: {t: T1}}});
    const remote = snap({repertoire: [piece('b')], clock: {[scoreKey('b')]: {t: T1}}});
    const merged = mergeSnapshots(local, remote, NOW);
    expect(merged.repertoire.map((p) => p.id)).toEqual(['b', 'a']);
  });

  it('une suppression plus récente l’emporte sur une ancienne modification', () => {
    const local = snap({repertoire: [], clock: {[scoreKey('a')]: {t: T3, deleted: true}}});
    const remote = snap({repertoire: [piece('a')], clock: {[scoreKey('a')]: {t: T2}}});
    const merged = mergeSnapshots(local, remote, NOW);
    expect(merged.repertoire).toEqual([]);
    expect(merged.clock[scoreKey('a')]).toEqual({t: T3, deleted: true});
  });

  it('une modification plus récente fait revivre un élément supprimé', () => {
    const local = snap({lessons: [], clock: {[lessonKey('l1')]: {t: T1, deleted: true}}});
    const lesson = {...INITIAL_LESSON_REPORTS[0], id: 'l1'};
    const remote = snap({lessons: [lesson], clock: {[lessonKey('l1')]: {t: T2}}});
    expect(mergeSnapshots(local, remote, NOW).lessons.map((l) => l.id)).toEqual(['l1']);
  });

  it('supprime sur un nouvel appareil le contenu de démarrage effacé ailleurs', () => {
    const starter = STARTER_REPERTOIRE[0];
    const freshDevice = snap({repertoire: [starter], clock: {}});
    const remote = snap({repertoire: [], clock: {[scoreKey(starter.id)]: {t: T1, deleted: true}}});
    expect(mergeSnapshots(freshDevice, remote, NOW).repertoire).toEqual([]);
  });

  it('fusionne les réglages selon leur date mais garde les champs propres à l’appareil', () => {
    const local = snap({
      settings: {...DEFAULT_SETTINGS, referenceA4Hz: 440, lastExportIso: T1, cloudProvider: 'google_drive'},
      clock: {settings: {t: T1}},
    });
    const remote = snap({
      settings: {...DEFAULT_SETTINGS, referenceA4Hz: 442, lastExportIso: T3, cloudProvider: 'local_only'},
      clock: {settings: {t: T2}},
    });
    const merged = mergeSnapshots(local, remote, NOW);
    expect(merged.settings.referenceA4Hz).toBe(442);
    expect(merged.settings.lastExportIso).toBe(T1);
    expect(merged.settings.cloudProvider).toBe('google_drive');
  });

  it('fait l’union de l’historique (sans doublon, du plus récent au plus ancien, HISTORY_LIMIT max)', () => {
    const total = HISTORY_LIMIT + 10;
    const many = Array.from({length: total}, (_, i) =>
      session(`s${i}`, new Date(Date.UTC(2026, 0, 1, 0, i)).toISOString()),
    );
    const local = snap({history: many.slice(0, 600)});
    const remote = snap({history: many.slice(550)});
    const merged = mergeSnapshots(local, remote, NOW);
    expect(merged.history).toHaveLength(HISTORY_LIMIT);
    expect(new Set(merged.history.map((h) => h.id)).size).toBe(HISTORY_LIMIT);
    expect(merged.history[0].id).toBe(`s${total - 1}`);
  });

  it('fait l’union des exercices validés', () => {
    const merged = mergeSnapshots(
      snap({completedExercises: ['a', 'b']}),
      snap({completedExercises: ['b', 'c']}),
      NOW,
    );
    expect(merged.completedExercises.sort()).toEqual(['a', 'b', 'c']);
  });

  it('est stable : refusionner le résultat ne change rien', () => {
    const local = snap({repertoire: [piece('a')], clock: {[scoreKey('a')]: {t: T1}}});
    const remote = snap({repertoire: [piece('b')], clock: {[scoreKey('b')]: {t: T2}}});
    const once = mergeSnapshots(local, remote, NOW);
    const twice = mergeSnapshots(once, remote, NOW);
    expect(snapshotsEqual(once, twice)).toBe(true);
  });
});

describe('marques de suppression anciennes', () => {
  it('oublie une suppression de plus de 180 jours, garde les récentes', () => {
    const local = snap({
      repertoire: [],
      clock: {
        [scoreKey('vieux')]: {t: '2026-05-01T00:00:00.000Z', deleted: true},
        [scoreKey('recent')]: {t: T1, deleted: true},
      },
    });
    const merged = mergeSnapshots(local, snap({repertoire: [], clock: {}}), NOW);
    expect(merged.clock[scoreKey('vieux')]).toBeUndefined();
    expect(merged.clock[scoreKey('recent')]).toEqual({t: T1, deleted: true});
  });

  it('une suppression ancienne gagne encore une dernière fois avant d’être oubliée', () => {
    const local = snap({repertoire: [], clock: {[scoreKey('p')]: {t: '2026-01-01T00:00:00.000Z', deleted: true}}});
    const remote = snap({repertoire: [piece('p')], clock: {[scoreKey('p')]: {t: '2025-12-01T00:00:00.000Z'}}});
    const merged = mergeSnapshots(local, remote, NOW);
    expect(merged.repertoire.map((p) => p.id)).not.toContain('p');
    expect(merged.clock[scoreKey('p')]).toBeUndefined();
  });
});
