/**
 * Fichiers de partition ouverts sur l'appareil : PDF (pdf.js), photo, MusicXML.
 * La lecture des notes d'un PDF ou d'une photo est dans src/services/omr/.
 */
import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {ChordNote, ScoreNote, ScorePiece} from '../types';
import {voicesOf, withVoices} from './chords';
import {keyName} from './notation';
import {isStaleChunkError, reloadForNewVersion} from './staleChunk';

let bundledPdfWorkerReady: Promise<void> | null = null;

/**
 * Loads the legacy PDF.js worker module directly into memory via Vite's bundled chunk.
 * Setting globalThis.pdfjsWorker BEFORE pdfjsLib.getDocument() completely bypasses
 * cross-origin/auth-proxy/iframe Web Worker fetch failures across Chrome, Safari, iOS, and Android.
 */
async function ensureBundledPdfWorker(): Promise<void> {
  const g = globalThis as unknown as {pdfjsWorker?: {WorkerMessageHandler?: unknown}};
  if (g.pdfjsWorker?.WorkerMessageHandler) return;
  if (!bundledPdfWorkerReady) {
    bundledPdfWorkerReady = import('pdfjs-dist/legacy/build/pdf.worker.min.mjs')
      .then((mod) => {
        if (!g.pdfjsWorker?.WorkerMessageHandler && mod?.WorkerMessageHandler) {
          g.pdfjsWorker = {WorkerMessageHandler: mod.WorkerMessageHandler};
        }
      })
      .catch((err) => {
        bundledPdfWorkerReady = null;
        throw err;
      });
  }
  await bundledPdfWorkerReady;
}

/**
 * Charge le moteur PDF en arrière-plan (à l'ouverture du répertoire), pendant que les
 * fichiers de la version affichée sont encore disponibles.
 */
export function prefetchPdfEngine(): void {
  void ensureBundledPdfWorker().catch(() => {});
}

export interface PdfSession {
  pageCount: number;
  /** Dessine une page ; `longSide` : longueur de son grand côté, en pixels. */
  renderPage: (pageNumber: number, longSide?: number) => Promise<HTMLCanvasElement>;
  close: () => Promise<void>;
}

/**
 * Opens a PDF file ONCE in memory so browsing or converting 10, 50, or 200+ pages
 * never re-reads the file or duplicates multi-megabyte buffers.
 */
export async function openPdfSession(file: File): Promise<PdfSession> {
  try {
    await ensureBundledPdfWorker();
  } catch (err) {
    if (!isStaleChunkError(err)) throw err;
    // Fichier du moteur PDF d'une version précédente, effacé par une mise à jour du site.
    if (reloadForNewVersion()) {
      throw new Error('Une nouvelle version de L’Archet vient d’être installée : rechargement de la page…');
    }
    throw new Error(
      'Le moteur PDF n’a pas pu être chargé. Vérifiez votre connexion, puis fermez et rouvrez l’application.',
    );
  }
  const rawBytes = new Uint8Array(await file.arrayBuffer());

  let task: pdfjsLib.PDFDocumentLoadingTask;
  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    // Fichiers annexes publiés par pdfjsAssets.ts (décodeur JBIG2 des scans IMSLP, polices).
    const pdfjsBase = new URL(`${import.meta.env.BASE_URL}pdfjs/`, window.location.href).href;
    task = pdfjsLib.getDocument({
      data: rawBytes,
      wasmUrl: `${pdfjsBase}wasm/`,
      standardFontDataUrl: `${pdfjsBase}standard_fonts/`,
      useSystemFonts: true,
      disableAutoFetch: true,
      disableStream: true,
      verbosity: 0,
    });
    pdf = await task.promise;
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/password/i.test(msg)) {
      throw new Error('Ce fichier PDF est protégé par un mot de passe.');
    }
    if (/Invalid PDF structure/i.test(msg) || /header/i.test(msg)) {
      throw new Error('Ce fichier ne semble pas être un PDF valide ou est corrompu.');
    }
    throw new Error(`Impossible d’ouvrir ce PDF localement (${msg}).`);
  }

  let closed = false;

  const renderPage = async (pageNumber: number, longSide = 1700): Promise<HTMLCanvasElement> => {
    if (closed) throw new Error('Session PDF fermée.');
    const clampedPage = Math.max(1, Math.min(pdf.numPages, Math.round(pageNumber)));
    const page = await pdf.getPage(clampedPage);
    try {
      const natural = page.getViewport({scale: 1});
      const viewport = page.getViewport({scale: longSide / Math.max(natural.width, natural.height, 1)});

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(viewport.width));
      canvas.height = Math.max(1, Math.round(viewport.height));
      const ctx = canvas.getContext('2d', {willReadFrequently: true});
      if (!ctx) throw new Error('Contexte Canvas 2D indisponible sur cet appareil.');

      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({canvasContext: ctx, viewport, canvas}).promise;
      return canvas;
    } finally {
      page.cleanup();
    }
  };

  const close = async () => {
    if (closed) return;
    closed = true;
    await pdf.cleanup().catch(() => {});
    await task.destroy().catch(() => {});
  };

  return {
    pageCount: pdf.numPages,
    renderPage,
    close,
  };
}

export async function isPdfFile(file: File): Promise<boolean> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.pdf') || file.type === 'application/pdf' || file.type === 'application/x-pdf') {
    return true;
  }
  try {
    const header = new Uint8Array(await file.slice(0, 8).arrayBuffer());
    const text = new TextDecoder('ascii').decode(header);
    return text.includes('%PDF');
  } catch {
    return false;
  }
}

export async function renderImageFileToCanvas(file: File): Promise<HTMLCanvasElement> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Impossible de lire le fichier image.'));
      el.src = url;
    });
    const maxDim = 3200; // assez fin pour lire les notes, sans saturer la mémoire d'un téléphone
    const ratio = Math.min(1, maxDim / Math.max(img.width, img.height));
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(img.width * ratio));
    canvas.height = Math.max(1, Math.round(img.height * ratio));
    const ctx = canvas.getContext('2d', {willReadFrequently: true});
    if (!ctx) throw new Error('Contexte Canvas 2D indisponible.');
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    return canvas;
  } finally {
    URL.revokeObjectURL(url);
  }
}

/**
 * Accepts uncompressed .musicxml/.xml OR compressed .mxl archives (MuseScore / Dorico / Finale default).
 */
export async function parseMusicXmlOrMxlFile(file: File): Promise<ScorePiece> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.mxl')) {
    const zip = await JSZip.loadAsync(await file.arrayBuffer());
    let targetXmlPath: string | null = null;
    const containerFile = zip.file('META-INF/container.xml');
    if (containerFile) {
      const containerText = await containerFile.async('string');
      const match = containerText.match(/full-path="([^"]+\.(?:xml|musicxml))"/i);
      if (match?.[1]) targetXmlPath = match[1];
    }
    if (!targetXmlPath) {
      const candidate = Object.keys(zip.files).find(
        (name) =>
          !name.startsWith('META-INF/') &&
          (name.toLowerCase().endsWith('.musicxml') || name.toLowerCase().endsWith('.xml')),
      );
      if (candidate) targetXmlPath = candidate;
    }
    if (!targetXmlPath || !zip.file(targetXmlPath)) {
      throw new Error('Archive .mxl invalide : aucune partition XML interne trouvée.');
    }
    const xmlText = await zip.file(targetXmlPath)!.async('string');
    return parseMusicXmlToScorePiece(xmlText, file.name);
  }

  const text = await file.text();
  return parseMusicXmlToScorePiece(text, file.name);
}

/** Au-delà, l'écran de travail devient lent. */
const MAX_XML_NOTES = 1500;

/**
 * Local MusicXML (.musicxml / .xml / .mxl) parser running 100% on-device.
 * Rests, dotted notes, dynamics, slurs, fingerings and violin bowings.
 */
export function parseMusicXmlToScorePiece(xmlText: string, fileName: string): ScorePiece {
  const parser = new DOMParser();
  const doc = parser.parseFromString(xmlText, 'application/xml');
  if (doc.querySelector('parsererror')) {
    throw new Error('Fichier MusicXML invalide ou corrompu.');
  }

  const title =
    doc.querySelector('work-title')?.textContent?.trim() ||
    doc.querySelector('movement-title')?.textContent?.trim() ||
    fileName.replace(/\.(musicxml|xml|mxl)$/i, '');

  const composer =
    doc.querySelector('creator[type="composer"]')?.textContent?.trim() || 'Import MusicXML';

  const fifths = Number(doc.querySelector('key > fifths')?.textContent ?? 0) || 0;
  const beats = Number(doc.querySelector('time > beats')?.textContent ?? 4) || 4;
  const beatType = Number(doc.querySelector('time > beat-type')?.textContent ?? 4) || 4;

  const stepOffsets: Record<string, number> = {
    C: 0,
    D: 2,
    E: 4,
    F: 5,
    G: 7,
    A: 9,
    B: 11,
  };

  const readPitch = (el: Element): ChordNote | null => {
    const step = el.querySelector('pitch > step')?.textContent?.trim();
    if (!step || !(step in stepOffsets)) return null;
    const octave = Number(el.querySelector('pitch > octave')?.textContent ?? 4);
    const alter = Number(el.querySelector('pitch > alter')?.textContent ?? 0);
    return {
      midi: Math.max(55, Math.min(105, (octave + 1) * 12 + stepOffsets[step] + alter)),
      accidental: alter > 0 ? 'sharp' : alter < 0 ? 'flat' : undefined,
      finger: el.querySelector('notations technical fingering')?.textContent?.trim() || undefined,
    };
  };

  // Une seule partie : celle du violon si elle est nommée, sinon la première. Les autres
  // (piano, deuxième violon…) ne doivent pas être lues à la suite de la mélodie.
  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));
  const partName = (id: string | null) =>
    (id ? doc.querySelector(`score-part[id="${id}"] > part-name`)?.textContent : '') ?? '';
  const chosenPart =
    parts.find((p) => /violon|violin|vl\.?\s*1?$|vln/i.test(partName(p.getAttribute('id')))) ?? parts[0];
  const measures = Array.from(chosenPart?.querySelectorAll(':scope > measure') ?? []);
  const mode = doc.querySelector('key > mode')?.textContent?.trim().toLowerCase();
  // Première voix rencontrée : une portée à deux voix ne doit pas mélanger ses notes.
  let mainVoice: string | null = null;
  let divisions = 1;
  let activeDynamic: ScoreNote['dynamic'] = 'mf';
  const notes: ScoreNote[] = [];

  measures.forEach((measureEl, mIdx) => {
    const divEl = measureEl.querySelector('attributes > divisions');
    if (divEl && Number(divEl.textContent) > 0) {
      divisions = Number(divEl.textContent);
    }

    const dynEl = measureEl.querySelector('direction dynamics');
    if (dynEl) {
      if (dynEl.querySelector('p, pp')) activeDynamic = 'p';
      else if (dynEl.querySelector('f, ff')) activeDynamic = 'f';
      else if (dynEl.querySelector('mf, mp')) activeDynamic = 'mf';
    }

    let beatCursor = 1;
    /** Rang de la note qui reçoit les notes `<chord/>` suivantes, ou −1. */
    let chordAt = -1;
    const noteEls = Array.from(measureEl.querySelectorAll('note'));
    for (const nEl of noteEls) {
      if (nEl.querySelector('grace')) continue;
      const voice = nEl.querySelector('voice')?.textContent?.trim() ?? '1';
      if (mainVoice === null) mainVoice = voice;
      if (voice !== mainVoice) continue;
      if (nEl.querySelector('chord')) {
        const added = readPitch(nEl);
        if (added && chordAt >= 0) notes[chordAt] = withVoices(notes[chordAt], [...voicesOf(notes[chordAt]), added]);
        continue;
      }
      chordAt = -1;
      const durRaw = Number(nEl.querySelector('duration')?.textContent ?? divisions);
      // Au vingt-quatrième de temps près : triples croches et triolets gardent leur vraie durée.
      const durationBeats = Math.max(1 / 12, Math.min(8, Math.round((durRaw / divisions) * 24) / 24));
      const dotted = Boolean(nEl.querySelector('dot'));

      if (nEl.querySelector('rest')) {
        notes.push({
          id: `mxml-r-${Date.now()}-${notes.length + 1}`,
          midi: 0,
          isRest: true,
          durationBeats,
          dotted,
          measure: mIdx + 1,
          beatInMeasure: beatCursor,
          dynamic: activeDynamic,
          articulation: 'detache',
        });
        beatCursor += durationBeats;
        if (notes.length >= MAX_XML_NOTES) break;
        continue;
      }

      const pitch = readPitch(nEl);
      if (!pitch) continue;
      const hasStaccato = Boolean(nEl.querySelector('notations articulations staccato'));
      const hasSpiccato = Boolean(nEl.querySelector('notations articulations staccatissimo'));
      const hasAccent = Boolean(nEl.querySelector('notations articulations accent, strong-accent'));
      const slurEl = nEl.querySelector('notations slur');
      const slurType = slurEl?.getAttribute('type');

      const hasDownBow = Boolean(nEl.querySelector('notations technical down-bow'));
      const hasUpBow = Boolean(nEl.querySelector('notations technical up-bow'));
      const bowing: ScoreNote['bowing'] = hasDownBow ? 'down' : hasUpBow ? 'up' : undefined;

      let articulation: ScoreNote['articulation'] = 'detache';
      if (hasSpiccato) articulation = 'spiccato';
      else if (hasStaccato) articulation = 'staccato';
      else if (hasAccent) articulation = 'martele';
      else if (slurType) articulation = 'legato';

      notes.push({
        id: `mxml-${Date.now()}-${notes.length + 1}`,
        ...pitch,
        durationBeats,
        dotted,
        bowing,
        measure: mIdx + 1,
        beatInMeasure: beatCursor,
        dynamic: activeDynamic,
        articulation,
        slurStart: slurType === 'start',
        slurEnd: slurType === 'stop',
      });
      chordAt = notes.length - 1;
      beatCursor += durationBeats;
      if (notes.length >= MAX_XML_NOTES) break;
    }
  });

  if (notes.filter((n) => !n.isRest).length === 0) {
    throw new Error('Aucune note jouable trouvée dans ce fichier MusicXML.');
  }

  const keySignature = keyName(fifths, mode === 'minor');

  return {
    id: `mxml-${Date.now()}`,
    title,
    composer,
    pillar: 'repertoire',
    level: 'intermediaire',
    keySignature,
    sharpsOrFlats: fifths,
    timeSignature: [beats, beatType],
    targetBpm: 84,
    droneMidi: 69,
    pedagogicalGoal: 'Partition importée localement depuis un fichier MusicXML (.mxl / .xml).',
    source: 'musicxml',
    notes,
    createdAt: new Date().toISOString(),
  };
}
