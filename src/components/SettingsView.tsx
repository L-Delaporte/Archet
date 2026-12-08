import React, {useRef, useState} from 'react';
import {
  CheckCircle2,
  ChevronDown,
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
import {
  buildBackupPayload,
  loadTakeOffsetMs,
  restoreFromBackupJson,
  saveTakeOffsetMs,
  type RestoredData,
} from '../services/storage';
import type {
  AppSettings,
  IntonationMode,
  PedagogicalProfileId,
  PracticePlayMode,
} from '../types';
import {DiapasonControl} from './DiapasonControl';
import {GeminiKeySettings} from './GeminiKeySettings';
import {LevelPicker, settingsForProfile} from './LevelPicker';
import {PWAInstallButton} from './PWAInstall';
import {PrivacySection, TrashSection} from './TrashAndPrivacy';
import type {TrashEntry} from '../services/trash';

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
  trash: TrashEntry[];
  onRestoreFromTrash: (entryId: string) => void;
  onPurgeTrashEntry: (entryId: string) => void;
  onEmptyTrash: () => void;
  onEraseDevice: () => Promise<void>;
  onDeleteDriveCopy: () => Promise<void>;
}

const DRIVE_STATUS_LABEL: Record<DriveSyncStatus, string> = {
  idle: '',
  needs_auth: 'Reconnexion nécessaire',
  syncing: 'Copie en cours…',
  synced: 'À jour',
  offline: 'Hors connexion : copie en attente',
  error: 'Copie non faite',
};

const BACKEND_WARNING = {
  indexeddb: '',
  localStorage:
    'Ce navigateur garde vos données dans un espace réduit. Enregistrez une copie régulièrement.',
  memory:
    'Ce navigateur (navigation privée ?) ne garde rien après fermeture. Enregistrez une copie avant de quitter.',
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
  trash,
  onRestoreFromTrash,
  onPurgeTrashEntry,
  onEmptyTrash,
  onEraseDevice,
  onDeleteDriveCopy,
}) => {
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [driveBusy, setDriveBusy] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const runDriveAction = async (action: () => Promise<void>, success: string) => {
    setErrorMsg(null);
    setStatusMessage(null);
    setDriveBusy(true);
    try {
      await action();
      setStatusMessage(success);
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'La connexion à Google a été annulée ou bloquée par le navigateur.',
      );
    } finally {
      setDriveBusy(false);
    }
  };

  const handleConnectDrive = () =>
    runDriveAction(
      onConnectDrive,
      'C’est fait : vos données sont copiées sur votre Google Drive.',
    );

  const handleSyncNow = () => runDriveAction(onSyncDriveNow, 'Copie terminée.');

  const handleDisconnectDrive = () => {
    onDisconnectDrive();
    setErrorMsg(null);
    setStatusMessage(
      'Google Drive déconnecté de cet appareil. Vos données restent ici, et la copie sur Drive est conservée.',
    );
  };

  /** Télécharge une copie de toutes les données (fichier .json). */
  const downloadBackup = (prefix: string) => {
    const payload = buildBackupPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const dateStamp = new Date().toISOString().slice(0, 10);
    a.download = `${prefix}-${dateStamp}.json`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  };

  const handleExportBackup = () => {
    setErrorMsg(null);
    downloadBackup('larchet-sauvegarde');
    onUpdateSettings({lastExportIso: new Date().toISOString()});
    setStatusMessage('Copie enregistrée dans vos téléchargements. Gardez ce fichier en lieu sûr.');
  };

  const handleImportBackup = async (file: File | undefined) => {
    if (!file) return;
    setErrorMsg(null);
    setStatusMessage(null);
    try {
      const text = await file.text();
      const confirmed = window.confirm(
        'Remplacer les données de cet appareil par celles de ce fichier ? Par sécurité, une copie de ce qui est actuellement sur cet appareil sera d’abord enregistrée dans vos téléchargements.',
      );
      if (!confirmed) return;
      downloadBackup('larchet-avant-ouverture');
      const restored = restoreFromBackupJson(text);
      onRestoreBackup(restored);
      setStatusMessage(
        'C’est fait : vos données ont été récupérées sur cet appareil. L’ancienne version est dans vos téléchargements (fichier « larchet-avant-ouverture »).',
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Ce fichier n’a pas pu être ouvert.',
      );
    }
  };

  const activeIntonation: IntonationMode = settings.intonationMode ?? 'equal';
  const activePlayMode: PracticePlayMode = settings.defaultPlayMode ?? 'metronome';

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl text-balance">
          Réglages
        </h1>
        <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#57534E]">
          Tout est déjà prêt pour jouer : changez seulement ce dont vous avez besoin. Vos réglages
          et vos progrès restent sur cet appareil.
        </p>
      </div>

      {/* 3 Pedagogical Profiles */}
      <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
        <h2 className="font-display text-xl font-semibold text-[#1C1917]">
          Niveau d’exigence
        </h2>
        <p className="mt-1 text-xs text-[#57534E]">
          Choisissez ce qu’il faut réussir pour valider une phrase. Vous pouvez en changer à tout
          moment.
        </p>

        <div className="mt-4">
          <LevelPicker
            value={settings.profile}
            onSelect={(id) => onUpdateSettings(settingsForProfile(id))}
            columns
          />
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

      <MicLagSettings />

      {/* Clé API Gemini personnelle */}
      <GeminiKeySettings />

      {/* Sauvegarde et Google Drive */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        {/* Local storage & backup file */}
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
            <Smartphone className="h-4 w-4" />
            Vos données
          </div>
          <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
            Sauvegarder ou changer d’appareil
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
            Tout est enregistré automatiquement sur cet appareil, sans compte à créer. Pour ne rien
            perdre ou pour continuer sur un autre appareil, enregistrez de temps en temps une copie
            de vos données dans un fichier, puis ouvrez ce fichier sur l’autre appareil.
          </p>
          <p className="mt-2 text-xs leading-relaxed text-[#57534E]">
            La copie contient vos progrès, partitions, cours et réglages, mais pas les
            enregistrements audio des cours ni les photos des partitions : ceux-ci restent sur cet
            appareil.
          </p>
          {getLocalBackend() !== 'indexeddb' && (
            <p className="mt-2 flex items-start gap-1.5 text-xs text-[#B45309]">
              <CloudOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              {BACKEND_WARNING[getLocalBackend()]}
            </p>
          )}

          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-[#E4DBCD] pt-4">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#1C1917] px-4 py-2 text-xs font-semibold text-white hover:bg-[#292524] whitespace-nowrap"
            >
              <Download className="h-4 w-4" />
              Enregistrer une copie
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
              Ouvrir une copie
            </button>
          </div>

          {settings.lastExportIso && (
            <p className="mt-2 text-xs text-[#57534E]">
              Dernière copie enregistrée : {new Date(settings.lastExportIso).toLocaleString('fr-FR')}
            </p>
          )}
          {statusMessage && (
            <p className="mt-2 text-xs font-medium text-[#15803D]">{statusMessage}</p>
          )}
          {errorMsg && <p className="mt-2 text-xs font-medium text-[#B91C1C]">{errorMsg}</p>}
        </div>

        {/* Tablette sur le pupitre */}
        {/* Live Tablet Pupitre Card */}
        <div className="flex flex-col justify-between rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
              <Tablet className="h-4 w-4" />
              Tablette sur le pupitre
            </div>
            <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
              Utiliser cet appareil comme pupitre
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
              À faire sur la tablette posée sur votre pupitre : la partition s’y affiche en grand
              et suit ce que vous jouez sur le téléphone. Il faut que les deux appareils soient sur
              le même Wi-Fi.
            </p>
          </div>
          <div className="mt-4">
            <button
              type="button"
              onClick={onOpenTabletPupitre}
              className="inline-flex min-h-[48px] items-center gap-2 rounded-xl bg-[#1C1917] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#292524]"
            >
              <Tablet className="h-4 w-4" />
              Faire de cet appareil le pupitre
            </button>
          </div>
        </div>
      </div>

      {drive.configured && (
        <div className="grid grid-cols-1 gap-6">
        {/* Google Drive Sync Card */}
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
              <Cloud className="h-4 w-4" />
              Facultatif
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
            {drive.meta.connected ? 'Copie automatique sur Google Drive' : 'Retrouver vos données sur tous vos appareils'}
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
            Avec votre compte Google, vos progrès, vos partitions et vos cours sont copiés
            automatiquement dans votre Google Drive et retrouvés sur votre téléphone comme sur
            votre tablette. L’Archet ne voit aucun autre fichier de votre Drive.
          </p>

          {drive.meta.connected ? (
            <div className="mt-4 space-y-3">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3">
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold text-[#1C1917]">
                    {drive.meta.accountName ?? 'Compte Google relié'}
                  </div>
                  <div className="truncate text-xs text-[#57534E]">
                    {drive.meta.accountEmail ?? ''}
                    {drive.meta.lastSyncIso
                      ? `${drive.meta.accountEmail ? ' · ' : ''}Dernière copie : ${new Date(drive.meta.lastSyncIso).toLocaleString('fr-FR')}`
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
                {drive.status === 'needs_auth' ? 'Se reconnecter' : 'Copier maintenant'}
              </button>
              {drive.status === 'needs_auth' && (
                <p className="text-xs text-[#57534E]">
                  Par sécurité, Google demande de se reconnecter de temps en temps. Vos changements
                  sont gardés sur cet appareil en attendant.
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
                    Se connecter avec Google
                  </>
                )}
              </button>
            </div>
          )}

          {drive.error && drive.meta.connected && (
            <p className="mt-2.5 text-xs font-medium text-[#B91C1C]">{drive.error}</p>
          )}
        </div>
        </div>
      )}

      {/* Installation sur l’écran d’accueil */}
        {/* PWA Card */}
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
            <HardDrive className="h-4 w-4" />
            Accès rapide
          </div>
          <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
            Ajouter L’Archet à l’écran d’accueil
          </h2>
          <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
            L’Archet s’ouvre alors comme une application, en plein écran, et fonctionne même sans
            connexion Internet (accordeur, métronome, exercices et partitions).
          </p>
          <div className="mt-4">
            <PWAInstallButton showFallbackHint />
          </div>
        </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <TrashSection
          trash={trash}
          onRestore={onRestoreFromTrash}
          onPurge={onPurgeTrashEntry}
          onEmpty={onEmptyTrash}
        />
        <PrivacySection
          driveConnected={drive.configured && drive.meta.connected}
          onSaveCopy={handleExportBackup}
          onEraseDevice={onEraseDevice}
          onDeleteDriveCopy={onDeleteDriveCopy}
        />
      </div>

      {/* Réglages avancés : repliés par défaut */}
      <details className="group rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
        <summary className="flex min-h-[40px] cursor-pointer select-none items-center justify-between gap-2">
          <span>
            <span className="block font-display text-lg font-semibold text-[#1C1917]">
              Réglages avancés
            </span>
            <span className="block text-xs text-[#57534E]">
              Justesse des notes et défilement de la partition. Les valeurs par défaut conviennent
              à la plupart des élèves.
            </span>
          </span>
          <ChevronDown className="h-5 w-5 shrink-0 text-[#9A3412] transition-transform group-open:rotate-180" />
        </summary>
        <div className="mt-4 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0]/50 p-4">
          <h2 className="font-display text-lg font-semibold text-[#1C1917]">
            Justesse des notes
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
            « Comme le piano » convient si vous jouez avec un piano. « Comme un violoniste » est
            la justesse des cordes : dièses un peu plus hauts, bémols un peu plus bas.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            {(
              [
                {
                  id: 'equal' as IntonationMode,
                  title: 'Comme le piano',
                  desc: 'Tempérament égal (par défaut)',
                },
                {
                  id: 'expressive' as IntonationMode,
                  title: 'Comme un violoniste',
                  desc: 'Justesse expressive, quintes pures',
                },
              ] as const
            ).map((opt) => {
              const selected = activeIntonation === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={selected}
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
                  <span className="mt-1 text-xs text-[#57534E]">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>

        <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0]/50 p-4">
          <h2 className="font-display text-lg font-semibold text-[#1C1917]">
            Défilement de la partition
          </h2>
          <p className="mt-1 text-xs leading-relaxed text-[#57534E]">
            Comment le curseur avance pendant que vous jouez. Vous pouvez aussi le changer pendant
            l’exercice.
          </p>
          <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            {(
              [
                {
                  id: 'metronome' as PracticePlayMode,
                  title: 'Métronome',
                  desc: 'Avance au tempo, sans attendre',
                },
                {
                  id: 'wait' as PracticePlayMode,
                  title: 'Attente',
                  desc: 'Attend que chaque note soit juste',
                },
                {
                  id: 'flexible' as PracticePlayMode,
                  title: 'Souple',
                  desc: 'Suit votre rythme, même libre',
                },
              ] as const
            ).map((opt) => {
              const selected = activePlayMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={selected}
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
                  <span className="mt-1 text-xs text-[#57534E]">{opt.desc}</span>
                </button>
              );
            })}
          </div>
        </div>
        </div>
      </details>
    </div>
  );
};

/**
 * Retard du micro appris pendant les prises au métronome (voir phraseAlignment.ts).
 * Rien à régler : on l'affiche, et on peut l'oublier après un changement de micro.
 */
function MicLagSettings() {
  const [lagMs, setLagMs] = useState(() => loadTakeOffsetMs());
  return (
    <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
      <h2 className="font-display text-lg font-semibold text-[#1C1917]">Retard du micro</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
        Au métronome, le son arrive au téléphone un peu après le clic (micro, analyse, temps de
        réaction). L’Archet mesure ce retard à chaque prise et en tient compte : aucune note
        n’est comptée fausse parce qu’elle a commencé un peu tard.
      </p>
      <p className="mt-2 text-sm font-medium text-[#1C1917]" aria-live="polite">
        {lagMs === undefined
          ? 'Pas encore mesuré : il le sera à votre première prise au métronome.'
          : `Retard mesuré sur cet appareil : environ ${lagMs} ms.`}
      </p>
      {lagMs !== undefined && (
        <button
          type="button"
          onClick={() => {
            saveTakeOffsetMs(undefined);
            setLagMs(undefined);
          }}
          className="mt-3 inline-flex min-h-[44px] items-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
        >
          Remesurer (après un changement de micro ou d’écouteurs)
        </button>
      )}
    </div>
  );
}
