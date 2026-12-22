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
 * Jours à attendre avant de revoir un exercice, selon le nombre de jours où il a été réussi :
 * le lendemain, puis de plus en plus tard. Un exercice maîtrisé n'est donc jamais abandonné.
 */
export const REVIEW_INTERVALS = [1, 3, 7, 14, 30, 60];
/** Au-delà de cet écart de niveaux, un vieil exercice maîtrisé n'est plus proposé en révision. */
const REVIEW_LEVEL_SPAN = 3;

function daysBetween(from: string, to: string): number {
  const t = (day: string) => {
    const [y, m, d] = day.split('-').map(Number);
    return Date.UTC(y, m - 1, d);
  };
  return Math.round((t(to) - t(from)) / 86_400_000);
}

/** Retard de la révision, en proportion de l'intervalle prévu (1 = c'est aujourd'hui), ou null. */
export function reviewUrgency(id: string, days: Map<string, string[]>, today: string): number | null {
  const list = days.get(id) ?? [];
  const last = list[list.length - 1];
  // Validé sans date (ancienne version, niveaux déjà acquis) : à vérifier une fois, sans urgence.
  if (!last) return 1;
  const interval = REVIEW_INTERVALS[Math.min(list.length, REVIEW_INTERVALS.length) - 1];
  const elapsed = daysBetween(last, today);
  return elapsed >= interval ? elapsed / interval : null;
}

/**
 * Exercices à revoir aujourd'hui. Les exercices pas encore maîtrisés passent d'abord, puis les
 * plus en retard ; deux révisions de suite ne travaillent pas le même domaine si on peut l'éviter.
 */
export function reviewCandidates(
  entries: string[],
  today: string = localDayKey(),
  max = 2,
  level = 0,
): ScorePiece[] {
  const validated = validatedIds(entries);
  const days = passDaysById(entries);
  const due = TECHNICAL_EXERCISES.flatMap((e) => {
    // Un exercice à cocher ne revient que si le micro peut aider à le vérifier (doubles cordes).
    if ((e.notes.length === 0 && !e.doubleStops?.length) || !validated.has(e.id)) return [];
    const urgency = reviewUrgency(e.id, days, today);
    if (urgency === null) return [];
    const mastered = exerciseState(e.id, validated, days) === 'maitrise';
    if (mastered && (e.pathLevel ?? 0) < level - REVIEW_LEVEL_SPAN) return [];
    return [{e, urgency, mastered, dated: days.has(e.id)}];
  }).sort(
    (a, b) =>
      Number(a.mastered) - Number(b.mastered) ||
      Number(b.dated) - Number(a.dated) ||
      b.urgency - a.urgency,
  );
  const out: ScorePiece[] = [];
  while (out.length < max && due.length > 0) {
    const previous = out[out.length - 1]?.pillar;
    const i = Math.max(0, due.findIndex((d) => d.e.pillar !== previous));
    out.push(due.splice(i, 1)[0].e);
  }
  return out;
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
