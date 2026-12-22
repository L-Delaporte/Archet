import React, {useEffect, useRef, useState} from 'react';
import {
  Camera,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Cpu,
  Crop,
  Edit3,
  FileMusic,
  FileText,
  Layers,
  Play,
  Plus,
  Save,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {LEVEL_LABELS} from '../data/curriculum';
import {PATH_LEVELS} from '../data/techniquePath';
import {nextPathExercise} from '../services/techniqueProgress';
import {midiToFreq, midiToFrenchLabel, violinSynth} from '../services/audioEngine';
import {writtenWithFlat} from '../services/notation';
import {
  type CropRegionPct,
  isPdfFile,
  KEY_SIGNATURE_NAMES,
  type KeySignatureChoice,
  type LocalOmrDiagnostics,
  type MultiPageOmrProgress,
  openPdfSession,
  parseMusicXmlOrMxlFile,
  type PdfSession,
  prefetchPdfEngine,
  renderImageFileToCanvas,
  runLocalOmrOnCanvas,
  runLocalOmrOnPdfRange,
} from '../services/localOmr';
import {loadScorePreviewFromIdb} from '../services/mediaStore';
import {setAppBusy} from '../services/appUpdate';
import type {
  ArticulationType,
  DynamicMarking,
  ScoreNote,
  ScorePiece,
} from '../types';
import {EngravedScore} from './EngravedScore';

interface RepertoireViewProps {
  repertoire: ScorePiece[];
  referenceA4Hz: number;
  onSavePiece: (piece: ScorePiece) => void;
  onDeletePiece: (id: string) => void;
  onStartPiece: (piece: ScorePiece) => void;
  /** Pour conseiller les morceaux du niveau atteint dans le parcours technique. */
  pathStartLevel?: number;
  completedExercises?: string[];
}

const DYNAMICS: DynamicMarking[] = ['p', 'mf', 'f', 'cresc', 'decresc'];
const ARTICULATIONS: Array<{id: ArticulationType; label: string}> = [
  {id: 'detache', label: 'Détaché'},
  {id: 'legato', label: 'Legato'},
  {id: 'staccato', label: 'Staccato'},
  {id: 'martele', label: 'Martelé'},
  {id: 'spiccato', label: 'Spiccato'},
];
const DURATIONS: Array<{val: number; label: string}> = [
  {val: 0.25, label: 'Double croche'},
  {val: 0.5, label: 'Croche'},
  {val: 1, label: 'Noire'},
  {val: 1.5, label: 'Noire .'},
  {val: 2, label: 'Blanche'},
  {val: 4, label: 'Ronde'},
];

const DEFAULT_CROP: CropRegionPct = {topPct: 0, bottomPct: 100, leftPct: 0, rightPct: 100};

export const RepertoireView: React.FC<RepertoireViewProps> = ({
  repertoire,
  referenceA4Hz,
  onSavePiece,
  onDeletePiece,
  onStartPiece,
  pathStartLevel = 0,
  completedExercises = [],
}) => {
  const [search, setSearch] = useState('');
  const [importMode, setImportMode] = useState(false);
  const [busyStep, setBusyStep] = useState<string | null>(null);
  // Pas de rechargement pour mise à jour pendant une conversion de partition.
  useEffect(() => {
    setAppBusy('conversion', busyStep !== null);
    return () => setAppBusy('conversion', false);
  }, [busyStep]);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [batchSuccessMsg, setBatchSuccessMsg] = useState<string | null>(null);

  // Local PDF / Photo staging state
  const [stagedPdfFile, setStagedPdfFile] = useState<File | null>(null);
  const [pdfPageCount, setPdfPageCount] = useState(1);
  const [pdfPageNum, setPdfPageNum] = useState(1);
  const [rangeStart, setRangeStart] = useState(1);
  const [rangeEnd, setRangeEnd] = useState(1);
  const [splitIntoChapters, setSplitIntoChapters] = useState(false);
  const [multiProgress, setMultiProgress] = useState<MultiPageOmrProgress | null>(null);
  const [stagedPreviewUrl, setStagedPreviewUrl] = useState<string | null>(null);
  const [stagedCanvas, setStagedCanvas] = useState<HTMLCanvasElement | null>(null);
  const [stagedSourceType, setStagedSourceType] = useState<'pdf-local' | 'photo-local'>('pdf-local');
  const [importTitle, setImportTitle] = useState('');
  const [importBeats, setImportBeats] = useState<3 | 4>(4);
  const [importKeySig, setImportKeySig] = useState<KeySignatureChoice>('auto');
  const [cropRegion, setCropRegion] = useState<CropRegionPct>(DEFAULT_CROP);
  const [showCropControls, setShowCropControls] = useState(false);

  // Quick correction editor state
  const [editingPiece, setEditingPiece] = useState<ScorePiece | null>(null);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(null);
  const [omrDiag, setOmrDiag] = useState<LocalOmrDiagnostics | null>(null);

  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const mxlInputRef = useRef<HTMLInputElement | null>(null);
  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const pdfSessionRef = useRef<PdfSession | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  const closeActivePdfSession = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    if (pdfSessionRef.current) {
      const s = pdfSessionRef.current;
      pdfSessionRef.current = null;
      void s.close();
    }
  };

  useEffect(() => {
    prefetchPdfEngine();
  }, []);

  useEffect(() => {
    return () => {
      closeActivePdfSession();
    };
  }, []);

  const resetImporter = () => {
    closeActivePdfSession();
    setStagedPdfFile(null);
    setPdfPageCount(1);
    setPdfPageNum(1);
    setRangeStart(1);
    setRangeEnd(1);
    setSplitIntoChapters(false);
    setMultiProgress(null);
    setStagedPreviewUrl(null);
    setStagedCanvas(null);
    setImportTitle('');
    setImportKeySig('auto');
    setCropRegion(DEFAULT_CROP);
    setShowCropControls(false);
    setOmrDiag(null);
    setErrorMsg(null);
    setBusyStep(null);
  };

  const handleFileChosen = async (file: File | undefined) => {
    if (!file) return;
    closeActivePdfSession();
    setErrorMsg(null);
    setBatchSuccessMsg(null);
    setOmrDiag(null);
    setMultiProgress(null);
    setCropRegion(DEFAULT_CROP);
    const nameLower = file.name.toLowerCase();
    const cleanTitle = file.name.replace(/\.(pdf|png|jpe?g|webp|musicxml|xml|mxl)$/i, '');
    setImportTitle(cleanTitle);

    try {
      if (
        nameLower.endsWith('.musicxml') ||
        nameLower.endsWith('.xml') ||
        nameLower.endsWith('.mxl')
      ) {
        setBusyStep(
          nameLower.endsWith('.mxl')
            ? 'Décompression & lecture locale du fichier .mxl…'
            : 'Lecture locale du fichier MusicXML…',
        );
        const piece = await parseMusicXmlOrMxlFile(file);
        setBusyStep(null);
        setEditingPiece(piece);
        setSelectedNoteId(piece.notes[0]?.id ?? null);
        setImportMode(false);
        return;
      }

      if (await isPdfFile(file)) {
        setBusyStep('Ouverture du PDF 100 % sur votre appareil…');
        const session = await openPdfSession(file);
        pdfSessionRef.current = session;
        setBusyStep(`Rendu local de la page 1 / ${session.pageCount}…`);
        const canvas = await session.renderPage(1, 2.0);
        setStagedPdfFile(file);
        setPdfPageCount(session.pageCount);
        setPdfPageNum(1);
        setRangeStart(1);
        setRangeEnd(session.pageCount);
        setSplitIntoChapters(session.pageCount > 6);
        setStagedCanvas(canvas);
        setStagedPreviewUrl(canvas.toDataURL('image/jpeg', 0.85));
        setStagedSourceType('pdf-local');
        setBusyStep(null);
        return;
      }

      if (file.type.startsWith('image/') || /\.(png|jpe?g|webp|heic|bmp)$/i.test(nameLower)) {
        setBusyStep('Chargement local de la photo sur Canvas…');
        const canvas = await renderImageFileToCanvas(file);
        setStagedPdfFile(null);
        setPdfPageCount(1);
        setPdfPageNum(1);
        setRangeStart(1);
        setRangeEnd(1);
        setSplitIntoChapters(false);
        setStagedCanvas(canvas);
        setStagedPreviewUrl(canvas.toDataURL('image/jpeg', 0.85));
        setStagedSourceType('photo-local');
        setBusyStep(null);
        return;
      }

      setErrorMsg(
        'Format non pris en charge. Choisissez un fichier PDF, une photo ou un MusicXML (.mxl / .musicxml / .xml).',
      );
    } catch (err) {
      closeActivePdfSession();
      setBusyStep(null);
      setErrorMsg(
        err instanceof Error ? err.message : 'Erreur lors du chargement local du fichier.',
      );
    }
  };

  const handleChangePdfPage = async (nextPage: number) => {
    if (!pdfSessionRef.current) return;
    const clamped = Math.max(1, Math.min(pdfPageCount, Math.round(nextPage)));
    setBusyStep(`Rendu local de la page ${clamped} / ${pdfPageCount}…`);
    setErrorMsg(null);
    try {
      const canvas = await pdfSessionRef.current.renderPage(clamped, 2.0);
      setPdfPageNum(clamped);
      setStagedCanvas(canvas);
      setStagedPreviewUrl(canvas.toDataURL('image/jpeg', 0.85));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Impossible d’afficher cette page PDF.');
    } finally {
      setBusyStep(null);
    }
  };

  const handleRunLocalOmr = () => {
    if (!stagedCanvas) return;
    setErrorMsg(null);
    setBusyStep('Analyse optique locale (redressement, seuillage adaptatif, portées et notes)…');
    window.setTimeout(() => {
      try {
        const res = runLocalOmrOnCanvas(stagedCanvas, {
          title:
            pdfPageCount > 1
              ? `${importTitle || 'Partition PDF'} (p. ${pdfPageNum})`
              : importTitle || 'Partition convertie',
          sourceType: stagedSourceType,
          beatsPerMeasure: importBeats,
          sharpsOrFlats: importKeySig,
          cropRegion,
          targetBpm: 80,
          autoDeskew: true,
        });
        setOmrDiag(res.diagnostics);
        setEditingPiece(res.piece);
        setSelectedNoteId(res.piece.notes[0]?.id ?? null);
        setImportMode(false);
        setBusyStep(null);
      } catch (err) {
        setBusyStep(null);
        setErrorMsg(
          err instanceof Error ? err.message : 'Échec de la conversion optique locale.',
        );
      }
    }, 30);
  };

  const handleRunRangePdfOmr = async () => {
    const source = pdfSessionRef.current ?? stagedPdfFile;
    if (!source || pdfPageCount <= 1) return;
    setErrorMsg(null);
    setBatchSuccessMsg(null);

    const start = Math.max(1, Math.min(pdfPageCount, Math.round(rangeStart)));
    const end = Math.max(start, Math.min(pdfPageCount, Math.round(rangeEnd)));
    const pageSpan = end - start + 1;

    const controller = new AbortController();
    abortControllerRef.current = controller;

    setBusyStep(`Conversion locale des pages ${start} à ${end}…`);
    setMultiProgress({
      currentPage: start,
      processedCount: 0,
      totalPages: pageSpan,
      stavesFound: 0,
      notesFound: 0,
      skippedPages: 0,
    });

    try {
      const batch = await runLocalOmrOnPdfRange(source, start, end, {
        title: importTitle || 'Partition PDF',
        beatsPerMeasure: importBeats,
        sharpsOrFlats: importKeySig,
        cropRegion,
        splitPagesPerChapter: splitIntoChapters && pageSpan > 4 ? 4 : 0,
        signal: controller.signal,
        onProgress: (p) => {
          setMultiProgress(p);
          setBusyStep(
            `Analyse locale page ${p.currentPage} (${p.processedCount}/${p.totalPages}) · ${p.notesFound} symboles trouvés…`,
          );
        },
      });

      abortControllerRef.current = null;
      setMultiProgress(null);
      setBusyStep(null);

      if (batch.pieces.length === 1) {
        setOmrDiag(batch.diagnostics);
        setEditingPiece(batch.pieces[0]);
        setSelectedNoteId(batch.pieces[0].notes[0]?.id ?? null);
        setImportMode(false);
      } else {
        // Save all chapters cleanly into repertoire (reversed so chapter 1 appears first)
        [...batch.pieces].reverse().forEach((chap) => onSavePiece(chap));
        setBatchSuccessMsg(
          `${batch.pieces.length} cahiers ajoutés au répertoire · ${batch.diagnostics.summary}`,
        );
        resetImporter();
        setImportMode(false);
      }
    } catch (err) {
      abortControllerRef.current = null;
      setMultiProgress(null);
      setBusyStep(null);
      setErrorMsg(
        err instanceof Error ? err.message : 'Échec de la conversion multi-pages.',
      );
    }
  };

  const handleOpenEditorForPiece = async (piece: ScorePiece) => {
    let hydrated = piece;
    if (!piece.sourcePreviewDataUrl && piece.hasStoredPreview) {
      const storedUrl = await loadScorePreviewFromIdb(piece.id);
      if (storedUrl) {
        hydrated = {...piece, sourcePreviewDataUrl: storedUrl};
      }
    }
    setEditingPiece(hydrated);
    setSelectedNoteId(hydrated.notes[0]?.id ?? null);
    setOmrDiag(null);
  };

  const selectedNote =
    editingPiece?.notes.find((n) => n.id === selectedNoteId) ?? null;

  const updateSelectedNote = (updater: (note: ScoreNote) => ScoreNote) => {
    if (!editingPiece || !selectedNoteId) return;
    setEditingPiece({
      ...editingPiece,
      notes: editingPiece.notes.map((n) => (n.id === selectedNoteId ? updater(n) : n)),
    });
  };

  const handleAddNoteAfterSelected = () => {
    if (!editingPiece) return;
    const idx = editingPiece.notes.findIndex((n) => n.id === selectedNoteId);
    const refNote =
      idx >= 0 ? editingPiece.notes[idx] : editingPiece.notes[editingPiece.notes.length - 1];
    const beatsPerMeasure = (editingPiece.timeSignature[0] * 4) / editingPiece.timeSignature[1];
    let nextMeasure = refNote ? refNote.measure : 1;
    let nextBeat = refNote ? refNote.beatInMeasure + refNote.durationBeats : 1;
    if (nextBeat >= beatsPerMeasure + 1 - 1e-6) {
      nextMeasure++;
      nextBeat = 1;
    }
    const newNote: ScoreNote = {
      id: `ed-${Date.now()}`,
      midi: refNote && !refNote.isRest ? refNote.midi : 69,
      durationBeats: 1,
      measure: nextMeasure,
      beatInMeasure: nextBeat,
      dynamic: refNote ? refNote.dynamic : 'mf',
      articulation: 'detache',
    };
    const nextNotes = [...editingPiece.notes];
    if (idx >= 0) nextNotes.splice(idx + 1, 0, newNote);
    else nextNotes.push(newNote);
    setEditingPiece({...editingPiece, notes: nextNotes});
    setSelectedNoteId(newNote.id);
  };

  const handleDeleteSelectedNote = () => {
    if (!editingPiece || !selectedNoteId || editingPiece.notes.length <= 2) return;
    const idx = editingPiece.notes.findIndex((n) => n.id === selectedNoteId);
    const nextNotes = editingPiece.notes.filter((n) => n.id !== selectedNoteId);
    setEditingPiece({...editingPiece, notes: nextNotes});
    setSelectedNoteId(nextNotes[Math.max(0, idx - 1)]?.id ?? null);
  };

  const handleSaveEditedPiece = (launchStudio: boolean) => {
    if (!editingPiece) return;
    onSavePiece(editingPiece);
    const saved = editingPiece;
    setEditingPiece(null);
    setSelectedNoteId(null);
    resetImporter();
    if (launchStudio) {
      onStartPiece(saved);
    }
  };

  // === QUICK CORRECTION EDITOR VIEW ===
  // --- Bibliothèque : recherche, regroupement par niveau du parcours ---
  const currentLevel = nextPathExercise(completedExercises, pathStartLevel).pathLevel ?? 0;
  const query = search.trim().toLowerCase();
  const matches = (p: ScorePiece) =>
    !query || p.title.toLowerCase().includes(query) || p.composer.toLowerCase().includes(query);
  const visibleCustom = repertoire.filter((p) => p.source !== 'repertoire' && matches(p));
  const levelGroups = Array.from(
    repertoire
      .filter((p) => p.source === 'repertoire' && matches(p))
      .reduce((map, p) => {
        const lvl = p.pathLevel ?? 0;
        map.set(lvl, [...(map.get(lvl) ?? []), p]);
        return map;
      }, new Map<number, ScorePiece[]>()),
  )
    .sort(([a], [b]) => a - b)
    .map(([level, pieces]) => ({level, pieces}));

  const renderPieceCard = (piece: ScorePiece) => {
          const isCustom = piece.source !== 'repertoire';
          return (
            <div
              key={piece.id}
              className="flex flex-col justify-between rounded-2xl border border-[#E4DBCD] bg-white p-5"
            >
              <div>
                <div className="flex items-center justify-between gap-2 text-xs text-[#57534E]">
                  <span>
                    {piece.source === 'pdf-local'
                      ? 'PDF converti localement'
                      : piece.source === 'photo-local'
                        ? 'Photo convertie localement'
                        : piece.source === 'musicxml'
                          ? 'Import MusicXML'
                          : LEVEL_LABELS[piece.level]}
                  </span>
                  <span className="tabular-nums">{piece.targetBpm} battements/min</span>
                </div>

                <h3 className="mt-2 font-display text-lg font-semibold text-[#1C1917]">
                  {piece.title}
                </h3>
                <div className="mt-0.5 text-xs text-[#57534E]">{piece.composer}</div>

                <div className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-[#57534E]">
                  <span>{piece.keySignature}</span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {piece.timeSignature[0]}/{piece.timeSignature[1]}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="tabular-nums">{piece.notes.length} notes</span>
                </div>

                <p className="mt-3 text-sm leading-relaxed text-[#57534E]">
                  {piece.pedagogicalGoal}
                </p>
              </div>

              <div className="mt-5 flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => onStartPiece(piece)}
                  className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#7C2D12]"
                >
                  <Play className="h-4 w-4" />
                  Pratiquer
                </button>
                <button
                  type="button"
                  onClick={() => void handleOpenEditorForPiece(piece)}
                  aria-label={`Modifier ${piece.title}`}
                  className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917] hover:bg-[#F2ECE1]"
                >
                  <Edit3 className="h-4 w-4" />
                </button>
                {isCustom && (
                  <button
                    type="button"
                    onClick={() => onDeletePiece(piece.id)}
                    aria-label={`Supprimer ${piece.title}`}
                    className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4DBCD] bg-white text-[#B91C1C] hover:bg-[#B91C1C]/5"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                )}
              </div>
            </div>
          );
  };

  if (editingPiece) {
    return (
      <div className="space-y-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <button
              type="button"
              onClick={() => {
                setEditingPiece(null);
                setSelectedNoteId(null);
              }}
              className="text-xs font-medium text-[#57534E] hover:text-[#1C1917]"
            >
              ← Annuler et revenir au répertoire
            </button>
            <h1 className="mt-1 font-display text-2xl font-semibold text-[#1C1917]">
              Vérification & Éditeur rapide
            </h1>
            <p className="mt-1 text-xs text-[#57534E]">
              Touchez une note sur la portée pour ajuster sa hauteur, durée, silence, coup d’archet
              (tiré / poussé) ou nuance.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => handleSaveEditedPiece(false)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap"
            >
              <Save className="h-4 w-4 text-[#9A3412]" />
              Enregistrer
            </button>
            <button
              type="button"
              onClick={() => handleSaveEditedPiece(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2 text-sm font-medium text-white hover:bg-[#7C2D12] whitespace-nowrap"
            >
              <Play className="h-4 w-4" />
              Enregistrer & Pratiquer
            </button>
          </div>
        </div>

        {omrDiag && (
          <div className="rounded-2xl border border-[#E4DBCD] bg-[#F2ECE1]/70 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="inline-flex items-center gap-1.5 font-semibold text-[#9A3412]">
                <Cpu className="h-4 w-4" />
                Conversion 100 % locale terminée en {omrDiag.processingMs} ms
              </span>
              <span className="font-mono text-[#57534E] tabular-nums">
                {omrDiag.stavesDetected} portée(s) · {omrDiag.notesDetected} tête(s) · Confiance{' '}
                {omrDiag.confidenceLabel}
              </span>
            </div>
            <p className="mt-1.5 text-sm text-[#1C1917]">{omrDiag.summary}</p>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E4DBCD] bg-white p-4 sm:grid-cols-3">
          <label className="block">
            <span className="text-xs font-medium text-[#57534E]">Titre du morceau</span>
            <input
              type="text"
              value={editingPiece.title}
              onChange={(e) => setEditingPiece({...editingPiece, title: e.target.value})}
              className="mt-1 w-full rounded-lg border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
            />
          </label>
          <label className="block">
            <span className="text-xs font-medium text-[#57534E]">Armure (altérations)</span>
            <select
              value={editingPiece.sharpsOrFlats}
              onChange={(e) => {
                const sf = Number(e.target.value);
                setEditingPiece({
                  ...editingPiece,
                  sharpsOrFlats: sf,
                  keySignature: KEY_SIGNATURE_NAMES[sf] ?? 'Do majeur',
                });
              }}
              className="mt-1 w-full rounded-lg border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
            >
              <option value={-4}>4 bémols (Lab majeur)</option>
              <option value={-3}>3 bémols (Mib majeur)</option>
              <option value={-2}>2 bémols (Sib majeur)</option>
              <option value={-1}>1 bémol (Fa majeur)</option>
              <option value={0}>Aucune altération (Do majeur)</option>
              <option value={1}>1 dièse (Sol majeur)</option>
              <option value={2}>2 dièses (Ré majeur)</option>
              <option value={3}>3 dièses (La majeur)</option>
              <option value={4}>4 dièses (Mi majeur)</option>
            </select>
          </label>
          <label className="block">
            <span className="text-xs font-medium text-[#57534E]">Tempo cible (BPM)</span>
            <input
              type="number"
              min={40}
              max={160}
              value={editingPiece.targetBpm}
              onChange={(e) =>
                setEditingPiece({...editingPiece, targetBpm: Number(e.target.value) || 80})
              }
              className="mt-1 w-full rounded-lg border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2 font-mono text-sm text-[#1C1917] tabular-nums focus:border-[#9A3412] focus:outline-none"
            />
          </label>
        </div>

        {editingPiece.sourcePreviewDataUrl && (
          <div className="rounded-2xl border border-[#E4DBCD] bg-white p-4">
            <div className="mb-2 flex items-center justify-between text-xs text-[#57534E]">
              <span className="font-medium text-[#1C1917]">
                Original analysé localement (portées et têtes repérées)
              </span>
              <span>Stocké en base haute capacité</span>
            </div>
            <div className="max-h-64 overflow-auto rounded-xl border border-[#E4DBCD] bg-[#F9F6F0]">
              <img
                src={editingPiece.sourcePreviewDataUrl}
                alt="Aperçu annoté de la partition originale"
                referrerPolicy="no-referrer"
                className="h-auto w-full object-contain"
              />
            </div>
          </div>
        )}

        <EngravedScore
          piece={editingPiece}
          selectedNoteId={selectedNoteId}
          onSelectNote={(note) => {
            setSelectedNoteId(note.id);
            if (!note.isRest && note.midi > 0) {
              violinSynth.playTone({
                freq: midiToFreq(note.midi, referenceA4Hz),
                durationSec: 0.6,
                dynamic: note.dynamic,
                articulation: note.articulation,
              });
            }
          }}
        />

        {selectedNote && (
          <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <div className="text-xs text-[#57534E]">
                  Symbole sélectionné · Mesure {selectedNote.measure}
                </div>
                <div className="font-display text-xl font-semibold text-[#1C1917]">
                  {selectedNote.isRest
                    ? 'Silence (pause)'
                    : midiToFrenchLabel(selectedNote.midi, writtenWithFlat(selectedNote, editingPiece.sharpsOrFlats))}
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    updateSelectedNote((n) => ({
                      ...n,
                      isRest: !n.isRest,
                      midi: n.isRest ? 69 : 0,
                    }))
                  }
                  className={`min-h-[40px] rounded-xl border px-3 py-1.5 text-xs font-medium whitespace-nowrap ${
                    selectedNote.isRest
                      ? 'border-[#9A3412] bg-[#9A3412] text-white'
                      : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917]'
                  }`}
                >
                  {selectedNote.isRest ? 'Convertir en note' : 'Transformer en silence'}
                </button>
                <button
                  type="button"
                  onClick={handleAddNoteAfterSelected}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Ajouter note après
                </button>
                <button
                  type="button"
                  onClick={handleDeleteSelectedNote}
                  disabled={editingPiece.notes.length <= 2}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#B91C1C]/30 bg-white px-3 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#B91C1C]/5 disabled:opacity-40 whitespace-nowrap"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  Supprimer
                </button>
              </div>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-5">
              {/* Pitch adjust */}
              {!selectedNote.isRest && (
                <div>
                  <div className="text-xs font-medium text-[#57534E]">Hauteur (demi-tons)</div>
                  <div className="mt-2 flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        const nextMidi = Math.max(55, selectedNote.midi - 1);
                        updateSelectedNote((n) => ({...n, midi: nextMidi, accidental: undefined}));
                        violinSynth.playTone({
                          freq: midiToFreq(nextMidi, referenceA4Hz),
                          durationSec: 0.5,
                        });
                      }}
                      className="min-h-[44px] flex-1 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] text-sm font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
                    >
                      − ½ ton
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const nextMidi = Math.min(93, selectedNote.midi + 1);
                        updateSelectedNote((n) => ({...n, midi: nextMidi, accidental: undefined}));
                        violinSynth.playTone({
                          freq: midiToFreq(nextMidi, referenceA4Hz),
                          durationSec: 0.5,
                        });
                      }}
                      className="min-h-[44px] flex-1 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] text-sm font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
                    >
                      + ½ ton
                    </button>
                  </div>
                </div>
              )}

              {/* Duration */}
              <div>
                <div className="text-xs font-medium text-[#57534E]">Durée</div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {DURATIONS.map((d) => (
                    <button
                      key={d.val}
                      type="button"
                      onClick={() =>
                        updateSelectedNote((n) => ({
                          ...n,
                          durationBeats: d.val,
                          dotted: d.val === 1.5,
                        }))
                      }
                      className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-medium ${
                        selectedNote.durationBeats === d.val
                          ? 'bg-[#1C1917] text-white'
                          : 'bg-[#F2ECE1] text-[#1C1917] hover:bg-[#E4DBCD]'
                      }`}
                    >
                      {d.label}
                    </button>
                  ))}
                </div>
              </div>

              {/* Bowing */}
              {!selectedNote.isRest && (
                <div>
                  <div className="text-xs font-medium text-[#57534E]">Sens d’archet</div>
                  <div className="mt-2 flex gap-1.5">
                    {(
                      [
                        {val: undefined, label: 'Libre'},
                        {val: 'down', label: '⊓ Tiré'},
                        {val: 'up', label: '∨ Poussé'},
                      ] as const
                    ).map((b) => (
                      <button
                        key={b.label}
                        type="button"
                        onClick={() => updateSelectedNote((n) => ({...n, bowing: b.val}))}
                        className={`min-h-[36px] flex-1 rounded-lg px-2 py-1 text-xs font-medium whitespace-nowrap ${
                          selectedNote.bowing === b.val
                            ? 'bg-[#9A3412] text-white'
                            : 'bg-[#F2ECE1] text-[#1C1917] hover:bg-[#E4DBCD]'
                        }`}
                      >
                        {b.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Dynamics */}
              {!selectedNote.isRest && (
                <div>
                  <div className="text-xs font-medium text-[#57534E]">Nuance</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {DYNAMICS.map((dyn) => (
                      <button
                        key={dyn}
                        type="button"
                        onClick={() => updateSelectedNote((n) => ({...n, dynamic: dyn}))}
                        className={`min-h-[36px] rounded-lg px-2.5 py-1 font-display text-xs italic font-semibold ${
                          selectedNote.dynamic === dyn
                            ? 'bg-[#9A3412] text-white'
                            : 'bg-[#F2ECE1] text-[#1C1917] hover:bg-[#E4DBCD]'
                        }`}
                      >
                        {dyn}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Articulation */}
              {!selectedNote.isRest && (
                <div>
                  <div className="text-xs font-medium text-[#57534E]">Coup d’archet</div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {ARTICULATIONS.map((art) => (
                      <button
                        key={art.id}
                        type="button"
                        onClick={() => updateSelectedNote((n) => ({...n, articulation: art.id}))}
                        className={`min-h-[36px] rounded-lg px-2.5 py-1 text-xs font-medium ${
                          selectedNote.articulation === art.id
                            ? 'bg-[#9A3412] text-white'
                            : 'bg-[#F2ECE1] text-[#1C1917] hover:bg-[#E4DBCD]'
                        }`}
                      >
                        {art.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl text-balance">
            Répertoire & Conversion locale
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#57534E]">
            Importez une partition en <strong>PDF</strong> (mono ou multi-pages), prenez une{' '}
            <strong>photo</strong> (redressement et anti-ombres automatiques) ou ouvrez un fichier{' '}
            <strong>MusicXML / .mxl</strong>. Tout s’exécute localement sur votre appareil.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setImportMode((v) => !v);
            if (importMode) resetImporter();
          }}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#7C2D12] whitespace-nowrap shrink-0"
        >
          <Upload className="h-4 w-4" />
          {importMode ? 'Fermer l’import' : 'Importer PDF / Photo / MXL'}
        </button>
      </div>

      {batchSuccessMsg && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#15803D]/30 bg-[#15803D]/5 px-4 py-3 text-sm text-[#15803D]">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {batchSuccessMsg}
          </span>
          <button
            type="button"
            onClick={() => setBatchSuccessMsg(null)}
            aria-label="Fermer la notification"
            className="rounded-lg p-1 hover:bg-[#15803D]/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* 100% On-Device PDF / Photo / MusicXML / .MXL Importer Panel */}
      {importMode && (
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5 sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-display text-lg font-semibold text-[#1C1917]">
                Convertisseur de partition sur l’appareil
              </h2>
              <p className="mt-0.5 text-xs text-[#57534E]">
                PDF multi-pages (y compris recueils longs) · Redressement auto · Recadrage · .mxl
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#15803D]">
              <Cpu className="h-4 w-4" />
              Calcul 100 % local
            </span>
          </div>

          <input
            ref={pdfInputRef}
            type="file"
            accept=".pdf,application/pdf"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void handleFileChosen(f);
            }}
            className="hidden"
          />
          <input
            ref={mxlInputRef}
            type="file"
            accept=".musicxml,.xml,.mxl,application/vnd.recordare.musicxml+xml,application/vnd.recordare.musicxml,application/xml,text/xml"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void handleFileChosen(f);
            }}
            className="hidden"
          />
          <input
            ref={cameraInputRef}
            type="file"
            accept="image/*"
            capture="environment"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              void handleFileChosen(f);
            }}
            className="hidden"
          />

          <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              type="button"
              onClick={() => pdfInputRef.current?.click()}
              className="flex min-h-[76px] flex-col items-start justify-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4 text-left transition-colors hover:bg-[#F2ECE1]"
            >
              <FileText className="h-5 w-5 text-[#9A3412]" />
              <div className="mt-2 text-sm font-semibold text-[#1C1917]">Importer un PDF</div>
              <div className="text-xs text-[#57534E]">1 page ou recueils multi-pages</div>
            </button>

            <button
              type="button"
              onClick={() => cameraInputRef.current?.click()}
              className="flex min-h-[76px] flex-col items-start justify-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4 text-left transition-colors hover:bg-[#F2ECE1]"
            >
              <Camera className="h-5 w-5 text-[#9A3412]" />
              <div className="mt-2 text-sm font-semibold text-[#1C1917]">Scanner une photo</div>
              <div className="text-xs text-[#57534E]">Redressement & anti-ombres auto</div>
            </button>

            <button
              type="button"
              onClick={() => mxlInputRef.current?.click()}
              className="flex min-h-[76px] flex-col items-start justify-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4 text-left transition-colors hover:bg-[#F2ECE1]"
            >
              <FileMusic className="h-5 w-5 text-[#9A3412]" />
              <div className="mt-2 text-sm font-semibold text-[#1C1917]">MusicXML / .mxl</div>
              <div className="text-xs text-[#57534E]">MuseScore, Dorico, Finale (32 mes.)</div>
            </button>
          </div>

          {busyStep && (
            <div className="mt-4 space-y-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-4 py-3 text-sm text-[#1C1917]">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>{busyStep}</span>
                {multiProgress && (
                  <button
                    type="button"
                    onClick={() => abortControllerRef.current?.abort()}
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-[#B91C1C]/30 bg-white px-2.5 py-1 text-xs font-semibold text-[#B91C1C] hover:bg-[#B91C1C]/5"
                  >
                    <X className="h-3.5 w-3.5" />
                    Arrêter
                  </button>
                )}
              </div>
              {multiProgress && multiProgress.totalPages > 0 && (
                <div className="space-y-1">
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[#E4DBCD]">
                    <div
                      className="h-full rounded-full bg-[#9A3412] transition-all duration-200"
                      style={{
                        width: `${Math.min(
                          100,
                          Math.round((multiProgress.processedCount / multiProgress.totalPages) * 100),
                        )}%`,
                      }}
                    />
                  </div>
                  <div className="flex flex-wrap justify-between gap-2 font-mono text-[11px] text-[#57534E] tabular-nums">
                    <span>
                      {multiProgress.processedCount} / {multiProgress.totalPages} pages
                    </span>
                    <span>
                      {multiProgress.stavesFound} portées · {multiProgress.notesFound} symboles
                      {multiProgress.skippedPages > 0
                        ? ` · ${multiProgress.skippedPages} p. sans portée ignorée(s)`
                        : ''}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}

          {errorMsg && (
            <div className="mt-4 rounded-xl border border-[#B91C1C]/30 bg-[#B91C1C]/5 px-4 py-3 text-sm text-[#B91C1C]">
              {errorMsg}
            </div>
          )}

          {stagedPreviewUrl && (
            <div className="mt-5 space-y-4 border-t border-[#E4DBCD] pt-5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-4">
                <label className="block sm:col-span-2">
                  <span className="text-xs font-medium text-[#57534E]">Titre de la partition</span>
                  <input
                    type="text"
                    value={importTitle}
                    onChange={(e) => setImportTitle(e.target.value)}
                    placeholder="Ex. Sonate en Sol mineur"
                    className="mt-1 w-full rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="text-xs font-medium text-[#57534E]">Armure (dièses / bémols à la clé)</span>
                  <select
                    value={String(importKeySig)}
                    onChange={(e) =>
                      setImportKeySig(e.target.value === 'auto' ? 'auto' : Number(e.target.value))
                    }
                    className="mt-1 w-full rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
                  >
                    <option value="auto">Détecter automatiquement</option>
                    <option value={-4}>4 bémols (Lab)</option>
                    <option value={-3}>3 bémols (Mib)</option>
                    <option value={-2}>2 bémols (Sib)</option>
                    <option value={-1}>1 bémol (Fa)</option>
                    <option value={0}>Aucune (Do / La min.)</option>
                    <option value={1}>1 dièse (Sol)</option>
                    <option value={2}>2 dièses (Ré)</option>
                    <option value={3}>3 dièses (La)</option>
                    <option value={4}>4 dièses (Mi)</option>
                  </select>
                </label>
                <div>
                  <span className="text-xs font-medium text-[#57534E]">Mesure</span>
                  <div className="mt-1 flex gap-2">
                    {([4, 3] as const).map((b) => (
                      <button
                        key={b}
                        type="button"
                        onClick={() => setImportBeats(b)}
                        className={`min-h-[40px] flex-1 rounded-xl border font-mono text-sm font-semibold ${
                          importBeats === b
                            ? 'border-[#9A3412] bg-[#9A3412] text-white'
                            : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917]'
                        }`}
                      >
                        {b}/4
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                {stagedPdfFile && pdfPageCount > 1 ? (
                  <div className="flex flex-wrap items-center gap-2 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-1.5">
                    <button
                      type="button"
                      disabled={pdfPageNum <= 1 || Boolean(busyStep)}
                      onClick={() => void handleChangePdfPage(pdfPageNum - 1)}
                      aria-label="Page précédente"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4DBCD] bg-white text-[#1C1917] disabled:opacity-40"
                    >
                      <ChevronLeft className="h-4 w-4" />
                    </button>
                    <label className="flex items-center gap-1.5 text-xs font-medium text-[#57534E]">
                      <span>Page</span>
                      <input
                        type="number"
                        min={1}
                        max={pdfPageCount}
                        value={pdfPageNum}
                        disabled={Boolean(busyStep)}
                        onChange={(e) => {
                          const v = Number(e.target.value);
                          if (Number.isFinite(v) && v >= 1 && v <= pdfPageCount) {
                            void handleChangePdfPage(v);
                          }
                        }}
                        className="w-16 rounded-lg border border-[#E4DBCD] bg-white px-2 py-1 text-center font-mono text-xs font-semibold text-[#1C1917] tabular-nums focus:border-[#9A3412] focus:outline-none"
                      />
                      <span className="font-mono tabular-nums">/ {pdfPageCount}</span>
                    </label>
                    <button
                      type="button"
                      disabled={pdfPageNum >= pdfPageCount || Boolean(busyStep)}
                      onClick={() => void handleChangePdfPage(pdfPageNum + 1)}
                      aria-label="Page suivante"
                      className="flex h-9 w-9 items-center justify-center rounded-lg border border-[#E4DBCD] bg-white text-[#1C1917] disabled:opacity-40"
                    >
                      <ChevronRight className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <div />
                )}

                <button
                  type="button"
                  onClick={() => setShowCropControls((v) => !v)}
                  className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-medium ${
                    showCropControls
                      ? 'border-[#9A3412] bg-[#9A3412]/10 text-[#9A3412]'
                      : 'border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917]'
                  }`}
                >
                  <Crop className="h-3.5 w-3.5" />
                  Recadrer la zone musicale
                </button>
              </div>

              {/* Multi-Page Range Selector & Chapter Splitting for Long PDF Books */}
              {stagedPdfFile && pdfPageCount > 1 && (
                <div className="rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="text-xs font-semibold text-[#1C1917]">
                      Conversion multi-pages ({pdfPageCount} pages détectées · pages de couverture ignorées automatiquement)
                    </div>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => {
                          setRangeStart(pdfPageNum);
                          setRangeEnd(Math.min(pdfPageCount, pdfPageNum + 3));
                        }}
                        className="rounded-lg border border-[#E4DBCD] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                      >
                        4 pages dès p.{pdfPageNum}
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setRangeStart(1);
                          setRangeEnd(pdfPageCount);
                        }}
                        className="rounded-lg border border-[#E4DBCD] bg-white px-2.5 py-1 text-[11px] font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                      >
                        Tout le document (1–{pdfPageCount})
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-3 text-xs">
                    <label className="flex items-center gap-2">
                      <span className="text-[#57534E]">De la page</span>
                      <input
                        type="number"
                        min={1}
                        max={pdfPageCount}
                        value={rangeStart}
                        onChange={(e) => {
                          const v = Math.max(1, Math.min(pdfPageCount, Number(e.target.value) || 1));
                          setRangeStart(v);
                          if (rangeEnd < v) setRangeEnd(v);
                        }}
                        className="w-16 rounded-lg border border-[#E4DBCD] bg-white px-2 py-1.5 text-center font-mono font-semibold text-[#1C1917] tabular-nums focus:border-[#9A3412] focus:outline-none"
                      />
                    </label>
                    <label className="flex items-center gap-2">
                      <span className="text-[#57534E]">à la page</span>
                      <input
                        type="number"
                        min={rangeStart}
                        max={pdfPageCount}
                        value={rangeEnd}
                        onChange={(e) => {
                          const v = Math.max(
                            rangeStart,
                            Math.min(pdfPageCount, Number(e.target.value) || rangeStart),
                          );
                          setRangeEnd(v);
                        }}
                        className="w-16 rounded-lg border border-[#E4DBCD] bg-white px-2 py-1.5 text-center font-mono font-semibold text-[#1C1917] tabular-nums focus:border-[#9A3412] focus:outline-none"
                      />
                    </label>

                    {rangeEnd - rangeStart + 1 > 4 && (
                      <label className="flex cursor-pointer items-center gap-2 text-[#1C1917]">
                        <input
                          type="checkbox"
                          checked={splitIntoChapters}
                          onChange={(e) => setSplitIntoChapters(e.target.checked)}
                          className="h-4 w-4 accent-[#9A3412]"
                        />
                        <span>Découper en cahiers de 4 pages (recommandé pour les longs recueils)</span>
                      </label>
                    )}
                  </div>
                </div>
              )}

              {showCropControls && (
                <div className="grid grid-cols-2 gap-3 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-3 text-xs sm:grid-cols-4">
                  <label className="block">
                    <span className="text-[#57534E]">Haut ({cropRegion.topPct} %)</span>
                    <input
                      type="range"
                      min={0}
                      max={45}
                      value={cropRegion.topPct}
                      onChange={(e) =>
                        setCropRegion((c) => ({...c, topPct: Number(e.target.value)}))
                      }
                      className="mt-1 w-full accent-[#9A3412]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[#57534E]">Bas ({cropRegion.bottomPct} %)</span>
                    <input
                      type="range"
                      min={55}
                      max={100}
                      value={cropRegion.bottomPct}
                      onChange={(e) =>
                        setCropRegion((c) => ({...c, bottomPct: Number(e.target.value)}))
                      }
                      className="mt-1 w-full accent-[#9A3412]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[#57534E]">Gauche ({cropRegion.leftPct} %)</span>
                    <input
                      type="range"
                      min={0}
                      max={25}
                      value={cropRegion.leftPct}
                      onChange={(e) =>
                        setCropRegion((c) => ({...c, leftPct: Number(e.target.value)}))
                      }
                      className="mt-1 w-full accent-[#9A3412]"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[#57534E]">Droite ({cropRegion.rightPct} %)</span>
                    <input
                      type="range"
                      min={75}
                      max={100}
                      value={cropRegion.rightPct}
                      onChange={(e) =>
                        setCropRegion((c) => ({...c, rightPct: Number(e.target.value)}))
                      }
                      className="mt-1 w-full accent-[#9A3412]"
                    />
                  </label>
                </div>
              )}

              <div className="relative max-h-80 overflow-auto rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] p-2">
                <div className="relative mx-auto inline-block w-full">
                  <img
                    src={stagedPreviewUrl}
                    alt="Page de partition prête pour conversion locale"
                    referrerPolicy="no-referrer"
                    className="mx-auto h-auto max-w-full object-contain"
                  />
                  {/* Visual crop box overlay */}
                  {(cropRegion.topPct > 0 ||
                    cropRegion.bottomPct < 100 ||
                    cropRegion.leftPct > 0 ||
                    cropRegion.rightPct < 100) && (
                    <div
                      className="pointer-events-none absolute border-2 border-dashed border-[#9A3412] bg-[#9A3412]/10"
                      style={{
                        top: `${cropRegion.topPct}%`,
                        bottom: `${100 - cropRegion.bottomPct}%`,
                        left: `${cropRegion.leftPct}%`,
                        right: `${100 - cropRegion.rightPct}%`,
                      }}
                    />
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={resetImporter}
                  className="min-h-[44px] rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-sm font-medium text-[#57534E] hover:bg-[#F2ECE1]"
                >
                  Réinitialiser
                </button>
                {stagedPdfFile && pdfPageCount > 1 && (
                  <button
                    type="button"
                    disabled={Boolean(busyStep)}
                    onClick={() => void handleRunRangePdfOmr()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#9A3412] bg-white px-4 py-2.5 text-sm font-semibold text-[#9A3412] hover:bg-[#9A3412]/5 disabled:opacity-50"
                  >
                    <Layers className="h-4 w-4" />
                    Convertir pages {rangeStart}–{rangeEnd}
                  </button>
                )}
                <button
                  type="button"
                  disabled={Boolean(busyStep)}
                  onClick={handleRunLocalOmr}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-5 py-2.5 text-sm font-semibold text-white hover:bg-[#7C2D12] disabled:opacity-50"
                >
                  <Cpu className="h-4 w-4" />
                  {pdfPageCount > 1 ? `Convertir page ${pdfPageNum} seule` : 'Convertir cette page'}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Bibliothèque : mes partitions, puis les morceaux fournis classés par niveau */}
      <div className="space-y-6">
        <label className="block max-w-md">
          <span className="sr-only">Chercher un morceau</span>
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Chercher un morceau ou un compositeur…"
            className="w-full rounded-xl border border-[#E4DBCD] bg-white px-3.5 py-2.5 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none"
          />
        </label>

        {visibleCustom.length > 0 && (
          <section>
            <h2 className="font-display text-lg font-semibold text-[#1C1917]">Mes partitions</h2>
            <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {visibleCustom.map(renderPieceCard)}
            </div>
          </section>
        )}

        {levelGroups.map(({level, pieces}) => (
          <section key={level}>
            <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 className="font-display text-lg font-semibold text-[#1C1917]">
                Niveau {level} · {PATH_LEVELS[level]?.title ?? ''}
              </h2>
              {level === currentLevel ? (
                <span className="rounded-full bg-[#15803D]/10 px-2.5 py-0.5 text-xs font-semibold text-[#15803D]">
                  Conseillé pour vous maintenant
                </span>
              ) : level > currentLevel ? (
                <span className="text-xs text-[#57534E]">
                  À aborder après le niveau {level} du parcours technique
                </span>
              ) : null}
            </div>
            <div className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
              {pieces.map(renderPieceCard)}
            </div>
          </section>
        ))}

        {visibleCustom.length === 0 && levelGroups.length === 0 && (
          <p className="rounded-xl border border-[#E4DBCD] bg-white p-4 text-sm text-[#57534E]">
            Aucun morceau ne correspond à « {search} ».
          </p>
        )}
      </div>
    </div>
  );
};
