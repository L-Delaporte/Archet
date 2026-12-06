import React from 'react';
import {AlertTriangle, RefreshCw} from 'lucide-react';

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends React.Component<
  {children: React.ReactNode},
  ErrorBoundaryState
> {
  constructor(props: {children: React.ReactNode}) {
    super(props);
    this.state = {hasError: false, message: ''};
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    // Le détail technique reste disponible (replié) pour un signalement ; l’utilisateur
    // voit d’abord un message simple.
    return {hasError: true, message: error?.message || ''};
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error('L’Archet ErrorBoundary caught:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex min-h-screen items-center justify-center bg-[#F9F6F0] p-6 text-[#1C1917]">
          <div className="w-full max-w-md rounded-2xl border border-[#E4DBCD] bg-white p-6">
            <div className="flex items-center gap-2 text-sm font-semibold text-[#B91C1C]">
              <AlertTriangle className="h-5 w-5" />
              Petit problème
            </div>
            <h1 className="mt-2 font-display text-xl font-semibold text-[#1C1917]">
              L’Archet doit redémarrer
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
              Quelque chose s’est mal passé. Vos données sont enregistrées sur cet appareil et ne
              sont pas perdues. Touchez le bouton ci-dessous pour recharger l’application ; si le
              problème revient, vérifiez votre connexion Internet.
            </p>
            {this.state.message && (
              <details className="mt-3 text-[11px] text-[#78716C]">
                <summary className="cursor-pointer select-none">Détail technique</summary>
                <p className="mt-1 break-words font-mono">{this.state.message}</p>
              </details>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#7C2D12]"
            >
              <RefreshCw className="h-4 w-4" />
              Recharger l’application
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
