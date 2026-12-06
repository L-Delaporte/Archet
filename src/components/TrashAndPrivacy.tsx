import React, {useState} from 'react';
import {ArchiveRestore, FileAudio, Music, ShieldCheck, Trash2} from 'lucide-react';
import type {TrashEntry} from '../services/trash';
import {privacyPageUrl} from '../services/privacy';

interface TrashSectionProps {
  trash: TrashEntry[];
  onRestore: (entryId: string) => void;
  onPurge: (entryId: string) => void;
  onEmpty: () => void;
}

function formatDate(iso: string): string {
  return new Date(iso).toLocaleDateString('fr-FR', {day: 'numeric', month: 'long', year: 'numeric'});
}

/** Corbeille : cours et morceaux supprimés, restaurables à tout moment. */
export const TrashSection: React.FC<TrashSectionProps> = ({trash, onRestore, onPurge, onEmpty}) => {
  const [confirmEmpty, setConfirmEmpty] = useState(false);
  return (
    <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
      <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
        <Trash2 className="h-4 w-4" />
        Corbeille
      </div>
      <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">
        Ce que vous avez supprimé
      </h2>
      <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
        Les cours (avec leur enregistrement) et les partitions que vous supprimez sont gardés ici,
        sur cet appareil, jusqu’à ce que vous les remettiez en place ou les effaciez pour de bon.
      </p>

      {trash.length === 0 ? (
        <p className="mt-4 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4 text-sm text-[#57534E]">
          La corbeille est vide.
        </p>
      ) : (
        <>
          <ul className="mt-4 divide-y divide-[#E4DBCD] rounded-xl border border-[#E4DBCD]">
            {trash.map((entry) => (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-3 p-3.5">
                <div className="flex min-w-0 items-start gap-2.5">
                  {entry.kind === 'lesson' ? (
                    <FileAudio className="mt-0.5 h-4 w-4 shrink-0 text-[#9A3412]" />
                  ) : (
                    <Music className="mt-0.5 h-4 w-4 shrink-0 text-[#9A3412]" />
                  )}
                  <div className="min-w-0">
                    <div className="truncate text-sm font-semibold text-[#1C1917]">{entry.label}</div>
                    <div className="text-xs text-[#57534E]">
                      {entry.kind === 'lesson' ? 'Cours' : 'Partition'} · supprimé le{' '}
                      {formatDate(entry.deletedIso)}
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => onRestore(entry.id)}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl bg-[#1C1917] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#292524]"
                  >
                    <ArchiveRestore className="h-4 w-4" />
                    Remettre en place
                  </button>
                  <button
                    type="button"
                    onClick={() => onPurge(entry.id)}
                    aria-label={`Effacer définitivement ${entry.label}`}
                    className="inline-flex min-h-[40px] items-center rounded-xl border border-[#E4DBCD] bg-white px-3 py-2 text-xs font-medium text-[#B91C1C] hover:bg-[#B91C1C]/5"
                  >
                    Effacer
                  </button>
                </div>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {confirmEmpty ? (
              <>
                <span className="text-xs text-[#B91C1C]">
                  Tout effacer pour de bon, enregistrements compris ?
                </span>
                <button
                  type="button"
                  onClick={() => {
                    onEmpty();
                    setConfirmEmpty(false);
                  }}
                  className="min-h-[40px] rounded-xl bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#991B1B]"
                >
                  Oui, vider
                </button>
                <button
                  type="button"
                  onClick={() => setConfirmEmpty(false)}
                  className="min-h-[40px] rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                >
                  Non
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmEmpty(true)}
                className="min-h-[40px] rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-medium text-[#57534E] hover:bg-[#F2ECE1]"
              >
                Vider la corbeille
              </button>
            )}
          </div>
        </>
      )}
    </div>
  );
};

interface PrivacySectionProps {
  driveConnected: boolean;
  onSaveCopy: () => void;
  onEraseDevice: () => Promise<void>;
  onDeleteDriveCopy: () => Promise<void>;
}

/** Confidentialité : règles, effacement des données de l'appareil et de la copie Drive. */
export const PrivacySection: React.FC<PrivacySectionProps> = ({
  driveConnected,
  onSaveCopy,
  onEraseDevice,
  onDeleteDriveCopy,
}) => {
  const [step, setStep] = useState<'idle' | 'confirm-device' | 'confirm-drive'>('idle');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    setMessage(null);
    try {
      await action();
      setMessage(done);
      setStep('idle');
    } catch (err) {
      setMessage(err instanceof Error ? err.message : 'Cela n’a pas fonctionné. Réessayez.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
      <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
        <ShieldCheck className="h-4 w-4" />
        Confidentialité
      </div>
      <h2 className="mt-1.5 font-display text-lg font-semibold text-[#1C1917]">Vos données vous appartiennent</h2>
      <p className="mt-1.5 text-sm leading-relaxed text-[#57534E]">
        L’Archet n’a pas de serveur : vos progrès, partitions et cours restent sur cet appareil,
        et sur votre Google Drive seulement si vous l’avez relié.{' '}
        <a
          href={privacyPageUrl()}
          target="_blank"
          rel="noopener"
          className="font-semibold text-[#9A3412] underline"
        >
          Lire les règles de confidentialité
        </a>
      </p>

      <div className="mt-4 space-y-3 border-t border-[#E4DBCD] pt-4">
        {step === 'confirm-device' ? (
          <div className="rounded-xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 p-3.5 text-sm text-[#1C1917]">
            <p>
              Tout ce que L’Archet garde sur cet appareil sera effacé : progrès, partitions, cours et
              leurs enregistrements, corbeille, réglages et clé de l’IA. Cela ne peut pas être annulé.
            </p>
            <p className="mt-2 text-xs leading-relaxed text-[#57534E]">
              Attention : la copie de sauvegarde garde vos progrès, partitions, comptes rendus et
              réglages, mais <strong>pas</strong> les enregistrements audio des cours, les images des
              partitions ni la corbeille. Écoutez ou téléchargez d’abord ce que vous voulez garder.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onSaveCopy}
                className="min-h-[40px] rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
              >
                D’abord enregistrer une copie
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void run(onEraseDevice, 'Données effacées.')}
                className="min-h-[40px] rounded-xl bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50"
              >
                Tout effacer
              </button>
              <button
                type="button"
                onClick={() => setStep('idle')}
                className="min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-medium text-[#57534E] hover:bg-[#F2ECE1]"
              >
                Annuler
              </button>
            </div>
          </div>
        ) : step === 'confirm-drive' ? (
          <div className="rounded-xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 p-3.5 text-sm text-[#1C1917]">
            <p>
              La copie de L’Archet sera supprimée de votre Google Drive et L’Archet n’y aura plus
              accès. Les données de cet appareil restent intactes.
            </p>
            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={busy}
                onClick={() =>
                  void run(onDeleteDriveCopy, 'La copie sur Google Drive a été supprimée.')
                }
                className="min-h-[40px] rounded-xl bg-[#B91C1C] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#991B1B] disabled:opacity-50"
              >
                Supprimer la copie Drive
              </button>
              <button
                type="button"
                onClick={() => setStep('idle')}
                className="min-h-[40px] rounded-xl px-3.5 py-2 text-xs font-medium text-[#57534E] hover:bg-[#F2ECE1]"
              >
                Annuler
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setStep('confirm-device')}
              className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#B91C1C]/5"
            >
              Effacer toutes mes données de cet appareil
            </button>
            {driveConnected && (
              <button
                type="button"
                onClick={() => setStep('confirm-drive')}
                className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-xs font-semibold text-[#B91C1C] hover:bg-[#B91C1C]/5"
              >
                Supprimer ma copie sur Google Drive
              </button>
            )}
          </div>
        )}
        {message && <p className="text-xs font-medium text-[#57534E]">{message}</p>}
      </div>
    </div>
  );
};
