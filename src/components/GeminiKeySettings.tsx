import React, {useState} from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ExternalLink,
  Eye,
  EyeOff,
  RefreshCw,
  Sparkles,
  Trash2,
} from 'lucide-react';
import {
  GEMINI_KEY_CREATE_URL,
  looksLikeGeminiApiKey,
  maskGeminiApiKey,
  setGeminiApiKey,
  setGeminiEnabled,
  useGeminiApiKey,
  useGeminiEnabled,
} from '../services/geminiKey';
import {describeAiFailure, loadGemini} from '../services/geminiLazy';
import {AiInfoButton} from './AiInfoButton';

const GEMINI_TERMS_URL = 'https://ai.google.dev/gemini-api/terms';

/** Réglage de la clé API Gemini personnelle (stockée uniquement sur cet appareil). */
export const GeminiKeySettings: React.FC = () => {
  const savedKey = useGeminiApiKey();
  const enabled = useGeminiEnabled();
  const active = savedKey.length > 0 && enabled;
  const [draft, setDraft] = useState('');
  const [showDraft, setShowDraft] = useState(false);
  const [testState, setTestState] = useState<'idle' | 'testing' | 'ok' | 'error'>('idle');
  const [message, setMessage] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const runTest = async (key: string) => {
    setTestState('testing');
    setMessage('Vérification de la clé…');
    try {
      const {createGeminiClients} = await loadGemini();
      const {ai} = createGeminiClients(key);
      // Lecture des métadonnées d’un modèle : vérifie la clé sans consommer de jetons.
      await ai.models.get({model: 'gemini-4-hydrogen'});
      setTestState('ok');
      setMessage('C’est prêt : l’aide de l’IA est activée sur cet appareil.');
    } catch (err) {
      setTestState('error');
      const hint = looksLikeGeminiApiKey(key)
        ? ''
        : ' Vérifiez aussi que la clé a été copiée en entier.';
      setMessage((await describeAiFailure(err)) + hint);
    }
  };

  const handleSave = () => {
    const value = draft.trim();
    if (!value) return;
    setGeminiApiKey(value);
    setGeminiEnabled(true);
    setDraft('');
    setShowDraft(false);
    setOpen(false);
    // On vérifie tout de suite la clé, pour que l’utilisateur sache si c’est bon.
    void runTest(value);
  };

  const handleRemove = () => {
    setGeminiApiKey('');
    setTestState('idle');
    setMessage('Clé retirée de cet appareil. L’app continue de fonctionner sans IA.');
  };

  const handleTest = () => runTest(savedKey);

  const stepLink = (
    <a
      href={GEMINI_KEY_CREATE_URL}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-flex items-center gap-0.5 font-medium text-[#9A3412] underline underline-offset-2"
    >
      Google AI Studio
      <ExternalLink className="h-3 w-3" />
    </a>
  );

  return (
    <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
          <Sparkles className="h-4 w-4" />
          Facultatif
        </div>
        <span
          className={`text-xs font-medium ${active ? 'text-[#15803D]' : 'text-[#57534E]'}`}
        >
          {active ? 'IA activée' : savedKey ? 'IA désactivée' : 'IA non activée'}
        </span>
      </div>

      <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
        Aide de l’intelligence artificielle
      </h2>
      <p className="mt-1 text-sm leading-relaxed text-[#57534E]">
        L’Archet fonctionne entièrement sans IA : l’accordeur, les exercices et la note de chaque
        phrase sont calculés sur votre appareil. Si vous le souhaitez, l’IA de Google (Gemini)
        peut en plus commenter votre jeu plus finement et résumer les cours que vous enregistrez.
      </p>
      <AiInfoButton className="mt-1" />

      {savedKey && (
        <label className="mt-4 flex min-h-[48px] cursor-pointer items-center justify-between gap-3 rounded-xl border border-[#E4DBCD] bg-white p-3">
          <span>
            <span className="block text-sm font-semibold text-[#1C1917]">Utiliser l’IA</span>
            <span className="block text-xs text-[#57534E]">
              {enabled
                ? 'Activée : conseils détaillés et comptes rendus de cours.'
                : 'Désactivée : rien n’est envoyé à Google. Votre clé reste enregistrée.'}
            </span>
          </span>
          <input
            type="checkbox"
            role="switch"
            checked={enabled}
            onChange={(e) => {
              setGeminiEnabled(e.target.checked);
              setTestState('idle');
              setMessage(null);
            }}
            className="peer sr-only"
          />
          <span
            aria-hidden="true"
            className={`relative h-7 w-12 shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-[#9A3412] ${
              enabled ? 'bg-[#15803D]' : 'bg-[#D6CFC4]'
            }`}
          >
            <span
              className={`absolute top-0.5 h-6 w-6 rounded-full bg-white shadow transition-transform ${
                enabled ? 'translate-x-[22px]' : 'translate-x-0.5'
              }`}
            />
          </span>
        </label>
      )}

      {savedKey ? (
        <div className="mt-3 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3">
          <span className="text-sm text-[#1C1917]">
            Clé enregistrée{' '}
            <span className="font-mono text-xs text-[#57534E]">{maskGeminiApiKey(savedKey)}</span>
          </span>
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
              Vérifier
            </button>
            <button
              type="button"
              onClick={handleRemove}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#F2ECE1]"
            >
              <Trash2 className="h-3.5 w-3.5" />
              Retirer
            </button>
          </div>
        </div>
      ) : null}

      <details className="group mt-4 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3" open={open}>
        <summary
          className="flex min-h-[40px] cursor-pointer select-none items-center justify-between gap-2 text-sm font-semibold text-[#1C1917]"
          onClick={(e) => {
            e.preventDefault();
            setOpen((v) => !v);
          }}
        >
          {savedKey ? 'Changer de clé' : 'Activer l’IA en 4 étapes (gratuit, environ 2 minutes)'}
          <ChevronDown className={`h-4 w-4 shrink-0 text-[#9A3412] transition-transform ${open ? 'rotate-180' : ''}`} />
        </summary>
        {open && (
          <div className="mt-2">
            <p className="text-xs leading-relaxed text-[#57534E]">
              Google demande une « clé » personnelle : c’est un code secret qui relie l’IA à votre
              compte Google. Elle est gratuite et vous n’avez besoin d’aucune carte bancaire.
            </p>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-[#1C1917]">
              <li>
                Ouvrez {stepLink} (une page de Google s’ouvre dans un nouvel onglet) et connectez-vous
                avec votre compte Google, celui de Gmail par exemple.
              </li>
              <li>
                Acceptez les conditions si Google vous les présente, puis touchez le bouton{' '}
                <strong>« Créer une clé API »</strong> (en anglais : <em>Create API key</em>).
              </li>
              <li>
                Une longue suite de lettres et de chiffres apparaît, qui commence par{' '}
                <span className="font-mono">AIza</span>.
                Touchez l’icône <strong>Copier</strong> à côté.
              </li>
              <li>Revenez ici, collez la clé dans la case ci-dessous et touchez « Activer ».</li>
            </ol>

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
                  placeholder="Collez votre clé ici"
                  autoComplete="off"
                  spellCheck={false}
                  aria-label="Clé Google pour l’IA"
                  className="w-full rounded-xl border border-[#E4DBCD] bg-white py-2.5 pl-3 pr-10 font-mono text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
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
                disabled={!draft.trim() || testState === 'testing'}
                className="min-h-[44px] rounded-xl bg-[#9A3412] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7C2D12] disabled:opacity-45"
              >
                Activer
              </button>
            </form>
          </div>
        )}
      </details>

      {message && (
        <p
          className={`mt-2 text-xs ${
            testState === 'error'
              ? 'text-[#B91C1C]'
              : testState === 'testing'
                ? 'text-[#57534E]'
                : 'text-[#15803D]'
          }`}
          role="status"
        >
          {message}
        </p>
      )}

      <details className="mt-4 text-xs leading-relaxed text-[#57534E]">
        <summary className="cursor-pointer select-none font-medium text-[#1C1917]">
          Ce qu’il faut savoir sur vos données
        </summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>La clé reste sur cet appareil : elle n’est ni dans le fichier de sauvegarde, ni copiée ailleurs.</li>
          <li>
            Quand l’IA est activée, les mesures de votre jeu (justesse, rythme, nuances) et les
            cours que vous enregistrez sont envoyés à Google pour être analysés.
          </li>
          <li>
            Avec la version gratuite, Google peut utiliser ces envois pour améliorer ses services,
            et des personnes de Google peuvent les relire.{' '}
            <a
              href={GEMINI_TERMS_URL}
              target="_blank"
              rel="noopener noreferrer"
              className="font-medium text-[#9A3412] underline underline-offset-2"
            >
              Conditions de Google
            </a>
          </li>
          <li>Vous pouvez retirer la clé à tout moment : l’app continue sans IA.</li>
        </ul>
      </details>
    </div>
  );
};
