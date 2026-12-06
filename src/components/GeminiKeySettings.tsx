import React, {useState} from 'react';
import {CheckCircle2, ExternalLink, Eye, EyeOff, KeyRound, RefreshCw, Trash2} from 'lucide-react';
import {
  GEMINI_KEY_CREATE_URL,
  looksLikeGeminiApiKey,
  maskGeminiApiKey,
  setGeminiApiKey,
  useGeminiApiKey,
} from '../services/geminiKey';
import {createGeminiClients, describeGeminiFailure} from '../services/geminiTeacher';

const GEMINI_TERMS_URL = 'https://ai.google.dev/gemini-api/terms';

/** Réglage de la clé API Gemini personnelle (stockée uniquement sur cet appareil). */
export const GeminiKeySettings: React.FC = () => {
  const savedKey = useGeminiApiKey();
  const [draft, setDraft] = useState('');
  const [showDraft, setShowDraft] = useState(false);
  const [testState, setTestState] = useState<'idle' | 'testing' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);

  const handleSave = () => {
    const value = draft.trim();
    if (!value) return;
    setGeminiApiKey(value);
    setDraft('');
    setShowDraft(false);
    setTestState('idle');
    setMessage(
      looksLikeGeminiApiKey(value)
        ? 'Clé enregistrée sur cet appareil.'
        : 'Clé enregistrée, mais elle ne ressemble pas à une clé Google (elles commencent par « AIza »). Testez-la pour vérifier.',
    );
  };

  const handleRemove = () => {
    setGeminiApiKey('');
    setTestState('idle');
    setMessage('Clé supprimée de cet appareil. L’évaluation reste disponible en mode local.');
  };

  const handleTest = async () => {
    setTestState('testing');
    setMessage(null);
    try {
      const {ai} = createGeminiClients(savedKey);
      // Lecture des métadonnées d’un modèle : vérifie la clé sans consommer de jetons.
      await ai.models.get({model: 'gemini-4-hydrogen'});
      setTestState('ok');
      setMessage('La clé fonctionne : l’IA est active sur cet appareil.');
    } catch (err) {
      setTestState('error');
      setMessage(describeGeminiFailure(err));
    }
  };

  return (
    <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
          <KeyRound className="h-4 w-4" />
          Intelligence artificielle (Gemini)
        </div>
        <span
          className={`text-xs font-medium ${savedKey ? 'text-[#15803D]' : 'text-[#57534E]'}`}
        >
          {savedKey ? 'Clé configurée' : 'Mode local, sans IA'}
        </span>
      </div>

      <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
        Votre clé API Gemini
      </h2>
      <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
        Avec votre propre clé, le professeur virtuel note vos phrases avec Gemini, et vos cours
        enregistrés sont transcrits et résumés. Sans clé, l’évaluation se fait entièrement sur
        l’appareil et la transcription des cours est désactivée.
      </p>

      <ol className="mt-3 list-decimal space-y-1 pl-5 text-xs leading-relaxed text-[#57534E]">
        <li>
          Ouvrez{' '}
          <a
            href={GEMINI_KEY_CREATE_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-0.5 font-medium text-[#9A3412] underline underline-offset-2"
          >
            Google AI Studio
            <ExternalLink className="h-3 w-3" />
          </a>{' '}
          et connectez-vous avec votre compte Google.
        </li>
        <li>Cliquez sur « Create API key » puis copiez la clé.</li>
        <li>Collez-la ci-dessous. Elle reste uniquement sur cet appareil.</li>
      </ol>

      {savedKey ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3">
          <span className="font-mono text-sm text-[#1C1917]">{maskGeminiApiKey(savedKey)}</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleTest}
              disabled={testState === 'testing'}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-50"
            >
              {testState === 'testing' ? (
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 text-[#15803D]" />
              )}
              Tester
            </button>
            <button
              type="button"
              onClick={handleRemove}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#F2ECE1]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Supprimer
            </button>
          </div>
        </div>
      ) : null}

      <form
        className="mt-3 flex flex-wrap items-center gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          handleSave();
        }}
      >
        <div className="relative min-w-0 flex-1">
          <input
            type={showDraft ? 'text' : 'password'}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={savedKey ? 'Remplacer par une autre clé…' : 'Collez votre clé (AIza…)'}
            autoComplete="off"
            spellCheck={false}
            aria-label="Clé API Gemini"
            className="w-full rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] py-2.5 pl-3 pr-10 font-mono text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
          />
          <button
            type="button"
            onClick={() => setShowDraft((v) => !v)}
            aria-label={showDraft ? 'Masquer la clé' : 'Afficher la clé'}
            className="absolute inset-y-0 right-0 flex w-10 items-center justify-center text-[#57534E]"
          >
            {showDraft ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
          </button>
        </div>
        <button
          type="submit"
          disabled={!draft.trim()}
          className="min-h-[44px] rounded-xl bg-[#9A3412] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7C2D12] disabled:opacity-45"
        >
          Enregistrer
        </button>
      </form>

      {message && (
        <p
          className={`mt-2 text-xs ${testState === 'error' ? 'text-[#B91C1C]' : 'text-[#15803D]'}`}
          role="status"
        >
          {message}
        </p>
      )}

      <div className="mt-4 rounded-xl border border-[#B45309]/30 bg-[#B45309]/5 p-3 text-[11px] leading-relaxed text-[#1C1917]">
        <strong className="font-semibold">Confidentialité :</strong> avec une clé gratuite (sans
        facturation activée), Google peut utiliser ce que vous envoyez (télémétrie de jeu,
        enregistrements et notes de cours) pour améliorer ses produits, et des personnes peuvent
        le relire. Avec la facturation activée sur votre projet, ces données ne servent pas à
        améliorer les produits de Google.{' '}
        <a
          href={GEMINI_TERMS_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="font-medium text-[#9A3412] underline underline-offset-2"
        >
          Conditions de l’API Gemini
        </a>
        . La clé n’est jamais incluse dans la sauvegarde .json ni synchronisée dans le cloud.
      </div>
    </div>
  );
};
