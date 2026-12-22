import React from 'react';
import {CheckCircle2, Circle, ListChecks, Play} from 'lucide-react';
import {
  SESSION_LENGTHS,
  STEP_LABELS,
  nextSessionStep,
  type SessionLength,
  type SessionStep,
} from '../services/dailySession';

interface DailySessionCardProps {
  steps: SessionStep[];
  length: SessionLength;
  onChangeLength: (length: SessionLength) => void;
  onOpenStep: (step: SessionStep) => void;
}

/** Séance du jour : les étapes dans l'ordre, cochées au fur et à mesure. */
export const DailySessionCard: React.FC<DailySessionCardProps> = ({
  steps,
  length,
  onChangeLength,
  onOpenStep,
}) => {
  const next = nextSessionStep(steps);
  const doneCount = steps.filter((s) => s.done).length;
  if (steps.length === 0) return null;
  return (
    <section className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6" aria-labelledby="seance-du-jour">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2
            id="seance-du-jour"
            className="flex items-center gap-2 font-display text-xl font-semibold text-[#1C1917]"
          >
            <ListChecks className="h-5 w-5 text-[#9A3412]" />
            Séance du jour
          </h2>
          <p className="mt-0.5 text-xs text-[#57534E]" role="status">
            {next
              ? `${doneCount} étape${doneCount > 1 ? 's' : ''} sur ${steps.length}. Suivez l’ordre, ou piochez.`
              : 'Séance terminée. Bravo : la suite se prépare en vous reposant, à demain.'}
          </p>
        </div>
        <div className="flex gap-1.5" role="group" aria-label="Durée de la séance">
          {SESSION_LENGTHS.map((l) => (
            <button
              key={l.id}
              type="button"
              aria-pressed={length === l.id}
              onClick={() => onChangeLength(l.id)}
              className={`min-h-[36px] whitespace-nowrap rounded-lg px-3 text-xs font-semibold transition-colors ${
                length === l.id
                  ? 'bg-[#1C1917] text-white'
                  : 'border border-[#E4DBCD] bg-white text-[#57534E] hover:bg-[#F2ECE1]'
              }`}
            >
              {l.label}
            </button>
          ))}
        </div>
      </div>

      <ol className="mt-4 divide-y divide-[#E4DBCD] rounded-xl border border-[#E4DBCD]">
        {steps.map((step) => {
          const isNext = step === next;
          return (
            <li key={step.piece.id}>
              <button
                type="button"
                onClick={() => onOpenStep(step)}
                className={`flex w-full items-start gap-3 px-3.5 py-3 text-left transition-colors hover:bg-[#F9F6F0] ${
                  isNext ? 'bg-[#9A3412]/5' : ''
                }`}
              >
                {step.done ? (
                  <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" aria-label="Fait" />
                ) : (
                  <Circle
                    className={`mt-0.5 h-4 w-4 shrink-0 ${isNext ? 'text-[#9A3412]' : 'text-[#78716C]/60'}`}
                    aria-label="À faire"
                  />
                )}
                <span className="min-w-0 flex-1">
                  <span className="block text-xs font-semibold text-[#9A3412]">{STEP_LABELS[step.kind]}</span>
                  <span className={`block text-sm font-semibold ${step.done ? 'text-[#57534E]' : 'text-[#1C1917]'}`}>
                    {step.piece.title}
                  </span>
                  <span className="mt-0.5 block text-xs leading-relaxed text-[#57534E]">{step.hint}</span>
                </span>
                <span className="shrink-0 font-mono text-xs tabular-nums text-[#57534E]">{step.minutes} min</span>
              </button>
            </li>
          );
        })}
      </ol>

      {next && (
        <button
          type="button"
          onClick={() => onOpenStep(next)}
          className="mt-4 inline-flex min-h-[46px] w-full items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-5 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12] sm:w-auto"
        >
          <Play className="h-4 w-4" />
          {doneCount === 0 ? 'Commencer la séance' : 'Continuer la séance'}
        </button>
      )}
    </section>
  );
};
