import React, {useRef, useState} from 'react';
import {
  CheckCircle2,
  Cloud,
  CloudOff,
  Download,
  HardDrive,
  LogIn,
  LogOut,
  RefreshCw,
  Smartphone,
  Tablet,
  Upload,
} from 'lucide-react';
import {PEDAGOGICAL_PROFILES} from '../data/curriculum';
import type {DriveSyncStatus} from '../App';
import type {DriveMeta} from '../services/driveSync';
import {getLocalBackend} from '../services/localDb';
import {buildBackupPayload, restoreFromBackupJson, type RestoredData} from '../services/storage';
import type {
  AppSettings,
  IntonationMode,
  PedagogicalProfileId,
  PracticePlayMode,
} from '../types';
import {DiapasonControl} from './DiapasonControl';
import {GeminiKeySettings} from './GeminiKeySettings';
import {PWAInstallButton} from './PWAInstall';

interface SettingsViewProps {
  settings: AppSettings;
  drive: {
    configured: boolean;
    meta: DriveMeta;
    status: DriveSyncStatus;
    error: string | null;
  };
  onConnectDrive: () => Promise<void>;
  onSyncDriveNow: () => Promise<void>;
  onDisconnectDrive: () => void;
  onOpenTabletPupitre: () => void;
  onUpdateSettings: (partial: Partial<AppSettings>) => void;
  onRestoreBackup: (data: RestoredData) => void;
}

const DRIVE_STATUS_LABEL: Record<DriveSyncStatus, string> = {
  idle: '',
  needs_auth: 'Session Google à renouveler',
  syncing: 'Synchronisation…',
  synced: 'Synchronisé',
  offline: 'Hors ligne : synchro en attente',
  error: 'Erreur de synchro',
};

const BACKEND_LABEL = {
  indexeddb: 'Base locale du navigateur (IndexedDB)',
  localStorage: 'Stockage simplifié du navigateur (mode de secours)',
  memory: 'Mémoire temporaire : rien ne sera conservé après fermeture',
} as const;

export const SettingsView: React.FC<SettingsViewProps> = ({
  settings,
  drive,
  onConnectDrive,
  onSyncDriveNow,
  onDisconnectDrive,
  onOpenTabletPupitre,
  onUpdateSettings,
  onRestoreBackup,
}) => {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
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

  const runDriveAction = async (action: () => Promise<void>, success: string) => {
    setErrorMsg(null);
    setStatusMessage(null);
    setDriveBusy(true);
    try {
      await action();
      setStatusMessage(success);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Connexion Google annulée ou bloquée par le navigateur.',
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleConnectDrive = () =>
    runDriveAction(
      onConnectDrive,
      'Google Drive relié : vos données sont sauvegardées et partagées entre vos appareils.',
    );

  const handleSyncNow = () => runDriveAction(onSyncDriveNow, 'Synchronisation terminée.');

  const handleDisconnectDrive = () => {
    onDisconnectDrive();
    setErrorMsg(null);
    setStatusMessage(
      'Google Drive déconnecté sur cet appareil. Vos données restent ici, et la copie Drive est conservée.',
    );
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
      const confirmed = window.confirm(
        'Remplacer les données de cet appareil par celles du fichier ? Pensez à exporter une sauvegarde avant si besoin.',
      );
      if (!confirmed) return;
      const restored = restoreFromBackupJson(text);
      onRestoreBackup(restored);
      setStatusMessage('Sauvegarde restaurée avec succès sur cet appareil.');
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Impossible de restaurer ce fichier de sauvegarde.',
      );
    }
  };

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
          votre téléphone à votre tablette (iPad ou Android) en temps réel ou via votre Google Drive.
        </p>
      </div>

      {/* Multi-Device Cloud Account & Live Tablet Pupitre Strip */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Google Drive Sync Card */}
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
              <Cloud className="h-4 w-4" />
              Google Drive (facultatif)
            </div>
            {drive.meta.connected && DRIVE_STATUS_LABEL[drive.status] && (
              <span
                className={`text-xs font-medium ${
                  drive.status === 'synced'
                    ? 'text-[#15803D]'
                    : drive.status === 'error'
                      ? 'text-[#B91C1C]'
                      : 'text-[#57534E]'
                }`}
              >
                {DRIVE_STATUS_LABEL[drive.status]}
              </span>
            )}
          </div>

          <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
            {drive.meta.connected ? 'Synchronisation Google Drive active' : 'Synchroniser via votre Google Drive'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
            Vos réglages, votre répertoire, vos comptes rendus de cours et vos progrès sont copiés
            dans un dossier privé et caché de votre propre Google Drive, puis fusionnés entre votre
            téléphone et votre tablette. L’app n’a accès à aucun autre fichier de votre Drive, et
            aucun serveur L’Archet ne voit vos données.
          </p>

          {!drive.configured ? (
            <p className="mt-4 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3 text-xs text-[#57534E]">
              La synchronisation Google Drive n’est pas encore activée dans cette version de
              l’application. Vos données restent enregistrées sur cet appareil, et vous pouvez les
              transférer avec l’export de sauvegarde ci-dessous.
            </p>
          ) : drive.meta.connected ? (
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[#1C1917]">
                    {drive.meta.accountName ?? 'Compte Google relié'}
                  </div>
                  <div className="truncate text-xs text-[#57534E]">
                    {drive.meta.accountEmail ?? ''}
                    {drive.meta.lastSyncIso
                      ? `${drive.meta.accountEmail ? ' · ' : ''}Dernière synchro : ${new Date(drive.meta.lastSyncIso).toLocaleString('fr-FR')}`
                      : ''}
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleDisconnectDrive}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Déconnecter
                </button>
              </div>

              <button
                type="button"
                disabled={driveBusy || drive.status === 'syncing'}
                onClick={handleSyncNow}
                className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-50"
              >
                <RefreshCw
                  className={`h-4 w-4 text-[#9A3412] ${
                    driveBusy || drive.status === 'syncing' ? 'animate-spin' : ''
                  }`}
                />
                {drive.status === 'needs_auth' ? 'Reconnecter et synchroniser' : 'Synchroniser maintenant'}
              </button>
              {drive.status === 'needs_auth' && (
                <p className="text-[11px] text-[#57534E]">
                  Par sécurité, Google limite chaque connexion à une heure environ. Touchez le bouton
                  pour reprendre la synchro ; vos modifications sont en attente sur cet appareil.
                </p>
              )}
            </div>
          ) : (
            <div className="mt-4">
              <button
                type="button"
                disabled={driveBusy}
                onClick={handleConnectDrive}
                className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#9A3412] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12] disabled:opacity-50"
              >
                {driveBusy ? (
                  <>
                    <RefreshCw className="h-4 w-4 animate-spin" />
                    Connexion en cours…
                  </>
                ) : (
                  <>
                    <LogIn className="h-4 w-4" />
                    Relier mon Google Drive
                  </>
                )}
              </button>
            </div>
          )}

          {drive.error && drive.meta.connected && (
            <p className="mt-2.5 text-xs font-medium text-[#B91C1C]">{drive.error}</p>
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

        {/* Local storage & backup file */}
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
            <Smartphone className="h-4 w-4" />
            Données sur cet appareil
          </div>
          <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
            Stockage local & fichier de sauvegarde
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
            Tout est enregistré directement sur cet appareil, sans compte et même hors ligne.
            Exportez régulièrement un fichier de sauvegarde (.json) pour l’archiver ou le
            transférer vers un autre appareil.
          </p>
          <p className="mt-2 flex items-center gap-1.5 text-[11px] text-[#57534E]">
            {getLocalBackend() === 'memory' ? (
              <CloudOff className="h-3.5 w-3.5 text-[#B91C1C]" />
            ) : (
              <HardDrive className="h-3.5 w-3.5" />
            )}
            {BACKEND_LABEL[getLocalBackend()]}
          </p>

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
              onChange={(e) => {
                const file = e.target.files?.[0];
                e.target.value = '';
                void handleImportBackup(file);
              }}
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
