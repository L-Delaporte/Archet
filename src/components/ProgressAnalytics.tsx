import React, {useMemo, useState} from 'react';
import {Activity, TrendingUp, Volume2} from 'lucide-react';
import {PILLAR_META} from '../data/curriculum';
import {midiToFreq, violinSynth} from '../services/audioEngine';
import {
  dailyAverages,
  exercisesValidatedThisWeek,
  filterHistory,
  recentDays,
  weeklyStreak,
  weeklyGoodTakes,
  weeklyPlayMinutes,
  type DayPoint,
  type PillarFilter,
} from '../services/progressStats';
import type {IntonationMode, PracticeSessionRecord, SkillPillar} from '../types';

interface ProgressAnalyticsProps {
  history: PracticeSessionRecord[];
  completedExercises?: string[];
  referenceA4Hz: number;
  intonationMode?: IntonationMode;
}

interface AggregatedWeakNote {
  midi: number;
  label: string;
  avgCents: number;
  totalOccurrences: number;
}

function shortDay(day: string): string {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('fr-FR', {day: '2-digit', month: 'short'});
}

export const ProgressAnalytics: React.FC<ProgressAnalyticsProps> = ({
  history: allHistory,
  completedExercises = [],
  referenceA4Hz,
  intonationMode = 'equal',
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);
  const [filter, setFilter] = useState<PillarFilter>('all');

  // Domaines réellement travaillés, pour ne proposer que des filtres utiles
  const pillarsPlayed = useMemo(() => {
    const set = new Set<SkillPillar>();
    allHistory.forEach((r) => set.add(r.pillar));
    return Array.from(set);
  }, [allHistory]);

  const history = useMemo(() => filterHistory(allHistory, filter), [allHistory, filter]);
  // Une valeur par jour : comparer des jours entre eux plutôt que des phrases isolées.
  const chronological = useMemo<DayPoint[]>(() => dailyAverages(history, 30), [history]);
  const calendar = useMemo(() => recentDays(allHistory, 28), [allHistory]);

  const stats = useMemo(() => {
    const recent = chronological.slice(-7);
    const avgIntonation =
      recent.length > 0
        ? Math.round(recent.reduce((s, d) => s + d.intonationPct, 0) / recent.length)
        : 0;
    let intonationDelta: number | null = null;
    if (chronological.length >= 4) {
      const half = Math.floor(chronological.length / 2);
      const early = chronological.slice(0, half);
      const late = chronological.slice(half);
      const mean = (l: DayPoint[]) => l.reduce((s, d) => s + d.intonationPct, 0) / l.length;
      intonationDelta = Math.round(mean(late) - mean(early));
    }
    return {
      weeklyMinutes: weeklyPlayMinutes(allHistory),
      goodTakes: weeklyGoodTakes(allHistory),
      streak: weeklyStreak(allHistory),
      avgIntonation,
      intonationDelta,
      validatedThisWeek: exercisesValidatedThisWeek(completedExercises),
    };
  }, [allHistory, chronological, completedExercises]);

  const weakNoteMap = useMemo<AggregatedWeakNote[]>(() => {
    const bucket = new Map<number, {label: string; weightedCents: number; count: number}>();
    history.forEach((rec) => {
      rec.weakNotes?.forEach((wn) => {
        const existing = bucket.get(wn.midi);
        if (existing) {
          existing.weightedCents += wn.centsError;
          existing.count += 1;
        } else {
          bucket.set(wn.midi, {label: wn.noteLabel, weightedCents: wn.centsError, count: 1});
        }
      });
    });
    return Array.from(bucket.entries())
      .map(([midi, data]) => ({
        midi,
        label: data.label,
        avgCents: Math.round(data.weightedCents / data.count),
        totalOccurrences: data.count,
      }))
      .sort(
        (a, b) =>
          b.totalOccurrences * Math.abs(b.avgCents) - a.totalOccurrences * Math.abs(a.avgCents),
      )
      .slice(0, 5);
  }, [history]);

  // SVG chart geometry
  const width = 560;
  const height = 186;
  const padL = 32;
  const padR = 14;
  const padT = 14;
  const padB = 26;
  const innerW = width - padL - padR;
  const innerH = height - padT - padB;

  const getX = (i: number) =>
    chronological.length <= 1
      ? padL + innerW / 2
      : padL + (i / (chronological.length - 1)) * innerW;
  const getY = (pct: number) =>
    padT + innerH - (Math.max(0, Math.min(100, pct)) / 100) * innerH;

  const buildPath = (accessor: (r: DayPoint) => number) =>
    chronological
      .map((rec, i) => `${i === 0 ? 'M' : 'L'} ${getX(i).toFixed(1)} ${getY(accessor(rec)).toFixed(1)}`)
      .join(' ');

  const activePoint =
    selectedIdx !== null && chronological[selectedIdx]
      ? chronological[selectedIdx]
      : chronological[chronological.length - 1] ?? null;

  return (
    <section className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
            <TrendingUp className="h-4 w-4" />
            Mes progrès
          </div>
          <h2 className="mt-1 font-display text-xl font-semibold text-[#1C1917]">
            Votre travail jour après jour
          </h2>
        </div>
        {stats.intonationDelta !== null && (
          <div className="text-xs font-semibold text-[#57534E]">
            Justesse, début → fin de période :{' '}
            <span
              className={`font-mono tabular-nums ${
                stats.intonationDelta >= 0 ? 'text-[#15803D]' : 'text-[#B45309]'
              }`}
            >
              {stats.intonationDelta >= 0 ? '+' : ''}
              {stats.intonationDelta} %
            </span>
          </div>
        )}
      </div>

      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
          <div className="text-xs text-[#57534E]">Prises réussies (7 jours)</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-[#1C1917] tabular-nums">
            {stats.goodTakes.good}
          </div>
          <div className="mt-0.5 text-[11px] leading-snug text-[#57534E]">
            {stats.goodTakes.total > 0
              ? `sur ${stats.goodTakes.total} prise${stats.goodTakes.total > 1 ? 's' : ''} · ${stats.weeklyMinutes} min au micro`
              : 'Aucune prise au micro cette semaine'}
          </div>
        </div>
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
          <div className="text-xs text-[#57534E]">Semaines régulières</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-[#1C1917] tabular-nums">
            {stats.streak.weeks}
          </div>
          <div className="mt-0.5 text-[11px] leading-snug text-[#57534E]">
            {stats.streak.daysThisWeek >= stats.streak.target
              ? `Objectif de la semaine atteint (${stats.streak.daysThisWeek} jours)`
              : `Cette semaine : ${stats.streak.daysThisWeek}/${stats.streak.target} jours joués`}
          </div>
        </div>
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
          <div className="text-xs text-[#57534E]">Justesse (7 derniers jours joués)</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-[#9A3412] tabular-nums">
            {chronological.length > 0 ? `${stats.avgIntonation} %` : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
          <div className="text-xs text-[#57534E]">Exercices réussis cette semaine</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-[#15803D] tabular-nums">
            {stats.validatedThisWeek}
          </div>
        </div>
      </div>

      {/* Calendrier des 4 dernières semaines */}
      <div className="mt-4">
        <div className="text-xs font-medium text-[#57534E]">Les 4 dernières semaines</div>
        <div className="mt-1.5 grid grid-cols-14 gap-1" role="list" aria-label="Jours joués sur les 4 dernières semaines">
          {calendar.map((d) => (
            <div
              key={d.day}
              role="listitem"
              title={`${shortDay(d.day)} : ${d.phrases} phrase${d.phrases > 1 ? 's' : ''}`}
              aria-label={`${shortDay(d.day)} : ${d.phrases === 0 ? 'pas joué' : `${d.phrases} phrase${d.phrases > 1 ? 's' : ''}`}`}
              className={`h-5 rounded ${
                d.phrases === 0
                  ? 'bg-[#F2ECE1]'
                  : d.phrases < 5
                    ? 'bg-[#9A3412]/40'
                    : d.phrases < 15
                      ? 'bg-[#9A3412]/70'
                      : 'bg-[#9A3412]'
              }`}
            />
          ))}
        </div>
      </div>

      {pillarsPlayed.length > 1 && (
        <div className="mt-4 flex flex-wrap gap-1.5" role="group" aria-label="Domaine affiché">
          {(['all', ...pillarsPlayed] as PillarFilter[]).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
                setSelectedIdx(null);
              }}
              className={`min-h-[44px] rounded-lg px-3 py-1 text-xs font-medium ${
                filter === f ? 'bg-[#1C1917] text-white' : 'bg-[#F2ECE1] text-[#57534E] hover:text-[#1C1917]'
              }`}
            >
              {f === 'all' ? 'Tout' : PILLAR_META[f].shortLabel}
            </button>
          ))}
        </div>
      )}

      {chronological.length === 0 ? (
        <div className="mt-5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-5 text-sm text-[#57534E]">
          Jouez une première phrase au micro : vos courbes de justesse, de nuances et d’archet
          apparaîtront ici, jour après jour, avec les notes à surveiller.
        </div>
      ) : (
        <div className="mt-5 grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Left: Multi-metric SVG Progression Chart */}
          <div className="lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[#57534E]">
                <span className="inline-flex items-center gap-1.5 font-medium text-[#9A3412]">
                  <span className="h-2 w-2 rounded-full bg-[#9A3412]" />
                  Justesse
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#15803D]">
                  <span className="h-2 w-2 rounded-full bg-[#15803D]" />
                  Nuances
                </span>
                <span className="inline-flex items-center gap-1.5 font-medium text-[#B45309]">
                  <span className="h-2 w-2 rounded-full bg-[#B45309]" />
                  Archet
                </span>
              </div>
              {activePoint && (
                <div className="text-xs text-[#57534E] tabular-nums">
                  {shortDay(activePoint.day)} · {activePoint.phrases} phrase
                  {activePoint.phrases > 1 ? 's' : ''} · justesse {activePoint.intonationPct} % ·
                  nuances {activePoint.dynamicsPct} % · archet {activePoint.articulationPct} %
                </div>
              )}
            </div>

            <div className="mt-2 overflow-hidden rounded-xl border border-[#E4DBCD] bg-[#FFFDF9] p-2">
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="h-auto w-full select-none"
                role="img"
                aria-label={(() => {
                  // Le graphique dit en mots ce qu'il montre : du premier au dernier jour.
                  const first = chronological[0];
                  const last = chronological[chronological.length - 1];
                  if (!first || first === last)
                    return `Progression : justesse ${last?.intonationPct ?? 0} %, nuances ${last?.dynamicsPct ?? 0} %, archet ${last?.articulationPct ?? 0} %.`;
                  return `Progression du ${shortDay(first.day)} au ${shortDay(last.day)} : justesse de ${first.intonationPct} à ${last.intonationPct} %, nuances de ${first.dynamicsPct} à ${last.dynamicsPct} %, archet de ${first.articulationPct} à ${last.articulationPct} %.`;
                })()}
              >
                {/* Reference gridlines */}
                {[0, 50, 80, 100].map((tick) => {
                  const y = getY(tick);
                  return (
                    <g key={tick}>
                      <line
                        x1={padL}
                        x2={width - padR}
                        y1={y}
                        y2={y}
                        stroke={tick === 80 ? '#9A3412' : '#E4DBCD'}
                        strokeOpacity={tick === 80 ? 0.35 : 0.8}
                        strokeDasharray={tick === 80 ? '4 4' : undefined}
                        strokeWidth={1}
                      />
                      <text
                        x={padL - 6}
                        y={y + 3.5}
                        textAnchor="end"
                        fill="#78716C"
                        fontSize="10"
                        fontFamily="ui-monospace, SFMono-Regular, monospace"
                      >
                        {tick}
                      </text>
                    </g>
                  );
                })}

                {/* Metric Polylines */}
                {chronological.length > 1 && (
                  <>
                    <path
                      d={buildPath((r) => r.articulationPct)}
                      fill="none"
                      stroke="#B45309"
                      strokeWidth={1.75}
                      strokeOpacity={0.85}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d={buildPath((r) => r.dynamicsPct)}
                      fill="none"
                      stroke="#15803D"
                      strokeWidth={1.75}
                      strokeOpacity={0.85}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                    <path
                      d={buildPath((r) => r.intonationPct)}
                      fill="none"
                      stroke="#9A3412"
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    />
                  </>
                )}

                {/* Interactive Session Points */}
                {chronological.map((rec, i) => {
                  const cx = getX(i);
                  const cy = getY(rec.intonationPct);
                  const isActive =
                    selectedIdx === i ||
                    (selectedIdx === null && i === chronological.length - 1);
                  return (
                    <g
                      key={rec.day}
                      onMouseEnter={() => setSelectedIdx(i)}
                      onClick={() => setSelectedIdx(i)}
                      className="cursor-pointer"
                    >
                      <circle cx={cx} cy={cy} r={12} fill="transparent" />
                      <circle
                        cx={cx}
                        cy={cy}
                        r={isActive ? 4.5 : 3}
                        fill={isActive ? '#9A3412' : '#FFFDF9'}
                        stroke="#9A3412"
                        strokeWidth={2}
                      />
                      {(i === 0 ||
                        i === chronological.length - 1 ||
                        i === Math.floor(chronological.length / 2)) && (
                        <text
                          x={cx}
                          y={height - 6}
                          textAnchor="middle"
                          fill="#78716C"
                          fontSize="9.5"
                          fontFamily="ui-monospace, SFMono-Regular, monospace"
                        >
                          {shortDay(rec.day)}
                        </text>
                      )}
                    </g>
                  );
                })}
              </svg>
            </div>
          </div>

          {/* Right: Weak Notes Cartography */}
          <div className="flex flex-col justify-between rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4 lg:col-span-5">
            <div>
              <div className="flex items-center gap-1.5 text-xs font-semibold text-[#1C1917]">
                <Activity className="h-3.5 w-3.5 text-[#9A3412]" />
                Notes à surveiller
              </div>
              <p className="mt-0.5 text-xs text-[#57534E]">
                Notes souvent trop basses ou trop hautes (écart en centièmes de demi-ton, « c »).
              </p>

              {weakNoteMap.length === 0 ? (
                <div className="mt-4 rounded-lg border border-[#E4DBCD] bg-white p-3.5 text-xs leading-relaxed text-[#57534E]">
                  Aucune note fragile persistante détectée pour l’instant. Vos écarts récurrents
                  apparaîtront ici automatiquement après vos prochaines phrases.
                </div>
              ) : (
                <div className="mt-3 divide-y divide-[#E4DBCD]">
                  {weakNoteMap.map((item) => {
                    const isFlat = item.avgCents < 0;
                    return (
                      <div
                        key={item.midi}
                        className="flex items-center justify-between gap-2 py-2.5 first:pt-0 last:pb-0"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="font-mono text-sm font-semibold text-[#1C1917]">
                              {item.label}
                            </span>
                            <span
                              className={`font-mono text-xs font-semibold tabular-nums ${
                                Math.abs(item.avgCents) >= 18
                                  ? 'text-[#B91C1C]'
                                  : 'text-[#B45309]'
                              }`}
                            >
                              {item.avgCents > 0 ? '+' : ''}
                              {item.avgCents} cents
                            </span>
                          </div>
                          <div className="text-xs text-[#57534E]">
                            {isFlat ? 'Souvent trop basse' : 'Souvent trop haute'} ·{' '}
                            relevée {item.totalOccurrences} fois
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() =>
                            violinSynth.playTone({
                              freq: midiToFreq(item.midi, referenceA4Hz, intonationMode),
                              durationSec: 1.1,
                              dynamic: 'mf',
                            })
                          }
                          aria-label={`Écouter la note de référence ${item.label}`}
                          className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap shrink-0"
                        >
                          <Volume2 className="h-3.5 w-3.5 text-[#9A3412]" />
                          Écouter
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
