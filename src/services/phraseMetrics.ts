/**
 * Mesures d'une phrase jouée, note par note, à partir des trames du micro attribuées à
 * chaque note de la partition. Module pur (sans React) pour pouvoir être testé.
 *
 * Trois cas sont distingués, car ils n'appellent pas le même conseil :
 * - note non entendue (aucune trame avec une hauteur) : rien à dire sur la justesse ;
 * - mauvaise note (plus de MAUVAISE_NOTE_CENTS d'écart) : altération oubliée, mauvais doigt ;
 * - note juste, à ajuster ou fausse : écart de justesse en cents.
 */
import type {
  IntonationMode,
  NotePerformanceMetric,
  PhraseTelemetry,
  PracticePlayMode,
  ScoreNote,
  ScorePiece,
  AppSettings,
} from '../types';
import {computeTargetCentsError, midiToFrenchLabel, type LiveAudioFrame} from './audioEngine';
import {isJudged} from './chords';
import {writtenWithFlat} from './notation';

/** Au-delà de cet écart, c'est une autre note qui a été jouée, pas une note fausse. */
export const MAUVAISE_NOTE_CENTS = 65;

/** Seuils de nuance, en dB par rapport au mf calibré. */
export const PIANO_MAX_DB = -4;
export const FORTE_MIN_DB = 4;

export interface NoteMetricsContext {
  toleranceCents: number;
  referenceA4Hz: number;
  intonationMode: IntonationMode;
  sharpsOrFlats: number;
  /** Tonalité mineure : change la tonique de l'intonation expressive. */
  minor?: boolean;
  calibratedMfDb: number;
}

function median(sorted: number[]): number {
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Dérive lente de la hauteur sur la tenue de la note, sans le vibrato ni l'attaque :
 * un beau vibrato régulier ne doit pas compter comme une note instable.
 */
export function pitchDriftCents(centsInOrder: number[]): number {
  if (centsInOrder.length < 3) return 0;
  // On écarte l'attaque (premier quart), où la hauteur se pose.
  const body = centsInOrder.slice(Math.floor(centsInOrder.length / 4));
  // Moyenne glissante sur ~160 ms (environ une période de vibrato à 6 Hz, trames à ~60 Hz).
  const w = Math.min(9, body.length);
  const smooth: number[] = [];
  for (let i = 0; i + w <= body.length; i++) {
    let sum = 0;
    for (let j = i; j < i + w; j++) sum += body[j];
    smooth.push(sum / w);
  }
  const mean = smooth.reduce((a, b) => a + b, 0) / smooth.length;
  return Math.sqrt(smooth.reduce((a, b) => a + (b - mean) ** 2, 0) / smooth.length);
}

/**
 * Correction d'octave guidée par la partition (audit A16) : le détecteur saute parfois à
 * l'octave sur deux ou trois trames de suite, que le filtre du micro (médiane de 3) laisse
 * passer. Quand la plupart des trames sont bien dans l'octave attendue, celles qui tombent
 * pile une octave au-dessus ou au-dessous sont ramenées. Une note vraiment jouée à l'octave
 * (majorité des trames) n'est pas touchée.
 */
export function foldOctaveGlitches(pitched: LiveAudioFrame[], expectedMidi: number): LiveAudioFrame[] {
  if (pitched.length === 0) return pitched;
  const midiOf = (f: LiveAudioFrame) => f.midi! + f.cents / 100;
  const inOctave = pitched.filter((f) => Math.abs(midiOf(f) - expectedMidi) <= 1).length;
  if (inOctave * 2 < pitched.length) return pitched;
  return pitched.map((f) => {
    const m = midiOf(f);
    for (const shift of [12, -12]) {
      if (Math.abs(m - shift - expectedMidi) <= 0.6) {
        return {...f, frequency: f.frequency! / 2 ** (shift / 12), midi: f.midi! - shift};
      }
    }
    return f;
  });
}

export function computeNoteMetric(
  note: ScoreNote,
  frames: LiveAudioFrame[],
  ctx: NoteMetricsContext,
): NotePerformanceMetric {
  const tol = ctx.toleranceCents;
  const pitched = foldOctaveGlitches(
    frames.filter((f) => f.frequency !== null && f.midi !== null),
    note.midi,
  );

  const base: NotePerformanceMetric = {
    noteId: note.id,
    measure: note.measure,
    expectedMidi: note.midi,
    expectedNoteLabel: midiToFrenchLabel(note.midi, writtenWithFlat(note, ctx.sharpsOrFlats)),
    measuredCentsError: 0,
    pitchStabilityCents: 0,
    vibratoRateHz: 0,
    vibratoWidthCents: 0,
    expectedDynamic: note.dynamic,
    measuredRelativeDb: 0,
    expectedArticulation: note.articulation,
    attackSlopeScore: 0.5,
    interNoteSilenceRatio: 0.15,
    spectralFluxScore: 0.2,
    spectralCentroidHz: 0,
    detectedSamples: pitched.length,
    status: 'faux',
    ...(note.finger === '0' ? {openString: true} : {}),
  };

  if (pitched.length === 0) {
    return {...base, issue: 'non_entendue'};
  }

  const centsInOrder = pitched.map((f) =>
    computeTargetCentsError({
      measuredFreq: f.frequency as number,
      expectedMidi: note.midi,
      referenceA4Hz: ctx.referenceA4Hz,
      intonationMode: ctx.intonationMode,
      sharpsOrFlats: ctx.sharpsOrFlats,
      minor: ctx.minor,
    }),
  );
  const rawMedian = median([...centsInOrder].sort((a, b) => a - b));
  const clampedSorted = centsInOrder.map((c) => Math.max(-120, Math.min(120, c))).sort((a, b) => a - b);
  const measuredCentsError = Number(median(clampedSorted).toFixed(1));

  const vibRates = pitched.map((f) => f.vibratoRateHz).filter((v) => v > 0);
  const vibWidths = pitched.map((f) => f.vibratoWidthCents).filter((v) => v > 0);

  const relDbs = frames.map((f) => f.relativeDb).sort((a, b) => a - b);
  const measuredRelativeDb = Number(relDbs[Math.floor(relDbs.length * 0.7)].toFixed(1));

  // Attaque : montée du niveau et transitoire spectral en début de note.
  const headCount = Math.max(2, Math.floor(frames.length * 0.28));
  const headFrames = frames.slice(0, headCount);
  const headDbs = headFrames.map((f) => f.rmsDb);
  const rise = Math.max(...headDbs) - headDbs[0];
  const maxHeadFlux = Math.max(0, ...headFrames.map((f) => f.spectralFlux));
  const spectralFluxScore = Number(Math.min(1, maxHeadFlux * 2.2).toFixed(2));
  const rmsSlope = Math.max(0, Math.min(1, rise / 24));
  const attackSlopeScore = Number(Math.min(1, rmsSlope * 0.6 + spectralFluxScore * 0.4).toFixed(2));

  const centroids = pitched.map((f) => f.spectralCentroidHz).filter((c) => c > 0);

  // Fin de note : part de trames nettement plus faibles que le cœur de la note (séparation).
  // Relatif au niveau de la note elle-même, pour qu'un legato pianissimo reste un legato.
  const noteLevelDb = [...frames.map((f) => f.rmsDb)].sort((a, b) => a - b)[Math.floor(frames.length * 0.7)];
  const tailFrames = frames.slice(Math.floor(frames.length * 0.72));
  const quietThreshold = Math.min(ctx.calibratedMfDb - 14, noteLevelDb - 12);
  const quietTail = tailFrames.filter((f) => f.rmsDb < quietThreshold).length;
  const interNoteSilenceRatio = tailFrames.length > 0 ? Number((quietTail / tailFrames.length).toFixed(2)) : 0;

  const metric: NotePerformanceMetric = {
    ...base,
    measuredCentsError,
    pitchStabilityCents: Number(pitchDriftCents(centsInOrder.map((c) => Math.max(-120, Math.min(120, c)))).toFixed(1)),
    vibratoRateHz: vibRates.length ? Number((vibRates.reduce((a, b) => a + b, 0) / vibRates.length).toFixed(1)) : 0,
    vibratoWidthCents: vibWidths.length ? Math.round(vibWidths.reduce((a, b) => a + b, 0) / vibWidths.length) : 0,
    measuredRelativeDb,
    attackSlopeScore,
    interNoteSilenceRatio,
    spectralFluxScore,
    spectralCentroidHz: centroids.length ? Math.round(centroids.reduce((a, b) => a + b, 0) / centroids.length) : 0,
  };

  if (Math.abs(rawMedian) > MAUVAISE_NOTE_CENTS) {
    const playedMidi = Math.round(note.midi + rawMedian / 100);
    return {
      ...metric,
      status: 'faux',
      issue: 'mauvaise_note',
      playedNoteLabel: midiToFrenchLabel(
        playedMidi,
        writtenWithFlat({midi: playedMidi}, ctx.sharpsOrFlats),
      ),
    };
  }

  const absErr = Math.abs(measuredCentsError);
  return {...metric, status: absErr <= tol ? 'juste' : absErr <= tol * 1.7 ? 'ajuster' : 'faux'};
}

export function computeNoteMetrics(
  notes: ScoreNote[],
  samplesMap: Map<string, LiveAudioFrame[]>,
  ctx: NoteMetricsContext,
): NotePerformanceMetric[] {
  // Les doubles cordes ne sont pas notées : le micro n'entend qu'une hauteur à la fois.
  return notes
    .filter(isJudged)
    .map((note) => computeNoteMetric(note, samplesMap.get(note.id) ?? [], ctx));
}

/** Montée (ou descente) minimale, en dB, pour qu'un crescendo (decrescendo) s'entende. */
export const HAIRPIN_MIN_DB = 3;

/**
 * Crescendos et decrescendos : jugés sur leur pente, du niveau de la note qui précède le
 * soufflet jusqu'à sa fin (moyenne des deux premières et des deux dernières notes). Un
 * crescendo resté plat ne compte pas, même s'il reste dans la bande mf.
 */
export function hairpinResults(heard: NotePerformanceMetric[]): Map<string, boolean> {
  const out = new Map<string, boolean>();
  let i = 0;
  while (i < heard.length) {
    const kind = heard[i].expectedDynamic;
    if (kind !== 'cresc' && kind !== 'decresc') {
      i++;
      continue;
    }
    let j = i;
    while (j < heard.length && heard[j].expectedDynamic === kind) j++;
    const run = heard.slice(i, j);
    const points = (i > 0 ? [heard[i - 1], ...run] : run).map((n) => n.measuredRelativeDb);
    if (points.length >= 2) {
      const edge = points.length >= 4 ? 2 : 1;
      const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
      const delta = avg(points.slice(-edge)) - avg(points.slice(0, edge));
      const ok = kind === 'cresc' ? delta >= HAIRPIN_MIN_DB : delta <= -HAIRPIN_MIN_DB;
      run.forEach((n) => out.set(n.noteId, ok));
    }
    i = j;
  }
  return out;
}

function dynamicMatches(n: NotePerformanceMetric, hairpins: Map<string, boolean>): boolean {
  if (n.expectedDynamic === 'p') return n.measuredRelativeDb <= PIANO_MAX_DB;
  if (n.expectedDynamic === 'f') return n.measuredRelativeDb >= FORTE_MIN_DB;
  const hairpin = hairpins.get(n.noteId);
  if (hairpin !== undefined) return hairpin;
  return n.measuredRelativeDb >= -6 && n.measuredRelativeDb <= 6;
}

function articulationMatches(n: NotePerformanceMetric): boolean {
  if (n.expectedArticulation === 'legato') return n.interNoteSilenceRatio <= 0.25;
  if (n.expectedArticulation === 'staccato') {
    return n.interNoteSilenceRatio >= 0.32 || (n.spectralFluxScore ?? 0) >= 0.35;
  }
  if (n.expectedArticulation === 'spiccato') {
    return n.interNoteSilenceRatio >= 0.35 && n.attackSlopeScore >= 0.4;
  }
  if (n.expectedArticulation === 'martele') {
    return n.attackSlopeScore >= 0.5 || (n.spectralFluxScore ?? 0) >= 0.45;
  }
  return true;
}

function ratio(count: number, total: number): number {
  return Number((count / Math.max(1, total)).toFixed(2));
}

export interface TelemetryContext {
  piece: Pick<ScorePiece, 'id' | 'title' | 'pillar' | 'level' | 'targetBpm' | 'notes'>;
  settings: Pick<AppSettings, 'profile' | 'referenceA4Hz'>;
  toleranceCents: number;
  intonationMode: IntonationMode;
  playMode: PracticePlayMode;
  playedBpm: number;
  loopMeasure: number | null;
  loopEndMeasure?: number | null;
}

/** Résumé de la phrase : moyennes de justesse, nuances, articulation, mesure la plus fragile. */
export function buildPhraseTelemetry(noteMetrics: NotePerformanceMetric[], ctx: TelemetryContext): PhraseTelemetry {
  // Les notes non entendues ou remplacées par une autre n'ont pas d'écart de justesse.
  const pitchedOk = noteMetrics.filter((n) => !n.issue);
  const heard = noteMetrics.filter((n) => n.issue !== 'non_entendue');
  const absErrors = pitchedOk.map((n) => Math.abs(n.measuredCentsError));
  const meanAbsCents = Number((absErrors.reduce((a, b) => a + b, 0) / Math.max(1, absErrors.length)).toFixed(1));
  const maxAbsCents = Number(Math.max(0, ...absErrors).toFixed(1));
  const inTuneRatio = ratio(noteMetrics.filter((n) => n.status === 'juste').length, noteMetrics.length);

  const dbs = heard.map((n) => n.measuredRelativeDb);
  const dynamicContrastDb = dbs.length > 0 ? Number((Math.max(...dbs) - Math.min(...dbs)).toFixed(1)) : 0;
  const hairpins = hairpinResults(heard);
  const dynamicMatchRatio = ratio(heard.filter((n) => dynamicMatches(n, hairpins)).length, heard.length);
  const articulationMatchRatio = ratio(heard.filter(articulationMatches).length, heard.length);
  const vibratoPresentRatio = ratio(heard.filter((n) => n.vibratoRateHz >= 3).length, noteMetrics.length);

  // Mesure la plus fragile : une note manquée ou fausse pèse comme une erreur nette.
  const issueWeight = ctx.toleranceCents * 3;
  const byMeasure = new Map<number, number[]>();
  noteMetrics.forEach((n) => {
    const arr = byMeasure.get(n.measure) ?? [];
    arr.push(n.issue ? issueWeight : Math.abs(n.measuredCentsError));
    byMeasure.set(n.measure, arr);
  });
  let weakestMeasure = noteMetrics[0]?.measure ?? 1;
  let weakestAvg = -1;
  byMeasure.forEach((errs, m) => {
    const avg = errs.reduce((a, b) => a + b, 0) / errs.length;
    if (avg > weakestAvg) {
      weakestAvg = avg;
      weakestMeasure = m;
    }
  });

  const written = ctx.piece.notes.filter(isJudged);
  return {
    pieceId: ctx.piece.id,
    pieceTitle: ctx.piece.title,
    pillar: ctx.piece.pillar,
    level: ctx.piece.level,
    profile: ctx.settings.profile,
    referenceA4Hz: ctx.settings.referenceA4Hz,
    intonationMode: ctx.intonationMode,
    playMode: ctx.playMode,
    targetBpm: ctx.piece.targetBpm,
    playedBpm: ctx.playedBpm,
    isLoopAttempt: ctx.loopMeasure !== null,
    loopMeasure: ctx.loopMeasure ?? undefined,
    loopEndMeasure:
      ctx.loopMeasure !== null && ctx.loopEndMeasure != null && ctx.loopEndMeasure !== ctx.loopMeasure
        ? ctx.loopEndMeasure
        : undefined,
    noteMetrics,
    aggregate: {
      meanAbsCents,
      maxAbsCents,
      inTuneRatio,
      dynamicContrastDb,
      dynamicMatchRatio,
      articulationMatchRatio,
      vibratoPresentRatio,
      weakestMeasure,
      weakestMeasureAvgCents: Number(Math.max(0, weakestAvg).toFixed(1)),
      missedNotes: noteMetrics.filter((n) => n.issue === 'non_entendue').length,
      wrongNotes: noteMetrics.filter((n) => n.issue === 'mauvaise_note').length,
      dynamicsWritten: written.some((n) => n.dynamic !== 'mf'),
      articulationWritten: written.some((n) => n.articulation !== 'detache'),
    },
  };
}

/**
 * Tempo réellement joué (battements par minute), d'après le début de chaque note entendue :
 * pente de la droite « instant de début ↔ position en temps » (moindres carrés), ce qui
 * tolère quelques départs imprécis. Null s'il y a trop peu de notes pour conclure.
 * Sert en mode souple, où c'est l'élève qui mène le tempo.
 */
export function measuredBpm(notes: ScoreNote[], samplesMap: Map<string, LiveAudioFrame[]>): number | null {
  const points: Array<{beat: number; ms: number}> = [];
  let beat = 0;
  for (const n of notes) {
    const frames = samplesMap.get(n.id) ?? [];
    const first = frames.find((f) => f.frequency !== null);
    if (isJudged(n) && first) points.push({beat, ms: first.timestampMs});
    beat += n.durationBeats;
  }
  if (points.length < 4) return null;
  const span = points[points.length - 1].beat - points[0].beat;
  if (span < 3) return null;
  const mb = points.reduce((s, p) => s + p.beat, 0) / points.length;
  const mt = points.reduce((s, p) => s + p.ms, 0) / points.length;
  let num = 0;
  let den = 0;
  points.forEach((p) => {
    num += (p.beat - mb) * (p.ms - mt);
    den += (p.beat - mb) ** 2;
  });
  const msPerBeat = num / den;
  if (!(msPerBeat > 0)) return null;
  return Math.round(60_000 / msPerBeat);
}
