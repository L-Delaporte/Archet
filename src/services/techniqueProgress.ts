/**
 * Progression dans le parcours technique.
 *
 * La liste « exercices validés » (completedExercises, synchronisée par union) contient :
 * - l'identifiant seul (`tech-justesse-1`) quand l'exercice est validé ;
 * - un jeton `identifiant@AAAA-MM-JJ` pour chaque jour où il a été réussi.
 * Un exercice est « maîtrisé » quand il a été réussi sur MASTERY_DAYS jours différents.
 */
import {LATER_ADDITIONS, MAX_PATH_LEVEL, PATH_LEVELS, TECHNICAL_EXERCISES} from '../data/techniquePath';
import type {
  ExerciseCheck,
  NotePerformanceMetric,
  PracticePlayMode,
  ScorePiece,
  TeacherEvaluation,
} from '../types';

export const MASTERY_DAYS = 2;
/** Part minimale du tempo demandé pour valider l'étape. */
export const TEMPO_RATIO_TO_VALIDATE = 0.9;
const MIN_CHECK_PCT = 60;
const MIN_VIBRATO_RATIO = 0.5;

const DAY_SEP = '@';

export function localDayKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function passToken(id: string, day: string = localDayKey()): string {
  return `${id}${DAY_SEP}${day}`;
}

/** Identifiants des exercices validés (sans les jetons de jours). */
export function validatedIds(entries: string[]): Set<string> {
  return new Set(entries.filter((e) => !e.includes(DAY_SEP)));
}

/** Jours de réussite par exercice. */
export function passDaysById(entries: string[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  entries.forEach((e) => {
    const i = e.lastIndexOf(DAY_SEP);
    if (i <= 0) return;
    const id = e.slice(0, i);
    const day = e.slice(i + 1);
    const list = map.get(id) ?? [];
    if (!list.includes(day)) list.push(day);
    map.set(id, list);
  });
  map.forEach((list) => list.sort());
  return map;
}

/** Ajoute une réussite du jour : l'exercice devient validé, et le jour compte pour la maîtrise. */
export function withPass(entries: string[], id: string, day: string = localDayKey()): string[] {
  const set = new Set(entries);
  set.add(id);
  set.add(passToken(id, day));
  return Array.from(set);
}

export type ExerciseState = 'a_faire' | 'valide' | 'maitrise';

export function exerciseState(id: string, validated: Set<string>, days: Map<string, string[]>): ExerciseState {
  if (!validated.has(id)) return 'a_faire';
  // Une validation sans jour (ancienne version, exercice coché soi-même) compte pour un jour.
  const count = Math.max(1, days.get(id)?.length ?? 0);
  return count >= MASTERY_DAYS ? 'maitrise' : 'valide';
}

export type ExerciseFilter = (e: ScorePiece) => boolean;
const ALL: ExerciseFilter = () => true;

export function exercisesOfLevel(level: number, filter: ExerciseFilter = ALL): ScorePiece[] {
  return TECHNICAL_EXERCISES.filter((e) => (e.pathLevel ?? 0) === level && filter(e));
}

export function clampStartLevel(level: number | undefined): number {
  if (typeof level !== 'number' || !Number.isFinite(level)) return 0;
  return Math.max(0, Math.min(MAX_PATH_LEVEL, Math.round(level)));
}

export type LevelStatus = 'passe' | 'termine' | 'en_cours' | 'a_venir';

export interface LevelProgress {
  level: number;
  status: LevelStatus;
  done: number;
  total: number;
}

/**
 * Exercice ajouté au parcours après coup, dans un niveau que l'élève a déjà dépassé (il a validé
 * un exercice d'un niveau plus haut) : il ne doit ni rouvrir ce niveau ni devenir « le prochain ».
 */
function isSkippedAddition(e: ScorePiece, validated: Set<string>): boolean {
  if (!LATER_ADDITIONS.has(e.id) || validated.has(e.id)) return false;
  const level = e.pathLevel ?? 0;
  return TECHNICAL_EXERCISES.some((o) => (o.pathLevel ?? 0) > level && validated.has(o.id));
}

/**
 * Statut de chaque niveau. Les niveaux sous le point de départ choisi sont « passés ».
 * Le premier niveau non terminé est « en cours » ; les suivants sont « à venir ».
 */
export function levelProgress(
  entries: string[],
  startLevel: number,
  filter: ExerciseFilter = ALL,
): LevelProgress[] {
  const validated = validatedIds(entries);
  let currentFound = false;
  return PATH_LEVELS.map(({level}) => {
    const list = exercisesOfLevel(level, filter);
    const done = list.filter((e) => validated.has(e.id)).length;
    const required = list.filter((e) => !isSkippedAddition(e, validated)).length;
    const doneRequired = list.filter((e) => validated.has(e.id) && !isSkippedAddition(e, validated)).length;
    let status: LevelStatus;
    if (doneRequired === required) status = 'termine';
    else if (level < startLevel) status = 'passe';
    else if (!currentFound) {
      status = 'en_cours';
      currentFound = true;
    } else status = 'a_venir';
    return {level, status, done, total: list.length};
  });
}

/** Niveau en cours (le premier non terminé à partir du point de départ). */
export function currentLevel(entries: string[], startLevel: number, filter: ExerciseFilter = ALL): number {
  const cur = levelProgress(entries, startLevel, filter).find(
    (l) => l.status === 'en_cours' && l.total > 0,
  );
  return cur?.level ?? MAX_PATH_LEVEL;
}

/** Prochain exercice du parcours, à partir du point de départ. */
export function nextPathExercise(
  entries: string[],
  startLevel: number,
  filter: ExerciseFilter = ALL,
): ScorePiece {
  const validated = validatedIds(entries);
  const list = TECHNICAL_EXERCISES.filter(filter);
  return (
    list.find((e) => (e.pathLevel ?? 0) >= startLevel && !validated.has(e.id) && !isSkippedAddition(e, validated)) ??
    list.find((e) => (e.pathLevel ?? 0) >= startLevel && !validated.has(e.id)) ??
    list.find((e) => !validated.has(e.id)) ??
    list[list.length - 1] ??
    TECHNICAL_EXERCISES[0]
  );
}

/** Prochain exercice jouable dans le Studio (pour les recommandations automatiques). */
export function nextPlayableExercise(
  entries: string[],
  startLevel: number,
  filter: (e: ScorePiece) => boolean = () => true,
): ScorePiece | undefined {
  const validated = validatedIds(entries);
  const playable = TECHNICAL_EXERCISES.filter((e) => e.notes.length > 0 && filter(e));
  return (
    playable.find((e) => (e.pathLevel ?? 0) >= startLevel && !validated.has(e.id) && !isSkippedAddition(e, validated)) ??
    playable.find((e) => (e.pathLevel ?? 0) >= startLevel && !validated.has(e.id)) ??
    playable.find((e) => !validated.has(e.id))
  );
}

/**
 * Exercices à revoir : validés mais pas encore maîtrisés, réussis pour la dernière fois
 * avant aujourd'hui. Les plus anciens d'abord.
 */
export function reviewCandidates(entries: string[], today: string = localDayKey(), max = 2): ScorePiece[] {
  const validated = validatedIds(entries);
  const days = passDaysById(entries);
  return TECHNICAL_EXERCISES.filter((e) => {
    if (e.notes.length === 0) return false;
    if (exerciseState(e.id, validated, days) !== 'valide') return false;
    const list = days.get(e.id) ?? [];
    const last = list[list.length - 1];
    return !last || last < today;
  })
    .sort((a, b) => {
      const la = days.get(a.id)?.slice(-1)[0] ?? '';
      const lb = days.get(b.id)?.slice(-1)[0] ?? '';
      return la.localeCompare(lb);
    })
    .slice(0, max);
}

/** Un acquis maîtrisé revient en révision après ce nombre de jours sans être rejoué. */
export const MASTERED_REVIEW_AFTER_DAYS = 7;

function daysBetween(a: string, b: string): number {
  return Math.round((Date.parse(`${b}T12:00:00`) - Date.parse(`${a}T12:00:00`)) / 86_400_000);
}

/**
 * Révision mélangée (Carter & Grahn 2016) : 3 ou 4 acquis de familles différentes, à jouer
 * à la suite plutôt qu'en bloc. D'abord ceux qui restent à maîtriser (les plus anciens),
 * puis les acquis maîtrisés pas rejoués depuis une semaine. Jamais deux exercices de la
 * même famille à la suite.
 */
export function interleavedReview(entries: string[], today: string = localDayKey(), max = 4): ScorePiece[] {
  const validated = validatedIds(entries);
  const days = passDaysById(entries);
  const lastDay = (id: string) => days.get(id)?.slice(-1)[0] ?? '';
  const due = TECHNICAL_EXERCISES.filter((e) => {
    if (e.notes.length === 0) return false;
    const state = exerciseState(e.id, validated, days);
    const last = lastDay(e.id);
    if (state === 'valide') return !last || last < today;
    if (state === 'maitrise') return !last || daysBetween(last, today) >= MASTERED_REVIEW_AFTER_DAYS;
    return false;
  }).sort((a, b) => {
    const sa = exerciseState(a.id, validated, days) === 'valide' ? 0 : 1;
    const sb = exerciseState(b.id, validated, days) === 'valide' ? 0 : 1;
    return sa - sb || lastDay(a.id).localeCompare(lastDay(b.id));
  });

  // Une famille par tour, pour mélanger justesse, archet, gammes…
  const picked: ScorePiece[] = [];
  const usedPillars = new Set<string>();
  for (const e of due) {
    if (picked.length >= max) break;
    if (usedPillars.has(e.pillar)) continue;
    picked.push(e);
    usedPillars.add(e.pillar);
  }
  for (const e of due) {
    if (picked.length >= max) break;
    if (picked.includes(e)) continue;
    const prev = picked[picked.length - 1];
    if (prev && prev.pillar === e.pillar) continue;
    picked.push(e);
  }
  return picked;
}

/** Tempo minimal pour valider l'étape. */
export function tempoToValidate(piece: ScorePiece): number {
  return Math.round(piece.targetBpm * TEMPO_RATIO_TO_VALIDATE);
}

export interface ExerciseRequirementResult {
  /** L'exercice entier est validé par cette prise. */
  validates: boolean;
  /** Ce qui manque, en phrases simples (vide si validé ou si la phrase elle-même échoue). */
  missing: string[];
}

/**
 * Une prise valide l'exercice si : la phrase est réussie au niveau d'exigence choisi, elle a été
 * jouée en entier (pas une boucle d'une mesure), au tempo demandé (ou presque) avec le métronome
 * ou en mode souple, et ce que l'exercice travaille (vibrato, coups d'archet, nuances) est réussi.
 */
export function checkExerciseRequirements(params: {
  piece: ScorePiece;
  phrasePassed: boolean;
  evaluation: Pick<TeacherEvaluation, 'articulation' | 'dynamics'>;
  noteMetrics: NotePerformanceMetric[];
  playedBpm: number;
  playMode: PracticePlayMode;
  isLoop: boolean;
}): ExerciseRequirementResult {
  const {piece, phrasePassed, evaluation, noteMetrics, playedBpm, playMode, isLoop} = params;
  if (piece.source !== 'technique') return {validates: phrasePassed && !isLoop, missing: []};
  const missing: string[] = [];
  if (isLoop) {
    missing.push('rejouez l’exercice en entier (la boucle ne travaille qu’une mesure)');
  }
  if (playMode === 'wait') {
    missing.push('jouez avec le métronome ou en mode souple (le mode « attendre la note » ne compte pas le rythme)');
  }
  const minBpm = tempoToValidate(piece);
  if (playedBpm < minBpm) {
    missing.push(`montez le tempo à ${minBpm} au moins (vous étiez à ${playedBpm})`);
  }
  (piece.checks ?? []).forEach((check: ExerciseCheck) => {
    if (check === 'articulation' && evaluation.articulation.normalized < MIN_CHECK_PCT) {
      missing.push('soignez les coups d’archet (notes liées, séparées ou rebondies)');
    }
    if (check === 'dynamics' && evaluation.dynamics.normalized < MIN_CHECK_PCT) {
      missing.push('contrastez davantage piano et forte');
    }
    if (check === 'vibrato') {
      const targets = new Set(piece.notes.filter((n) => n.vibratoTarget).map((n) => n.id));
      const metrics = noteMetrics.filter((m) => targets.has(m.noteId) && m.detectedSamples > 0);
      const withVibrato = metrics.filter((m) => m.vibratoRateHz >= 3).length;
      if (metrics.length === 0 || withVibrato / metrics.length < MIN_VIBRATO_RATIO) {
        missing.push('faites entendre le vibrato sur les notes marquées');
      }
    }
  });
  return {validates: phrasePassed && missing.length === 0, missing: phrasePassed ? missing : []};
}
