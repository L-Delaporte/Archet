import React, {Suspense, useEffect, useMemo, useState} from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  Circle,
  Ear,
  Flag,
  Mic,
  Music,
  Play,
  RotateCcw,
  Star,
} from 'lucide-react';
import {PILLAR_META} from '../data/curriculum';
import {CHECK_LABELS, PATH_LEVELS, TECHNICAL_EXERCISES} from '../data/techniquePath';
import {
  MASTERY_DAYS,
  currentLevel,
  exerciseState,
  levelProgress,
  nextPathExercise,
  passDaysById,
  reviewCandidates,
  tempoToValidate,
  validatedIds,
  type ExerciseState,
  type LevelStatus,
} from '../services/techniqueProgress';
import {applyVariation, variationsFor} from '../services/scaleVariations';
import type {ScorePiece, SkillPillar, WorkPoint} from '../types';
import {GlossaryList, GlossaryText} from './GlossaryText';
import {Modal} from './Modal';
import {lazyWithReload} from '../services/lazyWithReload';

// Ouverts rarement : chargés à la demande.
const EarTrainer = lazyWithReload(() => import('./EarTrainer').then((m) => ({default: m.EarTrainer})));
const EchoTrainer = lazyWithReload(() => import('./EchoTrainer').then((m) => ({default: m.EchoTrainer})));
const DoubleStopTrainer = lazyWithReload(() =>
  import('./DoubleStopTrainer').then((m) => ({default: m.DoubleStopTrainer})),
);
const NoteReadingGame = lazyWithReload(() =>
  import('./NoteReadingGame').then((m) => ({default: m.NoteReadingGame})),
);
const loading = <p className="text-sm text-[#57534E]">Chargement…</p>;

interface TechniqueViewProps {
  /** Morceaux de l'élève et airs fournis : ceux du niveau sont proposés à côté des exercices. */
  repertoire: ScorePiece[];
  completedExercises: string[];
  activeWorkPoints: WorkPoint[];
  onStartPiece: (piece: ScorePiece) => void;
  startLevel: number;
  /** Vrai quand l'élève a déjà choisi son point de départ. */
  startLevelChosen: boolean;
  onSetStartLevel: (level: number) => void;
  /** Valide un exercice qu'on coche soi-même (tenue, doubles cordes…). */
  onSelfValidate: (exerciseId: string) => void;
  /** Exercice à ouvrir directement (depuis l'Accueil ou les cours). */
  focusExerciseId?: string | null;
  onFocusHandled?: () => void;
  /** Diapason de l'élève, pour l'entraînement de l'oreille. */
  referenceA4Hz?: number;
  /** Niveau sonore calibré (mf), pour le micro de la lecture de notes. */
  calibratedMfDb?: number;
}

const TECHNICAL_PILLARS: SkillPillar[] = [
  'gammes',
  'main_gauche',
  'justesse',
  'archet_dynamiques',
  'demanche',
  'vibrato',
];

const LEVEL_STATUS_LABEL: Record<LevelStatus, string> = {
  passe: 'Déjà acquis',
  termine: 'Terminé',
  en_cours: 'En cours',
  a_venir: 'À venir',
};

const StateIcon: React.FC<{state: ExerciseState; isNext: boolean}> = ({state, isNext}) => {
  if (state === 'maitrise') return <Star className="h-4 w-4 shrink-0 fill-[#15803D] text-[#15803D]" />;
  if (state === 'valide') return <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" />;
  return <Circle className={`h-4 w-4 shrink-0 ${isNext ? 'text-[#9A3412]' : 'text-[#78716C]/60'}`} />;
};

export const TechniqueView: React.FC<TechniqueViewProps> = ({
  repertoire,
  completedExercises,
  activeWorkPoints,
  onStartPiece,
  startLevel,
  startLevelChosen,
  onSetStartLevel,
  onSelfValidate,
  focusExerciseId,
  onFocusHandled,
  referenceA4Hz = 440,
  calibratedMfDb = -24,
}) => {
  // Domaine affiché : tout le parcours, ou un seul domaine (gammes, main gauche…)
  const [domain, setDomain] = useState<SkillPillar | 'all'>('all');
  const domainFilter = useMemo(
    () => (domain === 'all' ? () => true : (e: ScorePiece) => e.pillar === domain),
    [domain],
  );
  const validated = useMemo(() => validatedIds(completedExercises), [completedExercises]);
  const passDays = useMemo(() => passDaysById(completedExercises), [completedExercises]);
  const levels = useMemo(
    () => levelProgress(completedExercises, startLevel, domainFilter),
    [completedExercises, startLevel, domainFilter],
  );
  const globalLevels = useMemo(
    () => levelProgress(completedExercises, startLevel),
    [completedExercises, startLevel],
  );
  const curLevel = useMemo(
    () => currentLevel(completedExercises, startLevel, domainFilter),
    [completedExercises, startLevel, domainFilter],
  );
  const nextExercise = useMemo(
    () => nextPathExercise(completedExercises, startLevel, domainFilter),
    [completedExercises, startLevel, domainFilter],
  );
  const toReview = useMemo(
    () => reviewCandidates(completedExercises, undefined, 4, currentLevel(completedExercises, startLevel)),
    [completedExercises, startLevel],
  );

  const globalLevel = useMemo(
    () => currentLevel(completedExercises, startLevel),
    [completedExercises, startLevel],
  );

  const [openLevels, setOpenLevels] = useState<Set<number>>(() => new Set([curLevel]));
  const [ficheId, setFicheId] = useState<string | null>(null);
  const [dialog, setDialog] = useState<'start' | 'lexique' | 'oreille' | 'echo' | 'lecture' | null>(null);
  const [checked, setChecked] = useState<Set<number>>(new Set());

  useEffect(() => {
    setOpenLevels((prev) => (prev.has(curLevel) ? prev : new Set([...prev, curLevel])));
  }, [curLevel]);

  useEffect(() => {
    setOpenLevels(new Set([curLevel]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [domain]);

  useEffect(() => {
    if (focusExerciseId) {
      setFicheId(focusExerciseId);
      onFocusHandled?.();
    }
  }, [focusExerciseId, onFocusHandled]);

  useEffect(() => setChecked(new Set()), [ficheId]);

  const fiche = ficheId ? TECHNICAL_EXERCISES.find((e) => e.id === ficheId) ?? null : null;
  const totalValidated = TECHNICAL_EXERCISES.filter((e) => validated.has(e.id)).length;

  const openExercise = (ex: ScorePiece) => {
    if (ex.notes.length === 0) setFicheId(ex.id);
    else onStartPiece(ex);
  };

  const pillarStats = TECHNICAL_PILLARS.map((pillar) => {
    const items = TECHNICAL_EXERCISES.filter((e) => e.pillar === pillar);
    const done = items.filter((e) => validated.has(e.id)).length;
    const openPoints = activeWorkPoints.filter(
      (wp) => wp.pillar === pillar && wp.status !== 'maitrise',
    ).length;
    return {pillar, done, total: items.length, openPoints};
  });

  const workPoints = activeWorkPoints.filter(
    (wp) => wp.status !== 'maitrise' && TECHNICAL_PILLARS.includes(wp.pillar),
  );

  const domainItems = TECHNICAL_EXERCISES.filter(domainFilter);
  const allDone = domainItems.every((e) => validated.has(e.id));
  const nextLevelMeta = PATH_LEVELS[nextExercise.pathLevel ?? 0];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl text-balance">
          Parcours technique
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#57534E]">
          Un seul chemin en {PATH_LEVELS.length} niveaux, du premier son au perfectionnement. Chaque
          niveau mélange main gauche, archet et oreille. Un exercice est validé quand vous le jouez
          en entier, au bon tempo, et maîtrisé quand vous le réussissez sur {MASTERY_DAYS} jours
          différents.
        </p>
      </div>

      {/* Exercice suivant et révisions */}
      <section className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
        <div className="text-xs font-semibold text-[#9A3412]">
          {domain !== 'all' ? `${PILLAR_META[domain].label} · ` : ''}
          {allDone
            ? 'Parcours terminé'
            : `Niveau ${nextExercise.pathLevel} · ${nextLevelMeta?.title ?? ''}`}
        </div>
        <h2 className="mt-1 font-display text-xl font-semibold text-[#1C1917]">
          {allDone
            ? domain === 'all'
              ? 'Bravo, tout le parcours est validé'
              : 'Bravo, tout ce domaine est validé'
            : nextExercise.title}
        </h2>
        {!allDone && (
          <p className="mt-1 text-sm text-[#57534E]">
            <GlossaryText text={nextExercise.pedagogicalGoal} />
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-2.5">
          {!allDone && (
            <button
              type="button"
              onClick={() => openExercise(nextExercise)}
              className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#9A3412] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12]"
            >
              <Play className="h-4 w-4" />
              {totalValidated === 0 ? 'Commencer le parcours' : 'Continuer mon parcours'}
            </button>
          )}
          <button
            type="button"
            onClick={() => setFicheId(nextExercise.id)}
            className="inline-flex min-h-[46px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2.5 text-sm font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
          >
            Lire la fiche
          </button>
        </div>

        {toReview.length > 0 && (
          <div className="mt-5 border-t border-[#E4DBCD] pt-4">
            <div className="text-xs font-semibold text-[#57534E]">
              Révision du jour : jouez-les à la suite, dans cet ordre
            </div>
            <p className="mt-0.5 text-xs text-[#57534E]">
              Changer d’exercice aide souvent à retenir. Ils reviennent de moins en moins souvent à
              mesure que vous les réussissez.
            </p>
            <div className="mt-2 flex flex-wrap gap-2">
              {toReview.map((ex) => (
                <button
                  key={ex.id}
                  type="button"
                  onClick={() => openExercise(ex)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                >
                  <RotateCcw className="h-3.5 w-3.5 text-[#9A3412]" />
                  {ex.title}
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          {!startLevelChosen && totalValidated === 0 && (
            <span className="text-[#57534E]">Vous jouez déjà du violon ?</span>
          )}
          <button
            type="button"
            onClick={() => setDialog('start')}
            className="inline-flex items-center gap-1.5 font-semibold text-[#9A3412] hover:underline"
          >
            <Flag className="h-3.5 w-3.5" />
            {startLevelChosen ? 'Changer mon point de départ' : 'Choisir mon point de départ'}
          </button>
          <button
            type="button"
            onClick={() => setDialog('lexique')}
            className="inline-flex items-center gap-1.5 font-semibold text-[#9A3412] hover:underline"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Lexique des mots du violon
          </button>
          <button
            type="button"
            onClick={() => setDialog('oreille')}
            className="inline-flex items-center gap-1.5 font-semibold text-[#9A3412] hover:underline"
          >
            <Ear className="h-3.5 w-3.5" />
            Entraîner l’oreille
          </button>
          <button
            type="button"
            onClick={() => setDialog('echo')}
            className="inline-flex items-center gap-1.5 font-semibold text-[#9A3412] hover:underline"
          >
            <Mic className="h-3.5 w-3.5" />
            Chanter puis jouer la note
          </button>
          <button
            type="button"
            onClick={() => setDialog('lecture')}
            className="inline-flex items-center gap-1.5 font-semibold text-[#9A3412] hover:underline"
          >
            <Music className="h-3.5 w-3.5" />
            Lire les notes au micro
          </button>
        </div>
      </section>

      {/* Parcours par domaine */}
      <section>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="font-display text-lg font-semibold text-[#1C1917]">Parcours par domaine</h2>
          <span className="text-xs text-[#57534E]">Touchez un domaine pour ne suivre que lui</span>
        </div>
        <div className="mt-3 grid grid-cols-2 gap-3 lg:grid-cols-4">
          <button
            type="button"
            aria-pressed={domain === 'all'}
            onClick={() => setDomain('all')}
            className={`rounded-2xl border p-4 text-left transition-colors ${
              domain === 'all'
                ? 'border-[#9A3412] bg-[#9A3412] text-white'
                : 'border-[#E4DBCD] bg-white text-[#1C1917] hover:bg-[#F2ECE1]/60'
            }`}
          >
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-display text-sm font-semibold">Tout le parcours</span>
              <span className={`font-mono text-xs tabular-nums ${domain === 'all' ? 'text-white/85' : 'text-[#57534E]'}`}>
                {totalValidated}/{TECHNICAL_EXERCISES.length}
              </span>
            </div>
            <div className={`mt-2 h-1.5 w-full overflow-hidden rounded-full ${domain === 'all' ? 'bg-white/25' : 'bg-[#E4DBCD]'}`}>
              <div
                className={`h-full rounded-full transition-all ${domain === 'all' ? 'bg-white' : 'bg-[#9A3412]'}`}
                style={{width: `${Math.round((totalValidated / Math.max(1, TECHNICAL_EXERCISES.length)) * 100)}%`}}
              />
            </div>
          </button>
          {pillarStats.map(({pillar, done, total, openPoints}) => {
            const active = domain === pillar;
            return (
              <button
                key={pillar}
                type="button"
                aria-pressed={active}
                onClick={() => setDomain(active ? 'all' : pillar)}
                className={`rounded-2xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-[#9A3412] bg-[#9A3412] text-white'
                    : 'border-[#E4DBCD] bg-white text-[#1C1917] hover:bg-[#F2ECE1]/60'
                }`}
              >
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-display text-sm font-semibold">{PILLAR_META[pillar].shortLabel}</span>
                  <span className={`font-mono text-xs tabular-nums ${active ? 'text-white/85' : 'text-[#57534E]'}`}>
                    {done}/{total}
                  </span>
                </div>
                <div className={`mt-2 h-1.5 w-full overflow-hidden rounded-full ${active ? 'bg-white/25' : 'bg-[#E4DBCD]'}`}>
                  <div
                    className={`h-full rounded-full transition-all ${active ? 'bg-white' : 'bg-[#9A3412]'}`}
                    style={{width: `${Math.round((done / Math.max(1, total)) * 100)}%`}}
                  />
                </div>
                {openPoints > 0 && (
                  <div className={`mt-1.5 text-xs font-medium ${active ? 'text-white' : 'text-[#9A3412]'}`}>
                    {openPoints} point{openPoints > 1 ? 's' : ''} de vos cours
                  </div>
                )}
              </button>
            );
          })}
        </div>
        {domain !== 'all' && (
          <p className="mt-2.5 text-xs text-[#57534E]">{PILLAR_META[domain].description}</p>
        )}
      </section>

      {/* Points issus des cours */}
      {workPoints.length > 0 && (
        <div className="rounded-2xl border border-[#E4DBCD] bg-[#F2ECE1]/70 p-4 sm:p-5">
          <div className="text-xs font-semibold text-[#9A3412]">À retravailler d’après vos cours</div>
          <div className="mt-3 divide-y divide-[#E4DBCD]">
            {workPoints.map((wp) => {
              const targetEx =
                TECHNICAL_EXERCISES.find((e) => e.id === wp.recommendedExerciseId) ??
                TECHNICAL_EXERCISES.find(
                  (e) => e.pillar === wp.pillar && e.notes.length > 0 && !validated.has(e.id),
                );
              return (
                <div
                  key={wp.id}
                  className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0"
                >
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-[#1C1917]">{wp.title}</div>
                    <p className="mt-0.5 text-xs text-[#57534E]">
                      {wp.measureRef ? `${wp.measureRef} · ` : ''}
                      {wp.detail}
                    </p>
                  </div>
                  {targetEx && (
                    <button
                      type="button"
                      onClick={() => openExercise(targetEx)}
                      className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-semibold text-[#9A3412] hover:bg-[#F9F6F0] whitespace-nowrap shrink-0"
                    >
                      Travailler
                      <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* Niveaux */}
      <section className="space-y-3">
        <h2 className="font-display text-lg font-semibold text-[#1C1917]">
          {domain === 'all' ? 'Les niveaux' : `Les niveaux · ${PILLAR_META[domain].label}`}
        </h2>
        {levels.filter((l) => l.total > 0).map(({level, status, done, total}) => {
          const meta = PATH_LEVELS[level];
          const isOpen = openLevels.has(level);
          const pieces = repertoire.filter((p) => p.pathLevel === level && p.notes.length > 0);
          const list = TECHNICAL_EXERCISES.filter(
            (e) => (e.pathLevel ?? 0) === level && domainFilter(e),
          );
          return (
            <div
              key={level}
              className={`rounded-2xl border bg-white ${
                status === 'en_cours' ? 'border-[#9A3412]' : 'border-[#E4DBCD]'
              }`}
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() =>
                  setOpenLevels((prev) => {
                    const next = new Set(prev);
                    if (next.has(level)) next.delete(level);
                    else next.add(level);
                    return next;
                  })
                }
                className="flex w-full items-center justify-between gap-3 p-4 text-left sm:p-5"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-x-2 text-xs">
                    <span className="font-mono font-semibold tabular-nums text-[#1C1917]">
                      Niveau {level}
                    </span>
                    <span aria-hidden="true" className="text-[#57534E]">
                      ·
                    </span>
                    <span
                      className={`font-semibold ${
                        status === 'termine'
                          ? 'text-[#15803D]'
                          : status === 'en_cours'
                            ? 'text-[#9A3412]'
                            : 'text-[#57534E]'
                      }`}
                    >
                      {LEVEL_STATUS_LABEL[status]}
                    </span>
                    <span aria-hidden="true" className="text-[#57534E]">
                      ·
                    </span>
                    <span className="font-mono tabular-nums text-[#57534E]">
                      {done}/{total}
                    </span>
                  </div>
                  <div className="mt-0.5 font-display text-base font-semibold text-[#1C1917]">
                    {meta.title}
                  </div>
                  <p className="mt-0.5 text-xs leading-relaxed text-[#57534E]">{meta.summary}</p>
                </div>
                <ChevronDown
                  className={`h-5 w-5 shrink-0 text-[#57534E] transition-transform ${
                    isOpen ? 'rotate-180' : ''
                  }`}
                />
              </button>
              {isOpen && (
                <ul className="divide-y divide-[#E4DBCD] border-t border-[#E4DBCD]">
                  {status === 'a_venir' && (
                    <li className="bg-[#F9F6F0] px-4 py-2.5 text-xs text-[#57534E] sm:px-5">
                      Ce niveau suppose d’avoir terminé le niveau {level - 1}. Vous pouvez quand même
                      ouvrir ses exercices.
                    </li>
                  )}
                  {domain === 'all' && (
                    <li className="px-4 py-3 sm:px-5">
                      <div className="text-xs font-semibold text-[#57534E]">
                        À la fin de ce niveau, vous savez
                      </div>
                      <ul className="mt-1.5 grid gap-x-6 gap-y-1 text-xs leading-relaxed text-[#1C1917] sm:grid-cols-2">
                        {meta.goals.map((g) => (
                          <li key={g}>• {g}</li>
                        ))}
                      </ul>
                    </li>
                  )}
                  {list.map((ex) => {
                    const state = exerciseState(ex.id, validated, passDays);
                    const isNext = ex.id === nextExercise.id;
                    return (
                      <li key={ex.id}>
                        <button
                          type="button"
                          onClick={() => setFicheId(ex.id)}
                          className={`flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-[#F9F6F0] sm:px-5 ${
                            isNext ? 'bg-[#9A3412]/5' : ''
                          }`}
                        >
                          <StateIcon state={state} isNext={isNext} />
                          <div className="min-w-0 flex-1">
                            <div className="text-sm font-semibold text-[#1C1917]">{ex.title}</div>
                            <div className="mt-0.5 truncate text-xs text-[#57534E]">
                              {PILLAR_META[ex.pillar].shortLabel}
                              {ex.techniqueFocus ? ` · ${ex.techniqueFocus}` : ''}
                            </div>
                          </div>
                          <span
                            className={`shrink-0 text-xs font-semibold ${
                              state === 'a_faire'
                                ? isNext
                                  ? 'text-[#9A3412]'
                                  : 'text-[#78716C]'
                                : 'text-[#15803D]'
                            }`}
                          >
                            {state === 'maitrise'
                              ? 'Maîtrisé'
                              : state === 'valide'
                                ? 'Validé'
                                : isNext
                                  ? 'À faire maintenant'
                                  : ex.notes.length === 0
                                    ? 'À cocher'
                                    : ''}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                  {domain === 'all' && pieces.length > 0 && (
                    <li className="bg-[#F9F6F0] px-4 py-3 sm:px-5">
                      <div className="text-xs font-semibold text-[#57534E]">
                        Morceaux de ce niveau, pour utiliser ce que vous apprenez
                      </div>
                      <div className="mt-2 flex flex-wrap gap-2">
                        {pieces.map((p) => (
                          <button
                            key={p.id}
                            type="button"
                            onClick={() => onStartPiece(p)}
                            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-left text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                          >
                            {validated.has(p.id) ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-[#15803D]" />
                            ) : (
                              <Music className="h-3.5 w-3.5 shrink-0 text-[#9A3412]" />
                            )}
                            {p.title}
                          </button>
                        ))}
                      </div>
                    </li>
                  )}
                </ul>
              )}
            </div>
          );
        })}
      </section>

      {/* Fiche d'un exercice */}
      {fiche && (
        <Modal title={fiche.title} onClose={() => setFicheId(null)} wide>
          {(() => {
            const state = exerciseState(fiche.id, validated, passDays);
            const days = passDays.get(fiche.id)?.length ?? 0;
            const lvl = fiche.pathLevel ?? 0;
            const lvlStatus = globalLevels[lvl]?.status;
            const isSelf = fiche.notes.length === 0;
            return (
              <div className="space-y-4 text-sm">
                <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
                  <span className="font-semibold text-[#9A3412]">
                    Niveau {lvl} · {PATH_LEVELS[lvl]?.title}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{PILLAR_META[fiche.pillar].label}</span>
                  {!isSelf && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{fiche.keySignature}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums">Tempo {fiche.targetBpm}</span>
                    </>
                  )}
                </div>

                {lvlStatus === 'a_venir' && (
                  <p className="rounded-xl border border-[#B45309]/30 bg-[#B45309]/5 px-3.5 py-2.5 text-xs text-[#1C1917]">
                    Cet exercice appartient à un niveau que vous n’avez pas encore atteint. Vous
                    pouvez l’essayer, mais il sera plus facile après le niveau {lvl - 1}.
                  </p>
                )}

                <p className="leading-relaxed text-[#1C1917]">
                  <GlossaryText text={fiche.pedagogicalGoal} />
                </p>

                {fiche.steps && fiche.steps.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-[#57534E]">Comment faire, pas à pas</div>
                    <ol className="mt-1.5 list-decimal space-y-1.5 pl-5 leading-relaxed text-[#1C1917]">
                      {fiche.steps.map((step, i) => (
                        <li key={i}>
                          <GlossaryText text={step} />
                        </li>
                      ))}
                    </ol>
                  </div>
                )}

                {fiche.keyCheckpoints && fiche.keyCheckpoints.length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-[#57534E]">Points à surveiller</div>
                    <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-[#1C1917]">
                      {fiche.keyCheckpoints.map((cp, i) => (
                        <li key={i}>
                          • <GlossaryText text={cp} />
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {!isSelf && (
                  <div className="rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2.5 text-xs leading-relaxed text-[#1C1917]">
                    <div className="font-semibold">Pour valider</div>
                    <ul className="mt-1 space-y-0.5">
                      <li>• Jouer l’exercice en entier avec le métronome, au tempo {tempoToValidate(fiche)} au moins.</li>
                      <li>• Une justesse suffisante pour votre niveau d’exigence.</li>
                      {(fiche.checks ?? []).map((c) => (
                        <li key={c}>• {CHECK_LABELS[c].charAt(0).toUpperCase() + CHECK_LABELS[c].slice(1)}.</li>
                      ))}
                    </ul>
                  </div>
                )}

                {!!fiche.doubleStops?.length && (
                  <Suspense fallback={loading}>
                    <DoubleStopTrainer
                      key={fiche.id}
                      pairs={fiche.doubleStops}
                      referenceA4Hz={referenceA4Hz}
                      calibratedMfDb={calibratedMfDb}
                    />
                  </Suspense>
                )}

                {isSelf && fiche.selfCheck && (
                  <div className="rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-3">
                    <div className="text-xs font-semibold text-[#1C1917]">
                      Vérifiez vous-même (devant un miroir, ou en vous filmant)
                    </div>
                    <ul className="mt-2 space-y-1.5">
                      {fiche.selfCheck.map((item, i) => (
                        <li key={i}>
                          <label className="flex min-h-[44px] cursor-pointer items-start gap-2.5 text-sm text-[#1C1917]">
                            <input
                              type="checkbox"
                              className="mt-1 h-4 w-4 accent-[#9A3412]"
                              checked={checked.has(i) || state !== 'a_faire'}
                              disabled={state !== 'a_faire'}
                              onChange={() =>
                                setChecked((prev) => {
                                  const next = new Set(prev);
                                  if (next.has(i)) next.delete(i);
                                  else next.add(i);
                                  return next;
                                })
                              }
                            />
                            <span>{item}</span>
                          </label>
                        </li>
                      ))}
                    </ul>
                  </div>
                )}

                {state !== 'a_faire' && variationsFor(fiche, Math.max(lvl, globalLevel)).length > 0 && (
                  <div>
                    <div className="text-xs font-semibold text-[#57534E]">
                      Varier cette gamme (chaque réussite compte pour elle)
                    </div>
                    <div className="mt-2 flex flex-wrap gap-2">
                      {variationsFor(fiche, Math.max(lvl, globalLevel)).map((v) => (
                        <button
                          key={v.id}
                          type="button"
                          onClick={() => {
                            setFicheId(null);
                            onStartPiece(applyVariation(fiche, v.id));
                          }}
                          className="min-h-[40px] rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                        >
                          {v.label.charAt(0).toUpperCase() + v.label.slice(1)}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                <div className="text-xs text-[#57534E]">
                  {state === 'maitrise'
                    ? `Maîtrisé : réussi sur ${Math.max(days, MASTERY_DAYS)} jours différents.`
                    : state === 'valide'
                      ? `Validé. Réussissez-le encore un autre jour pour le maîtriser.`
                      : 'Pas encore validé.'}
                </div>

                <div className="flex flex-wrap gap-2.5">
                  {isSelf ? (
                    <button
                      type="button"
                      disabled={
                        !fiche.selfCheck ||
                        (state === 'a_faire' && checked.size < fiche.selfCheck.length)
                      }
                      onClick={() => onSelfValidate(fiche.id)}
                      className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#9A3412] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12] disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <CheckCircle2 className="h-4 w-4" />
                      {state === 'a_faire' ? 'Je valide cette étape' : 'Je l’ai refait aujourd’hui'}
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => {
                        setFicheId(null);
                        onStartPiece(fiche);
                      }}
                      className="inline-flex min-h-[46px] items-center gap-2 rounded-xl bg-[#9A3412] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12]"
                    >
                      <Play className="h-4 w-4" />
                      {state === 'a_faire' ? 'Jouer dans le Studio' : 'Rejouer dans le Studio'}
                    </button>
                  )}
                </div>
              </div>
            );
          })()}
        </Modal>
      )}

      {dialog === 'start' && (
        <Modal title="Votre point de départ" onClose={() => setDialog(null)} wide>
          <p className="text-sm text-[#57534E]">
            Choisissez le premier niveau qui contient des choses que vous ne savez pas encore faire.
            Les niveaux d’avant seront marqués comme déjà acquis. Vous pourrez changer à tout moment.
          </p>
          <div className="mt-4 space-y-2">
            {PATH_LEVELS.map((lvl) => {
              const active = startLevel === lvl.level;
              return (
                <button
                  key={lvl.level}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    onSetStartLevel(lvl.level);
                    setOpenLevels(new Set([lvl.level]));
                    setDialog(null);
                  }}
                  className={`flex w-full flex-col rounded-xl border p-3.5 text-left transition-colors ${
                    active
                      ? 'border-[#9A3412] bg-[#9A3412]/8'
                      : 'border-[#E4DBCD] bg-white hover:bg-[#F2ECE1]'
                  }`}
                >
                  <span className="text-sm font-semibold text-[#1C1917]">
                    Niveau {lvl.level} · {lvl.title}
                  </span>
                  <span className="mt-0.5 text-xs text-[#57534E]">{lvl.summary}</span>
                </button>
              );
            })}
          </div>
        </Modal>
      )}

      {dialog === 'oreille' && (
        <Modal title="Plus haut ou plus bas ?" onClose={() => setDialog(null)}>
          <div className="mt-3">
            <Suspense fallback={loading}>
              <EarTrainer referenceA4Hz={referenceA4Hz} />
            </Suspense>
          </div>
        </Modal>
      )}

      {dialog === 'echo' && (
        <Modal title="Reproduire la note" onClose={() => setDialog(null)}>
          <div className="mt-3">
            <Suspense fallback={loading}>
              <EchoTrainer referenceA4Hz={referenceA4Hz} calibratedMfDb={calibratedMfDb} />
            </Suspense>
          </div>
        </Modal>
      )}

      {dialog === 'lecture' && (
        <Modal title="Lire les notes" onClose={() => setDialog(null)}>
          <div className="mt-3">
            <Suspense fallback={loading}>
              <NoteReadingGame referenceA4Hz={referenceA4Hz} calibratedMfDb={calibratedMfDb} />
            </Suspense>
          </div>
        </Modal>
      )}

      {dialog === 'lexique' && (
        <Modal title="Lexique des mots du violon" onClose={() => setDialog(null)} wide>
          <GlossaryList />
        </Modal>
      )}
    </div>
  );
};
