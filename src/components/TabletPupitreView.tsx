import {describeLiveCents, describeLiveVolume} from '../services/liveDescriptions';
import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Ear,
  Mic,
  Play,
  RefreshCw,
  Square,
  Sun,
  Tablet,
  Volume2,
  Wifi,
  WifiOff,
} from 'lucide-react';
import {setAppBusy} from '../services/appUpdate';
import {midiToFreq, violinSynth} from '../services/audioEngine';
import QRCode from 'qrcode';
import {
  type PupitreLiveState,
  type PupitreRemoteCommand,
  type PupitreStatus,
  PupitreSyncClient,
} from '../services/pupitreSync';
import {EngravedScore} from './EngravedScore';
import {quarterBeatsPerMeasure} from '../services/notation';
import {QrScanner} from './QrScanner';
import {rangeLabel, rangeShortLabel, type LoopRange} from '../services/loopRange';

/** Boucle affichée par la tablette (un téléphone d'une version plus ancienne n'envoie pas la fin). */
function loopRangeOf(state: {loopMeasure: number | null; loopEndMeasure?: number | null}): LoopRange {
  const start = state.loopMeasure ?? 0;
  return {start, end: state.loopEndMeasure ?? start};
}

interface TabletPupitreViewProps {
  /** Offre WebRTC reçue par l'URL `?pupitre=…` (QR du téléphone lu par l'appareil photo). */
  initialOffer?: string;
  onExit: () => void;
}

export const TabletPupitreView: React.FC<TabletPupitreViewProps> = ({
  initialOffer = '',
  onExit,
}) => {
  const [connectionStatus, setConnectionStatus] = useState<PupitreStatus>('disconnected');
  const [scanning, setScanning] = useState(false);
  const [answerCode, setAnswerCode] = useState<string | null>(null);
  const [answerQrDataUrl, setAnswerQrDataUrl] = useState<string | null>(null);
  const [copiedAnswer, setCopiedAnswer] = useState(false);
  const [liveState, setLiveState] = useState<PupitreLiveState | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [pedalFeedback, setPedalFeedback] = useState<string | null>(null);

  const clientRef = useRef<PupitreSyncClient | null>(null);
  const wakeLockRef = useRef<{release: () => Promise<void>} | null>(null);
  const pedalTimerRef = useRef<number | null>(null);

  const isLinked = connectionStatus === 'connected' || connectionStatus === 'reconnecting';

  // Une mise à jour rechargerait la page et casserait le jumelage (il faudrait refaire les QR codes).
  useEffect(() => {
    setAppBusy('tablette', isLinked);
    return () => setAppBusy('tablette', false);
  }, [isLinked]);

  const flashPedalFeedback = useCallback((label: string) => {
    setPedalFeedback(label);
    if (pedalTimerRef.current !== null) {
      window.clearTimeout(pedalTimerRef.current);
    }
    pedalTimerRef.current = window.setTimeout(() => {
      setPedalFeedback(null);
    }, 1800);
  }, []);

  // Keep tablet screen awake while on the music stand (Screen Wake Lock API)
  useEffect(() => {
    let disposed = false;

    const acquireWakeLock = async () => {
      try {
        const nav = navigator as Navigator & {
          wakeLock?: {request: (type: 'screen') => Promise<{release: () => Promise<void>}>};
        };
        if (!nav.wakeLock || document.visibilityState !== 'visible') return;
        const sentinel = await nav.wakeLock.request('screen');
        if (disposed) {
          await sentinel.release().catch(() => {});
          return;
        }
        wakeLockRef.current = sentinel;
        setWakeLockActive(true);
      } catch {
        setWakeLockActive(false);
      }
    };

    void acquireWakeLock();
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        void acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibilityChange);

    return () => {
      disposed = true;
      document.removeEventListener('visibilitychange', onVisibilityChange);
      if (wakeLockRef.current) {
        void wakeLockRef.current.release().catch(() => {});
        wakeLockRef.current = null;
      }
      if (pedalTimerRef.current !== null) {
        window.clearTimeout(pedalTimerRef.current);
      }
    };
  }, []);

  /** Étape 2 : applique l'offre du téléphone et prépare le QR de réponse. */
  const answerOffer = useCallback(async (scanned: string) => {
    clientRef.current?.disconnect();
    setErrorMsg(null);
    setAnswerCode(null);
    setLiveState(null);
    const client = new PupitreSyncClient('tablet', {
      onStatusChange: (status) => setConnectionStatus(status),
      onStateSync: (state) => setLiveState(state),
      onError: (msg) => {
        if (clientRef.current !== client) return;
        clientRef.current = null;
        setErrorMsg(msg);
        setAnswerCode(null);
      },
    });
    clientRef.current = client;
    try {
      const code = await client.acceptOffer(scanned);
      if (clientRef.current === client) {
        setAnswerCode(code);
        setScanning(false);
      }
    } catch (e) {
      if (clientRef.current === client) {
        client.disconnect();
        clientRef.current = null;
      }
      throw e;
    }
  }, []);

  useEffect(() => {
    if (initialOffer) {
      answerOffer(initialOffer).catch((e: unknown) => {
        setErrorMsg(e instanceof Error ? e.message : 'Code de jumelage illisible.');
      });
    }
    return () => {
      clientRef.current?.disconnect();
      clientRef.current = null;
    };
  }, [initialOffer, answerOffer]);

  // QR de la réponse, à scanner par le téléphone
  useEffect(() => {
    if (!answerCode) {
      setAnswerQrDataUrl(null);
      return;
    }
    void QRCode.toDataURL(answerCode, {
      width: 360,
      margin: 2,
      errorCorrectionLevel: 'L',
      color: {dark: '#1C1917', light: '#FFFDF9'},
    })
      .then(setAnswerQrDataUrl)
      .catch(() => setAnswerQrDataUrl(null));
  }, [answerCode]);

  const copyAnswer = async () => {
    if (!answerCode) return;
    try {
      await navigator.clipboard.writeText(answerCode);
      setCopiedAnswer(true);
      window.setTimeout(() => setCopiedAnswer(false), 2000);
    } catch {
      // ignore
    }
  };

  const sendCommand = useCallback((command: PupitreRemoteCommand, value?: unknown) => {
    clientRef.current?.sendRemoteCommand(command, value);
  }, []);

  const measureNumbers = useMemo(() => {
    if (!liveState?.piece) return [];
    return Array.from(new Set(liveState.piece.notes.map((n) => n.measure))).sort(
      (a, b) => a - b,
    );
  }, [liveState?.piece]);

  const isBusy =
    liveState?.phase === 'countdown' ||
    liveState?.phase === 'listening' ||
    liveState?.phase === 'evaluating';

  // Hands-free Bluetooth pedal (AirTurn, PageFlip, Donner) & keyboard remote shortcuts
  useEffect(() => {
    if (!isLinked || !liveState?.piece) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)
      ) {
        return;
      }
      // Espace / Entrée sur un bouton : c'est ce bouton qu'on active, pas la pédale.
      if ((e.code === 'Space' || e.key === 'Enter') && target && (target.tagName === 'BUTTON' || target.tagName === 'A')) {
        return;
      }

      if (e.code === 'Space' || e.key === 'Enter') {
        e.preventDefault();
        if (liveState.phase === 'countdown' || liveState.phase === 'listening') {
          sendCommand('stop');
          flashPedalFeedback('Pédale · Arrêt');
        } else if (!isBusy) {
          sendCommand('start_phrase');
          flashPedalFeedback(
            liveState.loopMeasure !== null
              ? `Pédale · Boucle ${rangeShortLabel(loopRangeOf(liveState))}`
              : 'Pédale · Lancement phrase',
          );
        }
        return;
      }

      if (e.key === 'ArrowRight' || e.key === 'PageDown') {
        e.preventDefault();
        sendCommand('play_reference');
        flashPedalFeedback(liveState.isPlayingRef ? 'Pédale · Stop référence' : 'Pédale · Référence');
        return;
      }

      if (e.key === 'ArrowLeft' || e.key === 'PageUp') {
        e.preventDefault();
        if (liveState.loopMeasure !== null) {
          sendCommand('select_measure', null);
          flashPedalFeedback('Pédale · Phrase entière');
        } else {
          const targetMeasure =
            liveState.evaluationSummary?.weakestMeasure ?? measureNumbers[0] ?? 1;
          sendCommand('select_measure', targetMeasure);
          flashPedalFeedback(`Pédale · Boucle M.${targetMeasure}`);
        }
        return;
      }

      if (e.key === 'd' || e.key === 'D') {
        e.preventDefault();
        sendCommand('toggle_drone');
        flashPedalFeedback(liveState.droneActive ? 'Clavier · Bourdon coupé' : 'Clavier · Bourdon actif');
        return;
      }

      if (e.key === 'ArrowUp' || e.key === '+' || e.key === '=') {
        e.preventDefault();
        const nextBpm = Math.min(140, liveState.bpm + 4);
        sendCommand('adjust_bpm', nextBpm);
        flashPedalFeedback(`Tempo · ${nextBpm} BPM`);
        return;
      }

      if (e.key === 'ArrowDown' || e.key === '-') {
        e.preventDefault();
        const nextBpm = Math.max(40, liveState.bpm - 4);
        sendCommand('adjust_bpm', nextBpm);
        flashPedalFeedback(`Tempo · ${nextBpm} BPM`);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isLinked, liveState, isBusy, measureNumbers, sendCommand, flashPedalFeedback]);

  return (
    <div className="flex min-h-screen flex-col bg-[#F9F6F0] text-[#1C1917]">
      {/* Top Pupitre Header */}
      <header className="sticky top-0 z-30 border-b border-[#E4DBCD] bg-[#FFFDF9]/95 backdrop-blur-md">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => {
                clientRef.current?.disconnect();
                onExit();
              }}
              className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-1.5 text-xs font-semibold text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap shrink-0"
            >
              <ArrowLeft className="h-4 w-4" />
              Quitter
            </button>
            <div className="min-w-0 truncate">
              <span className="font-display text-base font-semibold text-[#1C1917]">
                L’Archet · Pupitre Tablette
              </span>
            </div>
          </div>

          <div className="flex items-center gap-3 text-xs font-medium shrink-0">
            {wakeLockActive && (
              <span className="hidden items-center gap-1 text-[#57534E] sm:inline-flex">
                <Sun className="h-3.5 w-3.5 text-[#9A3412]" />
                Écran maintenu actif
              </span>
            )}
            {pedalFeedback && (
              <span className="font-mono text-xs font-semibold text-[#9A3412]">
                {pedalFeedback}
              </span>
            )}
            {connectionStatus === 'connected' ? (
              <span className="inline-flex items-center gap-1.5 text-[#15803D]">
                <Wifi className="h-4 w-4" />
                Connecté au téléphone
              </span>
            ) : connectionStatus === 'reconnecting' ? (
              <span className="inline-flex items-center gap-1.5 text-[#B45309]">
                <WifiOff className="h-4 w-4" />
                Liaison instable…
              </span>
            ) : answerCode ? (
              <span className="inline-flex items-center gap-1.5 text-[#B45309]">
                <RefreshCw className="h-3.5 w-3.5 animate-spin" />
                En attente du téléphone
              </span>
            ) : (
              <span className="inline-flex items-center gap-1.5 text-[#57534E]">
                <Tablet className="h-4 w-4" />
                Mode Pupitre
              </span>
            )}
          </div>
        </div>
      </header>

      {/* Main Pupitre Area */}
      <main className="mx-auto flex w-full max-w-7xl flex-1 flex-col px-4 py-6 sm:px-6">
        {!isLinked ? (
          <div className="mx-auto my-auto w-full max-w-md rounded-2xl border border-[#E4DBCD] bg-white p-6 sm:p-8">
            <div className="flex items-center gap-2 text-xs font-semibold text-[#9A3412]">
              <Tablet className="h-4 w-4" />
              Tablette sur le pupitre
            </div>

            {answerCode ? (
              <>
                <h1 className="mt-2 font-display text-2xl font-semibold text-[#1C1917]">
                  Scannez ce code avec le téléphone
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
                  Sur le téléphone, touchez{' '}
                  <strong className="font-semibold text-[#1C1917]">Scanner le code de la tablette</strong>.
                  La partition s’affichera ici dès que la liaison sera établie.
                </p>
                <div className="mt-5 flex justify-center">
                  {answerQrDataUrl ? (
                    <img
                      src={answerQrDataUrl}
                      alt="QR code de réponse à scanner avec le téléphone"
                      className="h-72 w-72 rounded-xl border border-[#E4DBCD] bg-[#FFFDF9] p-1"
                    />
                  ) : (
                    <div className="flex h-72 w-72 items-center justify-center">
                      <RefreshCw className="h-7 w-7 animate-spin text-[#9A3412]" />
                    </div>
                  )}
                </div>
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => void copyAnswer()}
                    className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-white px-3 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#F9F6F0]"
                  >
                    {copiedAnswer ? 'Code copié' : 'Copier le code'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      clientRef.current?.disconnect();
                      clientRef.current = null;
                      setAnswerCode(null);
                      setScanning(true);
                    }}
                    className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-[#F2ECE1] px-3 py-2 text-xs font-semibold text-[#1C1917] hover:bg-[#E4DBCD]"
                  >
                    Recommencer
                  </button>
                </div>
              </>
            ) : scanning ? (
              <div className="mt-4">
                <QrScanner
                  title="Étape 1 · Scanner le téléphone"
                  hint="Visez le code affiché sur le téléphone."
                  onResult={answerOffer}
                  onCancel={() => setScanning(false)}
                />
              </div>
            ) : (
              <>
                <h1 className="mt-2 font-display text-2xl font-semibold text-[#1C1917]">
                  Relier cette tablette au téléphone
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[#57534E]">
                  Reliez d’abord le téléphone et la tablette au même Wi-Fi. Puis, sur le téléphone,
                  ouvrez un exercice dans L’Archet et touchez{' '}
                  <strong className="font-semibold text-[#1C1917]">Partager vers une tablette</strong> :
                  un code apparaît. Scannez-le ici, puis le téléphone scannera à son tour le code de
                  la tablette.
                </p>

                {errorMsg && (
                  <div className="mt-4 rounded-xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 p-3 text-xs text-[#B91C1C]">
                    {errorMsg}
                  </div>
                )}

                <button
                  type="button"
                  disabled={connectionStatus === 'preparing'}
                  onClick={() => {
                    setErrorMsg(null);
                    setScanning(true);
                  }}
                  className="mt-5 flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-4 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#7C2D12] disabled:opacity-50"
                >
                  {connectionStatus === 'preparing' ? (
                    <>
                      <RefreshCw className="h-4 w-4 animate-spin" />
                      Préparation…
                    </>
                  ) : (
                    'Scanner le code du téléphone'
                  )}
                </button>
              </>
            )}
          </div>
        ) : !liveState?.piece ? (
          <div className="mx-auto my-auto max-w-lg rounded-2xl border border-[#E4DBCD] bg-white p-8 text-center">
            <RefreshCw className="mx-auto h-7 w-7 animate-spin text-[#9A3412]" />
            <h2 className="mt-4 font-display text-xl font-semibold text-[#1C1917]">
              Tablette reliée au téléphone
            </h2>
            <p className="mt-2 text-sm text-[#57534E]">
              En attente de la partition depuis votre téléphone…
            </p>
          </div>
        ) : (
          <div className="flex flex-1 flex-col gap-5 pb-24">
            {/* Piece Header Strip */}
            <div className="flex flex-wrap items-end justify-between gap-4 border-b border-[#E4DBCD] pb-4">
              <div>
                <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl">
                  {liveState.piece.title}
                </h1>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 text-sm text-[#57534E]">
                  <span>{liveState.piece.composer || 'Étude technique'}</span>
                  <span aria-hidden="true">·</span>
                  <span>{liveState.piece.keySignature}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    La = {liveState.referenceA4Hz} Hz
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">{liveState.bpm} BPM</span>
                  {liveState.loopMeasure !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-semibold text-[#9A3412]">
                        Boucle {rangeLabel(loopRangeOf(liveState))}
                      </span>
                    </>
                  )}
                </div>
              </div>

              {/* Large Countdown / Live Status Indicator for Stand Readability */}
              {liveState.phase === 'countdown' && (
                <div className="rounded-xl border border-[#9A3412]/40 bg-[#9A3412]/10 px-5 py-2.5 text-right">
                  <div className="text-xs font-semibold text-[#9A3412]">Décompte</div>
                  <div className="font-mono text-3xl font-bold text-[#9A3412] tabular-nums">
                    {liveState.countdownBeat} / {quarterBeatsPerMeasure(liveState.piece.timeSignature)}
                  </div>
                </div>
              )}

              {liveState.phase === 'listening' && (
                <div className="rounded-xl border border-[#E4DBCD] bg-white px-4 py-2">
                  {liveState.pureListeningMode ? (
                    <div className="flex items-center gap-2 text-sm font-medium text-[#9A3412]">
                      <Ear className="h-4 w-4" />
                      Écoute pure en cours…
                    </div>
                  ) : (
                    <div className="flex items-center gap-5 font-mono text-sm tabular-nums">
                      <div>
                        <span className="block text-xs font-sans text-[#57534E]">Note</span>
                        <span className="text-lg font-semibold text-[#1C1917]">
                          {liveState.liveTuner?.noteLabel || '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-xs font-sans text-[#57534E]">Justesse</span>
                        <span className="text-lg font-semibold text-[#1C1917]">
                          {liveState.liveTuner
                            ? liveState.liveTuner.otherNote
                              ? 'Autre note'
                              : describeLiveCents(liveState.liveTuner.cents, liveState.liveTuner.toleranceCents ?? 15)
                            : '—'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-xs font-sans text-[#57534E]">Nuance</span>
                        <span className="text-lg font-semibold text-[#1C1917]">
                          {liveState.liveTuner ? describeLiveVolume(liveState.liveTuner.relativeDb) : '—'}
                        </span>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {liveState.phase === 'evaluating' && (
                <div className="flex items-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2.5 text-sm font-medium text-[#1C1917]">
                  <RefreshCw className="h-4 w-4 animate-spin text-[#9A3412]" />
                  Analyse du professeur…
                </div>
              )}
            </div>

            {/* Large Full-Width Engraved Sheet Music */}
            <div className="w-full">
              <EngravedScore
                piece={liveState.piece}
                activeNoteIndex={liveState.activeNoteIndex}
                loopMeasure={liveState.loopMeasure}
                loopEndMeasure={liveState.loopEndMeasure ?? null}
                noteMetrics={liveState.noteMetrics}
                measuresPerSystem={4}
                onSelectNote={(note) =>
                  violinSynth.playTone({
                    freq: midiToFreq(note.midi, liveState.referenceA4Hz),
                    durationSec: 0.9,
                    dynamic: note.dynamic,
                    articulation: note.articulation,
                    vibrato: note.vibratoTarget,
                  })
                }
              />
            </div>

            {/* Measure Isolation Quick Bar (Remote Control from Stand) */}
            <div className="flex flex-wrap items-center gap-2 rounded-2xl border border-[#E4DBCD] bg-white px-4 py-3">
              <span className="mr-1 text-xs font-medium text-[#57534E]">
                Piloter la zone sur le téléphone :
              </span>
              <button
                type="button"
                onClick={() => sendCommand('select_measure', null)}
                className={`min-h-[40px] rounded-xl px-3.5 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap ${
                  liveState.loopMeasure === null
                    ? 'bg-[#1C1917] text-white'
                    : 'bg-[#F2ECE1] text-[#1C1917] hover:bg-[#E4DBCD]'
                }`}
              >
                Phrase entière
              </button>
              {measureNumbers.map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => sendCommand('select_measure', m)}
                  className={`inline-flex min-h-[40px] min-w-[52px] items-center justify-center rounded-xl px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors tabular-nums whitespace-nowrap ${
                    liveState.loopMeasure !== null &&
                    m >= liveState.loopMeasure &&
                    m <= (liveState.loopEndMeasure ?? liveState.loopMeasure)
                      ? 'bg-[#9A3412] text-white'
                      : 'bg-[#F2ECE1] text-[#1C1917] hover:bg-[#E4DBCD]'
                  }`}
                >
                  M.{m}
                </button>
              ))}
            </div>

            {/* Teacher Results Banner on Tablet */}
            {liveState.phase === 'results' && liveState.evaluationSummary && (
              <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2 text-xs font-semibold">
                      {liveState.evaluationSummary.shouldLoop ? (
                        <>
                          <AlertTriangle className="h-4 w-4 text-[#B45309]" />
                          <span className="text-[#B45309]">
                            Mesure {liveState.evaluationSummary.weakestMeasure} à reprendre
                          </span>
                        </>
                      ) : (
                        <>
                          <CheckCircle2 className="h-4 w-4 text-[#15803D]" />
                          <span className="text-[#15803D]">Phrase validée</span>
                        </>
                      )}
                    </div>
                    <p className="mt-1.5 text-base leading-relaxed text-[#1C1917]">
                      {liveState.evaluationSummary.teacherFeedback}
                    </p>
                  </div>

                  <div className="grid grid-cols-4 gap-3 font-mono text-center tabular-nums">
                    <div className="rounded-xl bg-[#F9F6F0] px-3 py-2">
                      <div className="font-sans text-xs text-[#57534E]">Justesse</div>
                      <div className="text-base font-semibold text-[#1C1917]">
                        {liveState.evaluationSummary.intonationPct}%
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F9F6F0] px-3 py-2">
                      <div className="font-sans text-xs text-[#57534E]">Nuances</div>
                      <div className="text-base font-semibold text-[#1C1917]">
                        {liveState.evaluationSummary.dynamicsPct}%
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F9F6F0] px-3 py-2">
                      <div className="font-sans text-xs text-[#57534E]">Archet</div>
                      <div className="text-base font-semibold text-[#1C1917]">
                        {liveState.evaluationSummary.articulationPct}%
                      </div>
                    </div>
                    <div className="rounded-xl bg-[#F9F6F0] px-3 py-2">
                      <div className="font-sans text-xs text-[#57534E]">Régul.</div>
                      <div className="text-base font-semibold text-[#1C1917]">
                        {liveState.evaluationSummary.stabilityPct}%
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}
      </main>

      {/* Bottom Sticky Remote-Control Dock (when connected with a piece) */}
      {isLinked && liveState?.piece && (
        <div className="fixed right-0 bottom-0 left-0 z-40 border-t border-[#E4DBCD] bg-[#FFFDF9]/95 backdrop-blur-md">
          <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
            <div className="flex flex-1 flex-wrap items-center gap-2.5 sm:flex-initial">
              {liveState.phase === 'countdown' || liveState.phase === 'listening' ? (
                <button
                  type="button"
                  onClick={() => sendCommand('stop')}
                  className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#1C1917] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#292524] whitespace-nowrap sm:flex-initial"
                >
                  <Square className="h-4 w-4 shrink-0" />
                  Arrêter sur le téléphone
                </button>
              ) : (
                <button
                  type="button"
                  disabled={isBusy || !isLinked}
                  onClick={() => sendCommand('start_phrase')}
                  className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#7C2D12] disabled:opacity-50 whitespace-nowrap sm:flex-initial"
                >
                  <Mic className="h-4 w-4 shrink-0" />
                  {liveState.loopMeasure !== null
                    ? `Lancer ${rangeShortLabel(loopRangeOf(liveState))}`
                    : 'Lancer la phrase'}
                </button>
              )}

              <button
                type="button"
                disabled={!isLinked}
                onClick={() => sendCommand('play_reference')}
                className="inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2.5 text-sm font-medium text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-50 whitespace-nowrap sm:flex-initial sm:min-w-[164px]"
              >
                {liveState.isPlayingRef ? (
                  <>
                    <Square className="h-4 w-4 shrink-0 text-[#9A3412]" />
                    Stop référence
                  </>
                ) : (
                  <>
                    <Play className="h-4 w-4 shrink-0 text-[#9A3412]" />
                    Écouter référence
                  </>
                )}
              </button>

              <button
                type="button"
                disabled={!isLinked}
                onClick={() => sendCommand('toggle_drone')}
                className={`inline-flex min-h-[48px] flex-1 items-center justify-center gap-2 rounded-xl border px-4 py-2.5 text-sm font-medium transition-colors disabled:opacity-50 whitespace-nowrap sm:flex-initial sm:min-w-[158px] ${
                  liveState.droneActive
                    ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412]'
                    : 'border-[#E4DBCD] bg-white text-[#1C1917] hover:bg-[#F9F6F0]'
                }`}
              >
                <Volume2 className="h-4 w-4 shrink-0" />
                Bourdon {liveState.droneActive ? 'actif' : 'inactif'}
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={!isLinked}
                onClick={() => sendCommand('adjust_bpm', Math.max(40, liveState.bpm - 4))}
                className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E4DBCD] bg-white font-mono text-sm font-semibold text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-50"
                aria-label="Ralentir de 4 BPM"
              >
                -4
              </button>
              <span className="min-w-[82px] text-center font-mono text-sm font-semibold text-[#1C1917] tabular-nums">
                {liveState.bpm} BPM
              </span>
              <button
                type="button"
                disabled={!isLinked}
                onClick={() => sendCommand('adjust_bpm', Math.min(140, liveState.bpm + 4))}
                className="min-h-[44px] min-w-[44px] rounded-xl border border-[#E4DBCD] bg-white font-mono text-sm font-semibold text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-50"
                aria-label="Accélérer de 4 BPM"
              >
                +4
              </button>
            </div>
          </div>
          <div className="hidden border-t border-[#E4DBCD]/70 bg-[#F9F6F0]/70 px-6 py-1.5 text-center text-xs text-[#57534E] sm:block">
            Pédale Bluetooth / Clavier : Espace Lancer ou arrêter · ← Boucle mesure · → Référence · ↑/↓ Tempo · D Bourdon
          </div>
        </div>
      )}
    </div>
  );
};
