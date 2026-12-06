import React, {useEffect, useMemo, useRef, useState} from 'react';
import {Mic, RotateCcw, Square} from 'lucide-react';
import {midiToFrenchLabel, midiToFreq, violinSynth, ViolinAudioMonitor} from '../services/audioEngine';
import {setAppBusy} from '../services/appUpdate';
import {describeMicError} from '../services/micErrors';
import {
  NOTES_PER_ROUND,
  NoteMatcher,
  pickNextNote,
  READING_LEVELS,
  summarizeRound,
  type ReadingResult,
} from '../services/noteReading';
import type {ScorePiece} from '../types';
import {EngravedScore} from './EngravedScore';

/**
 * Lire les notes au micro : une note s'affiche, l'élève la joue au violon, le micro la reconnaît.
 * Aucun doigté n'est montré : c'est la lecture qu'on entraîne.
 */
export const NoteReadingGame: React.FC<{referenceA4Hz: number; calibratedMfDb: number}> = ({
  referenceA4Hz,
  calibratedMfDb,
}) => {
  const [levelId, setLevelId] = useState(READING_LEVELS[0].id);
  const level = READING_LEVELS.find((l) => l.id === levelId) ?? READING_LEVELS[0];
  const [running, setRunning] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  const [round, setRound] = useState(0);
  const [results, setResults] = useState<ReadingResult[]>([]);
  const [skipped, setSkipped] = useState<number[]>([]);
  const [hint, setHint] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  const monitorRef = useRef<ViolinAudioMonitor | null>(null);
  const matcherRef = useRef<NoteMatcher | null>(null);
  const targetRef = useRef<number | null>(null);
  const previousRef = useRef<number | null>(null);
  const shownAtRef = useRef(0);
  const doneCountRef = useRef(0);
  const preferFlats = level.sharpsOrFlats < 0;

  const stopMic = () => {
    monitorRef.current?.stop();
    monitorRef.current = null;
    matcherRef.current = null;
    setRunning(false);
  };

  useEffect(() => {
    setAppBusy('lecture', running);
    return () => setAppBusy('lecture', false);
  }, [running]);
  useEffect(() => () => monitorRef.current?.stop(), []);

  const showNote = (midi: number) => {
    previousRef.current = targetRef.current;
    targetRef.current = midi;
    matcherRef.current = new NoteMatcher(midi);
    shownAtRef.current = performance.now();
    setTarget(midi);
    setHint(null);
  };

  const advance = (wasSkipped: boolean) => {
    const midi = targetRef.current;
    if (midi === null) return;
    // Temps mesuré maintenant : la fonction passée à setResults ne s'exécute qu'au rendu suivant.
    const ms = performance.now() - shownAtRef.current;
    if (wasSkipped) setSkipped((s) => [...s, midi]);
    else setResults((r) => [...r, {midi, ms}]);
    doneCountRef.current += 1;
    setRound(doneCountRef.current);
    if (doneCountRef.current >= NOTES_PER_ROUND) {
      targetRef.current = null;
      setTarget(null);
      stopMic();
      setFinished(true);
      return;
    }
    showNote(pickNextNote(level.pool, midi));
  };
  // La trame du micro appelle toujours la version à jour.
  const advanceRef = useRef(advance);
  advanceRef.current = advance;

  const start = async () => {
    setError(null);
    setFinished(false);
    setResults([]);
    setSkipped([]);
    setRound(0);
    doneCountRef.current = 0;
    targetRef.current = null;
    const monitor = new ViolinAudioMonitor({
      referenceA4Hz,
      calibratedMfDb,
      onFrame: (frame) => {
        const matcher = matcherRef.current;
        if (!matcher) return;
        const event = matcher.feed(frame.midi, frame.clarity);
        if (event?.kind === 'reussi') advanceRef.current(false);
        else if (event?.kind === 'autre_note' && event.midi !== previousRef.current) {
          setHint(`Vous jouez ${midiToFrenchLabel(event.midi, preferFlats)}.`);
        }
      },
    });
    try {
      await monitor.start();
    } catch (err) {
      setError(describeMicError(err));
      return;
    }
    monitorRef.current = monitor;
    setRunning(true);
    showNote(pickNextNote(level.pool, null));
  };

  const skip = () => {
    const midi = targetRef.current;
    if (midi === null) return;
    // Faire entendre la note et la nommer : on apprend aussi en se trompant.
    violinSynth.playTone({freq: midiToFreq(midi, referenceA4Hz), durationSec: 0.9});
    setHint(`C’était ${midiToFrenchLabel(midi, preferFlats)}.`);
    const shownMidi = midi;
    window.setTimeout(() => {
      if (targetRef.current === shownMidi) advanceRef.current(true);
    }, 1400);
  };

  const piece = useMemo<ScorePiece | null>(
    () =>
      target === null
        ? null
        : {
            id: 'lecture',
            title: 'Lecture',
            composer: '',
            pillar: 'justesse',
            level: 'debutant',
            keySignature: level.keySignature,
            sharpsOrFlats: level.sharpsOrFlats,
            timeSignature: [4, 4],
            targetBpm: 60,
            pedagogicalGoal: '',
            source: 'technique',
            notes: [
              {
                id: `lecture-${round}`,
                midi: target,
                durationBeats: 4,
                measure: 1,
                beatInMeasure: 1,
                dynamic: 'mf',
                articulation: 'detache',
              },
            ],
          },
    [target, round, level],
  );

  if (finished) {
    const {averageSec, slowest} = summarizeRound(results);
    return (
      <div className="space-y-3 text-sm text-[#1C1917]" aria-live="polite">
        <div className="rounded-xl border border-[#15803D]/30 bg-[#15803D]/5 p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-[#15803D]">
            {level.label}
          </div>
          <div className="mt-1 font-display text-2xl font-semibold">
            {results.length > 0 ? `${averageSec.toString().replace('.', ',')} s par note` : 'Aucune note jouée'}
          </div>
          <p className="mt-1 text-[#57534E]">
            {results.length} note{results.length > 1 ? 's' : ''} lue{results.length > 1 ? 's' : ''} sur{' '}
            {NOTES_PER_ROUND}
            {skipped.length > 0 ? `, ${skipped.length} passée${skipped.length > 1 ? 's' : ''}` : ''}.
          </p>
          {(slowest.length > 0 || skipped.length > 0) && (
            <p className="mt-2">
              À revoir :{' '}
              {Array.from(new Set([...skipped, ...slowest]))
                .map((m) => midiToFrenchLabel(m, preferFlats))
                .join(', ')}
              .
            </p>
          )}
        </div>
        <p className="text-[#57534E]">
          Sous 2 secondes par note, la lecture devient fluide : vous pouvez regarder la partition plutôt
          que vos doigts.
        </p>
        <button
          type="button"
          onClick={() => void start()}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2.5 text-sm font-semibold hover:bg-[#F2ECE1]"
        >
          <RotateCcw className="h-4 w-4" />
          Une autre série
        </button>
      </div>
    );
  }

  if (!running) {
    return (
      <div className="space-y-3 text-sm text-[#1C1917]">
        <p>
          Une note s’affiche : jouez-la au violon. Le micro la reconnaît et la suivante apparaît. Série
          de {NOTES_PER_ROUND} notes.
        </p>
        <div className="grid gap-2 sm:grid-cols-2">
          {READING_LEVELS.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={l.id === levelId}
              onClick={() => setLevelId(l.id)}
              className={`rounded-xl border px-3 py-2.5 text-left ${
                l.id === levelId ? 'border-[#9A3412] bg-[#9A3412]/5' : 'border-[#E4DBCD] bg-white hover:bg-[#F2ECE1]'
              }`}
            >
              <div className="text-sm font-semibold">{l.label}</div>
              <div className="text-xs text-[#57534E]">{l.hint}</div>
            </button>
          ))}
        </div>
        {error && (
          <p role="alert" className="rounded-lg bg-[#B91C1C]/5 px-3 py-2 text-[#B91C1C]">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => void start()}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#7C2D12]"
        >
          <Mic className="h-4 w-4" />
          Commencer la série
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-3 text-sm text-[#1C1917]">
      <div className="flex items-center justify-between text-xs text-[#57534E]">
        <span>
          Note {Math.min(round + 1, NOTES_PER_ROUND)} sur {NOTES_PER_ROUND}
        </span>
        <span>{level.label}</span>
      </div>
      {piece && <EngravedScore piece={piece} compact measuresPerSystem={1} />}
      <p aria-live="polite" className="min-h-[1.5rem] text-center font-semibold text-[#B45309]">
        {hint ?? ''}
      </p>
      <div className="flex flex-wrap justify-center gap-2">
        <button
          type="button"
          onClick={skip}
          className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-sm font-semibold hover:bg-[#F2ECE1]"
        >
          Je ne sais pas
        </button>
        <button
          type="button"
          onClick={stopMic}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1C1917] px-4 py-2 text-sm font-semibold text-white hover:bg-[#292524]"
        >
          <Square className="h-4 w-4" />
          Arrêter
        </button>
      </div>
    </div>
  );
};
