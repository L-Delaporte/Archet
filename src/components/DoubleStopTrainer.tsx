import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Check, Mic, Square, Volume2} from 'lucide-react';
import type {DoubleStopTarget, ScoreNote, ScorePiece} from '../types';
import {midiToFrenchLabel, violinSynth, ViolinAudioMonitor} from '../services/audioEngine';
import {setAppBusy} from '../services/appUpdate';
import {
  DOUBLE_STOP_WINDOW,
  DoubleStopListener,
  analyzeDoubleStop,
  describeDoubleStop,
  intervalName,
  referenceFrequencies,
  type DoubleStopResult,
} from '../services/doubleStops';
import {describeMicError} from '../services/micErrors';
import {withVoices} from '../services/chords';
import {EngravedScore} from './EngravedScore';

const TONE_SEC = 2;
/** Analyses par seconde (une fenêtre de 8192 échantillons dure ~170 ms ; elles se recouvrent). */
const ANALYSIS_MS = 100;
/** Le micro ignore le son de référence, pour ne pas s'entendre lui-même. */
const QUIET_AFTER_TONE_MS = TONE_SEC * 1000 + 300;
/** Après un résultat, on laisse le temps de le lire avant d'écouter la tentative suivante. */
const PAUSE_AFTER_RESULT_MS = 1500;

const noteName = (midi: number, flat?: boolean) => midiToFrenchLabel(midi, flat).split(' ')[0];

/** Les doubles cordes à travailler, écrites avec leurs doigtés : une ronde par mesure. */
function writtenPairs(pairs: DoubleStopTarget[]): ScorePiece {
  const notes = pairs.map((p, i): ScoreNote => {
    const [low, high] = p.adjust === 'low' ? [p.finger, p.otherFinger] : [p.otherFinger, p.finger];
    const base: ScoreNote = {
      id: `double-${i}`,
      measure: i + 1,
      beatInMeasure: 1,
      midi: p.high,
      durationBeats: 4,
      dynamic: 'mf',
      articulation: 'legato',
    };
    return withVoices(base, [
      {midi: p.high, finger: high ?? '0'},
      {midi: p.low, finger: low ?? '0'},
    ]);
  });
  return {
    id: 'doubles-cordes',
    title: 'Doubles cordes',
    composer: '',
    pillar: 'justesse',
    level: 'debutant',
    keySignature: 'Do majeur',
    sharpsOrFlats: 0,
    timeSignature: [4, 4],
    targetBpm: 60,
    pedagogicalGoal: '',
    source: 'technique',
    notes,
  };
}

/**
 * « Écouter mes doubles cordes » : L'Archet connaît les deux notes attendues, écoute la
 * double corde tenue et dit si l'intervalle est pur, et quel doigt bouger sinon. C'est une
 * aide à l'oreille : l'exercice se valide toujours en cochant les points soi-même.
 */
export const DoubleStopTrainer: React.FC<{
  pairs: DoubleStopTarget[];
  referenceA4Hz: number;
  calibratedMfDb: number;
}> = ({pairs, referenceA4Hz, calibratedMfDb}) => {
  const [index, setIndex] = useState(0);
  const [running, setRunning] = useState(false);
  const [feedback, setFeedback] = useState<{ok: boolean; text: string} | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [succeeded, setSucceeded] = useState<Set<number>>(new Set());

  const monitorRef = useRef<ViolinAudioMonitor | null>(null);
  const listenerRef = useRef<DoubleStopListener | null>(null);
  const intervalRef = useRef<number | null>(null);
  const mutedUntil = useRef(0);
  /** Fin du son de référence : lui seul empêche encore d'écouter après un changement de paire. */
  const toneUntil = useRef(0);
  const indexRef = useRef(index);
  indexRef.current = index;

  const pair = pairs[index];
  const written = useMemo(() => writtenPairs(pairs), [pairs]);

  const stop = () => {
    if (intervalRef.current !== null) window.clearInterval(intervalRef.current);
    intervalRef.current = null;
    monitorRef.current?.stop();
    monitorRef.current = null;
    listenerRef.current = null;
    setRunning(false);
  };

  useEffect(() => {
    setAppBusy('doubles-cordes', running);
    return () => setAppBusy('doubles-cordes', false);
  }, [running]);
  useEffect(() => () => stop(), []);

  // Changer de double corde : on repart d'une écoute neuve.
  useEffect(() => {
    setFeedback(null);
    mutedUntil.current = toneUntil.current;
    listenerRef.current = monitorRef.current ? new DoubleStopListener(pairs[index], referenceA4Hz) : null;
  }, [index, pairs, referenceA4Hz]);

  const onResult = (r: DoubleStopResult) => {
    const target = pairs[indexRef.current];
    const fb = describeDoubleStop(r, target, noteName);
    setFeedback(fb);
    if (fb.ok) setSucceeded((prev) => new Set(prev).add(indexRef.current));
    mutedUntil.current = performance.now() + PAUSE_AFTER_RESULT_MS;
    listenerRef.current = new DoubleStopListener(target, referenceA4Hz);
  };
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  const start = async () => {
    setError(null);
    setFeedback(null);
    const monitor = new ViolinAudioMonitor({
      referenceA4Hz,
      calibratedMfDb,
      longWindowSize: DOUBLE_STOP_WINDOW,
      onFrame: () => {},
      onInterrupted: () => {
        stop();
        setError('Le micro s’est coupé. Touchez « Écouter » pour reprendre.');
      },
    });
    try {
      await monitor.start();
    } catch (err) {
      setError(describeMicError(err));
      return;
    }
    monitorRef.current = monitor;
    listenerRef.current = new DoubleStopListener(pairs[indexRef.current], referenceA4Hz);
    setRunning(true);
    intervalRef.current = window.setInterval(() => {
      const l = listenerRef.current;
      const win = monitorRef.current?.readLongWindow();
      if (!l || !win || performance.now() < mutedUntil.current) return;
      const r = l.feed(analyzeDoubleStop(win.samples, win.sampleRate, pairs[indexRef.current], referenceA4Hz));
      if (r) onResultRef.current(r);
    }, ANALYSIS_MS);
  };

  const playReference = (which: 'low' | 'high' | 'both') => {
    const [a, b] = referenceFrequencies(pair, referenceA4Hz);
    toneUntil.current = performance.now() + QUIET_AFTER_TONE_MS;
    mutedUntil.current = toneUntil.current;
    listenerRef.current = monitorRef.current ? new DoubleStopListener(pair, referenceA4Hz) : null;
    const gain = which === 'both' ? Math.SQRT1_2 : 1;
    const freqs = which === 'both' ? [a, b] : [which === 'low' ? a : b];
    for (const freq of freqs) {
      violinSynth.playTone({freq, durationSec: TONE_SEC, articulation: 'legato', dynamic: 'mf', gain});
    }
  };

  const label = (p: DoubleStopTarget) => `${noteName(p.low)} + ${noteName(p.high)}`;

  return (
    <div className="space-y-3 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-3 text-sm text-[#1C1917]">
      <div className="text-xs font-semibold">Écouter mes doubles cordes</div>
      <EngravedScore
        piece={written}
        compact
        measuresPerSystem={8}
        selectedNoteId={`double-${index}`}
        onSelectNote={(_, i) => setIndex(i)}
      />
      <div className="flex flex-wrap gap-2" role="group" aria-label="Double corde à jouer">
        {pairs.map((p, i) => (
          <button
            key={`${p.low}-${p.high}`}
            type="button"
            aria-pressed={i === index}
            onClick={() => setIndex(i)}
            className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-semibold ${
              i === index ? 'border-[#9A3412] bg-[#9A3412]/8 text-[#9A3412]' : 'border-[#E4DBCD] bg-white'
            }`}
          >
            {succeeded.has(i) && <Check className="h-3.5 w-3.5 text-[#15803D]" aria-label="juste" />}
            {label(p)}
          </button>
        ))}
      </div>
      <p className="text-xs leading-relaxed text-[#57534E]">
        {intervalName(pair.high - pair.low).replace(/^./, (c) => c.toUpperCase())} {label(pair)}
        {pair.finger
          ? `, réglez le ${noteName(pair.adjust === 'high' ? pair.high : pair.low)} (doigt ${pair.finger}) sur le ${noteName(pair.adjust === 'high' ? pair.low : pair.high)}.`
          : ', deux cordes à vide.'}{' '}
        Tenez-la une seconde, sans vibrato : L’Archet dit si l’intervalle est pur.
      </p>
      <p aria-live="polite" className={`min-h-[24px] text-sm font-semibold ${feedback ? (feedback.ok ? 'text-[#15803D]' : 'text-[#B45309]') : 'text-[#57534E]'}`}>
        {feedback?.text ?? (running ? 'J’écoute…' : '')}
      </p>
      {error && (
        <p role="alert" className="text-sm text-[#B91C1C]">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        {(
          [
            ['low', noteName(pair.low)],
            ['high', noteName(pair.high)],
            ['both', 'Les deux'],
          ] as const
        ).map(([which, text]) => (
          <button
            key={which}
            type="button"
            onClick={() => playReference(which)}
            aria-label={which === 'both' ? 'Entendre la double corde juste' : `Entendre le ${text} seul`}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-semibold hover:bg-[#F2ECE1]"
          >
            <Volume2 className="h-4 w-4 text-[#9A3412]" />
            {text}
          </button>
        ))}
        {running ? (
          <button
            type="button"
            onClick={stop}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-semibold hover:bg-[#F2ECE1]"
          >
            <Square className="h-4 w-4" />
            Arrêter l’écoute
          </button>
        ) : (
          <button
            type="button"
            onClick={() => void start()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#292524]"
          >
            <Mic className="h-4 w-4" />
            Écouter
          </button>
        )}
      </div>
      <p className="text-[11px] leading-relaxed text-[#57534E]">
        Le frottement de l’archet peut tromper le micro : fiez-vous aussi à votre oreille.
      </p>
    </div>
  );
};
