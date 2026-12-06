import React, {useCallback, useEffect, useRef, useState} from 'react';
import {ArrowDown, ArrowUp, Ear, RotateCcw, Volume2} from 'lucide-react';
import {violinSynth} from '../services/audioEngine';
import {
  answerTrial,
  describeCents,
  initialStaircase,
  isFinished,
  makeTrial,
  MAX_TRIALS,
  thresholdCents,
  type EarTrial,
  type StaircaseState,
} from '../services/earTraining';

const TONE_SEC = 0.9;
const GAP_MS = 350;

/**
 * « Plus haut ou plus bas ? » : deux sons de violon, un écart en cents qui s'adapte à l'élève.
 * Une séance dure 2 à 3 minutes et donne une estimation de la finesse de l'oreille.
 */
export const EarTrainer: React.FC<{referenceA4Hz: number}> = ({referenceA4Hz}) => {
  const [state, setState] = useState<StaircaseState | null>(null);
  const [trial, setTrial] = useState<EarTrial | null>(null);
  const [playing, setPlaying] = useState(false);
  const [feedback, setFeedback] = useState<{ok: boolean; text: string} | null>(null);
  const timers = useRef<number[]>([]);

  const clearTimers = () => {
    timers.current.forEach((t) => window.clearTimeout(t));
    timers.current = [];
  };
  useEffect(() => clearTimers, []);

  const playTrial = useCallback((t: EarTrial) => {
    clearTimers();
    setPlaying(true);
    violinSynth.playTone({freq: t.baseFreq, durationSec: TONE_SEC, articulation: 'legato'});
    timers.current.push(
      window.setTimeout(() => {
        violinSynth.playTone({freq: t.secondFreq, durationSec: TONE_SEC, articulation: 'legato'});
      }, TONE_SEC * 1000 + GAP_MS),
      window.setTimeout(() => setPlaying(false), TONE_SEC * 2000 + GAP_MS),
    );
  }, []);

  const nextTrial = useCallback(
    (s: StaircaseState) => {
      const t = makeTrial(s.diffCents, referenceA4Hz);
      setTrial(t);
      setFeedback(null);
      playTrial(t);
    },
    [playTrial, referenceA4Hz],
  );

  const start = () => {
    const s = initialStaircase();
    setState(s);
    nextTrial(s);
  };

  const answer = useCallback(
    (saidHigher: boolean) => {
      if (!state || !trial || playing || feedback) return;
      const ok = saidHigher === trial.secondIsHigher;
      const next = answerTrial(state, ok);
      setState(next);
      setFeedback({
        ok,
        text: ok
          ? 'Bien entendu !'
          : `Le second son était plus ${trial.secondIsHigher ? 'haut' : 'bas'} : réécoutez.`,
      });
      if (ok) {
        if (!isFinished(next)) timers.current.push(window.setTimeout(() => nextTrial(next), 700));
        return;
      }
      // Après une erreur, on réentend la paire en sachant la réponse, puis on continue.
      timers.current.push(
        window.setTimeout(() => {
          playTrial(trial);
          if (!isFinished(next)) {
            timers.current.push(window.setTimeout(() => nextTrial(next), TONE_SEC * 2000 + GAP_MS + 600));
          }
        }, 500),
      );
    },
    [state, trial, playing, feedback, nextTrial, playTrial],
  );

  // Flèches du clavier : ↑ plus haut, ↓ plus bas.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowUp') {
        e.preventDefault();
        answer(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        answer(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [answer]);

  if (!state) {
    return (
      <div className="space-y-3 text-sm leading-relaxed text-[#1C1917]">
        <p>
          Vous allez entendre deux sons très proches. Le second est-il <strong>plus haut</strong> ou{' '}
          <strong>plus bas</strong> que le premier ?
        </p>
        <p className="text-[#57534E]">
          L’écart se resserre quand vous réussissez et s’élargit quand vous hésitez. Au bout de 2 à 3
          minutes, vous saurez quel écart votre oreille distingue : c’est elle qui guide les doigts.
          Prenez des écouteurs si possible.
        </p>
        <button
          type="button"
          onClick={start}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#7C2D12]"
        >
          <Ear className="h-4 w-4" />
          Commencer
        </button>
      </div>
    );
  }

  if (isFinished(state)) {
    const t = thresholdCents(state);
    return (
      <div className="space-y-3 text-sm leading-relaxed text-[#1C1917]" aria-live="polite">
        <div className="rounded-xl border border-[#15803D]/30 bg-[#15803D]/5 p-4">
          <div className="text-xs font-semibold uppercase tracking-wide text-[#15803D]">Résultat</div>
          {t !== null ? (
            <>
              <div className="mt-1 font-display text-2xl font-semibold">Environ {t} cents</div>
              <p className="mt-1">C’est {describeCents(t)}.</p>
            </>
          ) : (
            <p className="mt-1">Pas encore assez de réponses pour estimer votre oreille : refaites une séance.</p>
          )}
          <p className="mt-1 text-[#57534E]">
            {state.correct} bonnes réponses sur {state.trials}.
          </p>
        </div>
        <p className="text-[#57534E]">
          L’oreille s’affine avec des séances courtes et régulières : une par jour suffit. Dans le
          Studio, l’option « Jouer à l’oreille » cache l’aiguille pour mettre cette oreille au travail.
        </p>
        <button
          type="button"
          onClick={start}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2.5 text-sm font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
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
          Essai {Math.min(state.trials + 1, MAX_TRIALS)} sur {MAX_TRIALS} au plus
        </span>
        <span className="font-mono tabular-nums">Écart : {Math.round(state.diffCents)} cents</span>
      </div>
      <p className="text-center font-medium">
        {playing ? 'Écoutez…' : 'Le second son était-il plus haut ou plus bas ?'}
      </p>
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          disabled={playing || feedback !== null}
          onClick={() => answer(false)}
          className="flex min-h-[64px] items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-white text-base font-semibold hover:border-[#9A3412] disabled:opacity-50"
        >
          <ArrowDown className="h-5 w-5 text-[#9A3412]" />
          Plus bas
        </button>
        <button
          type="button"
          disabled={playing || feedback !== null}
          onClick={() => answer(true)}
          className="flex min-h-[64px] items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-white text-base font-semibold hover:border-[#9A3412] disabled:opacity-50"
        >
          <ArrowUp className="h-5 w-5 text-[#9A3412]" />
          Plus haut
        </button>
      </div>
      <div className="flex min-h-[40px] items-center justify-between gap-3">
        <p
          aria-live="polite"
          className={`text-sm font-semibold ${feedback ? (feedback.ok ? 'text-[#15803D]' : 'text-[#B45309]') : ''}`}
        >
          {feedback?.text ?? ''}
        </p>
        <button
          type="button"
          disabled={playing || !trial || feedback !== null}
          onClick={() => trial && playTrial(trial)}
          className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 rounded-lg border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-semibold hover:bg-[#F2ECE1] disabled:opacity-50"
        >
          <Volume2 className="h-3.5 w-3.5 text-[#9A3412]" />
          Réécouter
        </button>
      </div>
    </div>
  );
};
