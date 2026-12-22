import React, {useState} from 'react';
import {Info} from 'lucide-react';
import {Modal} from './Modal';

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
        <Info className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
        {label}
      </button>

      {open && (
        <Modal title="L’aide de l’IA, à quoi ça sert ?" onClose={() => setOpen(false)}>
          <p className="text-sm leading-relaxed text-[#57534E]">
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
        </Modal>
      )}
    </>
  );
};
