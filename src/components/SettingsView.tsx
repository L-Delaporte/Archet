import React, {useRef, useState} from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudUpload,
  Download,
  HardDrive,
  LogIn,
  LogOut,
  RefreshCw,
  Tablet,
  Upload,
} from 'lucide-react';
import type {User} from 'firebase/auth';
import {PEDAGOGICAL_PROFILES} from '../data/curriculum';
import {buildBackupPayload, restoreFromBackupJson} from '../services/storage';
import type {
  AppSettings,
  CloudProviderId,
  IntonationMode,
  LessonReport,
  PedagogicalProfileId,
  PracticePlayMode,
  PracticeSessionRecord,
  ScorePiece,
} from '../types';
import {DiapasonControl} from './DiapasonControl';
import {GeminiKeySettings} from './GeminiKeySettings';
import {PWAInstallButton} from './PWAInstall';

interface SettingsViewProps {
  settings: AppSettings;
  cloudUser: User | null;
  cloudSyncStatus: 'idle' | 'syncing' | 'synced' | 'error';
  cloudError: string | null;
  onSignInGoogle: () => Promise<void>;
  onSignOutCloud: () => Promise<void>;
  onPushLocalToCloud: () => Promise<{
    scoresUploaded: number;
    lessonsUploaded: number;
    sessionsUploaded: number;
  }>;
  onOpenTabletPupitre: () => void;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
  onRestoreBackup: (data: {
    settings: AppSettings;
    repertoire: ScorePiece[];
    lessons: LessonReport[];
    history: PracticeSessionRecord[];
    completedExercises: string[];
  }) => void;
}

const CLOUD_OPTIONS: Array<{
  id: CloudProviderId;
  label: string;
  description: string;
}> = [
  {
    id: 'firebase_cloud',
    label: 'Compte synchronisé multi-appareils (Cloud Google)',
    description:
      'Synchronise automatiquement vos partitions, réglages, cours et progrès entre votre téléphone et votre tablette.',
  },
  {
    id: 'local_only',
    label: 'Stockage local sur l’appareil',
    description: 'Rapide, privé et 100 % hors-ligne sans compte connecté.',
  },
  {
    id: 'google_drive',
    label: 'Export portable (.json pour Drive / iCloud)',
    description: 'Exportez votre fichier .json pour archiver ou transférer manuellement.',
  },
];

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  cloudUser,
  cloudSyncStatus,
  cloudError,
  onSignInGoogle,
  onSignOutCloud,
  onPushLocalToCloud,
  onOpenTabletPupitre,
  onUpdateSettings,
  onRestoreBackup,
}) => {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const [mergeBusy, setMergeBusy] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const profileOrder: PedagogicalProfileId[] = ['debutant', 'bienveillant', 'conservatoire'];

  const handleSelectProfile = (id: PedagogicalProfileId) => {
    const cfg = PEDAGOGICAL_PROFILES[id];
    onUpdateSettings({
      profile: id,
      droneEnabled: cfg.autoDrone,
      pureListeningMode: cfg.defaultPureListening,
    });
  };

  const handleGoogleSignIn = async () => {
    setErrorMsg(null);
    setStatusMessage(null);
    setAuthBusy(true);
    try {
      await onSignInGoogle();
      onUpdateSettings({cloudProvider: 'firebase_cloud'});
      setStatusMessage('Compte connecté : synchronisation multi-appareils active.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error
          ? err.message
          : 'Connexion Google annulée ou bloquée par le navigateur.',
      );
    } finally {
      setAuthBusy(false);
    }
  };

  const handleGoogleSignOut = async () => {
    setErrorMsg(null);
    setStatusMessage(null);
    setAuthBusy(true);
    try {
      await onSignOutCloud();
      setStatusMessage('Compte déconnecté. Vos données restent sauvegardées localement.');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Erreur lors de la déconnexion.');
    } finally {
      setAuthBusy(false);
    }
  };

  const handleMergeLocalToCloud = async () => {
    setErrorMsg(null);
    setStatusMessage(null);
    setMergeBusy(true);
    try {
      const res = await onPushLocalToCloud();
      setStatusMessage(
        `Données locales synchronisées vers le Cloud (${res.scoresUploaded} partitions, ${res.lessonsUploaded} cours, ${res.sessionsUploaded} sessions).`,
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Impossible d’envoyer les données locales.',
      );
    } finally {
      setMergeBusy(false);
    }
  };

  const handleExportBackup = () => {
    setErrorMsg(null);
    const payload = buildBackupPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.download = `larchet-sauvegarde-${dateStamp}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onUpdateSettings({lastExportIso: new Date().toISOString()});
    setStatusMessage('Sauvegarde complète exportée au format .json.');
  };

  const handleImportBackup = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setStatusMessage(null);
    try {
      const text = await file.text();
      const restored = restoreFromBackupJson(text);
      onRestoreBackup(restored);
      setStatusMessage('Sauvegarde restaurée avec succès sur cet appareil.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Impossible de restaurer ce fichier de sauvegarde.',
      );
    }
  };

  const activeProvider: CloudProviderId =
    settings.cloudProvider === 'firebase_future' || settings.cloudProvider === 'webdav'
      ? 'firebase_cloud'
      : settings.cloudProvider;

  const activeIntonation: IntonationMode = settings.intonationMode ?? 'equal';
  const activePlayMode: PracticePlayMode = settings.defaultPlayMode ?? 'metronome';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl text-balance">
          Réglages, Synchronisation & Profils
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#57534E]">
          Ajustez le diapason au Hz près, choisissez l’exigence du professeur virtuel et reliez
          votre téléphone à votre tablette (iPad ou Android) en temps réel ou via votre compte Cloud.
        </p>
      </div>

      {/* Multi-Device Cloud Account & Live Tablet Pupitre Strip */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Cloud Account Sync Card */}
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
              <Cloud className="h-4 w-4" />
              Synchronisation Cloud (Téléphone ↔ Tablette)
            </div>
            {cloudUser && (
              <span className="text-xs font-medium text-[#15803D]">
                {cloudSyncStatus === 'syncing' ? 'Synchronisation…' : 'Synchronisé'}
              </span>
            )}
          </div>

          <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
            {cloudUser ? 'Compte connecté' : 'Connecter votre compte Google'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
            Retrouvez automatiquement votre répertoire, vos partitions converties sur l’appareil,
            vos comptes rendus de cours et votre diapason sur tous vos appareils.
          </p>

          {cloudUser ? (
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3">
                <div className="flex items-center gap-3 min-w-0">
                  {cloudUser.photoURL ? (
                    <img
                      src={cloudUser.photoURL}
                      alt={cloudUser.displayName ?? 'Compte connecté'}
                      referrerPolicy="no-referrer"
                      className="h-10 w-10 rounded-full border border-[#E4DBCD] object-cover shrink-0"
                    />
                  ) : (
                    <div className="flex h-10 w-10 items-center justify-center rounded-full bg-[#9A3412]/15 font-display text-sm font-semibold text-[#9A3412] shrink-0">
                      {(cloudUser.displayName ?? cloudUser.email ?? 'U').slice(0, 1).toUpperCase()}
                    </div>
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#1C1917]">
                      {cloudUser.displayName ?? 'Violoniste'}
                    </div>
                    <div className="truncate text-xs text-[#57534E]">{cloudUser.email}</div>
                  </div>
                </div>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={handleGoogleSignOut}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Déconnexion
                </button>
              </div>

              <button
                type="button"
                disabled={mergeBusy}
                onClick={handleMergeLocalToCloud}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-50"
              >
                {mergeBusy ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin text-[#9A3412]" />
                    Envoi des données locales…
                  </>
                ) : (
                  <>
                    <CloudUpload className="h-4 w-4 text-[#9A3412]" />
                    Fusionner mes données locales vers le Cloud
                  </>
                )}
              </button>
            </div>
          ) : (
            <div className="mt-4">
              <button
                type="button"
                disabled={authBusy}
                onClick={handleGoogleSignIn}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#9A3412] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12] disabled:opacity-50"
              >
                {authBusy ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Connexion en cours…
                  </>
                ) : (
                  <>
                    <LogIn className="h-4 w-4" />
                    Se connecter avec Google
                  </>
                )}
              </button>
            </div>
          )}

          {cloudError && (
            <p className="mt-2.5 text-xs font-medium text-[#B91C1C]">{cloudError}</p>
          )}
        </div>

        {/* Live Tablet Pupitre Card */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
              <Tablet className="h-4 w-4" />
              Mode Pupitre Temps Réel (iPad Safari & Android)
            </div>
            <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
              Transformer cette tablette en pupitre synchronisé
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
              Posez votre iPad ou tablette Android sur votre pupitre : la partition s’affiche en
              plein écran et suit le curseur, les boucles lentes et les couleurs de justesse en
              direct depuis votre téléphone. Vous pouvez aussi lancer et piloter les phrases depuis
              la tablette.
            </p>
          </div>
          <div className="mt-4">
            <button
              type="button"
              onClick={onOpenTabletPupitre}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#1C1917] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#292524]"
            >
              <Tablet className="h-4 w-4" />
              Ouvrir le mode Pupitre Tablette
            </button>
          </div>
        </div>
      </div>

      {/* Diapason & Live Tuner */}
      <DiapasonControl
        referenceA4Hz={settings.referenceA4Hz}
        calibratedMfDb={settings.calibratedMfDb}
        centsTolerance={PEDAGOGICAL_PROFILES[settings.profile].centsTolerance}
        intonationMode={activeIntonation}
        onChangeA4Hz={(hz) => onUpdateSettings({referenceA4Hz: hz})}
      />

      {/* Expressive Intonation & Cursor Tracking Mode */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <h2 className="font-display text-lg font-semibold text-[#1C1917]">
            Tempérament & justesse violonistique
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
            Choisissez entre le tempérament égal (accompagnement piano) ou la justesse expressive
            pythagoricienne (quintes pures, dièses légèrement hauts et bémols légèrement bas).
          </p>
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {(
              [
                {
                  id: 'equal' as IntonationMode,
                  title: 'Tempérament égal',
                  desc: 'Standard piano & orchestre moderne',
                },
                {
                  id: 'expressive' as IntonationMode,
                  title: 'Justesse expressive',
                  desc: 'Quintes pures & sensibles hautes',
                },
              ] as const
            ).map((opt) => {
              const selected = activeIntonation === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({intonationMode: opt.id})}
                  className={`flex min-h-[48px] flex-col justify-between rounded-xl border p-3.5 text-left transition-colors ${
                    selected
                      ? 'border-[#9A3412] bg-[#9A3412]/8'
                      : 'border-[#E4DBCD] bg-[#F9F6F0] hover:bg-[#F2ECE1]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold text-[#1C1917]">{opt.title}</span>
                    {selected && <CheckCircle2 className="h-4 w-4 shrink-0 text-[#9A3412]" />}
                  </div>
                  <span className="mt-1 text-[11px] text-[#57534E]">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <h2 className="font-display text-lg font-semibold text-[#1C1917]">
            Suivi du curseur par défaut au studio
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
            Détermine comment la partition avance pendant votre jeu (modifiable à tout moment dans
            le studio).
          </p>
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {(
              [
                {
                  id: 'metronome' as PracticePlayMode,
                  title: 'Métronome',
                  desc: 'Tempo fixe régulier',
                },
                {
                  id: 'wait' as PracticePlayMode,
                  title: 'Attente',
                  desc: 'Attend chaque note juste',
                },
                {
                  id: 'flexible' as PracticePlayMode,
                  title: 'Souple',
                  desc: 'Tolère le rubato',
                },
              ] as const
            ).map((opt) => {
              const selected = activePlayMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({defaultPlayMode: opt.id})}
                  className={`flex min-h-[48px] flex-col justify-between rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? 'border-[#9A3412] bg-[#9A3412]/8'
                      : 'border-[#E4DBCD] bg-[#F9F6F0] hover:bg-[#F2ECE1]'
                  }`}
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="text-sm font-semibold text-[#1C1917]">{opt.title}</span>
                    {selected && <CheckCircle2 className="h-4 w-4 shrink-0 text-[#9A3412]" />}
                  </div>
                  <span className="mt-1 text-[11px] text-[#57534E]">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Clé API Gemini personnelle */}
      <GeminiKeySettings />

      {/* 3 Pedagogical Profiles */}
      <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
        <h2 className="font-display text-xl font-semibold text-[#1C1917]">
          Style pédagogique du professeur virtuel
        </h2>
        <p className="mt-1 text-xs text-[#57534E]">
          Modifie la tolérance de justesse en cents, le tempo des boucles lentes et les critères
          d’évaluation.
        </p>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {profileOrder.map((pid) => {
            const p = PEDAGOGICAL_PROFILES[pid];
            const active = settings.profile === pid;
            return (
              <button
                key={pid}
                type="button"
                onClick={() => handleSelectProfile(pid)}
                className={`flex flex-col justify-between rounded-2xl border p-4 text-left transition-colors ${
                  active
                    ? 'border-[#9A3412] bg-[#9A3412]/8'
                    : 'border-[#E4DBCD] bg-[#F9F6F0] hover:bg-[#F2ECE1]'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-display text-base font-semibold text-[#1C1917]">
                      {p.label}
                    </span>
                    {active && <CheckCircle2 className="h-4 w-4 shrink-0 text-[#9A3412]" />}
                  </div>
                  <p className="mt-1.5 text-xs leading-relaxed text-[#57534E]">{p.description}</p>
                </div>
                <div className="mt-3 border-t border-[#E4DBCD] pt-2.5 font-mono text-[11px] font-medium text-[#9A3412]">
                  {p.strictnessNote}
                </div>
              </button>
            );
          })}
        </div>
      </div>

      {/* PWA Installation & Local Backup / Storage Choice */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* PWA Card */}
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
            <HardDrive className="h-4 w-4" />
            Application mobile (PWA)
          </div>
          <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
            Installation sur Galaxy S26 Ultra, iPad & Tablette
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
            Installez L’Archet sur votre écran d’accueil pour un accès plein écran sans barre
            d’adresse. Le moteur audio temps réel (accordeur, bourdon, métronome) et la conversion
            de partitions PDF/photo fonctionnent directement sur votre appareil, même sans réseau.
          </p>
          <div className="mt-4">
            <PWAInstallButton showFallbackHint />
          </div>
        </div>

        {/* Backup & Storage Choice */}
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
            <Cloud className="h-4 w-4" />
            Sauvegarde locale & Archives (.json)
          </div>
          <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
            Mode de stockage préféré
          </h2>

          <div className="mt-3 space-y-2">
            {CLOUD_OPTIONS.map((opt) => {
              const selected = activeProvider === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onUpdateSettings({cloudProvider: opt.id})}
                  className={`flex w-full items-start justify-between gap-3 rounded-xl border p-3 text-left transition-colors ${
                    selected
                      ? 'border-[#9A3412] bg-[#9A3412]/8'
                      : 'border-[#E4DBCD] bg-[#F9F6F0] hover:bg-[#F2ECE1]'
                  }`}
                >
                  <div>
                    <div className="text-sm font-semibold text-[#1C1917]">{opt.label}</div>
                    <div className="mt-0.5 text-xs text-[#57534E]">{opt.description}</div>
                  </div>
                  {selected && <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#9A3412]" />}
                </button>
              );
            })}
          </div>

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#E4DBCD] pt-4">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1C1917] px-4 py-2 text-xs font-semibold text-white hover:bg-[#292524] whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              Exporter sauvegarde (.json)
            </button>

            <input
              ref={importInputRef}
              type="file"
              accept=".json,application/json"
              onChange={(e) => handleImportBackup(e.target.files?.[0])}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => importInputRef.current?.click()}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap"
            >
              <Upload className="h-4 w-4 text-[#9A3412]" />
              Importer (.json)
            </button>
          </div>

          {settings.lastExportIso && (
            <p className="mt-2 text-[11px] text-[#57534E]">
              Dernier export : {new Date(settings.lastExportIso).toLocaleString('fr-FR')}
            </p>
          )}
          {statusMessage && (
            <p className="mt-2 text-xs font-medium text-[#15803D]">{statusMessage}</p>
          )}
          {errorMsg && <p className="mt-2 text-xs font-medium text-[#B91C1C]">{errorMsg}</p>}
        </div>
      </div>
    </div>
  );
};
