/**
 * Séance du jour : échauffement, gamme, exercice nouveau, révisions, morceau.
 *
 * La séance se calcule à partir de ce que l'élève savait faire AVANT aujourd'hui : elle ne change
 * donc pas quand une étape est réussie, et elle est la même sur tous ses appareils, sans rien
 * enregistrer de plus. Ce qui a été joué aujourd'hui sert seulement à cocher les étapes.
 */
import {TECHNICAL_EXERCISES} from '../data/techniquePath';
import type {PracticeSessionRecord, ScorePiece} from '../types';
import {applyVariation, baseExerciseId, variationsFor} from './scaleVariations';
import {
  currentLevel,
  exerciseState,
  localDayKey,
  nextPathExercise,
  nextPlayableExercise,
  passDaysById,
  reviewCandidates,
  validatedIds,
} from './techniqueProgress';

export type SessionLength = 'courte' | 'normale' | 'longue';

export const SESSION_LENGTHS: Array<{id: SessionLength; label: string; minutes: number}> = [
  {id: 'courte', label: '10 min', minutes: 10},
  {id: 'normale', label: '20 min', minutes: 20},
  {id: 'longue', label: '40 min', minutes: 40},
];

export type SessionStepKind = 'echauffement' | 'gamme' | 'cours' | 'nouveau' | 'revision' | 'morceau';

export interface SessionStep {
  kind: SessionStepKind;
  piece: ScorePiece;
  loopMeasure: number | null;
  minutes: number;
  /** Pourquoi cette étape aujourd'hui, ou comment la travailler. */
  hint: string;
  done: boolean;
}

export const STEP_LABELS: Record<SessionStepKind, string> = {
  echauffement: 'Échauffement',
  gamme: 'Gamme',
  cours: 'Vu en cours',
  nouveau: 'Nouveau',
  revision: 'À revoir',
  morceau: 'Morceau',
};

/** Exercices de son pour s'échauffer, du plus simple au plus avancé. */
export const WARMUPS = [
  'tech-archet-0',
  'path-1-son',
  'tech-archet-1b',
  'path-3-repartition',
  'path-4-son-file',
  'path-7-couleurs',
];

/** Minutes par étape selon la durée choisie (0 = étape absente). */
const PLAN: Record<SessionLength, Record<Exclude<SessionStepKind, 'cours'>, number> & {revisions: number}> = {
  courte: {echauffement: 2, gamme: 0, nouveau: 5, revision: 3, morceau: 3, revisions: 1},
  normale: {echauffement: 3, gamme: 4, nouveau: 6, revision: 2, morceau: 5, revisions: 1},
  longue: {echauffement: 5, gamme: 7, nouveau: 12, revision: 3, morceau: 10, revisions: 2},
};

function dayNumber(day: string): number {
  const [y, m, d] = day.split('-').map(Number);
  return Math.round(Date.UTC(y, m - 1, d) / 86_400_000);
}

/** Exercices validés tels qu'ils étaient au début de la journée. */
export function entriesBefore(entries: string[], today: string): string[] {
  const days = passDaysById(entries);
  return entries.filter((e) => {
    if (e.includes('@')) return !e.endsWith(`@${today}`);
    const list = days.get(e);
    // Validé aujourd'hui pour la première fois : pas encore su ce matin.
    return !list || list.some((d) => d !== today);
  });
}

function pickPiece(params: {
  repertoire: ScorePiece[];
  validated: Set<string>;
  days: Map<string, string[]>;
  history: PracticeSessionRecord[];
  level: number;
  startLevel: number;
  today: string;
}): {piece: ScorePiece; hint: string} | null {
  const {repertoire, validated, days, history, level, startLevel, today} = params;
  const playable = repertoire.filter((p) => p.notes.length > 0);
  // Le morceau en cours : joué ces 14 derniers jours, pas encore réussi en entier.
  const limit = dayNumber(today) - 14;
  const recent = history
    .filter((r) => {
      const day = localDayKey(new Date(r.dateIso));
      return day < today && dayNumber(day) >= limit;
    })
    .sort((a, b) => b.dateIso.localeCompare(a.dateIso));
  for (const r of recent) {
    const p = playable.find((x) => x.id === r.pieceId);
    if (p && !validated.has(p.id)) return {piece: p, hint: 'Votre morceau en cours : repartez du passage le moins sûr.'};
  }
  const graded = playable
    .filter((p) => p.pathLevel !== undefined && p.pathLevel <= level)
    .sort((a, b) => (a.pathLevel ?? 0) - (b.pathLevel ?? 0));
  // Un niveau de marge en dessous : un morceau doit rester plus facile que l'exercice du jour.
  const next = graded.find((p) => (p.pathLevel ?? 0) >= Math.max(startLevel, level - 1) && !validated.has(p.id));
  if (next) return {piece: next, hint: 'Un morceau à votre niveau : écoutez d’abord le modèle.'};
  // Tout est su : on rejoue celui qu'on n'a pas joué depuis le plus longtemps, comme un concert.
  const known = [...graded]
    .filter((p) => (p.pathLevel ?? 0) >= level - 2)
    .sort((a, b) => (days.get(a.id)?.slice(-1)[0] ?? '').localeCompare(days.get(b.id)?.slice(-1)[0] ?? ''))[0];
  return known ? {piece: known, hint: 'Un morceau que vous savez : jouez-le comme en concert, sans vous arrêter.'} : null;
}

export function buildDailySession(params: {
  completedExercises: string[];
  startLevel: number;
  repertoire: ScorePiece[];
  history: PracticeSessionRecord[];
  length?: SessionLength;
  /** Point de cours prioritaire, s'il y en a un. */
  lesson?: {piece: ScorePiece; loopMeasure: number | null; title: string} | null;
  now?: Date;
}): SessionStep[] {
  const {completedExercises, startLevel, repertoire, history, length = 'normale', lesson = null} = params;
  const today = localDayKey(params.now);
  const n = dayNumber(today);
  const before = entriesBefore(completedExercises, today);
  const validated = validatedIds(before);
  const days = passDaysById(before);
  const level = currentLevel(before, startLevel);
  const plan = PLAN[length];

  const playedToday = new Set(
    history.filter((r) => localDayKey(new Date(r.dateIso)) === today).map((r) => baseExerciseId(r.pieceId)),
  );
  const passedToday = new Set(
    completedExercises.filter((e) => e.endsWith(`@${today}`)).map((e) => e.slice(0, e.lastIndexOf('@'))),
  );

  const steps: SessionStep[] = [];
  const used = new Set<string>();
  const add = (
    kind: SessionStepKind,
    piece: ScorePiece,
    minutes: number,
    hint: string,
    loopMeasure: number | null = null,
  ) => {
    const base = baseExerciseId(piece.id);
    if (used.has(base)) return;
    used.add(base);
    // L'échauffement, le morceau et le point de cours comptent dès qu'on les a joués ; le reste, réussi.
    const played = kind === 'echauffement' || kind === 'morceau' || kind === 'cours';
    steps.push({
      kind,
      piece,
      loopMeasure,
      minutes,
      hint,
      done: passedToday.has(base) || (played && playedToday.has(base)),
    });
  };

  const next = nextPathExercise(before, startLevel);
  const nextIsNew = !validated.has(next.id);

  // Échauffement : un exercice de son déjà connu, différent d'un jour à l'autre.
  const warmups = TECHNICAL_EXERCISES.filter(
    (e) => WARMUPS.includes(e.id) && e.id !== next.id && (validated.has(e.id) || (e.pathLevel ?? 0) < level),
  ).slice(-3);
  if (warmups.length > 0) {
    add(
      'echauffement',
      warmups[n % warmups.length],
      plan.echauffement,
      'Sans pression : épaules basses, archet lent, écoutez le son avant tout.',
    );
  }

  // Gamme : une gamme déjà jouée, avec un coup d'archet ou un rythme différent chaque jour.
  if (plan.gamme > 0) {
    const scales = TECHNICAL_EXERCISES.filter(
      (e) => e.pillar === 'gammes' && e.id !== next.id && validated.has(e.id) && (e.pathLevel ?? 0) >= level - 2,
    );
    if (scales.length > 0) {
      const scale = scales[n % scales.length];
      const variations = exerciseState(scale.id, validated, days) === 'maitrise' ? variationsFor(scale, level) : [];
      if (variations.length > 0) {
        const v = variations[Math.floor(n / scales.length) % variations.length];
        add('gamme', applyVariation(scale, v.id), plan.gamme, v.advice);
      } else {
        add('gamme', scale, plan.gamme, 'Lentement et juste d’abord ; montez le tempo seulement si tout sonne.');
      }
    }
  }

  if (lesson) add('cours', lesson.piece, plan.nouveau, lesson.title, lesson.loopMeasure);

  if (nextIsNew) {
    add(
      'nouveau',
      next,
      plan.nouveau,
      next.notes.length > 0
        ? 'Écoutez le modèle, chantez-le, puis jouez lentement.'
        : 'Suivez les étapes une à une, puis cochez ce que vous réussissez.',
    );
    // Un exercice à cocher va vite : on lui ajoute de quoi jouer.
    if (next.notes.length === 0) {
      const playable = nextPlayableExercise(before, startLevel);
      if (playable && (playable.pathLevel ?? 0) <= level) {
        add('nouveau', playable, plan.nouveau, 'Écoutez le modèle, chantez-le, puis jouez lentement.');
      }
    }
  }

  const reviews = reviewCandidates(before, today, 6, level).filter((e) => !used.has(e.id));
  const chosen = reviews.slice(0, plan.revisions);
  const reviewHint = 'Réussi il y a quelque temps : le rejouer aujourd’hui aide à le garder.';
  // En séance courte : un morceau un jour sur deux, sinon la révision.
  const pieceToday = length !== 'courte' || chosen.length === 0 || n % 2 === 0;
  const song = pieceToday
    ? pickPiece({repertoire, validated, days, history, level, startLevel, today})
    : null;
  if (chosen[0] && !(length === 'courte' && song)) add('revision', chosen[0], plan.revision, reviewHint);
  if (song) add('morceau', song.piece, plan.morceau, song.hint);
  // La deuxième révision après le morceau : alterner les tâches aide à les retenir.
  if (chosen[1]) add('revision', chosen[1], plan.revision, reviewHint);

  return steps;
}

/** Prochaine étape à faire, ou null quand la séance est finie. */
export function nextSessionStep(steps: SessionStep[], afterPieceId?: string): SessionStep | null {
  const base = afterPieceId ? baseExerciseId(afterPieceId) : undefined;
  return steps.find((s) => !s.done && baseExerciseId(s.piece.id) !== base) ?? null;
}
