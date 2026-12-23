import React, {useEffect, useRef, useState} from 'react';
import {Camera, ChevronLeft, ChevronRight, Crop, FileMusic, FileText, ShieldCheck, WandSparkles, X} from 'lucide-react';
import {setAppBusy} from '../services/appUpdate';
import {isPdfFile, openPdfSession, parseMusicXmlOrMxlFile, type PdfSession, renderImageFileToCanvas} from '../services/scoreFiles';
import type {Conversion, ConvertProgress, CropRegionPct} from '../services/omr/convert';
import type {ScorePiece} from '../types';
import {KEY_CHOICES, parseTime, TIME_CHOICES} from './ScoreEditor';

const WHOLE_PAGE: CropRegionPct = {topPct: 0, bottomPct: 100, leftPct: 0, rightPct: 100};
const fieldClass =
  'mt-1 w-full rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none';
const pageFieldClass =
  'w-16 rounded-lg border border-[#E4DBCD] bg-white px-2 py-1.5 text-center font-mono text-sm font-semibold text-[#1C1917] tabular-nums focus:border-[#9A3412] focus:outline-none';

interface Staged {
  kind: 'pdf-local' | 'photo-local';
  session: PdfSession | null;
  /** Photo entière, en pleine finesse. */
  photo: HTMLCanvasElement | null;
  pageCount: number;
}

interface ScoreImportProps {
  onReady: (pieces: ScorePiece[], conversion: Conversion | null) => void;
}

export const ScoreImport: React.FC<ScoreImportProps> = ({onReady}) => {
  const [staged, setStaged] = useState<Staged | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [page, setPage] = useState(1);
  const [from, setFrom] = useState(1);
  const [to, setTo] = useState(1);
  const [title, setTitle] = useState('');
  const [time, setTime] = useState('auto');
  const [keySig, setKeySig] = useState('auto');
  const [split, setSplit] = useState(true);
  const [crop, setCrop] = useState<CropRegionPct>(WHOLE_PAGE);
  const [showCrop, setShowCrop] = useState(false);
  const [opening, setOpening] = useState<string | null>(null);
  const [progress, setProgress] = useState<ConvertProgress | null>(null);
  const [error, setError] = useState<string | null>(null);

  const pdfInput = useRef<HTMLInputElement | null>(null);
  const cameraInput = useRef<HTMLInputElement | null>(null);
  const xmlInput = useRef<HTMLInputElement | null>(null);
  const abort = useRef<AbortController | null>(null);
  const stagedRef = useRef<Staged | null>(null);
  stagedRef.current = staged;

  const busy = opening !== null || progress !== null;
  // Pas de rechargement pour mise à jour pendant une conversion.
  useEffect(() => {
    setAppBusy('conversion', busy);
    return () => setAppBusy('conversion', false);
  }, [busy]);
  useEffect(
    () => () => {
      abort.current?.abort();
      void stagedRef.current?.session?.close();
    },
    [],
  );

  const clear = () => {
    void staged?.session?.close();
    setStaged(null);
    setPreviewUrl(null);
    setCrop(WHOLE_PAGE);
    setShowCrop(false);
    setTime('auto');
    setKeySig('auto');
    setSplit(true);
    setError(null);
  };

  const choose = async (file: File | undefined) => {
    if (!file) return;
    clear();
    const name = file.name.toLowerCase();
    setTitle(file.name.replace(/\.(pdf|png|jpe?g|webp|heic|bmp|musicxml|xml|mxl)$/i, ''));
    try {
      if (/\.(musicxml|xml|mxl)$/.test(name)) {
        setOpening('Lecture du fichier MusicXML…');
        onReady([await parseMusicXmlOrMxlFile(file)], null);
        return;
      }
      if (await isPdfFile(file)) {
        setOpening('Ouverture du PDF…');
        const session = await openPdfSession(file);
        const canvas = await session.renderPage(1);
        setStaged({kind: 'pdf-local', session, photo: null, pageCount: session.pageCount});
        setPreviewUrl(canvas.toDataURL('image/jpeg', 0.85));
        setPage(1);
        setFrom(1);
        // Un morceau tient en quelques pages ; dans un recueil, on choisit.
        setTo(session.pageCount <= 6 ? session.pageCount : 1);
        return;
      }
      if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|heic|bmp)$/.test(name)) {
        setOpening('Ouverture de la photo…');
        const photo = await renderImageFileToCanvas(file);
        setStaged({kind: 'photo-local', session: null, photo, pageCount: 1});
        setPreviewUrl(photo.toDataURL('image/jpeg', 0.8));
        setPage(1);
        setFrom(1);
        setTo(1);
        return;
      }
      setError('Ce format n’est pas pris en charge. Choisissez un PDF, une photo ou un fichier MusicXML (.mxl, .musicxml, .xml).');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Ce fichier n’a pas pu être ouvert.');
    } finally {
      setOpening(null);
    }
  };

  const showPage = async (next: number) => {
    if (!staged?.session) return;
    const n = Math.max(1, Math.min(staged.pageCount, Math.round(next)));
    setOpening(`Affichage de la page ${n}…`);
    setError(null);
    try {
      const canvas = await staged.session.renderPage(n);
      setPreviewUrl(canvas.toDataURL('image/jpeg', 0.85));
      // Tant qu'une seule page est choisie, le choix suit la page affichée.
      if (from === to) {
        setFrom(n);
        setTo(n);
      }
      setPage(n);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Cette page n’a pas pu être affichée.');
    } finally {
      setOpening(null);
    }
  };

  const convert = async () => {
    if (!staged) return;
    setError(null);
    const controller = new AbortController();
    abort.current = controller;
    const pages = Array.from({length: to - from + 1}, (_, i) => from + i);
    setProgress({phase: 'download', fraction: 0, page: from, done: 0, pages: pages.length, staves: 0});
    const cropped = crop.topPct > 0 || crop.bottomPct < 100 || crop.leftPct > 0 || crop.rightPct < 100;
    try {
      const {convertScore} = await import('../services/omr/convert');
      const {session, photo} = staged;
      const conversion = await convertScore(
        {
          kind: staged.kind,
          title,
          pages,
          partial: pages.length < staged.pageCount,
          render: async (n, longSide) => {
            if (session) return session.renderPage(n, longSide);
            // Copie : la page est libérée après lecture, et la photo doit resservir.
            const k = Math.min(1, longSide / Math.max(photo!.width, photo!.height));
            const copy = document.createElement('canvas');
            copy.width = Math.round(photo!.width * k);
            copy.height = Math.round(photo!.height * k);
            const ctx = copy.getContext('2d', {willReadFrequently: true});
            if (ctx) {
              ctx.imageSmoothingQuality = 'high';
              ctx.drawImage(photo!, 0, 0, copy.width, copy.height);
            }
            return copy;
          },
        },
        {
          time: time === 'auto' ? null : parseTime(time),
          sharpsOrFlats: keySig === 'auto' ? null : Number(keySig),
          split,
          crop: cropped ? crop : undefined,
          signal: controller.signal,
          onProgress: setProgress,
        },
      );
      onReady(
        conversion.pieces.map((c) => c.piece),
        conversion,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'La conversion a échoué.');
    } finally {
      abort.current = null;
      setProgress(null);
    }
  };

  const several = staged !== null && staged.pageCount > 1;
  const pick = (ref: React.RefObject<HTMLInputElement | null>, accept: string, camera = false) => (
    <input
      ref={ref}
      type="file"
      accept={accept}
      capture={camera ? 'environment' : undefined}
      onChange={(e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        void choose(f);
      }}
      className="hidden"
    />
  );
  const sourceButton = (label: string, hint: string, Icon: typeof FileText, onClick: () => void) => (
    <button
      type="button"
      onClick={onClick}
      disabled={busy}
      className="flex min-h-[76px] flex-col items-start justify-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4 text-left transition-colors hover:bg-[#F2ECE1] disabled:opacity-50"
    >
      <Icon className="h-5 w-5 text-[#9A3412]" />
      <span className="mt-2 text-sm font-semibold text-[#1C1917]">{label}</span>
      <span className="text-xs text-[#57534E]">{hint}</span>
    </button>
  );
  const slider = (label: string, key: keyof CropRegionPct, min: number, max: number) => (
    <label className="block">
      <span className="text-[#57534E]">
        {label} ({crop[key]} %)
      </span>
      <input
        type="range"
        min={min}
        max={max}
        value={crop[key]}
        onChange={(e) => setCrop((c) => ({...c, [key]: Number(e.target.value)}))}
        className="mt-1 w-full accent-[#9A3412]"
      />
    </label>
  );

  return (
    <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
      <h2 className="font-display text-lg font-semibold text-[#1C1917]">Convertir une partition</h2>
      <p className="mt-1 flex items-start gap-1.5 text-sm text-[#57534E]">
        <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" />
        La page est lue sur votre appareil et n’est envoyée nulle part.
      </p>

      {pick(pdfInput, '.pdf,application/pdf,image/*')}
      {pick(cameraInput, 'image/*', true)}
      {pick(xmlInput, '.musicxml,.xml,.mxl,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml,application/xml,text/xml')}

      <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
        {sourceButton('PDF ou image', 'Partition imprimée, scannée ou non', FileText, () => pdfInput.current?.click())}
        {sourceButton('Prendre une photo', 'Page bien à plat et bien éclairée', Camera, () => cameraInput.current?.click())}
        {sourceButton('Fichier MusicXML', 'MuseScore, Dorico, Finale : lecture exacte', FileMusic, () => xmlInput.current?.click())}
      </div>

      {opening && <p className="mt-4 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-3 text-sm text-[#1C1917]">{opening}</p>}

      {error && (
        <p role="alert" className="mt-4 rounded-xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 px-4 py-3 text-sm text-[#B91C1C]">
          {error}
        </p>
      )}

      {staged && previewUrl && (
        <div className="mt-5 space-y-4 border-t border-[#E4DBCD] pt-5">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
            <label className="block sm:col-span-2">
              <span className="text-xs font-medium text-[#57534E]">Titre</span>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Ex. Sonate en Sol mineur" className={fieldClass} />
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[#57534E]">Armure</span>
              <select value={keySig} onChange={(e) => setKeySig(e.target.value)} className={fieldClass}>
                <option value="auto">Lue sur la page</option>
                {KEY_CHOICES.map((k) => (
                  <option key={k.value} value={k.value}>
                    {k.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-xs font-medium text-[#57534E]">Chiffrage</span>
              <select value={time} onChange={(e) => setTime(e.target.value)} className={fieldClass}>
                <option value="auto">Lu sur la page</option>
                {TIME_CHOICES.map((t) => (
                  <option key={t} value={t}>
                    {t}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {several && (
            <div className="space-y-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4 text-sm text-[#1C1917]">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
                <label className="flex items-center gap-2">
                  Pages à convertir : de
                  <input
                    type="number"
                    min={1}
                    max={staged.pageCount}
                    value={from}
                    onChange={(e) => {
                      const v = Math.max(1, Math.min(staged.pageCount, Number(e.target.value) || 1));
                      setFrom(v);
                      if (to < v) setTo(v);
                    }}
                    className={pageFieldClass}
                  />
                </label>
                <label className="flex items-center gap-2">
                  à
                  <input
                    type="number"
                    min={from}
                    max={staged.pageCount}
                    value={to}
                    onChange={(e) => setTo(Math.max(from, Math.min(staged.pageCount, Number(e.target.value) || from)))}
                    className={pageFieldClass}
                  />
                  <span className="text-[#57534E]">sur {staged.pageCount}</span>
                </label>
                <button
                  type="button"
                  onClick={() => {
                    setFrom(page);
                    setTo(page);
                  }}
                  className="min-h-[44px] rounded-lg border border-[#E4DBCD] bg-white px-3 text-xs font-medium hover:bg-[#F2ECE1]"
                >
                  Seulement la page affichée
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setFrom(1);
                    setTo(staged.pageCount);
                  }}
                  className="min-h-[44px] rounded-lg border border-[#E4DBCD] bg-white px-3 text-xs font-medium hover:bg-[#F2ECE1]"
                >
                  Tout le document
                </button>
              </div>
            </div>
          )}

          <label className="flex min-h-[44px] cursor-pointer items-center gap-2 text-sm text-[#1C1917]">
            <input type="checkbox" checked={split} onChange={(e) => setSplit(e.target.checked)} className="h-4 w-4 accent-[#9A3412]" />
            Faire un morceau à part de chaque étude ou mouvement
          </label>

          <div className="flex flex-wrap items-center justify-between gap-2">
            {several ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={page <= 1 || busy}
                  onClick={() => void showPage(page - 1)}
                  aria-label="Page précédente"
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4DBCD] bg-white text-[#1C1917] disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
                <span className="text-sm text-[#1C1917] tabular-nums">
                  Page {page} sur {staged.pageCount}
                </span>
                <button
                  type="button"
                  disabled={page >= staged.pageCount || busy}
                  onClick={() => void showPage(page + 1)}
                  aria-label="Page suivante"
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4DBCD] bg-white text-[#1C1917] disabled:opacity-40"
                >
                  <ChevronRight className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <span />
            )}
            <button
              type="button"
              onClick={() => setShowCrop((v) => !v)}
              aria-expanded={showCrop}
              className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${
                showCrop ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412]' : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917]'
              }`}
            >
              <Crop className="h-3.5 w-3.5" />
              Ne lire qu’une partie de la page
            </button>
          </div>

          {showCrop && (
            <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3 text-xs sm:grid-cols-4">
              {slider('Haut', 'topPct', 0, 90)}
              {slider('Bas', 'bottomPct', Math.min(95, crop.topPct + 5), 100)}
              {slider('Gauche', 'leftPct', 0, 25)}
              {slider('Droite', 'rightPct', 75, 100)}
            </div>
          )}

          <div className="max-h-80 overflow-auto rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-2">
            <div className="relative mx-auto w-full max-w-3xl">
              <img src={previewUrl} alt="Page de partition à convertir" className="block h-auto w-full" />
              {showCrop && (
                <div
                  className="pointer-events-none absolute border-2 border-dashed border-[#9A3412] bg-[#9A3412]/10"
                  style={{top: `${crop.topPct}%`, bottom: `${100 - crop.bottomPct}%`, left: `${crop.leftPct}%`, right: `${100 - crop.rightPct}%`}}
                />
              )}
            </div>
          </div>

          {progress ? (
            <div className="space-y-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-3 text-sm text-[#1C1917]" aria-live="polite">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  {progress.phase === 'download'
                    ? 'Préparation du lecteur de partitions (téléchargé une seule fois)…'
                    : `Lecture de la page ${progress.page}${progress.pages > 1 ? ` (${progress.done + 1} sur ${progress.pages})` : ''}…`}
                </span>
                <button
                  type="button"
                  onClick={() => abort.current?.abort()}
                  disabled={progress.phase === 'download'}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-lg border border-[#B91C1C]/30 bg-white px-2.5 text-xs font-semibold text-[#B91C1C] hover:bg-[#B91C1C]/5 disabled:opacity-40"
                >
                  <X className="h-3.5 w-3.5" />
                  {progress.done > 0 ? 'S’arrêter là' : 'Arrêter'}
                </button>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#E4DBCD]">
                <div className="h-full rounded-full bg-[#9A3412] transition-all duration-200" style={{width: `${Math.round(progress.fraction * 100)}%`}} />
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center justify-end gap-3">
              <p className="mr-auto text-xs text-[#57534E]">La première conversion télécharge le lecteur : environ 20 Mo, une seule fois.</p>
              <button
                type="button"
                onClick={clear}
                className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-sm font-medium text-[#57534E] hover:bg-[#F2ECE1]"
              >
                Choisir un autre fichier
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => void convert()}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#7C2D12] disabled:opacity-50"
              >
                <WandSparkles className="h-4 w-4" />
                {!several ? 'Convertir la page' : from === to ? `Convertir la page ${from}` : `Convertir les pages ${from} à ${to}`}
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
