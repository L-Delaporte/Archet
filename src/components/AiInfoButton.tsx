import React, {useState} from 'react';
import {Info, Sparkles, X} from 'lucide-react';

/**
 * Petit bouton « Ce que fait l’IA » qui ouvre une fenêtre d’explication.
 * L’activation elle-même se fait dans Réglages (interrupteur et clé).
 */
export const AiInfoButton: React.FC<{
  onOpenSettings?: () => void;
  label?: string;
  className?: string;
}> = ({onOpenSettings, label = 'Ce que fait l’IA', className = ''}) => {
  const [open, setOpen] = useState(false);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={`inline-flex min-h-[44px] items-center gap-1.5 text-xs font-semibold text-[#9A3412] hover:underline ${className}`}
      >
        <Info className="h-3.5 w-3.5 shrink-0" />
        {label}
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/50 p-4 backdrop-blur-xs"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ai-info-title"
          onClick={() => setOpen(false)}
        >
          <div
            className="max-h-[90vh] w-full max-w-md overflow-y-auto rounded-2xl border border-[#E4DBCD] bg-white p-6 text-left"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-start justify-between gap-3">
              <h3
                id="ai-info-title"
                className="flex items-center gap-2 font-display text-lg font-semibold text-[#1C1917]"
              >
                <Sparkles className="h-5 w-5 text-[#9A3412]" />
                L’aide de l’IA, à quoi ça sert ?
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                aria-label="Fermer"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[#57534E] hover:bg-[#F2ECE1]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <p className="mt-3 text-sm leading-relaxed text-[#57534E]">
              L’Archet marche très bien sans IA. Si vous l’activez, l’IA de Google (Gemini) ajoute :
            </p>
            <ul className="mt-2 list-disc space-y-1.5 pl-5 text-sm leading-relaxed text-[#1C1917]">
              <li>
                <strong>Des conseils plus détaillés</strong> après chaque phrase jouée, comme le
                ferait un professeur.
              </li>
              <li>
                <strong>Le compte rendu de vos cours</strong> : elle écoute l’enregistrement, résume
                ce que votre professeur a dit et en tire la liste des points à retravailler.
              </li>
            </ul>

            <p className="mt-4 text-sm font-semibold text-[#1C1917]">Sans IA, vous gardez :</p>
            <ul className="mt-1.5 list-disc space-y-1 pl-5 text-sm leading-relaxed text-[#57534E]">
              <li>l’accordeur, le métronome et tous les exercices ;</li>
              <li>la note de justesse et de rythme de chaque phrase ;</li>
              <li>l’enregistrement de vos cours, avec vos propres notes.</li>
            </ul>

            <p className="mt-4 text-xs leading-relaxed text-[#57534E]">
              L’activation est gratuite et prend environ 2 minutes avec un compte Google. Vous
              pouvez l’activer ou la désactiver à tout moment dans Réglages, rubrique « Aide de
              l’intelligence artificielle ».
            </p>

            <div className="mt-5 flex flex-wrap gap-2">
              {onOpenSettings && (
                <button
                  type="button"
                  onClick={() => {
                    setOpen(false);
                    onOpenSettings();
                  }}
                  className="min-h-[44px] flex-1 rounded-xl bg-[#9A3412] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#7C2D12]"
                >
                  Aller aux réglages
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="min-h-[44px] flex-1 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2.5 text-sm font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
              >
                Compris
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
