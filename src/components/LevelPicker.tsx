import React from 'react';
import {CheckCircle2} from 'lucide-react';
import {PEDAGOGICAL_PROFILES} from '../data/curriculum';
import type {AppSettings, PedagogicalProfileId} from '../types';

const PROFILE_ORDER: PedagogicalProfileId[] = ['debutant', 'bienveillant', 'conservatoire'];

/** Réglages appliqués quand on choisit un niveau (bourdon et écoute pure par défaut). */
export function settingsForProfile(id: PedagogicalProfileId): Partial<AppSettings> {
  const cfg = PEDAGOGICAL_PROFILES[id];
  return {profile: id, droneEnabled: cfg.autoDrone, pureListeningMode: cfg.defaultPureListening};
}

/** Les trois niveaux d’exigence, avec ce que chacun change concrètement. */
export const LevelPicker: React.FC<{
  value: PedagogicalProfileId;
  onSelect: (id: PedagogicalProfileId) => void;
  columns?: boolean;
}> = ({value, onSelect, columns = false}) => (
  <div className={`grid grid-cols-1 gap-3 ${columns ? 'md:grid-cols-3' : ''}`}>
    {PROFILE_ORDER.map((pid, idx) => {
      const p = PEDAGOGICAL_PROFILES[pid];
      const active = value === pid;
      return (
        <button
          key={pid}
          type="button"
          onClick={() => onSelect(pid)}
          aria-pressed={active}
          className={`flex flex-col rounded-2xl border p-4 text-left transition-colors ${
            active
              ? 'border-[#9A3412] bg-[#9A3412]/8'
              : 'border-[#E4DBCD] bg-white hover:bg-[#F2ECE1]'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="font-display text-base font-semibold text-[#1C1917]">
              {idx + 1}. {p.label}
            </span>
            {active && <CheckCircle2 className="h-5 w-5 shrink-0 text-[#9A3412]" />}
          </div>
          <p className="mt-1 text-xs font-medium text-[#9A3412]">{p.tagline}</p>
          <ul className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-[#57534E]">
            {p.rules.map((rule) => (
              <li key={rule} className="flex gap-1.5">
                <span aria-hidden="true">•</span>
                <span>{rule}</span>
              </li>
            ))}
          </ul>
        </button>
      );
    })}
  </div>
);
