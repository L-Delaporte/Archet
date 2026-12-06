import React, {useMemo, useState} from 'react';
import {ArrowRight, CheckCircle2, Circle, Play} from 'lucide-react';
import {
  LEVEL_LABELS,
  PILLAR_META,
  TECHNICAL_EXERCISES,
} from '../data/curriculum';
import type {ScorePiece, SkillLevel, SkillPillar, WorkPoint} from '../types';

interface TechniqueViewProps {
  completedExercises: string[];
  activeWorkPoints: WorkPoint[];
  onStartPiece: (piece: ScorePiece) => void;
}

const TECHNICAL_PILLARS: SkillPillar[] = [
  'justesse',
  'demanche',
  'vibrato',
  'archet_dynamiques',
];

const LEVEL_FILTERS: Array<{id: 'all' | SkillLevel; label: string}> = [
  {id: 'all', label: 'Toutes les étapes'},
  {id: 'debutant', label: 'Découverte & Fondations'},
  {id: 'intermediaire', label: 'Consolidation & Intermédiaire'},
  {id: 'avance', label: 'Perfectionnement & Avancé'},
];

export const TechniqueView: React.FC<TechniqueViewProps> = ({
  completedExercises,
  activeWorkPoints,
  onStartPiece,
}) => {
  const [selectedPillar, setSelectedPillar] = useState<SkillPillar>('justesse');
  const [levelFilter, setLevelFilter] = useState<'all' | SkillLevel>('all');

  const completedSet = useMemo(() => new Set(completedExercises), [completedExercises]);

  const allPillarExercises = useMemo(() => {
    return TECHNICAL_EXERCISES.filter((ex) => ex.pillar === selectedPillar).sort(
      (a, b) => (a.stage ?? 0) - (b.stage ?? 0),
    );
  }, [selectedPillar]);

  const filteredExercises = useMemo(() => {
    if (levelFilter === 'all') return allPillarExercises;
    return allPillarExercises.filter((ex) => ex.level === levelFilter);
  }, [allPillarExercises, levelFilter]);

  const nextRecommendedInPillar = useMemo(() => {
    return (
      allPillarExercises.find((ex) => !completedSet.has(ex.id)) ??
      allPillarExercises[allPillarExercises.length - 1]
    );
  }, [allPillarExercises, completedSet]);

  const pillarDoneCount = useMemo(
    () => allPillarExercises.filter((ex) => completedSet.has(ex.id)).length,
    [allPillarExercises, completedSet],
  );

  const pillarPct = Math.round(
    (pillarDoneCount / Math.max(1, allPillarExercises.length)) * 100,
  );

  const pillarWorkPoints = useMemo(
    () =>
      activeWorkPoints.filter(
        (wp) => wp.pillar === selectedPillar && wp.status !== 'maitrise',
      ),
    [activeWorkPoints, selectedPillar],
  );

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl text-balance">
          Parcours techniques progressifs
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#57534E]">
          Quatre piliers complets en 6 étapes, de la découverte gestuelle jusqu’au niveau de
          concert. Chaque étape évalue la justesse, les nuances et l’archet avec boucle lente
          automatique sur les passages fragiles.
        </p>
      </div>

      {/* 4 Pillar Selector Cards */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {TECHNICAL_PILLARS.map((pillar) => {
          const meta = PILLAR_META[pillar];
          const pillarItems = TECHNICAL_EXERCISES.filter((e) => e.pillar === pillar);
          const doneCount = pillarItems.filter((e) => completedSet.has(e.id)).length;
          const pct = Math.round((doneCount / Math.max(1, pillarItems.length)) * 100);
          const active = selectedPillar === pillar;
          const openPoints = activeWorkPoints.filter(
            (wp) => wp.pillar === pillar && wp.status !== 'maitrise',
          ).length;

          return (
            <button
              key={pillar}
              type="button"
              onClick={() => {
                setSelectedPillar(pillar);
                setLevelFilter('all');
              }}
              className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition-colors ${
                active
                  ? 'border-[#9A3412] bg-[#9A3412] text-white'
                  : 'border-[#E4DBCD] bg-white text-[#1C1917] hover:bg-[#F2ECE1]/60'
              }`}
            >
              <div>
                <div className="flex items-baseline justify-between gap-2">
                  <span className="font-display text-base font-semibold">{meta.shortLabel}</span>
                  <span
                    className={`font-mono text-xs tabular-nums ${
                      active ? 'text-white/85' : 'text-[#57534E]'
                    }`}
                  >
                    {doneCount}/{pillarItems.length}
                  </span>
                </div>
                <p
                  className={`mt-1.5 text-xs leading-relaxed ${
                    active ? 'text-white/85' : 'text-[#57534E]'
                  }`}
                >
                  {meta.description}
                </p>
              </div>

              <div className="mt-3.5 space-y-2">
                <div
                  className={`h-1.5 w-full overflow-hidden rounded-full ${
                    active ? 'bg-white/25' : 'bg-[#E4DBCD]'
                  }`}
                >
                  <div
                    className={`h-full rounded-full transition-all ${
                      active ? 'bg-white' : 'bg-[#9A3412]'
                    }`}
                    style={{width: `${pct}%`}}
                  />
                </div>
                {openPoints > 0 && (
                  <div
                    className={`text-[11px] font-medium ${
                      active ? 'text-white' : 'text-[#9A3412]'
                    }`}
                  >
                    {openPoints} point{openPoints > 1 ? 's' : ''} issu{openPoints > 1 ? 's' : ''} de
                    vos cours
                  </div>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* 6-Stage Progression Pathway Banner for Selected Pillar */}
      <section className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <div className="flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
              <span className="font-semibold text-[#9A3412]">
                Parcours {PILLAR_META[selectedPillar].label}
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">
                {pillarDoneCount}/{allPillarExercises.length} étapes validées ({pillarPct} %)
              </span>
              <span aria-hidden="true">·</span>
              <span>De la découverte au niveau avancé</span>
            </div>
            <h2 className="mt-1.5 font-display text-xl font-semibold text-[#1C1917] sm:text-2xl">
              Feuille de route en 6 étapes
            </h2>
          </div>

          {nextRecommendedInPillar && (
            <button
              type="button"
              onClick={() => onStartPiece(nextRecommendedInPillar)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12] whitespace-nowrap shrink-0"
            >
              <Play className="h-4 w-4" />
              {pillarDoneCount === allPillarExercises.length
                ? 'Réviser l’étape 6'
                : `Continuer : Étape ${nextRecommendedInPillar.stage ?? 1}`}
            </button>
          )}
        </div>

        {/* Interactive 6-Step Milestone Track */}
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          {allPillarExercises.map((ex, i) => {
            const stageNum = ex.stage ?? i + 1;
            const isDone = completedSet.has(ex.id);
            const isNext = nextRecommendedInPillar?.id === ex.id && !isDone;
            return (
              <button
                key={ex.id}
                type="button"
                onClick={() => onStartPiece(ex)}
                className={`flex flex-col justify-between rounded-xl border p-3 text-left transition-colors ${
                  isDone
                    ? 'border-[#15803D]/35 bg-[#15803D]/6 hover:bg-[#15803D]/10'
                    : isNext
                      ? 'border-[#9A3412] bg-[#9A3412]/8 hover:bg-[#9A3412]/12'
                      : 'border-[#E4DBCD] bg-[#F9F6F0] hover:bg-[#F2ECE1]'
                }`}
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span
                    className={`font-mono text-[11px] font-semibold tabular-nums ${
                      isDone
                        ? 'text-[#15803D]'
                        : isNext
                          ? 'text-[#9A3412]'
                          : 'text-[#57534E]'
                    }`}
                  >
                    0{stageNum}
                  </span>
                  {isDone ? (
                    <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D]" />
                  ) : (
                    <Circle
                      className={`h-3.5 w-3.5 ${
                        isNext ? 'text-[#9A3412]' : 'text-[#78716C]/60'
                      }`}
                    />
                  )}
                </div>
                <div className="mt-2">
                  <div className="text-xs font-semibold text-[#1C1917] truncate">
                    {ex.stageLabel ?? LEVEL_LABELS[ex.level]}
                  </div>
                  <div className="mt-0.5 text-[11px] text-[#57534E] line-clamp-2 leading-snug">
                    {ex.title}
                  </div>
                </div>
              </button>
            );
          })}
        </div>
      </section>

      {/* Linked Lesson Work Points for active pillar */}
      {pillarWorkPoints.length > 0 && (
        <div className="rounded-2xl border border-[#E4DBCD] bg-[#F2ECE1]/70 p-4 sm:p-5">
          <div className="text-xs font-semibold text-[#9A3412]">
            À retravailler d’après vos derniers cours · {PILLAR_META[selectedPillar].label}
          </div>
          <div className="mt-3 divide-y divide-[#E4DBCD]">
            {pillarWorkPoints.map((wp) => {
              const targetEx =
                TECHNICAL_EXERCISES.find((e) => e.id === wp.recommendedExerciseId) ??
                allPillarExercises[0];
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
                      onClick={() => onStartPiece(targetEx)}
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

      {/* Level Filter Segmented Control */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="font-display text-lg font-semibold text-[#1C1917]">
          Détail des étapes · {PILLAR_META[selectedPillar].label}
        </h2>
        <div className="flex flex-wrap items-center gap-1 rounded-xl border border-[#E4DBCD] bg-[#F2ECE1] p-1">
          {LEVEL_FILTERS.map((flt) => {
            const active = levelFilter === flt.id;
            return (
              <button
                key={flt.id}
                type="button"
                onClick={() => setLevelFilter(flt.id)}
                className={`min-h-[38px] rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'bg-white text-[#1C1917] shadow-xs'
                    : 'text-[#57534E] hover:text-[#1C1917]'
                }`}
              >
                {flt.label}
              </button>
            );
          })}
        </div>
      </div>

      {/* Ordered Progressive Exercise Cards */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        {filteredExercises.map((ex, idx) => {
          const stageNum = ex.stage ?? idx + 1;
          const isDone = completedSet.has(ex.id);
          const isNext = nextRecommendedInPillar?.id === ex.id && !isDone;

          return (
            <div
              key={ex.id}
              className={`flex flex-col justify-between rounded-2xl border bg-white p-5 transition-colors ${
                isNext ? 'border-[#9A3412]' : 'border-[#E4DBCD]'
              }`}
            >
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-[#57534E]">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <span className="font-mono font-semibold text-[#1C1917] tabular-nums">
                      0{stageNum}. {ex.stageLabel ?? LEVEL_LABELS[ex.level]}
                    </span>
                    <span aria-hidden="true">·</span>
                    <span>{LEVEL_LABELS[ex.level]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono tabular-nums">{ex.targetBpm} BPM</span>
                  </div>

                  {isDone ? (
                    <span className="inline-flex items-center gap-1 font-semibold text-[#15803D]">
                      <CheckCircle2 className="h-3.5 w-3.5" />
                      Validé
                    </span>
                  ) : isNext ? (
                    <span className="font-semibold text-[#9A3412]">Prochaine étape</span>
                  ) : (
                    <span className="font-mono tabular-nums">{ex.notes.length} notes</span>
                  )}
                </div>

                <h3 className="mt-2 font-display text-lg font-semibold text-[#1C1917]">
                  {ex.title}
                </h3>

                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
                  <span>{ex.keySignature}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {ex.timeSignature[0]}/{ex.timeSignature[1]}
                  </span>
                  {ex.techniqueFocus && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-[#1C1917]">{ex.techniqueFocus}</span>
                    </>
                  )}
                </div>

                <p className="mt-3 text-sm leading-relaxed text-[#57534E]">
                  {ex.pedagogicalGoal}
                </p>

                {ex.keyCheckpoints && ex.keyCheckpoints.length > 0 && (
                  <div className="mt-3.5 border-t border-[#E4DBCD] pt-3">
                    <div className="text-[11px] font-semibold text-[#57534E]">
                      Repères techniques à vérifier
                    </div>
                    <ul className="mt-1.5 space-y-1 text-xs leading-relaxed text-[#1C1917]">
                      {ex.keyCheckpoints.map((cp, cpIdx) => (
                        <li key={cpIdx}>• {cp}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>

              <button
                type="button"
                onClick={() => onStartPiece(ex)}
                className={`mt-5 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl px-4 py-2.5 text-sm font-medium transition-colors ${
                  isNext
                    ? 'bg-[#9A3412] text-white hover:bg-[#7C2D12]'
                    : 'border border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917] hover:bg-[#F2ECE1]'
                }`}
              >
                <Play className={`h-4 w-4 ${isNext ? 'text-white' : 'text-[#9A3412]'}`} />
                {isDone ? 'Rejouer dans le Studio' : 'Ouvrir dans le Studio'}
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
};
