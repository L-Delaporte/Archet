import React, {useEffect, useRef, useState} from 'react';
import {Mic, Music, RotateCcw, Volume2} from 'lucide-react';
import {midiToFreq, midiToFrenchLabel, violinSynth, ViolinAudioMonitor} from '../services/audioEngine';
import {setAppBusy} from '../services/appUpdate';
import {
  ECHO_ROUNDS,
  EchoListener,
  echoVerdict,
  meanAbsCents,
  pickEchoNote,
  type EchoMode,
  type EchoResult,
} from '../services/echoTraining';
import {describeMicError} from '../services/micErrors';

const TONE_SEC = 1.2;
/** Le micro n'écoute qu'après la fin du son de référence, pour ne pas s'entendre lui-même. */
const LISTEN_AFTER_MS = TONE_SEC * 1000 + 250;

function describeResult(r: EchoResult): string {
  const v = echoVerdict(r.cents);
  const where = r.cents > 0 ? 'un peu haut' : 'un peu bas';
  if (v === 'juste') return 'Juste !';
  if (v === 'proche') return `Presque : ${where} (${r.cents > 0 ? '+' : ''}${r.cents} cents).`;
  return r.cents > 0 ? 'Trop haut : redescendez.' : 'Trop bas : montez.';
}

/**
 * « Reproduire la note » : L'Archet joue une note, l'élève la chante (ou la joue), le micro
 * dit si elle est juste. Chanter avant de jouer forme l'oreille intérieure.
 */
export const EchoTrainer: React.FC<{referenceA4Hz: number; calibratedMfDb: number}> = ({
  referenceA4Hz,
  calibratedMfDb,
}) => {
  const [mode, setMode] = useState<EchoMode>('voix');
  const [running, setRunning] = useState(false);
  const [target, setTarget] = useState<number | null>(null);
  const [listening, setListening] = useState(false);
  const [results, setResults] = useState<EchoResult[]>([]);
  const [feedback, setFeedback] = useState<{ok: boolean; text: string} | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [finished, setFinished] = useState(false);

  const monitorRef = useRef<ViolinAudioMonitor | null>(null);
  const listenerRef = useRef<EchoListener | null>(null);
  const timers = useRef<number[]>([]);
  const resultsRef = useRef<EchoResult[]>([]);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  const stopMic = () => {
    clearTimers();
    monitorRef.current?.stop();
    monitorRef.current = null;
    listenerRef.current = null;
    setListening(false);
    setRunning(false);
  };

  useEffect(() => {
    setAppBusy('echo', running);
    return () => setAppBusy('echo', false);
  }, [running]);
  useEffect(
    () => () => {
      clearTimers();
      monitorRef.current?.stop();
    },
    [],
  );

  const playAndListen = (midi: number, m: EchoMode) => {
    clearTimers();
    listenerRef.current = null;
    setListening(false);
    violinSynth.playTone({freq: midiToFreq(midi, referenceA4Hz), durationSec: TONE_SEC, articulation: 'legato'});
    timers.current.push(
      window.setTimeout(() => {
        listenerRef.current = new EchoListener(midi, m);
        setListening(true);
      }, LISTEN_AFTER_MS),
    );
  };

  const nextNote = (previous: number | null, m: EchoMode) => {
    const midi = pickEchoNote(previous, m);
    setTarget(midi);
    setFeedback(null);
    playAndListen(midi, m);
  };

  const onResult = (r: EchoResult) => {
    listenerRef.current = null;
    setListening(false);
    const ok = echoVerdict(r.cents) === 'juste';
    setFeedback({ok, text: describeResult(r)});
    resultsRef.current = [...resultsRef.current, r];
    setResults(resultsRef.current);
    if (resultsRef.current.length >= ECHO_ROUNDS) {
      timers.current.push(
        window.setTimeout(() => {
          stopMic();
          setFinished(true);
        }, 1200),
      );
      return;
    }
    const previous = target;
    timers.current.push(window.setTimeout(() => nextNote(previous, mode), 1600));
  };
  const onResultRef = useRef(onResult);
  onResultRef.current = onResult;

  const start = async () => {
    setError(null);
    setFinished(false);
    resultsRef.current = [];
    setResults([]);
    const monitor = new ViolinAudioMonitor({
      referenceA4Hz,
      calibratedMfDb,
      onFrame: (frame) => {
        const l = listenerRef.current;
        if (!l) return;
        const r = l.feed(frame.midi, frame.cents, frame.clarity);
        if (r) onResultRef.current(r);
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
    nextNote(null, mode);
  };

  if (!running && !finished) {
    return (
      <div className="space-y-4 text-sm text-[#1C1917]">
        <p className="leading-relaxed text-[#57534E]">
          L’Archet joue une note : reproduisez-la, puis tenez-la une seconde. Chanter d’abord
          apprend à entendre la note dans sa tête avant de la chercher sur la corde.
        </p>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Répondre avec">
          {(
            [
              {id: 'voix', label: 'À la voix', icon: Mic},
              {id: 'violon', label: 'Au violon', icon: Music},
            ] as const
          ).map(({id, label, icon: Icon}) => (
            <button
              key={id}
              type="button"
              aria-pressed={mode === id}
              onClick={() => setMode(id)}
              className={`flex min-h-[48px] items-center justify-center gap-2 rounded-xl border text-sm font-semibold ${
                mode === id ? 'border-[#9A3412] bg-[#9A3412]/8 text-[#9A3412]' : 'border-[#E4DBCD] bg-white'
              }`}
            >
              <Icon className="h-4 w-4" />
              {label}
            </button>
          ))}
        </div>
        <p className="text-xs text-[#57534E]">
          {mode === 'voix'
            ? 'Chantez sur « la » ou « ou », à la hauteur qui vous est confortable : une octave plus bas compte aussi.'
            : 'Cherchez la note sur le violon, à la même hauteur.'}
        </p>
        {error && (
          <p role="alert" className="text-sm text-[#B91C1C]">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={() => void start()}
          className="inline-flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#1C1917] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#292524]"
        >
          <Mic className="h-4 w-4" />
          Commencer ({ECHO_ROUNDS} notes)
        </button>
      </div>
    );
  }

  if (finished) {
    const mean = meanAbsCents(results);
    const juste = results.filter((r) => echoVerdict(r.cents) === 'juste').length;
    return (
      <div className="space-y-4 text-sm text-[#1C1917]">
        <div className="rounded-xl bg-[#F9F6F0] p-4">
          <div className="font-display text-2xl font-semibold">
            {juste} sur {results.length} justes
          </div>
          {mean !== null && <p className="mt-1 text-[#57534E]">Écart moyen : environ {mean} cents.</p>}
        </div>
        <p className="text-[#57534E]">
          Une séance courte chaque jour suffit. Ensuite, jouez la note que vous venez de chanter :
          la main suit mieux une oreille qui sait où elle va.
        </p>
        <button
          type="button"
          onClick={() => setFinished(false)}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2.5 text-sm font-semibold hover:bg-[#F2ECE1]"
        >
          <RotateCcw className="h-4 w-4" />
          Recommencer
        </button>
      </div>
    );
  }

  return (
    <div className="space-y-4 text-sm text-[#1C1917]">
      <div className="flex items-center justify-between text-xs text-[#57534E]">
        <span>
          Note {Math.min(results.length + 1, ECHO_ROUNDS)} sur {ECHO_ROUNDS}
        </span>
        {target !== null && feedback && <span>C’était {midiToFrenchLabel(target)}</span>}
      </div>
      <p className="text-center text-base font-medium">
        {listening ? (mode === 'voix' ? 'À vous : chantez la note et tenez-la.' : 'À vous : jouez la note et tenez-la.') : feedback ? '' : 'Écoutez…'}
      </p>
      <p
        aria-live="polite"
        className={`min-h-[24px] text-center text-base font-semibold ${feedback ? (feedback.ok ? 'text-[#15803D]' : 'text-[#B45309]') : ''}`}
      >
        {feedback?.text ?? ''}
      </p>
      <div className="flex flex-wrap justify-between gap-2">
        <button
          type="button"
          disabled={target === null || feedback !== null}
          onClick={() => target !== null && playAndListen(target, mode)}
          className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-semibold hover:bg-[#F2ECE1] disabled:opacity-50"
        >
          <Volume2 className="h-4 w-4 text-[#9A3412]" />
          Réécouter
        </button>
        <button
          type="button"
          onClick={stopMic}
          className="inline-flex min-h-[44px] items-center rounded-xl px-3.5 py-2 text-xs font-semibold text-[#57534E] hover:bg-[#F2ECE1]"
        >
          Arrêter
        </button>
      </div>
    </div>
  );
};
