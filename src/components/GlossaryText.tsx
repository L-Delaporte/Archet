import React, {useMemo, useState} from 'react';
import {GLOSSARY, GLOSSARY_TERMS} from '../data/techniquePath';
import {Modal} from './Modal';

const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const TERM_REGEX = new RegExp(
  `(?<![\\p{L}])(${GLOSSARY_TERMS.map(escapeRegExp).join('|')})(?![\\p{L}])`,
  'giu',
);

function definitionFor(word: string): {term: string; definition: string} | null {
  const lower = word.toLowerCase();
  const term = GLOSSARY_TERMS.find((t) => t.toLowerCase() === lower);
  return term ? {term, definition: GLOSSARY[term]} : null;
}

/**
 * Affiche un texte où les mots du violon (bourdon, sillet, démanché…) sont soulignés :
 * un toucher ouvre leur explication. Chaque mot n'est souligné qu'une fois par texte.
 */
export const GlossaryText: React.FC<{text: string}> = ({text}) => {
  const [open, setOpen] = useState<{term: string; definition: string} | null>(null);

  const parts = useMemo(() => {
    const out: Array<string | {word: string}> = [];
    const seen = new Set<string>();
    let last = 0;
    for (const match of text.matchAll(TERM_REGEX)) {
      const word = match[0];
      const key = word.toLowerCase();
      const idx = match.index ?? 0;
      if (seen.has(key)) continue;
      seen.add(key);
      if (idx > last) out.push(text.slice(last, idx));
      out.push({word});
      last = idx + word.length;
    }
    if (last < text.length) out.push(text.slice(last));
    return out;
  }, [text]);

  return (
    <>
      {parts.map((part, i) =>
        typeof part === 'string' ? (
          <React.Fragment key={i}>{part}</React.Fragment>
        ) : (
          <button
            key={i}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setOpen(definitionFor(part.word));
            }}
            className="inline cursor-help border-b border-dotted border-[#9A3412] p-0 text-inherit [font:inherit] hover:text-[#9A3412]"
            title="Toucher pour l’explication"
          >
            {part.word}
          </button>
        ),
      )}
      {open && (
        <Modal title={open.term.charAt(0).toUpperCase() + open.term.slice(1)} onClose={() => setOpen(null)}>
          <p className="text-sm leading-relaxed text-[#1C1917]">{open.definition}</p>
        </Modal>
      )}
    </>
  );
};

/** Lexique complet, par ordre alphabétique. */
export const GlossaryList: React.FC = () => {
  const terms = useMemo(
    () =>
      Object.keys(GLOSSARY)
        .filter((t) => !(t.endsWith('s') && GLOSSARY[t.slice(0, -1)]))
        .sort((a, b) => a.localeCompare(b, 'fr')),
    [],
  );
  return (
    <dl className="space-y-2.5">
      {terms.map((t) => (
        <div key={t}>
          <dt className="text-sm font-semibold text-[#1C1917]">{t.charAt(0).toUpperCase() + t.slice(1)}</dt>
          <dd className="text-xs leading-relaxed text-[#57534E]">{GLOSSARY[t]}</dd>
        </div>
      ))}
    </dl>
  );
};
