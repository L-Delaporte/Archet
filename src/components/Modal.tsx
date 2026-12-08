import React, {useEffect, useId, useRef} from 'react';
import {createPortal} from 'react-dom';
import {X} from 'lucide-react';

/** Fenêtres ouvertes, la plus récente en dernier : Échap ne ferme que celle du dessus. */
const openStack: string[] = [];

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Fenêtre par-dessus la page, fermée par la croix, Échap ou un toucher à côté.
 * Le focus entre dans la fenêtre, y reste avec Tab, puis revient là où il était.
 */
export const Modal: React.FC<{
  title: string;
  onClose: () => void;
  children: React.ReactNode;
  wide?: boolean;
}> = ({title, onClose, children, wide = false}) => {
  const id = useId();
  const panelRef = useRef<HTMLDivElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    openStack.push(id);
    // Lu avant de rendre la page inerte : certains navigateurs retirent alors le focus.
    const previous = document.activeElement as HTMLElement | null;
    // Le reste de l'app devient inaccessible (lecteur d'écran, Tab, clics) tant qu'une fenêtre
    // est ouverte : aria-modal seul n'est pas respecté par tous les lecteurs (VoiceOver iOS).
    // Les fenêtres sont rendues dans <body>, à côté de #root : elles ne sont pas touchées.
    document.getElementById('root')?.setAttribute('inert', '');
    panelRef.current?.focus();

    const onKey = (e: KeyboardEvent) => {
      if (openStack[openStack.length - 1] !== id) return;
      if (e.key === 'Escape') {
        e.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (e.key !== 'Tab' || !panelRef.current) return;
      const items = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (e.shiftKey && (active === first || active === panelRef.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && active === last) {
        e.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('keydown', onKey);
      const idx = openStack.lastIndexOf(id);
      if (idx >= 0) openStack.splice(idx, 1);
      if (openStack.length === 0) document.getElementById('root')?.removeAttribute('inert');
      // Rendre le focus à l'élément qui a ouvert la fenêtre, s'il est encore là.
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [id]);

  const titleId = `${id}-titre`;
  // Rendue dans <body> : une fenêtre ouverte depuis un paragraphe (mot du lexique) ne
  // place plus un <div> dans un <p>. Les clics ne remontent pas non plus aux parents React.
  return createPortal(
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1C1917]/50 p-0 backdrop-blur-xs sm:items-center sm:p-4"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={`max-h-[92vh] w-full overflow-y-auto rounded-t-2xl border border-[#E4DBCD] bg-[#F9F6F0] p-5 outline-none sm:rounded-2xl sm:p-6 ${
          wide ? 'sm:max-w-3xl' : 'sm:max-w-lg'
        }`}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3">
          <h2 id={titleId} className="font-display text-xl font-semibold text-[#1C1917]">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fermer"
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg text-[#57534E] hover:bg-[#F2ECE1]"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
        <div className="mt-3">{children}</div>
      </div>
    </div>,
    document.body,
  );
};
