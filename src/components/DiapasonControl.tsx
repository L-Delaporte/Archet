import React, {useEffect, useRef, useState} from 'react';
import {CheckCircle2, Mic, MicOff, Minus, Plus, Volume2} from 'lucide-react';
import {
  DIAPASON_PRESETS,
  MAX_DIAPASON_HZ,
  MIN_DIAPASON_HZ,
} from '../data/curriculum';
import {
  getViolinOpenStrings,
  type LiveAudioFrame,
  ViolinAudioMonitor,
  violinSynth,
} from '../services/audioEngine';
import {describeMicError} from '../services/micErrors';
import type {IntonationMode} from '../types';
import {useWakeLock} from '../hooks/useWakeLock';

interface DiapasonControlProps {
  referenceA4Hz: number;
  calibratedMfDb: number;
  centsTolerance: number;
  intonationMode?: IntonationMode;
  onChangeA4Hz: (hz: number) => void;
  compact?: boolean;
  /** 'tuner' : accordage seul ; 'diapason' : réglage du La seul ; 'all' : les deux. */
  section?: 'all' | 'tuner' | 'diapason';
  /** Accordage seul : ouvre le réglage du diapason (lien « Changer »). */
  onEditDiapason?: () => void;
}

export const DiapasonControl: React.FC<DiapasonControlProps> = ({
  referenceA4Hz,
  calibratedMfDb,
  centsTolerance,
  intonationMode = 'equal',
  onChangeA4Hz,
  compact = false,
  section = 'all',
  onEditDiapason,
}) => {
  const [tunerOn, setTunerOn] = useState(false);
  // Écran allumé pendant que l'accordeur écoute.
  useWakeLock('accordeur', tunerOn);
  const [tunerMode, setTunerMode] = useState<'guided' | 'chromatic'>('guided');
  const [lockedStringMidi, setLockedStringMidi] = useState<number | null>(null); // null = auto-lock
  const [tunedStrings, setTunedStrings] = useState<number[]>([]);
  const [micError, setMicError] = useState<string | null>(null);
  const [liveFrame, setLiveFrame] = useState<LiveAudioFrame | null>(null);
  const [activeDroneMidi, setActiveDroneMidi] = useState<number | null>(null);

  const monitorRef = useRef<ViolinAudioMonitor | null>(null);
  const holdStartRef = useRef<{midi: number; sinceMs: number} | null>(null);

  const strings = getViolinOpenStrings(referenceA4Hz, intonationMode);

  useEffect(() => {
    monitorRef.current?.updateConfig(referenceA4Hz, calibratedMfDb);
    if (activeDroneMidi !== null) {
      violinSynth.startDrone(activeDroneMidi, referenceA4Hz, intonationMode);
    }
  }, [referenceA4Hz, calibratedMfDb, activeDroneMidi, intonationMode]);

  useEffect(() => {
    return () => {
      monitorRef.current?.stop();
      violinSynth.stopDrone();
    };
  }, []);

  const clampHz = (val: number) =>
    Math.max(MIN_DIAPASON_HZ, Math.min(MAX_DIAPASON_HZ, Math.round(val)));

  const [hzDraft, setHzDraft] = useState<string | null>(null);
  const commitHzDraft = () => {
    if (hzDraft === null) return;
    const v = Number(hzDraft);
    if (hzDraft.trim() !== '' && !Number.isNaN(v)) {
      const next = clampHz(v);
      if (next !== referenceA4Hz) onChangeA4Hz(next);
    }
    setHzDraft(null);
  };

  // Determine active target string for guided 4-string tuning
  const detectedString = (() => {
    if (lockedStringMidi !== null) {
      return strings.find((s) => s.midi === lockedStringMidi) ?? strings[2];
    }
    if (!liveFrame?.frequency) return null;
    let best = strings[0];
    let bestCents = Infinity;
    for (const s of strings) {
      const c = Math.abs(1200 * Math.log2(liveFrame.frequency / s.freq));
      if (c < bestCents) {
        bestCents = c;
        best = s;
      }
    }
    return bestCents <= 260 ? best : null;
  })();

  const guidedCentsError =
    detectedString && liveFrame?.frequency
      ? Math.round(1200 * Math.log2(liveFrame.frequency / detectedString.freq))
      : null;

  const guidedTolerance = Math.min(8, Math.max(4, Math.round(centsTolerance * 0.6)));

  // Le micro entend aussi les sons de l'app (bourdon, note de référence) : pendant qu'ils
  // sonnent, une corde ne doit jamais être marquée « accordée » sans que le violon ait joué.
  const refToneUntilRef = useRef(0);
  const appIsSounding = () => activeDroneMidi !== null || performance.now() < refToneUntilRef.current;

  // Auto-mark string as tuned when held steadily within tolerance for 650ms
  useEffect(() => {
    if (
      !tunerOn ||
      tunerMode !== 'guided' ||
      !detectedString ||
      guidedCentsError === null ||
      appIsSounding()
    ) {
      holdStartRef.current = null;
      return;
    }
    if (Math.abs(guidedCentsError) <= guidedTolerance) {
      const now = performance.now();
      if (!holdStartRef.current || holdStartRef.current.midi !== detectedString.midi) {
        holdStartRef.current = {midi: detectedString.midi, sinceMs: now};
      } else if (now - holdStartRef.current.sinceMs >= 650) {
        setTunedStrings((prev) =>
          prev.includes(detectedString.midi) ? prev : [...prev, detectedString.midi],
        );
      }
    } else {
      holdStartRef.current = null;
    }
  }, [tunerOn, tunerMode, detectedString, guidedCentsError, guidedTolerance]);

  const handleToggleTuner = async () => {
    setMicError(null);
    if (tunerOn) {
      monitorRef.current?.stop();
      monitorRef.current = null;
      setTunerOn(false);
      setLiveFrame(null);
      return;
    }
    try {
      const monitor = new ViolinAudioMonitor({
        referenceA4Hz,
        calibratedMfDb,
        onFrame: (frame) => setLiveFrame(frame),
      });
      await monitor.start();
      monitorRef.current = monitor;
      setTunerOn(true);
    } catch (err) {
      setMicError(describeMicError(err));
    }
  };

  const handleStringClick = (midi: number, freq: number) => {
    if (tunerOn && tunerMode === 'guided') {
      setLockedStringMidi((prev) => (prev === midi ? null : midi));
    }
    if (activeDroneMidi === midi) {
      violinSynth.stopDrone();
      setActiveDroneMidi(null);
    } else {
      violinSynth.playTone({freq, durationSec: 1.5, dynamic: 'mf', articulation: 'detache'});
      refToneUntilRef.current = performance.now() + 1900;
    }
  };

  const handleToggleDrone = (midi: number) => {
    if (activeDroneMidi === midi) {
      violinSynth.stopDrone();
      setActiveDroneMidi(null);
    } else {
      violinSynth.startDrone(midi, referenceA4Hz, intonationMode);
      setActiveDroneMidi(midi);
    }
  };

  const activeCents =
    tunerMode === 'guided' && guidedCentsError !== null
      ? guidedCentsError
      : (liveFrame?.cents ?? 0);
  const activeTol = tunerMode === 'guided' ? guidedTolerance : centsTolerance;

  const needleOffsetPct = liveFrame?.frequency
    ? Math.max(-50, Math.min(50, activeCents)) + 50
    : 50;

  const isInTune =
    liveFrame?.frequency !== null &&
    liveFrame !== null &&
    Math.abs(activeCents) <= activeTol;

  // Lecteur d'écran : l'aiguille n'est pas lisible. On annonce en mots, au plus toutes les
  // 2 secondes et seulement quand le conseil change ; une corde accordée est dite aussitôt.
  const [spoken, setSpoken] = useState('');
  const lastSpokenAt = useRef(0);
  const liveAdvice = !tunerOn || !liveFrame?.frequency
    ? ''
    : tunerMode === 'guided'
      ? detectedString
        ? `${detectedString.label} : ${isInTune ? 'juste' : activeCents > 0 ? 'trop haut, détendez' : 'trop bas, tendez'}`
        : ''
      : `${liveFrame.noteLabel} : ${isInTune ? 'juste' : activeCents > 0 ? 'trop haut' : 'trop bas'}`;
  useEffect(() => {
    if (!liveAdvice || liveAdvice === spoken) return;
    // Trop tôt après la dernière annonce : on la reporte (le dernier conseil gagne).
    const wait = Math.max(0, 2000 - (performance.now() - lastSpokenAt.current));
    const t = window.setTimeout(() => {
      lastSpokenAt.current = performance.now();
      setSpoken(liveAdvice);
    }, wait);
    return () => window.clearTimeout(t);
  }, [liveAdvice, spoken]);
  const tunedCount = useRef(0);
  useEffect(() => {
    if (tunedStrings.length > tunedCount.current) {
      const midi = tunedStrings[tunedStrings.length - 1];
      const label = strings.find((x) => x.midi === midi)?.label ?? '';
      lastSpokenAt.current = performance.now();
      setSpoken(tunedStrings.length === 4 ? `${label} accordée. Les 4 cordes sont accordées.` : `${label} accordée.`);
    }
    tunedCount.current = tunedStrings.length;
  }, [tunedStrings]);

  return (
    <div
      className={
        section === 'diapason' ? '' : 'rounded-2xl border border-[#E4DBCD] bg-white p-4 sm:p-6'
      }
    >
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h3 className="font-display text-lg font-semibold text-[#1C1917]">
            {section === 'tuner'
              ? 'Accorder mon violon'
              : section === 'diapason'
                ? `La de référence : ${referenceA4Hz} Hz`
                : 'Diapason & accordage'}
          </h3>
          <p className="mt-1 text-xs text-[#57534E]">
            {section === 'tuner' ? (
              <>
                Avec le La à <span className="font-mono tabular-nums">{referenceA4Hz} Hz</span>
                {onEditDiapason && (
                  <>
                    {' · '}
                    <button
                      type="button"
                      onClick={onEditDiapason}
                      className="inline-flex min-h-[44px] items-center px-1 font-semibold text-[#9A3412] hover:underline"
                    >
                      Changer
                    </button>
                  </>
                )}
              </>
            ) : section === 'diapason' ? (
              'La plupart des orchestres et des professeurs utilisent 440 ou 442 Hz. En cas de doute, gardez 440 Hz.'
            ) : (
              <>
                Réglage libre au Hz près ({MIN_DIAPASON_HZ}–{MAX_DIAPASON_HZ} Hz) ·{' '}
                {intonationMode === 'expressive' ? 'Quintes pures' : 'Tempérament égal'}
              </>
            )}
          </p>
        </div>
        <button
          type="button"
          onClick={() =>
            violinSynth.playTone({
              freq: referenceA4Hz,
              durationSec: 1.6,
              dynamic: 'mf',
              articulation: 'detache',
            })
          }
          className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-2 text-sm font-medium text-[#1C1917] transition-colors hover:bg-[#F2ECE1] whitespace-nowrap shrink-0 ${
            compact ? 'w-full' : 'w-full sm:w-auto'
          }`}
        >
          <Volume2 className="h-4 w-4 shrink-0 text-[#9A3412]" />
          Écouter La {referenceA4Hz} Hz
        </button>
      </div>

      {section !== 'tuner' && (
      <>
      {/* Presets 415 / 432 / 440 / 442 */}
      <div
        className={`mt-4 grid grid-cols-2 gap-2 ${compact ? '' : 'sm:grid-cols-4'}`}
      >
        {DIAPASON_PRESETS.map((preset) => {
          const active = referenceA4Hz === preset.hz;
          return (
            <button
              key={preset.hz}
              type="button"
              onClick={() => onChangeA4Hz(preset.hz)}
              aria-pressed={active}
              className={`flex min-h-[48px] w-full min-w-0 flex-col items-start justify-center rounded-xl border px-3 py-2 text-left transition-colors ${
                active
                  ? 'border-[#9A3412] bg-[#9A3412] text-white'
                  : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917] hover:bg-[#F2ECE1]'
              }`}
            >
              <span className="font-mono text-sm font-semibold tabular-nums">{preset.label}</span>
              <span
                className={`w-full truncate text-xs ${active ? 'text-white/80' : 'text-[#57534E]'}`}
              >
                {preset.subtitle}
              </span>
            </button>
          );
        })}
      </div>

      {/* Fine 1 Hz adjuster */}
      <div className="mt-4 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3.5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-medium text-[#57534E]">Réglage fin au Hz près</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => onChangeA4Hz(clampHz(referenceA4Hz - 1))}
              aria-label="Diminuer le diapason d'un Hertz"
              className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#E4DBCD] bg-white text-[#1C1917] transition-colors hover:bg-[#F2ECE1]"
            >
              <Minus className="h-4 w-4" />
            </button>
            <div className="flex items-center rounded-lg border border-[#E4DBCD] bg-white px-2.5 py-1.5 focus-within:ring-2 focus-within:ring-[#9A3412]">
              <input
                type="number"
                inputMode="numeric"
                min={MIN_DIAPASON_HZ}
                max={MAX_DIAPASON_HZ}
                step={1}
                value={hzDraft ?? String(referenceA4Hz)}
                // La saisie reste libre pendant la frappe (taper « 442 » passe par « 4 » et « 44 ») ;
                // la valeur n'est bornée et enregistrée qu'à la validation.
                onChange={(e) => setHzDraft(e.target.value)}
                onBlur={commitHzDraft}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') commitHzDraft();
                  if (e.key === 'Escape') {
                    // Annule la saisie sans fermer la fenêtre du diapason.
                    e.nativeEvent.stopPropagation();
                    setHzDraft(null);
                  }
                }}
                aria-label="Fréquence du La de référence en Hertz"
                className="w-14 bg-transparent text-center font-mono text-base font-semibold text-[#1C1917] tabular-nums focus:outline-none"
              />
              <span className="font-mono text-xs text-[#57534E]">Hz</span>
            </div>
            <button
              type="button"
              onClick={() => onChangeA4Hz(clampHz(referenceA4Hz + 1))}
              aria-label="Augmenter le diapason d'un Hertz"
              className="flex h-11 w-11 items-center justify-center rounded-lg border border-[#E4DBCD] bg-white text-[#1C1917] transition-colors hover:bg-[#F2ECE1]"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>
        <div className="mt-3 flex items-center gap-3">
          <span className="font-mono text-xs text-[#57534E] tabular-nums">{MIN_DIAPASON_HZ}</span>
          <input
            type="range"
            min={MIN_DIAPASON_HZ}
            max={MAX_DIAPASON_HZ}
            step={1}
            value={referenceA4Hz}
            onChange={(e) => onChangeA4Hz(clampHz(Number(e.target.value)))}
            aria-label="Curseur du diapason en Hertz"
            className="h-2 w-full cursor-pointer accent-[#9A3412]"
          />
          <span className="font-mono text-xs text-[#57534E] tabular-nums">{MAX_DIAPASON_HZ}</span>
        </div>
      </div>

      </>
      )}

      {section !== 'diapason' && (
      <>
      {/* 4 Violin open strings (Interactive reference + Guided tuning status) */}
      <div
        className={`mt-4 grid grid-cols-2 gap-2 ${compact ? '' : 'sm:grid-cols-4'}`}
      >
        {strings.map((s) => {
          const isDrone = activeDroneMidi === s.midi;
          const isTuned = tunedStrings.includes(s.midi);
          const isTarget = tunerOn && tunerMode === 'guided' && detectedString?.midi === s.midi;
          const isLocked = lockedStringMidi === s.midi;
          return (
            <div
              key={s.midi}
              className={`flex min-w-0 flex-col justify-between rounded-xl border p-2.5 transition-colors ${
                isTarget
                  ? 'border-[#9A3412] bg-[#9A3412]/5'
                  : isTuned
                    ? 'border-[#15803D]/50 bg-[#15803D]/5'
                    : 'border-[#E4DBCD] bg-white'
              }`}
            >
              <button
                type="button"
                onClick={() => handleStringClick(s.midi, s.freq)}
                className="w-full text-left transition-colors hover:text-[#9A3412]"
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-sm font-semibold text-[#1C1917]">{s.label}</span>
                  {isTuned && (
                    <>
                      <CheckCircle2 className="h-4 w-4 shrink-0 text-[#15803D]" aria-hidden="true" />
                      <span className="sr-only">, accordée</span>
                    </>
                  )}
                </div>
                <div className="font-mono text-xs text-[#57534E] tabular-nums">
                  {s.freq.toFixed(1)} Hz
                </div>
                {isLocked && tunerOn && (
                  <div className="mt-0.5 text-xs font-medium text-[#9A3412]">Verrouillée</div>
                )}
              </button>
              <button
                type="button"
                onClick={() => handleToggleDrone(s.midi)}
                aria-pressed={isDrone}
                aria-label={`Bourdon ${s.label}`}
                className={`mt-2 flex min-h-[44px] w-full min-w-0 items-center justify-center rounded-lg px-2 py-1 text-xs font-medium transition-colors whitespace-nowrap ${
                  isDrone
                    ? 'bg-[#9A3412] text-white'
                    : 'bg-[#F2ECE1] text-[#1C1917] hover:bg-[#E4DBCD]'
                }`}
              >
                <span className="truncate">{isDrone ? 'Stop bourdon' : 'Bourdon'}</span>
              </button>
            </div>
          );
        })}
      </div>

      {/* Live Microphone Tuner — now available in both compact & full modes */}
      <div className="mt-5 border-t border-[#E4DBCD] pt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <div className="text-sm font-semibold text-[#1C1917]">
              {compact ? 'Accordage guidé Sol–Ré–La–Mi' : 'Accordeur temps réel'}
            </div>
            <div className="text-xs text-[#57534E]">
              {tunedStrings.length === 4
                ? 'Les 4 cordes sont accordées.'
                : `${tunedStrings.length}/4 cordes accordées · écart permis : ${activeTol} centièmes de demi-ton`}
            </div>
          </div>
          <button
            type="button"
            onClick={handleToggleTuner}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 py-2 text-sm font-medium transition-colors whitespace-nowrap shrink-0 ${
              compact ? 'w-full' : 'w-full sm:w-auto'
            } ${
              tunerOn
                ? 'bg-[#1C1917] text-white hover:bg-[#292524]'
                : 'bg-[#9A3412] text-white hover:bg-[#7C2D12]'
            }`}
          >
            {tunerOn ? <MicOff className="h-4 w-4 shrink-0" /> : <Mic className="h-4 w-4 shrink-0" />}
            {tunerOn ? 'Couper l’accordeur' : 'Accorder mon violon'}
          </button>
        </div>

        {tunerOn && activeDroneMidi !== null && (
          <p className="mt-3 rounded-xl bg-[#FEF3C7] px-3 py-2 text-sm text-[#78350F]" role="status">
            Le bourdon sonne : l’accordeur l’entend aussi. Coupez-le pour accorder une corde.
          </p>
        )}
        {tunerOn && tunedStrings.length < 4 && (
          <p className="mt-3 text-xs text-[#57534E]">
            Une corde à la fois : si deux cordes sonnent ensemble, l’accordeur entend une note qui n’existe pas.
          </p>
        )}
        {micError && (
          <p className="mt-3 rounded-lg border border-[#B91C1C]/30 bg-[#B91C1C]/5 px-3 py-2 text-xs text-[#B91C1C]">
            {micError}
          </p>
        )}

        {tunerOn && (
          <div className="mt-4 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4">
            {/* Guided vs Chromatic mode segmented switch */}
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <div className="grid w-full grid-cols-2 gap-1 rounded-lg bg-[#E4DBCD]/60 p-1">
                <button
                  type="button"
                  onClick={() => setTunerMode('guided')}
                  aria-pressed={tunerMode === 'guided'}
                  className={`min-w-0 truncate rounded-md px-2.5 py-1.5 text-center text-xs font-medium transition-colors ${
                    tunerMode === 'guided'
                      ? 'bg-white text-[#1C1917] shadow-sm'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  Guidé 4 cordes
                </button>
                <button
                  type="button"
                  onClick={() => setTunerMode('chromatic')}
                  aria-pressed={tunerMode === 'chromatic'}
                  className={`min-w-0 truncate rounded-md px-2.5 py-1.5 text-center text-xs font-medium transition-colors ${
                    tunerMode === 'chromatic'
                      ? 'bg-white text-[#1C1917] shadow-sm'
                      : 'text-[#57534E] hover:text-[#1C1917]'
                  }`}
                >
                  Chromatique
                </button>
              </div>
              {tunerMode === 'guided' && lockedStringMidi !== null && (
                <button
                  type="button"
                  onClick={() => setLockedStringMidi(null)}
                  className="text-xs font-medium text-[#9A3412] hover:underline whitespace-nowrap"
                >
                  Détection auto
                </button>
              )}
            </div>

            <div className="flex items-baseline justify-between gap-4">
              <div>
                <div className="font-display text-3xl font-semibold text-[#1C1917] tabular-nums">
                  {tunerMode === 'guided'
                    ? detectedString
                      ? detectedString.label
                      : 'Jouez une corde…'
                    : liveFrame?.frequency
                      ? liveFrame.noteLabel
                      : 'En écoute…'}
                </div>
                <div className="mt-0.5 font-mono text-xs text-[#57534E] tabular-nums">
                  {liveFrame?.frequency
                    ? `${liveFrame.frequency.toFixed(1)} Hz · ${activeCents > 0 ? '+' : ''}${activeCents} cents`
                    : 'Frottez doucement Sol, Ré, La ou Mi à vide'}
                </div>
              </div>
              {liveFrame?.frequency && (
                <div
                  className={`text-sm font-semibold ${
                    isInTune
                      ? 'text-[#15803D]'
                      : Math.abs(activeCents) <= activeTol * 2
                        ? 'text-[#B45309]'
                        : 'text-[#B91C1C]'
                  }`}
                >
                  {isInTune
                    ? '✓ Juste'
                    : tunerMode === 'guided'
                      ? activeCents > 0
                        ? '↓ Détendre'
                        : '↑ Tendre'
                      : activeCents > 0
                        ? '▲ Trop haut'
                        : '▼ Trop bas'}
                </div>
              )}
            </div>

            <p className="sr-only" aria-live="polite">
              {spoken}
            </p>
            <div className="relative mt-4 h-3 w-full overflow-hidden rounded-full bg-[#E4DBCD]" aria-hidden="true">
              {/* Green tolerance zone */}
              <div
                className="absolute top-0 bottom-0 bg-[#15803D]/25"
                style={{
                  left: `${50 - activeTol}%`,
                  width: `${activeTol * 2}%`,
                }}
              />
              <div className="absolute top-0 bottom-0 left-1/2 w-0.5 -translate-x-1/2 bg-[#15803D]" />
              <div
                className="absolute top-1/2 h-4 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-sm transition-transform duration-75"
                style={{
                  left: `${needleOffsetPct}%`,
                  backgroundColor: !liveFrame?.frequency
                    ? '#78716C'
                    : isInTune
                      ? '#15803D'
                      : '#9A3412',
                }}
              />
            </div>
            <div className="mt-1.5 flex justify-between font-mono text-xs text-[#57534E] tabular-nums" aria-hidden="true">
              <span>-50 c (trop bas)</span>
              <span>0 c (La {referenceA4Hz} Hz)</span>
              <span>+50 c (trop haut)</span>
            </div>

            {tunedStrings.length > 0 && (
              <div className="mt-3 flex items-center justify-between text-xs text-[#57534E]">
                <span>
                  Cordes validées :{' '}
                  {strings
                    .filter((s) => tunedStrings.includes(s.midi))
                    .map((s) => s.shortName)
                    .join(' · ')}
                </span>
                <button
                  type="button"
                  onClick={() => setTunedStrings([])}
                  className="text-[#9A3412] hover:underline"
                >
                  Réinitialiser
                </button>
              </div>
            )}
          </div>
        )}
      </div>
      </>
      )}
    </div>
  );
};
