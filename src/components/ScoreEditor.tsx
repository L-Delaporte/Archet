import React, {useEffect, useMemo, useRef, useState} from 'react';
import {CheckCircle2, ChevronLeft, ChevronRight, Play, Plus, Save, Trash2, TriangleAlert} from 'lucide-react';
import {midiToFrenchLabel, violinSynth} from '../services/audioEngine';
import {keyName, rekeyNotes, writtenWithFlat} from '../services/notation';
import {isChord, voicesOf, withVoices} from '../services/chords';
import {measuresToCheck, rebeatMeasure} from '../services/scoreEdit';
import type {Conversion, ConvertedPiece} from '../services/omr/convert';
import type {NotePlace} from '../services/omr/assemble';
import type {ArticulationType, ChordNote, DynamicMarking, ScoreNote, ScorePiece} from '../types';
import {EngravedScore} from './EngravedScore';

const DYNAMICS: DynamicMarking[] = ['p', 'mf', 'f', 'cresc', 'decresc'];
const ARTICULATIONS: Array<{id: ArticulationType; label: string}> = [
  {id: 'detache', label: 'Détaché'},
  {id: 'legato', label: 'Legato'},
  {id: 'staccato', label: 'Staccato'},
  {id: 'martele', label: 'Martelé'},
  {id: 'spiccato', label: 'Spiccato'},
];
const DURATIONS: Array<{val: number; label: string; dotted?: boolean}> = [
  {val: 0.125, label: 'Triple croche'},
  {val: 1 / 6, label: 'Double (triolet)'},
  {val: 0.25, label: 'Double croche'},
  {val: 1 / 3, label: 'Croche (triolet)'},
  {val: 0.5, label: 'Croche'},
  {val: 2 / 3, label: 'Noire (triolet)'},
  {val: 0.75, label: 'Croche pointée', dotted: true},
  {val: 1, label: 'Noire'},
  {val: 1.5, label: 'Noire pointée', dotted: true},
  {val: 2, label: 'Blanche'},
  {val: 3, label: 'Blanche pointée', dotted: true},
  {val: 4, label: 'Ronde'},
];
/** Armures proposées, de 7 bémols à 7 dièses, avec leur nom majeur. */
export const KEY_CHOICES = Array.from({length: 15}, (_, i) => {
  const k = i - 7;
  const count = k === 0 ? 'Rien à la clé' : `${Math.abs(k)} ${k > 0 ? 'dièse' : 'bémol'}${Math.abs(k) > 1 ? 's' : ''}`;
  return {value: k, label: `${count} (${keyName(k)})`};
});
export const TIME_CHOICES = ['4/4', '3/4', '2/4', '2/2', '3/8', '6/8', '9/8', '12/8', '5/4', '3/2'];
export const parseTime = (s: string): [number, number] => {
  const [a, b] = s.split('/').map(Number);
  return [a, b];
};

const fieldClass =
  'mt-1 w-full rounded-lg border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-2 text-sm text-[#1C1917] focus:border-[#9A3412] focus:outline-none';

interface ScoreEditorProps {
  /** Morceaux ouverts : un seul, ou tous ceux trouvés dans un document. */
  pieces: ScorePiece[];
  /** Présent juste après une conversion : images des pages et position des notes. */
  conversion?: Conversion | null;
  referenceA4Hz: number;
  onCancel: () => void;
  onSave: (pieces: ScorePiece[], start: ScorePiece | null) => void;
}

export const ScoreEditor: React.FC<ScoreEditorProps> = ({pieces: initial, conversion, referenceA4Hz, onCancel, onSave}) => {
  const [pieces, setPieces] = useState(initial);
  const [converted, setConverted] = useState<ConvertedPiece[]>(conversion?.pieces ?? []);
  const [index, setIndex] = useState(0);
  const [selectedNoteId, setSelectedNoteId] = useState<string | null>(initial[0]?.notes[0]?.id ?? null);
  const at = Math.min(index, pieces.length - 1);
  const piece = pieces[at];
  const source = converted[at] as ConvertedPiece | undefined;
  const selectedNote = piece.notes.find((n) => n.id === selectedNoteId) ?? null;
  const toCheck = useMemo(() => measuresToCheck(piece.notes, source?.checks ?? []), [piece.notes, source]);
  const imported = piece.source === 'pdf-local' || piece.source === 'photo-local';

  const setPiece = (next: ScorePiece) => setPieces((all) => all.map((p, i) => (i === at ? next : p)));
  const open = (i: number) => {
    setIndex(i);
    setSelectedNoteId(pieces[i]?.notes[0]?.id ?? null);
  };
  const goToMeasure = (measure: number) => {
    const first = piece.notes.find((n) => n.measure === measure);
    if (first) setSelectedNoteId(first.id);
  };

  const updateSelectedNote = (updater: (note: ScoreNote) => ScoreNote) => {
    if (!selectedNote) return;
    const notes = piece.notes.map((n) => (n.id === selectedNote.id ? updater(n) : n));
    setPiece({...piece, notes: rebeatMeasure(notes, selectedNote.measure)});
  };

  const addNoteAfterSelected = () => {
    const idx = piece.notes.findIndex((n) => n.id === selectedNoteId);
    const ref = idx >= 0 ? piece.notes[idx] : piece.notes[piece.notes.length - 1];
    const beats = (piece.timeSignature[0] * 4) / piece.timeSignature[1];
    let measure = ref ? ref.measure : 1;
    let beat = ref ? ref.beatInMeasure + ref.durationBeats : 1;
    if (beat >= beats + 1 - 1e-6) {
      measure++;
      beat = 1;
    }
    const added: ScoreNote = {
      id: `ed-${Date.now()}`,
      midi: ref && !ref.isRest ? ref.midi : 69,
      accidental: ref && !ref.isRest ? ref.accidental : undefined,
      durationBeats: ref ? ref.durationBeats : 1,
      dotted: ref?.dotted,
      measure,
      beatInMeasure: beat,
      dynamic: ref ? ref.dynamic : 'mf',
      articulation: 'detache',
    };
    const notes = [...piece.notes];
    if (idx >= 0) notes.splice(idx + 1, 0, added);
    else notes.push(added);
    setPiece({...piece, notes: rebeatMeasure(notes, measure)});
    setSelectedNoteId(added.id);
  };

  const deleteSelectedNote = () => {
    if (!selectedNote || piece.notes.length <= 2) return;
    const idx = piece.notes.findIndex((n) => n.id === selectedNote.id);
    const notes = rebeatMeasure(
      piece.notes.filter((n) => n.id !== selectedNote.id),
      selectedNote.measure,
    );
    setPiece({...piece, notes});
    setSelectedNoteId(notes[Math.max(0, idx - 1)]?.id ?? null);
  };

  const changeKey = (to: number) => {
    // Partition lue : les notes sans altération suivent la nouvelle armure.
    const notes = imported ? rekeyNotes(piece.notes, piece.sharpsOrFlats, to) : piece.notes;
    setPiece({...piece, notes, sharpsOrFlats: to, keySignature: keyName(to, / mineur$/.test(piece.keySignature))});
  };

  const changeTime = (time: [number, number]) => {
    const again = source && conversion ? conversion.reread(source.section, time, piece.sharpsOrFlats) : null;
    // Un très long morceau est coupé en parties : on ne peut plus le relire d'un bloc.
    const whole = source && converted.filter((c) => c.section === source.section).length === 1;
    if (!again || !whole) {
      setPiece({...piece, timeSignature: time});
      return;
    }
    setConverted((all) => all.map((c, i) => (i === at ? again : c)));
    setPiece({...piece, timeSignature: time, notes: again.piece.notes});
    setSelectedNoteId(again.piece.notes[0]?.id ?? null);
  };

  const dropPiece = () => {
    setPieces((all) => all.filter((_, i) => i !== at));
    setConverted((all) => all.filter((_, i) => i !== at));
    const next = Math.max(0, Math.min(at, pieces.length - 2));
    setIndex(next);
    setSelectedNoteId(pieces.filter((_, i) => i !== at)[next]?.notes[0]?.id ?? null);
  };

  const play = (note: ScoreNote) => {
    if (note.isRest || note.midi <= 0) return;
    violinSynth.playNote(note, {referenceA4Hz}, 0.6);
  };

  const nameOf = (v: ChordNote) => midiToFrenchLabel(v.midi, writtenWithFlat(v, piece.sharpsOrFlats));
  /** Change les notes jouées ensemble, et les fait entendre. */
  const setVoices = (voices: ChordNote[]) => {
    if (!selectedNote) return;
    const next = withVoices(selectedNote, voices);
    updateSelectedNote(() => next);
    play(next);
  };
  /** Déplace une des notes d'un demi-ton, en sautant celles qui sont déjà prises. */
  const moveVoice = (i: number, by: 1 | -1) => {
    if (!selectedNote) return;
    const voices = voicesOf(selectedNote);
    let midi = voices[i].midi + by;
    while (voices.some((v) => v.midi === midi)) midi += by;
    if (midi < 55 || midi > 105) return;
    setVoices(voices.map((v, k) => (k === i ? {...v, midi, accidental: undefined} : v)));
  };
  const addVoice = () => {
    if (!selectedNote) return;
    const voices = voicesOf(selectedNote);
    const low = voices[voices.length - 1].midi;
    // Une tierce mineure plus bas, ou plus haut quand il n'y a plus de place sous la note.
    setVoices([...voices, {midi: low - 3 >= 55 ? low - 3 : voices[0].midi + 4}]);
  };

  const selectedIndex = selectedNote ? piece.notes.indexOf(selectedNote) : -1;
  const step = (by: number) => {
    const next = piece.notes[selectedIndex + by];
    if (!next) return;
    setSelectedNoteId(next.id);
    play(next);
  };

  const several = pieces.length > 1;
  const currentTime = piece.timeSignature.join('/');
  const correct = (source?.checks.length ?? 0) - toCheck.length;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <button type="button" onClick={onCancel} className="min-h-[44px] text-xs font-medium text-[#57534E] hover:text-[#1C1917]">
            ← Annuler et revenir au répertoire
          </button>
          <h1 className="mt-1 font-display text-2xl font-semibold text-[#1C1917]">
            {source ? 'Vérifier la partition lue' : 'Modifier la partition'}
          </h1>
          <p className="mt-1 text-sm text-[#57534E]">
            {source
              ? 'Comparez avec l’original et touchez une note pour la corriger.'
              : 'Touchez une note pour changer sa hauteur, sa durée, son coup d’archet ou sa nuance.'}
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => onSave(pieces, null)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#E4DBCD] bg-white px-4 py-2 text-sm font-medium text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap"
          >
            <Save className="h-4 w-4 text-[#9A3412]" />
            {several ? `Enregistrer les ${pieces.length} morceaux` : 'Enregistrer'}
          </button>
          <button
            type="button"
            onClick={() => onSave(pieces, piece)}
            className="inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#9A3412] px-4 py-2 text-sm font-medium text-white hover:bg-[#7C2D12] whitespace-nowrap"
          >
            <Play className="h-4 w-4" />
            {several ? 'Enregistrer et travailler celui-ci' : 'Enregistrer et travailler'}
          </button>
        </div>
      </div>

      {several && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-[#E4DBCD] bg-white p-3">
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={at === 0}
              onClick={() => open(at - 1)}
              aria-label="Morceau précédent"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917] disabled:opacity-40"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <span className="text-sm font-medium text-[#1C1917] tabular-nums">
              Morceau {at + 1} sur {pieces.length}
            </span>
            <button
              type="button"
              disabled={at === pieces.length - 1}
              onClick={() => open(at + 1)}
              aria-label="Morceau suivant"
              className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] text-[#1C1917] disabled:opacity-40"
            >
              <ChevronRight className="h-4 w-4" />
            </button>
          </div>
          <button
            type="button"
            onClick={dropPiece}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-sm font-medium text-[#B91C1C] hover:bg-[#B91C1C]/5"
          >
            <Trash2 className="h-4 w-4" />
            Ne pas garder celui-ci
          </button>
        </div>
      )}

      {source && (
        <div className="rounded-2xl border border-[#E4DBCD] bg-[#F2ECE1]/70 p-4 text-sm text-[#1C1917]">
          {source.unreliable && (
            <p role="alert" className="mb-3 rounded-xl border border-[#B91C1C]/30 bg-white p-3 text-[#B91C1C]">
              Cette lecture n’est pas fiable : le lecteur a deviné beaucoup de notes. Il lit les partitions imprimées, pas les
              manuscrits ni les images trop floues. Cherchez une édition gravée ou reprenez la photo de plus près.
            </p>
          )}
          <p className="flex items-start gap-2">
            {toCheck.length === 0 && !source.unreliable ? (
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#15803D]" />
            ) : (
              <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#9A3412]" />
            )}
            <span>
              {piece.notes.filter((n) => !n.isRest).length} notes lues. La durée tombe juste dans {correct} mesures sur{' '}
              {source.checks.length}.{' '}
              {toCheck.length === 0
                ? 'Jetez quand même un œil à l’original : une hauteur peut être mal lue.'
                : 'À vérifier en premier :'}
            </span>
          </p>
          {toCheck.length > 0 && (
            <div className="mt-3 flex flex-wrap gap-2">
              {toCheck.slice(0, 40).map((m) => (
                <button
                  key={m}
                  type="button"
                  onClick={() => goToMeasure(m)}
                  className={`min-h-[44px] rounded-lg border px-3 text-xs font-medium tabular-nums ${
                    selectedNote?.measure === m
                      ? 'border-[#9A3412] bg-[#9A3412] text-white'
                      : 'border-[#9A3412]/40 bg-white text-[#9A3412] hover:bg-[#9A3412]/5'
                  }`}
                >
                  Mesure {m}
                </button>
              ))}
            </div>
          )}
          {!source.timeFound && (
            <p className="mt-2 text-[#57534E]">
              Aucun chiffrage lisible sur ces pages : {currentTime} est déduit des mesures. Changez-le ci-dessous s’il est faux.
            </p>
          )}
        </div>
      )}

      <div className="grid grid-cols-1 gap-3 rounded-2xl border border-[#E4DBCD] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
        <label className="block">
          <span className="text-xs font-medium text-[#57534E]">Titre du morceau</span>
          <input type="text" value={piece.title} onChange={(e) => setPiece({...piece, title: e.target.value})} className={fieldClass} />
        </label>
        <label className="block">
          <span className="text-xs font-medium text-[#57534E]">Armure</span>
          <select value={piece.sharpsOrFlats} onChange={(e) => changeKey(Number(e.target.value))} className={fieldClass}>
            {KEY_CHOICES.map((k) => (
              <option key={k.value} value={k.value}>
                {k.label}
              </option>
            ))}
          </select>
        </label>
        <label className="block">
          <span className="text-xs font-medium text-[#57534E]">Chiffrage</span>
          <select value={currentTime} onChange={(e) => changeTime(parseTime(e.target.value))} className={fieldClass}>
            {(TIME_CHOICES.includes(currentTime) ? TIME_CHOICES : [currentTime, ...TIME_CHOICES]).map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
          {source && <span className="mt-1 block text-xs text-[#57534E]">Le changer relit le morceau et efface vos corrections.</span>}
        </label>
        <label className="block">
          <span className="text-xs font-medium text-[#57534E]">Tempo (battements par minute)</span>
          <input
            type="number"
            min={40}
            max={160}
            value={piece.targetBpm}
            onChange={(e) => setPiece({...piece, targetBpm: Number(e.target.value) || 80})}
            className={`${fieldClass} font-mono tabular-nums`}
          />
        </label>
      </div>

      {source && conversion && conversion.pageImages.size > 0 ? (
        <OriginalPages
          images={conversion.pageImages}
          places={source.places}
          notes={piece.notes}
          selected={selectedNote}
          flagged={toCheck}
          onSelect={(n) => {
            setSelectedNoteId(n.id);
            play(n);
          }}
        />
      ) : (
        piece.sourcePreviewDataUrl && (
          <div className="rounded-2xl border border-[#E4DBCD] bg-white p-4">
            <div className="mb-2 text-sm font-medium text-[#1C1917]">Original</div>
            <div className="max-h-72 overflow-auto rounded-xl border border-[#E4DBCD] bg-[#F9F6F0]">
              <img src={piece.sourcePreviewDataUrl} alt="Première page de la partition d’origine" className="h-auto w-full object-contain" />
            </div>
          </div>
        )
      )}

      {selectedNote && (
        <div className="rounded-2xl border border-[#E4DBCD] bg-white p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <div className="text-xs text-[#57534E]">
                {selectedNote.isRest ? 'Silence choisi' : 'Note choisie'} · mesure {selectedNote.measure}
              </div>
              <div className="font-display text-xl font-semibold text-[#1C1917]" aria-live="polite">
                {selectedNote.isRest
                  ? 'Silence (pause)'
                  : voicesOf(selectedNote).map(nameOf).reverse().join(' + ')}
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() => step(-1)}
                disabled={selectedIndex <= 0}
                aria-label="Note précédente"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4DBCD] bg-white text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => step(1)}
                disabled={selectedIndex >= piece.notes.length - 1}
                aria-label="Note suivante"
                className="flex h-11 w-11 items-center justify-center rounded-xl border border-[#E4DBCD] bg-white text-[#1C1917] hover:bg-[#F2ECE1] disabled:opacity-40"
              >
                <ChevronRight className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() =>
                  updateSelectedNote((n) => ({
                    ...n,
                    isRest: !n.isRest,
                    midi: n.isRest ? 69 : 0,
                    chord: undefined,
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
                onClick={addNoteAfterSelected}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] px-3 py-1.5 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1] whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Ajouter note après
              </button>
              <button
                type="button"
                onClick={deleteSelectedNote}
                disabled={piece.notes.length <= 2}
                className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-[#B91C1C]/30 bg-white px-3 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#B91C1C]/5 disabled:opacity-40 whitespace-nowrap"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Supprimer
              </button>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {/* Pitch adjust */}
            {!selectedNote.isRest && (
              <div>
                <div className="text-xs font-medium text-[#57534E]">
                  {isChord(selectedNote) ? 'Notes jouées ensemble (demi-tons)' : 'Hauteur (demi-tons)'}
                </div>
                <div className="mt-2 space-y-2">
                  {voicesOf(selectedNote).map((voice, i, all) => (
                    <div key={voice.midi} className="flex items-center gap-2">
                      {all.length > 1 && (
                        <span className="w-14 shrink-0 text-xs font-semibold text-[#1C1917]">{nameOf(voice)}</span>
                      )}
                      <button
                        type="button"
                        onClick={() => moveVoice(i, -1)}
                        aria-label={`Descendre ${nameOf(voice)} d’un demi-ton`}
                        className="min-h-[44px] flex-1 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] text-sm font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
                      >
                        − ½ ton
                      </button>
                      <button
                        type="button"
                        onClick={() => moveVoice(i, 1)}
                        aria-label={`Monter ${nameOf(voice)} d’un demi-ton`}
                        className="min-h-[44px] flex-1 rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] text-sm font-semibold text-[#1C1917] hover:bg-[#F2ECE1]"
                      >
                        + ½ ton
                      </button>
                      {all.length > 1 && (
                        <button
                          type="button"
                          onClick={() => setVoices(all.filter((_, k) => k !== i))}
                          aria-label={`Enlever ${nameOf(voice)}`}
                          className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[#B91C1C]/30 bg-white text-[#B91C1C] hover:bg-[#B91C1C]/5"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      )}
                    </div>
                  ))}
                  {voicesOf(selectedNote).length < 4 && (
                    <button
                      type="button"
                      onClick={addVoice}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-[#E4DBCD] bg-white px-3 text-xs font-medium text-[#1C1917] hover:bg-[#F2ECE1]"
                    >
                      <Plus className="h-3.5 w-3.5" />
                      Ajouter une note en même temps
                    </button>
                  )}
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
                        dotted: d.dotted,
                      }))
                    }
                    className={`min-h-[44px] rounded-lg px-2.5 py-1 text-xs font-medium ${
                      Math.abs(selectedNote.durationBeats - d.val) < 0.01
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
                      className={`min-h-[44px] flex-1 rounded-lg px-2 py-1 text-xs font-medium whitespace-nowrap ${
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
                      className={`min-h-[44px] rounded-lg px-2.5 py-1 font-display text-xs italic font-semibold ${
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
                      className={`min-h-[44px] rounded-lg px-2.5 py-1 text-xs font-medium ${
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

      <EngravedScore
        piece={piece}
        selectedNoteId={selectedNoteId}
        flaggedMeasures={toCheck}
        onSelectNote={(note) => {
          setSelectedNoteId(note.id);
          play(note);
        }}
      />
    </div>
  );
};

interface OriginalPagesProps {
  images: Map<number, string>;
  places: Map<string, NotePlace>;
  notes: ScoreNote[];
  selected: ScoreNote | null;
  flagged: number[];
  onSelect: (note: ScoreNote) => void;
}

/** La page d'origine, avec un point sur chaque note lue : sans point, la note est oubliée, ornementale ou jouée par l’orchestre. */
const OriginalPages: React.FC<OriginalPagesProps> = ({images, places, notes, selected, flagged, onSelect}) => {
  const box = useRef<HTMLDivElement | null>(null);
  const [loaded, setLoaded] = useState(0);
  // Une note ajoutée à la main n'a pas de place sur la page : on montre celle qui la précède.
  const spot = useMemo(() => {
    let i = selected ? notes.findIndex((n) => n.id === selected.id) : 0;
    for (; i >= 0; i--) {
      const p = notes[i] && places.get(notes[i].id);
      if (p) return p;
    }
    return places.values().next().value ?? null;
  }, [notes, places, selected]);
  const page = spot?.page ?? images.keys().next().value ?? 1;
  const onPage = notes.filter((n) => places.get(n.id)?.page === page);

  useEffect(() => {
    const el = box.current;
    if (!el || !spot) return;
    el.scrollTo({
      top: spot.y * el.scrollHeight - el.clientHeight / 2,
      left: spot.x * el.scrollWidth - el.clientWidth / 2,
    });
  }, [spot, loaded]);

  return (
    <div className="rounded-2xl border border-[#E4DBCD] bg-white p-4">
      <div className="mb-2 flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-sm font-medium text-[#1C1917]">Original{images.size > 1 ? `, page ${page}` : ''}</span>
        <span className="text-xs text-[#57534E]">Un point par note lue. Sans point : note oubliée, ornement ou passage d’orchestre.</span>
      </div>
      <div ref={box} className="h-64 overflow-auto rounded-xl border border-[#E4DBCD] bg-[#F9F6F0] sm:h-80">
        <div className="relative w-full min-w-[820px]">
          <img src={images.get(page)} alt={`Page ${page} de la partition d’origine`} onLoad={() => setLoaded((n) => n + 1)} className="block h-auto w-full" />
          {onPage.map((n) => {
            const p = places.get(n.id)!;
            const isSelected = n.id === selected?.id;
            return (
              <button
                key={n.id}
                type="button"
                tabIndex={-1}
                aria-label={`${n.isRest ? 'Silence' : 'Note'}, mesure ${n.measure}`}
                onClick={() => onSelect(n)}
                style={{left: `${p.x * 100}%`, top: `${p.y * 100}%`}}
                className={`absolute -translate-x-1/2 -translate-y-1/2 rounded-full ${
                  isSelected
                    ? 'z-10 h-6 w-6 border-2 border-[#9A3412] bg-[#9A3412]/20'
                    : `h-2 w-2 ${flagged.includes(n.measure) ? 'bg-[#DC2626]/80' : n.isRest ? 'bg-[#0369A1]/50' : 'bg-[#15803D]/70'}`
                }`}
              />
            );
          })}
        </div>
      </div>
    </div>
  );
};
