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
    let readable = error?.message || 'Une erreur inattendue est survenue.';
    try {
      const parsed = JSON.parse(readable) as {error?: string; operationType?: string; path?: string};
      if (parsed && typeof parsed.error === 'string') {
        readable = `Synchronisation Cloud interrompue (${parsed.operationType ?? 'accès'}) : ${parsed.error}`;
      }
    } catch {
      // Plain error message
    }
    return {hasError: true, message: readable};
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
              Interruption détectée
            </div>
            <h1 className="mt-2 font-display text-xl font-semibold text-[#1C1917]">
              L’Archet a rencontré un problème
            </h1>
            <p className="mt-2 text-xs leading-relaxed text-[#57534E] break-words">
              {this.state.message}
            </p>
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
