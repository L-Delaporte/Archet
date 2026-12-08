import React, {useEffect, useState} from 'react';
import {Download, WifiOff, X} from 'lucide-react';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{outcome: 'accepted' | 'dismissed'; platform: string}>;
}

export function usePWAInstall() {
  const [deferredPrompt, setDeferredPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [isInstalled, setIsInstalled] = useState(false);
  const [isIOS, setIsIOS] = useState(false);

  useEffect(() => {
    const isStandalone =
      window.matchMedia('(display-mode: standalone)').matches ||
      (window.navigator as unknown as {standalone?: boolean}).standalone === true;
    setIsInstalled(isStandalone);

    const ua = window.navigator.userAgent.toLowerCase();
    // Les iPad récents se présentent comme un Mac : on les reconnaît à leur écran tactile.
    const isIpad = window.navigator.platform === 'MacIntel' && window.navigator.maxTouchPoints > 1;
    setIsIOS(/iphone|ipad|ipod/.test(ua) || isIpad);

    const handleBeforeInstallPrompt = (e: Event) => {
      e.preventDefault();
      setDeferredPrompt(e as BeforeInstallPromptEvent);
    };
    const handleAppInstalled = () => {
      setIsInstalled(true);
      setDeferredPrompt(null);
    };

    window.addEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
    window.addEventListener('appinstalled', handleAppInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', handleBeforeInstallPrompt);
      window.removeEventListener('appinstalled', handleAppInstalled);
    };
  }, []);

  const install = async () => {
    if (!deferredPrompt) return false;
    await deferredPrompt.prompt();
    const {outcome} = await deferredPrompt.userChoice;
    if (outcome === 'accepted') {
      setIsInstalled(true);
      setDeferredPrompt(null);
      return true;
    }
    return false;
  };

  return {
    isInstallable: Boolean(deferredPrompt),
    isInstalled,
    isIOS,
    install,
  };
}

export function useOnlineStatus() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const on = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);

  return isOnline;
}

export const PWAInstallButton: React.FC<{showFallbackHint?: boolean; className?: string}> = ({
  showFallbackHint = false,
  className = '',
}) => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) {
    return showFallbackHint ? (
      <p className="text-xs font-medium text-[#15803D]">
        ✓ Application installée sur cet appareil
      </p>
    ) : null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={install}
        className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#7C2D12] whitespace-nowrap shrink-0 ${className}`}
      >
        <Download className="h-4 w-4 shrink-0" />
        Installer l’application
      </button>
    );
  }

  if (isIOS || showFallbackHint) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowGuide(true)}
          className={`inline-flex min-h-[46px] items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-sm font-medium text-[#1C1917] transition-colors hover:bg-[#F2ECE1] whitespace-nowrap shrink-0 ${className}`}
        >
          <Download className="h-4 w-4 shrink-0 text-[#9A3412]" />
          Installer sur l’écran d’accueil
        </button>

        {showGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#1C1917]/50 p-4 backdrop-blur-xs">
            <div className="w-full max-w-sm rounded-2xl border border-[#E4DBCD] bg-white p-6">
              <div className="flex items-start justify-between gap-3">
                <h3 className="font-display text-lg font-semibold text-[#1C1917]">
                  Mettre L’Archet sur l’écran d’accueil
                </h3>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="Fermer"
                  className="flex h-11 w-11 items-center justify-center rounded-lg text-[#57534E] hover:bg-[#F2ECE1]"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
              {isIOS ? (
                <p className="mt-3 text-sm leading-relaxed text-[#57534E]">
                  1. Dans Safari, touchez le bouton <strong>Partager</strong> (le carré avec une flèche vers le haut).
                  <br />
                  2. Faites défiler et touchez <strong>Sur l’écran d’accueil</strong>, puis <strong>Ajouter</strong>.
                </p>
              ) : (
                <p className="mt-3 text-sm leading-relaxed text-[#57534E]">
                  Sur Android, dans Chrome : ouvrez le menu <strong>⋮</strong> en haut
                  à droite puis touchez <strong>Ajouter à l’écran d’accueil</strong> ou{' '}
                  <strong>Installer l’application</strong>.
                </p>
              )}
              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 min-h-[44px] w-full rounded-xl bg-[#1C1917] py-2.5 text-sm font-medium text-white hover:bg-[#292524]"
              >
                Compris
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

export const OfflineIndicator: React.FC = () => {
  const isOnline = useOnlineStatus();
  if (isOnline) return null;

  return (
    // Dans la page, en haut : un bandeau fixe en bas cachait le bouton « Jouer ».
    <div
      role="status"
      className="mb-4 flex items-center gap-2 rounded-xl border border-[#B45309]/40 bg-[#FFFDF9] px-3.5 py-2 text-xs font-medium text-[#B45309]"
    >
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      Hors connexion : l’accordeur, le métronome et les exercices restent disponibles
    </div>
  );
};
