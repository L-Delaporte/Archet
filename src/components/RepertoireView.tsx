import React, {useEffect, useRef, useState} from 'react';
import {CheckCircle2, Edit3, Play, Trash2, Upload, X} from 'lucide-react';
import {LEVEL_LABELS} from '../data/curriculum';
import {PATH_LEVELS} from '../data/techniquePath';
import {nextPathExercise} from '../services/techniqueProgress';
import {prefetchPdfEngine} from '../services/scoreFiles';
import {loadScorePreviewFromIdb} from '../services/mediaStore';
import type {Conversion} from '../services/omr/convert';
import type {ScorePiece} from '../types';
import {ScoreEditor} from './ScoreEditor';
import {ScoreImport} from './ScoreImport';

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
  const [savedMsg, setSavedMsg] = useState<string | null>(null);
  /** Partitions ouvertes dans l'éditeur : une seule, ou toutes celles d'une conversion. */
  const [editing, setEditing] = useState<{pieces: ScorePiece[]; conversion: Conversion | null} | null>(null);

  useEffect(() => {
    prefetchPdfEngine();
  }, []);

  // Images des pages gardées en mémoire le temps de la vérification.
  const conversionRef = useRef<Conversion | null>(null);
  conversionRef.current = editing?.conversion ?? null;
  useEffect(() => () => conversionRef.current?.dispose(), []);

  const closeEditor = () => {
    editing?.conversion?.dispose();
    setEditing(null);
  };

  const openPiece = async (piece: ScorePiece) => {
    const preview = !piece.sourcePreviewDataUrl && piece.hasStoredPreview ? await loadScorePreviewFromIdb(piece.id) : null;
    setEditing({pieces: [preview ? {...piece, sourcePreviewDataUrl: preview} : piece], conversion: null});
  };

  const saveAll = (pieces: ScorePiece[], start: ScorePiece | null) => {
    // À l'envers : le premier morceau du document reste en haut de la liste.
    [...pieces].reverse().forEach(onSavePiece);
    closeEditor();
    setImportMode(false);
    if (start) onStartPiece(start);
    else setSavedMsg(pieces.length > 1 ? `${pieces.length} morceaux ajoutés à vos partitions.` : `« ${pieces[0].title} » est enregistré.`);
  };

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
                      ? 'Partition importée'
                      : piece.source === 'photo-local'
                        ? 'Partition photographiée'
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
                  onClick={() => void openPiece(piece)}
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

  if (editing) {
    return (
      <ScoreEditor
        pieces={editing.pieces}
        conversion={editing.conversion}
        referenceA4Hz={referenceA4Hz}
        onCancel={closeEditor}
        onSave={saveAll}
      />
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-2xl font-semibold tracking-tight text-[#1C1917] sm:text-3xl text-balance">
            Répertoire
          </h1>
          <p className="mt-1.5 max-w-2xl text-sm leading-relaxed text-[#57534E]">
            Choisissez un morceau, ou apportez le vôtre : une partition en PDF, scannée ou photographiée devient un
            morceau à travailler avec l’app.
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setImportMode((v) => !v);
            setSavedMsg(null);
          }}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#7C2D12] whitespace-nowrap shrink-0"
        >
          <Upload className="h-4 w-4" />
          {importMode ? 'Fermer' : 'Importer une partition'}
        </button>
      </div>

      {savedMsg && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#15803D]/30 bg-[#15803D]/5 px-4 py-3 text-sm text-[#15803D]">
          <span className="inline-flex items-center gap-2 font-medium">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            {savedMsg}
          </span>
          <button
            type="button"
            onClick={() => setSavedMsg(null)}
            aria-label="Fermer la notification"
            className="rounded-lg p-1 hover:bg-[#15803D]/10"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {importMode && (
        <ScoreImport
          onReady={(pieces, conversion) => {
            setSavedMsg(null);
            setEditing({pieces, conversion});
          }}
        />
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
