import React, {useMemo, useState} from 'react';
import {Activity, TrendingUp, Volume2} from 'lucide-react';
import {midiToFreq, violinSynth} from '../services/audioEngine';
import type {IntonationMode, PracticeSessionRecord} from '../types';

interface ProgressAnalyticsProps {
  history: PracticeSessionRecord[];
  referenceA4Hz: number;
  intonationMode?: IntonationMode;
}

interface AggregatedWeakNote {
  midi: number;
  label: string;
  avgCents: number;
  totalOccurrences: number;
}

function computeStreakDays(history: PracticeSessionRecord[]): number {
  if (history.length === 0) return 0;
  const dayKeys = new Set<string>();
  history.forEach((rec) => {
    const d = new Date(rec.dateIso);
    if (!Number.isNaN(d.getTime())) {
      dayKeys.add(`${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`);
    }
  });
  const cursor = new Date();
  const keyOf = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  if (!dayKeys.has(keyOf(cursor))) {
    cursor.setDate(cursor.getDate() - 1);
    if (!dayKeys.has(keyOf(cursor))) return 0;
  }
  let streak = 0;
  while (dayKeys.has(keyOf(cursor))) {
    streak++;
    cursor.setDate(cursor.getDate() - 1);
  }
  return streak;
}

export const ProgressAnalytics: React.FC<ProgressAnalyticsProps> = ({
  history,
  referenceA4Hz,
  intonationMode = 'equal',
}) => {
  const [selectedIdx, setSelectedIdx] = useState<number | null>(null);

  const chronological = useMemo(
    () =>
      [...history]
        .sort((a, b) => a.dateIso.localeCompare(b.dateIso))
        .slice(-14),
    [history],
  );

  const stats = useMemo(() => {
    const now = Date.now();
    const sevenDaysMs = 7 * 24 * 3600 * 1000;
    let weeklySeconds = 0;
    let passedCount = 0;

    history.forEach((rec) => {
      if (rec.passed) passedCount++;
      const t = new Date(rec.dateIso).getTime();
      if (!Number.isNaN(t) && now - t <= sevenDaysMs) {
        weeklySeconds += rec.durationSec && rec.durationSec > 0 ? rec.durationSec : 90;
      }
    });

    const recentSlice = chronological.slice(-10);
    const avgIntonation =
      recentSlice.length > 0
        ? Math.round(
            recentSlice.reduce((sum, r) => sum + r.intonationPct, 0) / recentSlice.length,
          )
        : 0;

    let intonationDelta: number | null = null;
    if (chronological.length >= 4) {
      const half = Math.floor(chronological.length / 2);
      const early = chronological.slice(0, half);
      const late = chronological.slice(half);
      const earlyAvg = early.reduce((s, r) => s + r.intonationPct, 0) / early.length;
      const lateAvg = late.reduce((s, r) => s + r.intonationPct, 0) / late.length;
      intonationDelta = Math.round(lateAvg - earlyAvg);
    }

    return {
      weeklyMinutes: Math.max(0, Math.round(weeklySeconds / 60)),
      streakDays: computeStreakDays(history),
      avgIntonation,
      intonationDelta,
      passedCount,
    };
  }, [history, chronological]);

  const weakNoteMap = useMemo<AggregatedWeakNote[]>(() => {
    const bucket = new Map<
      number,
      {label: string; weightedCents: number; count: number}
    >();
    history.forEach((rec) => {
      rec.weakNotes?.forEach((wn) => {
        const existing = bucket.get(wn.midi);
        if (existing) {
          existing.weightedCents += wn.centsError;
          existing.count += 1;
        } else {
          bucket.set(wn.midi, {
            label: wn.noteLabel,
            weightedCents: wn.centsError,
            count: 1,
          });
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
          b.totalOccurrences * Math.abs(b.avgCents) -
          a.totalOccurrences * Math.abs(a.avgCents),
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

  const buildPath = (accessor: (r: PracticeSessionRecord) => number) =>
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
            Suivi de progression & cartographie de justesse
          </div>
          <h2 className="mt-1 font-display text-xl font-semibold text-[#1C1917]">
            Votre courbe de travail
          </h2>
        </div>
        {stats.intonationDelta !== null && (
          <div className="font-mono text-xs font-semibold tabular-nums text-[#57534E]">
            Tendance justesse :{' '}
            <span
              className={
                stats.intonationDelta >= 0 ? 'text-[#15803D]' : 'text-[#B45309]'
              }
            >
              {stats.intonationDelta >= 0 ? '+' : ''}
              {stats.intonationDelta}%
            </span>
          </div>
        )}
      </div>

      {/* 4 Compact Progress Metrics */}
      <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
          <div className="text-[11px] text-[#57534E]">Temps (7 jours)</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-[#1C1917] tabular-nums">
            {stats.weeklyMinutes} min
          </div>
        </div>
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
          <div className="text-[11px] text-[#57534E]">Régularité</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-[#1C1917] tabular-nums">
            {stats.streakDays} j
          </div>
        </div>
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
          <div className="text-[11px] text-[#57534E]">Justesse moyenne</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-[#9A3412] tabular-nums">
            {history.length > 0 ? `${stats.avgIntonation}%` : '—'}
          </div>
        </div>
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3.5 py-2.5">
          <div className="text-[11px] text-[#57534E]">Phrases validées</div>
          <div className="mt-0.5 font-mono text-lg font-semibold text-[#15803D] tabular-nums">
            {stats.passedCount}
          </div>
        </div>
      </div>

      {chronological.length === 0 ? (
        <div className="mt-5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-5 text-sm text-[#57534E]">
          Jouez une première phrase au studio pour tracer automatiquement vos courbes de justesse,
          de nuances et d’archet ainsi que vos notes les plus fragiles.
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
                <div className="font-mono text-[11px] text-[#57534E] tabular-nums">
                  {new Date(activePoint.dateIso).toLocaleDateString('fr-FR', {
                    day: '2-digit',
                    month: 'short',
                  })}{' '}
                  · Just. {activePoint.intonationPct}% · Dyn. {activePoint.dynamicsPct}% · Arch.{' '}
                  {activePoint.articulationPct}%
                </div>
              )}
            </div>

            <div className="mt-2 overflow-hidden rounded-xl border border-[#E4DBCD] bg-[#FFFDF9] p-2">
              <svg
                viewBox={`0 0 ${width} ${height}`}
                className="h-auto w-full select-none"
                role="img"
                aria-label="Graphique de progression de la justesse, des nuances et de l'articulation"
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
                      key={rec.id}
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
                          {new Date(rec.dateIso).toLocaleDateString('fr-FR', {
                            day: '2-digit',
                            month: '2-digit',
                          })}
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
                Cartographie des notes à consolider
              </div>
              <p className="mt-0.5 text-[11px] text-[#57534E]">
                Notes détectées le plus souvent trop basses ou trop hautes durant vos séances.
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
                              {item.avgCents} c
                            </span>
                          </div>
                          <div className="text-[11px] text-[#57534E]">
                            {isFlat ? 'Tendance trop basse' : 'Tendance trop haute'} ·{' '}
                            {item.totalOccurrences}× relevé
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
