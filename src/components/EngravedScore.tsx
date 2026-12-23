import React, {useEffect, useMemo, useRef, useState} from 'react';
import {ChevronLeft, ChevronRight} from 'lucide-react';
import type {NotePerformanceMetric, ScoreNote, ScorePiece} from '../types';
import {midiToFrenchLabel} from '../services/audioEngine';
import {ACCIDENTAL_GLYPH, accidentalsForNotes, headKey, spellNote, writtenWithFlat, type Accidental} from '../services/notation';
import {placeHeads, voicesOf} from '../services/chords';

interface EngravedScoreProps {
  piece: ScorePiece;
  activeNoteIndex?: number;
  loopMeasure?: number | null;
  /** Dernière mesure de la boucle (absente ou null : la boucle ne compte que loopMeasure). */
  loopEndMeasure?: number | null;
  noteMetrics?: NotePerformanceMetric[];
  selectedNoteId?: string | null;
  /** Mesures à vérifier (partition lue) : fond coloré. */
  flaggedMeasures?: number[];
  onSelectNote?: (note: ScoreNote, index: number) => void;
  compact?: boolean;
  measuresPerSystem?: number;
}

function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Hauteur masquée en haut et en bas de l’écran par les barres fixes (en-tête, menu du bas). */
function getViewportInsets() {
  let top = 0;
  let bottom = 0;
  const vh = window.innerHeight;
  document.querySelectorAll<HTMLElement>('header, nav').forEach((el) => {
    const position = window.getComputedStyle(el).position;
    if (position !== 'fixed' && position !== 'sticky') return;
    const r = el.getBoundingClientRect();
    if (r.height === 0 || r.height > vh / 2) return;
    if (r.top <= 1 && r.bottom > 0) top = Math.max(top, r.bottom);
    else if (r.bottom >= vh - 1 && r.top < vh) bottom = Math.max(bottom, vh - r.top);
  });
  return {top, bottom};
}

function findScrollParent(el: HTMLElement): HTMLElement | null {
  let node = el.parentElement;
  while (node && node !== document.body && node !== document.documentElement) {
    const oy = window.getComputedStyle(node).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && node.scrollHeight > node.clientHeight + 1) {
      return node;
    }
    node = node.parentElement;
  }
  return null;
}

function scrollSystemIntoReadingView(
  sysEl: HTMLElement,
  nextEl: HTMLElement | null,
  behavior: ScrollBehavior,
) {
  const margin = 12;
  const parent = findScrollParent(sysEl);
  let viewTop: number;
  let viewBottom: number;
  if (parent) {
    const pr = parent.getBoundingClientRect();
    viewTop = pr.top;
    viewBottom = pr.bottom;
  } else {
    const insets = getViewportInsets();
    viewTop = insets.top;
    viewBottom = window.innerHeight - insets.bottom;
  }
  const r = sysEl.getBoundingClientRect();
  const lastBottom = nextEl ? nextEl.getBoundingClientRect().bottom : r.bottom;
  const comfortable = r.top >= viewTop && lastBottom <= viewBottom;
  if (comfortable) return;

  const delta = r.top - viewTop - margin;
  if (Math.abs(delta) < 2) return;
  if (parent) parent.scrollBy({top: delta, behavior});
  else window.scrollBy({top: delta, behavior});
}

interface NoteHead {
  y: number;
  step: number;
  accidental: Accidental | null;
  /** Tête d'une seconde, décalée de l'autre côté de la hampe. */
  dx: number;
  accidentalX: number;
}

interface PositionedNote {
  note: ScoreNote;
  globalIdx: number;
  x: number;
  /** Note du haut (la seule, le plus souvent). */
  y: number;
  /** Note du bas d'une double corde ; égale à `y` pour une note simple. */
  lowY: number;
  step: number;
  lowStep: number;
  heads: NoteHead[];
  stemUp: boolean;
  stemTipY: number;
  beamed: boolean;
}

interface BeamGroup {
  indices: number[];
  /** Deuxième et troisième barres (doubles et triples croches) : segments entiers ou demi-barres. */
  secondary: Array<{x1: number; x2: number; rank: 2 | 3}>;
  stemUp: boolean;
  yStart: number;
  yEnd: number;
  xStart: number;
  xEnd: number;
}

interface SystemLayout {
  systemIdx: number;
  measures: number[];
  positions: PositionedNote[];
  barlines: Array<{measure: number; x: number}>;
  measureBounds: Map<number, {xStart: number; xEnd: number}>;
  beams: BeamGroup[];
  slurs: Array<{x1: number; y1: number; x2: number; y2: number}>;
  isFirst: boolean;
  isLast: boolean;
  width: number;
}

const MAX_NOTES_PER_LINE = 24;

const EngravedScoreImpl: React.FC<EngravedScoreProps> = ({
  piece,
  activeNoteIndex = -1,
  loopMeasure = null,
  loopEndMeasure = null,
  noteMetrics = [],
  selectedNoteId = null,
  flaggedMeasures,
  onSelectNote,
  compact = false,
  measuresPerSystem = 4,
}) => {
  const systemRefs = useRef<Array<HTMLDivElement | null>>([]);

  const metricByNoteId = useMemo(() => {
    const map = new Map<string, NotePerformanceMetric>();
    noteMetrics.forEach((m) => map.set(m.noteId, m));
    return map;
  }, [noteMetrics]);

  const lineGap = compact ? 10 : 12;
  const halfGap = lineGap / 2;
  // Notes très aiguës : la portée descend pour laisser la place à leurs lignes supplémentaires.
  const headroom = useMemo(() => {
    let highest = 0;
    for (const n of piece.notes) {
      if (!n.isRest && n.midi > 86) highest = Math.max(highest, spellNote(n.midi, piece.sharpsOrFlats, n.accidental).step);
    }
    return Math.max(0, highest - 15) * halfGap;
  }, [piece.notes, piece.sharpsOrFlats, halfGap]);
  const topStaffY = (compact ? 54 : 68) + headroom;
  const bottomLineY = topStaffY + lineGap * 4;
  const systemHeight = (compact ? 156 : 188) + headroom;
  const leftMargin = 18;
  const clefWidth = 40;
  const keySigWidth = Math.abs(piece.sharpsOrFlats) * 10 + (piece.sharpsOrFlats !== 0 ? 8 : 0);
  const timeSigWidth = 26;

  // Altérations à graver (armure, altérations accidentelles et bécarres dans la mesure).
  const accidentalMap = useMemo(
    () => accidentalsForNotes(piece.notes, piece.sharpsOrFlats),
    [piece.notes, piece.sharpsOrFlats],
  );

  // Partition measures into multi-system lines (default 4 measures per system)
  const systems = useMemo<SystemLayout[]>(() => {
    const uniqueMeasures = Array.from(new Set(piece.notes.map((n) => n.measure))).sort(
      (a, b) => a - b,
    );
    if (uniqueMeasures.length === 0) return [];

    // Une ligne trop chargée serait réduite jusqu'à devenir illisible : on y met moins de mesures.
    const chunks: number[][] = [];
    let line: number[] = [];
    let lineNotes = 0;
    uniqueMeasures.forEach((m) => {
      const count = piece.notes.filter((n) => n.measure === m).length;
      if (line.length > 0 && (line.length >= measuresPerSystem || lineNotes + count > MAX_NOTES_PER_LINE)) {
        chunks.push(line);
        line = [];
        lineNotes = 0;
      }
      line.push(m);
      lineNotes += count;
    });
    chunks.push(line);

    const indexedNotes = piece.notes.map((note, globalIdx) => ({note, globalIdx}));

    const laidOut = chunks.map((measures, systemIdx) => {
      const isFirst = systemIdx === 0;
      const isLast = systemIdx === chunks.length - 1;
      const sysHeaderWidth =
        leftMargin + clefWidth + keySigWidth + (isFirst ? timeSigWidth : 0) + 14;

      const sysNotes = indexedNotes.filter((item) => measures.includes(item.note.measure));
      const positions: PositionedNote[] = [];
      const barlines: Array<{measure: number; x: number}> = [];
      const measureBounds = new Map<number, {xStart: number; xEnd: number}>();

      let cursorX = sysHeaderWidth;
      let lastMeasure = sysNotes[0]?.note.measure ?? measures[0];
      measureBounds.set(lastMeasure, {xStart: cursorX - 10, xEnd: cursorX + 40});

      sysNotes.forEach(({note, globalIdx}) => {
        if (note.measure !== lastMeasure) {
          const barX = cursorX - 10;
          barlines.push({measure: note.measure, x: barX});
          const prevBound = measureBounds.get(lastMeasure);
          if (prevBound) prevBound.xEnd = barX;
          cursorX += 18;
          measureBounds.set(note.measure, {xStart: barX, xEnd: cursorX + 40});
          lastMeasure = note.measure;
        }

        const steps = note.isRest
          ? [4]
          : voicesOf(note).map((v) => spellNote(v.midi, piece.sharpsOrFlats, v.accidental).step);
        const step = steps[0];
        const lowStep = steps[steps.length - 1];
        const y = bottomLineY - step * halfGap;
        const lowY = bottomLineY - lowStep * halfGap;
        const stemUp = (step + lowStep) / 2 < 4;
        const stemTipY = stemUp ? y - 28 : lowY + 28;
        // Les altérations d'un accord ou d'une mesure serrée poussent la note vers la droite.
        const signs = steps.map((_, i) => (note.isRest ? null : (accidentalMap.get(headKey(note.id, i)) ?? null)));
        const columns = placeHeads(steps, stemUp, signs.map(Boolean));
        cursorX += 9 * Math.max(...columns.map((c) => c.column)) + (columns.some((c) => c.shift < 0) ? 8 : 0);

        positions.push({
          note,
          globalIdx,
          x: cursorX,
          y,
          lowY,
          step,
          lowStep,
          heads: [],
          stemUp,
          stemTipY,
          beamed: false,
        });

        const spacing =
          note.durationBeats >= 4
            ? 74
            : note.durationBeats >= 2
              ? 60
              : note.durationBeats >= 1.5
                ? 54
                : note.durationBeats >= 1
                  ? 46
                  : 36;
        cursorX += compact ? spacing * 0.88 : spacing;

        const curBound = measureBounds.get(note.measure);
        if (curBound) curBound.xEnd = cursorX - 6;
      });

      // Notes liées par des barres : par temps dès qu'il y a des doubles croches, par demi-mesure
      // pour les croches seules, et par groupe de trois croches dans les mesures à 3/8 ou 6/8.
      const compound = piece.timeSignature[1] === 8;
      const beatSpan = compound ? 1.5 : 1;
      const slotOf = (n: ScoreNote, span: number) => Math.floor((n.beatInMeasure - 1) / span + 1e-6);
      const spanFor = (n: ScoreNote) => {
        if (compound) return beatSpan;
        const hasShort = positions.some(
          (p) =>
            !p.note.isRest &&
            p.note.durationBeats < 0.5 &&
            p.note.measure === n.measure &&
            slotOf(p.note, 2) === slotOf(n, 2),
        );
        return hasShort ? 1 : 2;
      };
      const beams: BeamGroup[] = [];
      let i = 0;
      while (i < positions.length) {
        const cur = positions[i];
        // Croches, croches pointées et doubles croches se lient par temps.
        if (!cur.note.isRest && cur.note.durationBeats < 1) {
          const group: number[] = [i];
          let j = i + 1;
          const span = spanFor(cur.note);
          const maxInGroup = span === 2 ? 4 : 8;
          while (
            j < positions.length &&
            group.length < maxInGroup &&
            !positions[j].note.isRest &&
            positions[j].note.durationBeats < 1 &&
            positions[j].note.measure === cur.note.measure &&
            slotOf(positions[j].note, span) === slotOf(cur.note, span)
          ) {
            group.push(j);
            j++;
          }
          if (group.length >= 2) {
            const avgStep =
              group.reduce((acc, idx) => acc + (positions[idx].step + positions[idx].lowStep) / 2, 0) / group.length;
            const groupStemUp = avgStep < 4;
            const firstPos = positions[group[0]];
            const lastPos = positions[group[group.length - 1]];
            const extremeY = groupStemUp
              ? Math.min(...group.map((idx) => positions[idx].y)) - 28
              : Math.max(...group.map((idx) => positions[idx].lowY)) + 28;
            const xOffset = groupStemUp ? 5 : -5;

            group.forEach((idx) => {
              positions[idx].beamed = true;
              positions[idx].stemUp = groupStemUp;
              positions[idx].stemTipY = extremeY;
            });

            const stemX = (idx: number) => positions[idx].x + xOffset;
            const secondary: BeamGroup['secondary'] = [];
            // Temps de la note : la deuxième barre ne traverse pas la limite d'un temps.
            const beatOf = (i: number) => slotOf(positions[i].note, beatSpan);
            ([2, 3] as const).forEach((rank) => {
              const isShort = (idx: number) =>
                positions[idx].note.durationBeats < (rank === 2 ? 0.5 : 0.25);
              group.forEach((idx, k) => {
                if (!isShort(idx)) return;
                const next = group[k + 1];
                const prev = group[k - 1];
                const joinsNext = next !== undefined && isShort(next) && beatOf(next) === beatOf(idx);
                const joinedByPrev = prev !== undefined && isShort(prev) && beatOf(prev) === beatOf(idx);
                if (joinsNext) {
                  secondary.push({x1: stemX(idx), x2: stemX(next), rank});
                } else if (!joinedByPrev) {
                  // Note courte seule : demi-barre vers la note du même temps (croche pointée).
                  const dir = next !== undefined && beatOf(next) === beatOf(idx) ? 1 : -1;
                  secondary.push({x1: stemX(idx), x2: stemX(idx) + dir * 9, rank});
                }
              });
            });

            beams.push({
              indices: group,
              secondary,
              stemUp: groupStemUp,
              xStart: firstPos.x + xOffset,
              xEnd: lastPos.x + xOffset,
              yStart: extremeY,
              yEnd: extremeY,
            });
          }
          i = j;
        } else {
          i++;
        }
      }

      // Têtes de notes : placées une fois le sens des hampes connu (une seconde en dépend).
      for (const p of positions) {
        if (p.note.isRest) continue;
        const voices = voicesOf(p.note);
        const steps = voices.map((v) => spellNote(v.midi, piece.sharpsOrFlats, v.accidental).step);
        const signs = voices.map((_, i) => accidentalMap.get(headKey(p.note.id, i)) ?? null);
        const places = placeHeads(steps, p.stemUp, signs.map(Boolean));
        const leftmost = places.some((c) => c.shift < 0) ? 10 : 0;
        p.heads = steps.map((headStep, i) => ({
          step: headStep,
          y: bottomLineY - headStep * halfGap,
          accidental: signs[i],
          dx: places[i].shift * 10,
          accidentalX: -15 - leftmost - 9 * places[i].column,
        }));
      }

      // Compute slurs within this system
      const slurs: Array<{x1: number; y1: number; x2: number; y2: number}> = [];
      let startPos: {x: number; y: number} | null = null;
      for (const p of positions) {
        if (p.note.slurStart) startPos = {x: p.x, y: p.y};
        if (p.note.slurEnd && startPos) {
          slurs.push({x1: startPos.x, y1: startPos.y, x2: p.x, y2: p.y});
          startPos = null;
        } else if (p.note.slurEnd && !p.note.slurStart) {
          // Liaison commencée à la ligne précédente : on en grave la fin.
          const before = piece.notes
            .slice(0, p.globalIdx)
            .reverse()
            .find((n) => n.slurStart || n.slurEnd);
          if (before?.slurStart) slurs.push({x1: positions[0].x - 16, y1: p.y, x2: p.x, y2: p.y});
        }
      }
      if (startPos) {
        const lastIdx = positions[positions.length - 1].globalIdx;
        const after = piece.notes.slice(lastIdx + 1).find((n) => n.slurStart || n.slurEnd);
        if (after?.slurEnd) {
          slurs.push({x1: startPos.x, y1: startPos.y, x2: cursorX - 8, y2: startPos.y});
        }
      }

      const width = Math.max(660, cursorX + 26);
      return {
        systemIdx,
        measures,
        positions,
        barlines,
        measureBounds,
        beams,
        slurs,
        isFirst,
        isLast,
        width,
      };
    });
    // Dernière ligne courte : même échelle que les autres, au lieu d'être agrandie.
    const last = laidOut[laidOut.length - 1];
    last.width = Math.max(...laidOut.map((s) => s.width));
    return laidOut;
  }, [piece.notes, piece.sharpsOrFlats, piece.timeSignature, accidentalMap, measuresPerSystem, keySigWidth, bottomLineY, halfGap, compact]);

  const SYSTEMS_PER_PAGE = 6;
  const totalPages = Math.max(1, Math.ceil(systems.length / SYSTEMS_PER_PAGE));
  const [scorePage, setScorePage] = useState(0);

  // Clamp page index when piece changes
  useEffect(() => {
    setScorePage(0);
  }, [piece.id]);

  // Auto-turn score page to the system containing the active note or loop measure
  useEffect(() => {
    let targetSysIdx = -1;
    if (activeNoteIndex >= 0) {
      targetSysIdx = systems.findIndex((sys) =>
        sys.positions.some((p) => p.globalIdx === activeNoteIndex),
      );
    } else if (selectedNoteId) {
      targetSysIdx = systems.findIndex((sys) =>
        sys.positions.some((p) => p.note.id === selectedNoteId),
      );
    } else if (loopMeasure !== null) {
      targetSysIdx = systems.findIndex((sys) => sys.measures.includes(loopMeasure));
    }

    if (targetSysIdx >= 0) {
      const targetPage = Math.floor(targetSysIdx / SYSTEMS_PER_PAGE);
      if (targetPage !== scorePage) {
        setScorePage(targetPage);
      }
    }
  }, [activeNoteIndex, loopMeasure, selectedNoteId, systems, scorePage]);

  // Défilement automatique : pendant le jeu, la partition suit la note en cours.
  // Vertical : quand la note passe sur une nouvelle portée et que cette portée ou la
  // suivante sort de l’écran (en tenant compte de l’en-tête et de la barre du bas),
  // la portée en cours remonte en haut de l’écran pour qu’on lise la suite.
  // Horizontal : sur petit écran, une portée déborde ; elle glisse pour garder la note visible.
  const lastFollowedSysRef = useRef(-1);
  const slideToNote = (sysIdx: number, isNote: (p: PositionedNote) => boolean) => {
    const sysEl = systemRefs.current[sysIdx];
    const sys = systems[sysIdx];
    const pos = sys?.positions.find(isNote);
    if (!sysEl?.isConnected || !pos) return;
    const overflow = sysEl.scrollWidth - sysEl.clientWidth;
    if (overflow <= 4) return;
    const noteX = (pos.x / sys.width) * sysEl.scrollWidth;
    const left = sysEl.scrollLeft;
    const w = sysEl.clientWidth;
    if (noteX < left + w * 0.15 || noteX > left + w * 0.8) {
      const target = Math.max(0, Math.min(overflow, noteX - w * 0.3));
      sysEl.scrollTo({left: target, behavior: prefersReducedMotion() ? 'auto' : 'smooth'});
    }
  };
  // Note choisie (éditeur, doubles cordes) : la portée glisse jusqu'à elle, la page ne bouge pas.
  useEffect(() => {
    if (activeNoteIndex >= 0 || !selectedNoteId) return;
    const isNote = (p: PositionedNote) => p.note.id === selectedNoteId;
    slideToNote(systems.findIndex((sys) => sys.positions.some(isNote)), isNote);
  }, [selectedNoteId, activeNoteIndex, systems, scorePage]);
  useEffect(() => {
    if (activeNoteIndex < 0) {
      lastFollowedSysRef.current = -1;
      return;
    }
    const sysIdx = systems.findIndex((sys) =>
      sys.positions.some((p) => p.globalIdx === activeNoteIndex),
    );
    const sysEl = sysIdx >= 0 ? systemRefs.current[sysIdx] : null;
    if (!sysEl || !sysEl.isConnected) return; // page pas encore tournée : on réessaiera
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth';

    if (lastFollowedSysRef.current !== sysIdx) {
      lastFollowedSysRef.current = sysIdx;
      const nextEl = systemRefs.current[sysIdx + 1];
      scrollSystemIntoReadingView(sysEl, nextEl?.isConnected ? nextEl : null, behavior);
    }

    slideToNote(sysIdx, (p) => p.globalIdx === activeNoteIndex);
  }, [activeNoteIndex, systems, scorePage]);

  const safePage = Math.min(scorePage, totalPages - 1);
  const visibleSystems = useMemo(
    () =>
      systems.slice(
        safePage * SYSTEMS_PER_PAGE,
        safePage * SYSTEMS_PER_PAGE + SYSTEMS_PER_PAGE,
      ),
    [systems, safePage],
  );

  const pageFirstMeasure = visibleSystems[0]?.measures[0] ?? 1;
  const pageLastSys = visibleSystems[visibleSystems.length - 1];
  const pageLastMeasure =
    pageLastSys?.measures[pageLastSys.measures.length - 1] ?? pageFirstMeasure;

  const sharpSteps = [8, 5, 9, 6, 3, 7, 4];
  const flatSteps = [4, 7, 3, 6, 2, 5, 1];

  return (
    <div className="w-full space-y-2 rounded-2xl border border-[#E4DBCD] bg-[#FFFDF9] p-3 sm:p-4">
      {totalPages > 1 && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#E4DBCD] pb-2.5">
          <span className="font-mono text-xs text-[#57534E] tabular-nums">
            Page {safePage + 1} / {totalPages} · Mesures {pageFirstMeasure}–{pageLastMeasure}
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 0}
              onClick={() => setScorePage((p) => Math.max(0, p - 1))}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#E4DBCD] bg-[#F9F6F0] px-2.5 py-1 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-40"
            >
              <ChevronLeft className="h-3.5 w-3.5" />
              Préc.
            </button>
            <button
              type="button"
              disabled={safePage >= totalPages - 1}
              onClick={() => setScorePage((p) => Math.min(totalPages - 1, p + 1))}
              className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#E4DBCD] bg-[#F9F6F0] px-2.5 py-1 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-40"
            >
              Suiv.
              <ChevronRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {visibleSystems.map((sys) => {
        const sysHeaderWidth =
          leftMargin + clefWidth + keySigWidth + (sys.isFirst ? timeSigWidth : 0) + 14;
        const firstMeasureInSys = sys.measures[0] ?? 1;

        return (
          <div
            key={`sys-${sys.systemIdx}`}
            ref={(el) => {
              systemRefs.current[sys.systemIdx] = el;
            }}
            className="w-full overflow-x-auto"
          >
            <svg
              viewBox={`0 0 ${sys.width} ${systemHeight}`}
              className="h-auto w-full min-w-[540px] select-none"
              role="img"
              aria-label={`Partition : ${piece.title}, mesures ${sys.measures[0]} à ${sys.measures[sys.measures.length - 1]}. Notes : ${piece.notes
                .filter((n) => sys.measures.includes(n.measure))
                .map((n) =>
                  n.isRest
                    ? 'silence'
                    : voicesOf(n)
                        .map((v) => midiToFrenchLabel(v.midi, writtenWithFlat(v, piece.sharpsOrFlats)).split(' ')[0])
                        .reverse()
                        .join(' + '),
                )
                .join(', ')}.`}
            >
              {flaggedMeasures?.map((m) => {
                const b = sys.measureBounds.get(m);
                return b ? (
                  <rect
                    key={`flag-${m}`}
                    x={b.xStart}
                    y={topStaffY - 14}
                    width={Math.max(20, b.xEnd - b.xStart)}
                    height={lineGap * 4 + 28}
                    rx={6}
                    fill="#DC2626"
                    fillOpacity={0.08}
                  />
                ) : null;
              })}

              {/* Smart Loop Measure Highlight */}
              {loopMeasure !== null &&
                (() => {
                  // La boucle peut couvrir plusieurs mesures : un seul cadre par portée.
                  const last = loopEndMeasure ?? loopMeasure;
                  const inLoop = sys.measures.filter((m) => m >= loopMeasure && m <= last);
                  const bounds = inLoop.map((m) => sys.measureBounds.get(m)).filter((x) => x !== undefined);
                  if (bounds.length === 0) return null;
                  const b = {
                    xStart: Math.min(...bounds.map((x) => x.xStart)),
                    xEnd: Math.max(...bounds.map((x) => x.xEnd)),
                  };
                  return (
                    <g>
                      <rect
                        x={b.xStart}
                        y={topStaffY - 26}
                        width={Math.max(40, b.xEnd - b.xStart)}
                        height={lineGap * 4 + 62}
                        rx={8}
                        fill="#9A3412"
                        fillOpacity={0.07}
                        stroke="#9A3412"
                        strokeOpacity={0.35}
                        strokeDasharray="4 3"
                        strokeWidth={1.2}
                      />
                      <text
                        x={b.xStart + 6}
                        y={topStaffY - 32}
                        fontSize="10"
                        fontWeight="600"
                        fill="#9A3412"
                        fontFamily="Plus Jakarta Sans, sans-serif"
                      >
                        Boucle · {last === loopMeasure ? `Mesure ${loopMeasure}` : `Mesures ${loopMeasure} à ${last}`}
                      </text>
                    </g>
                  );
                })()}

              {/* 5 Staff lines */}
              {[0, 1, 2, 3, 4].map((lineIdx) => {
                const ly = topStaffY + lineIdx * lineGap;
                return (
                  <line
                    key={lineIdx}
                    x1={leftMargin}
                    y1={ly}
                    x2={sys.width - 16}
                    y2={ly}
                    stroke="#44403C"
                    strokeOpacity={0.55}
                    strokeWidth={1}
                  />
                );
              })}

              {/* Left Barline & Right/Final Double Barline */}
              <line
                x1={leftMargin}
                y1={topStaffY}
                x2={leftMargin}
                y2={bottomLineY}
                stroke="#1C1917"
                strokeWidth={1.6}
              />
              {sys.isLast ? (
                <>
                  <line
                    x1={sys.width - 21}
                    y1={topStaffY}
                    x2={sys.width - 21}
                    y2={bottomLineY}
                    stroke="#1C1917"
                    strokeWidth={1.2}
                  />
                  <line
                    x1={sys.width - 16}
                    y1={topStaffY}
                    x2={sys.width - 16}
                    y2={bottomLineY}
                    stroke="#1C1917"
                    strokeWidth={3.2}
                  />
                </>
              ) : (
                <line
                  x1={sys.width - 16}
                  y1={topStaffY}
                  x2={sys.width - 16}
                  y2={bottomLineY}
                  stroke="#44403C"
                  strokeWidth={1.2}
                />
              )}

              {/* Treble Clef */}
              <text
                x={leftMargin + 4}
                y={bottomLineY - 2}
                fontSize={compact ? 54 : 64}
                fill="#1C1917"
                fontFamily="Georgia, serif"
              >
                𝄞
              </text>

              {/* Key Signature */}
              {piece.sharpsOrFlats > 0 &&
                sharpSteps.slice(0, piece.sharpsOrFlats).map((st, idx) => (
                  <text
                    key={`ks-${idx}`}
                    x={leftMargin + clefWidth + idx * 10}
                    y={bottomLineY - st * halfGap + 5}
                    fontSize="15"
                    fontWeight="600"
                    fill="#1C1917"
                    fontFamily="Georgia, serif"
                  >
                    ♯
                  </text>
                ))}
              {piece.sharpsOrFlats < 0 &&
                flatSteps.slice(0, Math.abs(piece.sharpsOrFlats)).map((st, idx) => (
                  <text
                    key={`kf-${idx}`}
                    x={leftMargin + clefWidth + idx * 10}
                    y={bottomLineY - st * halfGap + 5}
                    fontSize="16"
                    fontWeight="600"
                    fill="#1C1917"
                    fontFamily="Georgia, serif"
                  >
                    ♭
                  </text>
                ))}

              {/* Time Signature (first system only) */}
              {sys.isFirst && (
                <g
                  transform={`translate(${leftMargin + clefWidth + keySigWidth + 6}, 0)`}
                  fontFamily="Fraunces, Georgia, serif"
                  fontWeight="700"
                  fill="#1C1917"
                  textAnchor="middle"
                >
                  <text x={8} y={topStaffY + lineGap * 1.75} fontSize={compact ? 17 : 20}>
                    {piece.timeSignature[0]}
                  </text>
                  <text x={8} y={topStaffY + lineGap * 3.75} fontSize={compact ? 17 : 20}>
                    {piece.timeSignature[1]}
                  </text>
                </g>
              )}

              {/* First measure number of system */}
              <text
                x={sysHeaderWidth - 8}
                y={topStaffY - 12}
                fontSize="10"
                fill="#78716C"
                fontFamily="IBM Plex Mono, monospace"
              >
                {firstMeasureInSys}
              </text>

              {/* Internal Barlines & Measure numbers */}
              {sys.barlines.map((bar) => (
                <g key={`bar-${bar.measure}`}>
                  <line
                    x1={bar.x}
                    y1={topStaffY}
                    x2={bar.x}
                    y2={bottomLineY}
                    stroke="#44403C"
                    strokeOpacity={0.65}
                    strokeWidth={1.1}
                  />
                  <text
                    x={bar.x + 5}
                    y={topStaffY - 12}
                    fontSize="10"
                    fill="#78716C"
                    fontFamily="IBM Plex Mono, monospace"
                  >
                    {bar.measure}
                  </text>
                </g>
              ))}

              {/* Beamed Eighth Note Bars */}
              {sys.beams.map((beam, bIdx) => (
                <line
                  key={`beam-${bIdx}`}
                  x1={beam.xStart}
                  y1={beam.yStart}
                  x2={beam.xEnd}
                  y2={beam.yEnd}
                  stroke="#1C1917"
                  strokeWidth={3.6}
                  strokeLinecap="butt"
                />
              ))}
              {sys.beams.flatMap((beam, bIdx) =>
                beam.secondary.map((seg, sIdx) => {
                  const y = beam.yStart + (beam.stemUp ? 6 : -6) * (seg.rank - 1);
                  return (
                    <line
                      key={`beam2-${bIdx}-${sIdx}`}
                      x1={seg.x1}
                      y1={y}
                      x2={seg.x2}
                      y2={y}
                      stroke="#1C1917"
                      strokeWidth={3.6}
                      strokeLinecap="butt"
                    />
                  );
                }),
              )}

              {/* Slurs */}
              {sys.slurs.map((s, idx) => {
                const midX = (s.x1 + s.x2) / 2;
                const topY = Math.min(s.y1, s.y2) - 18;
                return (
                  <path
                    key={`slur-${idx}`}
                    d={`M ${s.x1} ${s.y1 - 10} Q ${midX} ${topY - 8} ${s.x2} ${s.y2 - 10}`}
                    fill="none"
                    stroke="#1C1917"
                    strokeWidth={1.4}
                    strokeLinecap="round"
                  />
                );
              })}

              {/* Notes & Rests */}
              {sys.positions.map((pos, i) => {
                const {note, globalIdx, x, y, lowY, step, lowStep, heads, stemUp, stemTipY, beamed} = pos;
                const fingers = voicesOf(note).flatMap((v) => (v.finger ? [v.finger] : []));
                /** Doigtés empilés : les autres signes au-dessus de la portée montent d'autant. */
                const raised = 11 * Math.max(0, fingers.length - 1);
                const isActive = globalIdx === activeNoteIndex;
                const isSelected = note.id === selectedNoteId;
                const metric = metricByNoteId.get(note.id);
                const isDotted =
                  Boolean(note.dotted) ||
                  note.durationBeats === 0.75 ||
                  note.durationBeats === 1.5 ||
                  note.durationBeats === 3;
                const isHollow = note.durationBeats >= 2;
                const hasStem = !note.isRest && note.durationBeats < 4;

                let noteColor = '#1C1917';
                if (metric) {
                  if (metric.status === 'juste') noteColor = '#15803D';
                  else if (metric.status === 'ajuster') noteColor = '#B45309';
                  else noteColor = '#B91C1C';
                } else if (isActive || isSelected) {
                  noteColor = '#9A3412';
                }

                const ledgerSteps: number[] = [];
                if (!note.isRest) {
                  for (let s = -2; s >= lowStep; s -= 2) ledgerSteps.push(s);
                  for (let s = 10; s <= step; s += 2) ledgerSteps.push(s);
                }

                // Zone tactile : toute la hauteur de la portée, jusqu'à mi-chemin des voisines.
                const gapBefore = i > 0 ? x - sys.positions[i - 1].x : Infinity;
                const gapAfter = i + 1 < sys.positions.length ? sys.positions[i + 1].x - x : Infinity;
                const touchLeft = Math.min(20, gapBefore / 2);
                const touchRight = Math.min(20, gapAfter / 2);
                const touchTop = Math.min(topStaffY - 18, y - 8);
                const touchBottom = Math.max(topStaffY + lineGap * 4 + 18, lowY + 8);

                const prevNote = globalIdx > 0 ? piece.notes[globalIdx - 1] : null;
                const showDynamic =
                  !note.isRest && (!prevNote || prevNote.dynamic !== note.dynamic);

                return (
                  <g
                    key={note.id}
                    onClick={() => onSelectNote?.(note, globalIdx)}
                    className={onSelectNote ? 'cursor-pointer' : undefined}
                  >
                    {onSelectNote && (
                      <rect
                        x={x - touchLeft}
                        y={touchTop}
                        width={touchLeft + touchRight}
                        height={touchBottom - touchTop}
                        fill="transparent"
                      />
                    )}
                    {/* Playhead / Selection halo */}
                    {(isActive || isSelected) && (
                      <rect
                        x={x - 13}
                        y={topStaffY - 18}
                        width={26}
                        height={lineGap * 4 + 36}
                        rx={6}
                        fill="#9A3412"
                        fillOpacity={isActive ? 0.14 : 0.1}
                      />
                    )}

                    {/* REST RENDERING */}
                    {note.isRest ? (
                      <g>
                        {note.durationBeats >= 2 ? (
                          <rect
                            x={x - 6}
                            y={
                              note.durationBeats >= 4
                                ? topStaffY + lineGap
                                : topStaffY + lineGap * 2 - 4
                            }
                            width={12}
                            height={4.5}
                            fill="#1C1917"
                          />
                        ) : note.durationBeats <= 0.5 ? (
                          <path
                            d={`M ${x - 2} ${topStaffY + lineGap * 1.4} C ${x + 3} ${topStaffY + lineGap * 1.4}, ${x + 3} ${topStaffY + lineGap * 2}, ${x - 2} ${topStaffY + lineGap * 2.1} L ${x - 4} ${topStaffY + lineGap * 3.1}`}
                            fill="none"
                            stroke="#1C1917"
                            strokeWidth={1.7}
                            strokeLinecap="round"
                          />
                        ) : (
                          <path
                            d={`M ${x - 2} ${topStaffY + lineGap * 0.9} L ${x + 3} ${topStaffY + lineGap * 1.7} L ${x - 3} ${topStaffY + lineGap * 2.4} L ${x + 3} ${topStaffY + lineGap * 3.1} C ${x - 1} ${topStaffY + lineGap * 3.2}, ${x - 3} ${topStaffY + lineGap * 3.6}, ${x + 1} ${topStaffY + lineGap * 3.9}`}
                            fill="none"
                            stroke="#1C1917"
                            strokeWidth={1.8}
                            strokeLinecap="round"
                            strokeLinejoin="round"
                          />
                        )}
                        {note.durationBeats <= 0.25 && (
                          <path
                            d={`M ${x - 3} ${topStaffY + lineGap * 2.1} C ${x + 2} ${topStaffY + lineGap * 2.1}, ${x + 2} ${topStaffY + lineGap * 2.7}, ${x - 3} ${topStaffY + lineGap * 2.8}`}
                            fill="none"
                            stroke="#1C1917"
                            strokeWidth={1.7}
                            strokeLinecap="round"
                          />
                        )}
                        {isDotted && (
                          <circle cx={x + 8} cy={topStaffY + lineGap * 1.5} r={1.9} fill="#1C1917" />
                        )}
                        <title>Silence ({note.durationBeats} tps) · Mesure {note.measure}</title>
                      </g>
                    ) : (
                      <>
                        {/* Ledger lines */}
                        {ledgerSteps.map((ls) => {
                          const ly = bottomLineY - ls * halfGap;
                          return (
                            <line
                              key={`led-${ls}`}
                              x1={x - 10}
                              y1={ly}
                              x2={x + 10}
                              y2={ly}
                              stroke="#44403C"
                              strokeWidth={1.1}
                            />
                          );
                        })}

                        {heads.map((head, k) => (
                          <g key={k}>
                            {/* Accidental */}
                            {head.accidental && (
                              <text
                                x={x + head.accidentalX}
                                y={head.y + 4.5}
                                fontSize="14"
                                fontWeight="700"
                                fill={noteColor}
                                fontFamily="Georgia, serif"
                              >
                                {ACCIDENTAL_GLYPH[head.accidental]}
                              </text>
                            )}

                            {/* Notehead */}
                            <ellipse
                              cx={x + head.dx}
                              cy={head.y}
                              rx={compact ? 5.2 : 6}
                              ry={compact ? 3.8 : 4.4}
                              transform={`rotate(-18 ${x + head.dx} ${head.y})`}
                              fill={isHollow ? '#FFFDF9' : noteColor}
                              stroke={noteColor}
                              strokeWidth={isHollow ? 1.8 : 1.2}
                            />

                            {/* Augmentation Dot (note pointée) */}
                            {isDotted && (
                              <circle
                                cx={x + 10 + Math.max(0, ...heads.map((h) => h.dx))}
                                cy={head.step % 2 === 0 ? head.y - 3 : head.y}
                                r={1.9}
                                fill={noteColor}
                              />
                            )}
                          </g>
                        ))}

                        {/* Stem */}
                        {hasStem && (
                          <line
                            x1={stemUp ? x + 5 : x - 5}
                            y1={stemUp ? lowY : y}
                            x2={stemUp ? x + 5 : x - 5}
                            y2={stemTipY}
                            stroke={noteColor}
                            strokeWidth={1.4}
                          />
                        )}

                        {/* Unbeamed Eighth-note Flag */}
                        {note.durationBeats < 1 && !beamed && (
                          <path
                            d={
                              stemUp
                                ? `M ${x + 5} ${stemTipY} C ${x + 12} ${stemTipY + 6}, ${x + 13} ${stemTipY + 14}, ${x + 8} ${stemTipY + 18}`
                                : `M ${x - 5} ${stemTipY} C ${x + 2} ${stemTipY - 6}, ${x + 3} ${stemTipY - 14}, ${x - 2} ${stemTipY - 18}`
                            }
                            fill="none"
                            stroke={noteColor}
                            strokeWidth={1.6}
                            strokeLinecap="round"
                          />
                        )}
                        {note.durationBeats <= 0.25 && !beamed && (
                          <path
                            d={
                              stemUp
                                ? `M ${x + 5} ${stemTipY + 6} C ${x + 12} ${stemTipY + 12}, ${x + 13} ${stemTipY + 20}, ${x + 8} ${stemTipY + 24}`
                                : `M ${x - 5} ${stemTipY - 6} C ${x + 2} ${stemTipY - 12}, ${x + 3} ${stemTipY - 20}, ${x - 2} ${stemTipY - 24}`
                            }
                            fill="none"
                            stroke={noteColor}
                            strokeWidth={1.6}
                            strokeLinecap="round"
                          />
                        )}

                        {/* Bowing marks (Tiré ⊓ / Poussé ∨) */}
                        {note.bowing === 'down' && (
                          <path
                            transform={`translate(0 ${-raised})`}
                            d={`M ${x - 4.5} ${topStaffY - 30} L ${x - 4.5} ${topStaffY - 38} L ${x + 4.5} ${topStaffY - 38} L ${x + 4.5} ${topStaffY - 30}`}
                            fill="none"
                            stroke="#1C1917"
                            strokeWidth={1.5}
                          />
                        )}
                        {note.bowing === 'up' && (
                          <path
                            transform={`translate(0 ${-raised})`}
                            d={`M ${x - 4.5} ${topStaffY - 38} L ${x} ${topStaffY - 29} L ${x + 4.5} ${topStaffY - 38}`}
                            fill="none"
                            stroke="#1C1917"
                            strokeWidth={1.5}
                          />
                        )}

                        {/* Articulation marks */}
                        {note.articulation === 'staccato' && (
                          <circle
                            cx={x}
                            cy={stemUp ? lowY + 10 : y - 10}
                            r={1.8}
                            fill={noteColor}
                          />
                        )}
                        {note.articulation === 'spiccato' && (
                          <polygon
                            points={
                              stemUp
                                ? `${x},${lowY + 14} ${x - 2.6},${lowY + 8} ${x + 2.6},${lowY + 8}`
                                : `${x},${y - 14} ${x - 2.6},${y - 8} ${x + 2.6},${y - 8}`
                            }
                            fill={noteColor}
                          />
                        )}
                        {note.articulation === 'martele' && (
                          <text
                            x={x}
                            y={stemUp ? lowY + 16 : y - 9}
                            textAnchor="middle"
                            fontSize="12"
                            fontWeight="700"
                            fill={noteColor}
                          >
                            &gt;
                          </text>
                        )}

                        {/* Vibrato wave */}
                        {note.vibratoTarget && (
                          <text
                            x={x}
                            y={topStaffY - 12}
                            textAnchor="middle"
                            fontSize="11"
                            fill="#9A3412"
                            fontFamily="Georgia, serif"
                          >
                            ∿
                          </text>
                        )}

                        {/* Fingering & Position Shift Cue */}
                        {fingers.map((finger, i) => (
                          <text
                            key={`${i}-${finger}`}
                            x={x}
                            y={topStaffY - 22 - 11 * (fingers.length - 1 - i)}
                            textAnchor="middle"
                            fontSize="10"
                            fontWeight="600"
                            fill="#57534E"
                            fontFamily="IBM Plex Mono, monospace"
                          >
                            {finger}
                          </text>
                        ))}
                        {note.shiftCue && note.position && (
                          <text
                            x={x}
                            y={topStaffY - 34 - raised}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight="600"
                            fill="#9A3412"
                            fontFamily="Plus Jakarta Sans, sans-serif"
                          >
                            ↗ {note.position}
                          </text>
                        )}

                        {/* Dynamic marking below staff */}
                        {showDynamic && (
                          <text
                            x={x}
                            y={bottomLineY + 28}
                            textAnchor="middle"
                            fontSize="12"
                            fontStyle="italic"
                            fontWeight="700"
                            fill="#44403C"
                            fontFamily="Fraunces, Georgia, serif"
                          >
                            {note.dynamic === 'cresc'
                              ? 'cresc.'
                              : note.dynamic === 'decresc'
                                ? 'dim.'
                                : note.dynamic}
                          </text>
                        )}

                        {/* Cents error annotation when evaluated */}
                        {metric && metric.status !== 'juste' && (
                          <text
                            x={x}
                            y={bottomLineY + 43}
                            textAnchor="middle"
                            fontSize="9.5"
                            fontWeight="600"
                            fill={metric.status === 'faux' ? '#B91C1C' : '#B45309'}
                            fontFamily="IBM Plex Mono, monospace"
                          >
                            {metric.issue === 'non_entendue'
                              ? '?'
                              : metric.issue === 'mauvaise_note'
                                ? (metric.playedNoteLabel ?? '≠').replace(/ \d+$/, '')
                                : `${metric.measuredCentsError > 0 ? '+' : ''}${Math.round(metric.measuredCentsError)}c`}
                          </text>
                        )}

                        <title>
                          {voicesOf(note)
                            .map((v) => midiToFrenchLabel(v.midi, writtenWithFlat(v, piece.sharpsOrFlats)))
                            .reverse()
                            .join(' + ')}{' '}
                          · Mesure {note.measure} · {note.dynamic} · {note.articulation}
                        </title>
                      </>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        );
      })}
    </div>
  );
};

/** Mémorisée : le studio se redessine ~15 fois par seconde pendant une prise, la partition non. */
export const EngravedScore = React.memo(EngravedScoreImpl);
