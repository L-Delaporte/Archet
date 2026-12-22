import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {ScoreNote, ScorePiece} from '../types';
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
  renderPage: (pageNumber: number, targetScale?: number) => Promise<HTMLCanvasElement>;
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

  const renderPage = async (pageNumber: number, targetScale = 2.0): Promise<HTMLCanvasElement> => {
    if (closed) throw new Error('Session PDF fermée.');
    const clampedPage = Math.max(1, Math.min(pdf.numPages, Math.round(pageNumber)));
    const page = await pdf.getPage(clampedPage);
    try {
      const baseViewport = page.getViewport({scale: 1});
      const maxDim = 1800;
      const effectiveScale = Math.min(
        targetScale,
        maxDim / Math.max(1, Math.max(baseViewport.width, baseViewport.height)),
      );
      const viewport = page.getViewport({scale: Math.max(1.15, effectiveScale)});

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

export interface LocalOmrDiagnostics {
  stavesDetected: number;
  notesDetected: number;
  avgStaffSpacePx: number;
  deskewAngleDeg: number;
  estimatedKeySignature: string;
  processingMs: number;
  confidenceLabel: 'Élevée' | 'Moyenne' | 'Modèle manuel';
  summary: string;
  pagesAnalyzed?: number;
  skippedPages?: number;
}

export interface LocalOmrResult {
  piece: ScorePiece;
  annotatedPreviewDataUrl: string;
  diagnostics: LocalOmrDiagnostics;
}

export interface MultiPageOmrProgress {
  currentPage: number;
  processedCount: number;
  totalPages: number;
  stavesFound: number;
  notesFound: number;
  skippedPages: number;
}

export interface MultiPageOmrBatchResult {
  pieces: ScorePiece[];
  diagnostics: LocalOmrDiagnostics;
}

export interface CropRegionPct {
  topPct: number; // 0..45
  bottomPct: number; // 55..100
  leftPct: number; // 0..30
  rightPct: number; // 70..100
}

const C_MAJOR_STEPS = [0, 2, 4, 5, 7, 9, 11]; // C D E F G A B

/** Armure : nombre de dièses (positif) ou de bémols (négatif), ou détection automatique. */
export type KeySignatureChoice = number | 'auto';

export const KEY_SIGNATURE_NAMES: Record<number, string> = {
  [-4]: 'Lab majeur',
  [-3]: 'Mib majeur',
  [-2]: 'Sib majeur',
  [-1]: 'Fa majeur',
  0: 'Do majeur',
  1: 'Sol majeur',
  2: 'Ré majeur',
  3: 'La majeur',
  4: 'Mi majeur',
};

const KEY_SHARP_ORDER = [3, 0, 4, 1]; // F, C, G, D (degree index in C..B)
const KEY_FLAT_ORDER = [6, 2, 5, 1]; // B, E, A, D

function diatonicStepFromE4ToMidi(stepFromE4: number, sharpsOrFlats = 0): number {
  const totalDiatonic = 4 * 7 + 2 + stepFromE4;
  const octave = Math.floor(totalDiatonic / 7);
  const degree = ((totalDiatonic % 7) + 7) % 7;
  let alter = 0;
  if (sharpsOrFlats > 0 && KEY_SHARP_ORDER.slice(0, sharpsOrFlats).includes(degree)) {
    alter = 1;
  } else if (sharpsOrFlats < 0 && KEY_FLAT_ORDER.slice(0, -sharpsOrFlats).includes(degree)) {
    alter = -1;
  }
  const midi = (octave + 1) * 12 + C_MAJOR_STEPS[degree] + alter;
  return Math.max(55, Math.min(93, midi));
}

export async function getPdfPageCount(file: File): Promise<number> {
  const session = await openPdfSession(file);
  try {
    return session.pageCount;
  } finally {
    await session.close();
  }
}

export async function renderPdfPageWithMeta(
  file: File,
  pageNumber: number,
  scale = 2.0,
): Promise<{canvas: HTMLCanvasElement; pageCount: number}> {
  const session = await openPdfSession(file);
  try {
    const canvas = await session.renderPage(pageNumber, scale);
    return {canvas, pageCount: session.pageCount};
  } finally {
    await session.close();
  }
}

export async function renderPdfPageToCanvas(
  file: File,
  pageNumber: number,
  scale = 2.0,
): Promise<HTMLCanvasElement> {
  const {canvas} = await renderPdfPageWithMeta(file, pageNumber, scale);
  return canvas;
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
    const maxDim = 1800;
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

function cropCanvas(source: HTMLCanvasElement, region?: CropRegionPct): HTMLCanvasElement {
  if (
    !region ||
    (region.topPct <= 0 &&
      region.bottomPct >= 100 &&
      region.leftPct <= 0 &&
      region.rightPct >= 100)
  ) {
    return source;
  }
  const sx = Math.round((region.leftPct / 100) * source.width);
  const sy = Math.round((region.topPct / 100) * source.height);
  const sw = Math.max(32, Math.round(((region.rightPct - region.leftPct) / 100) * source.width));
  const sh = Math.max(32, Math.round(((region.bottomPct - region.topPct) / 100) * source.height));
  const out = document.createElement('canvas');
  out.width = sw;
  out.height = sh;
  const ctx = out.getContext('2d', {willReadFrequently: true})!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, sw, sh);
  ctx.drawImage(source, sx, sy, sw, sh, 0, 0, sw, sh);
  return out;
}

/**
 * Hybrid Bradley-Roth adaptive binarization.
 * Preserves crisp thin anti-aliased staff lines on digital PDFs while handling shadows on photos/scans.
 */
function adaptiveBinarize(
  gray: Uint8Array,
  width: number,
  height: number,
  isDigitalPdf: boolean,
): Uint8Array {
  const integral = new Float64Array((width + 1) * (height + 1));
  const stride = width + 1;
  for (let y = 1; y <= height; y++) {
    let rowSum = 0;
    const gRow = (y - 1) * width;
    const iRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 1; x <= width; x++) {
      rowSum += gray[gRow + x - 1];
      integral[iRow + x] = integral[prevRow + x] + rowSum;
    }
  }

  let brightCount = 0;
  let totalSample = 0;
  const sampleStep = Math.max(1, Math.floor((width * height) / 12000));
  for (let i = 0; i < gray.length; i += sampleStep) {
    totalSample++;
    if (gray[i] >= 235) brightCount++;
  }
  const hasCleanWhitePaper = isDigitalPdf && brightCount / Math.max(1, totalSample) > 0.65;

  const binary = new Uint8Array(width * height);
  const radius = Math.max(14, Math.min(38, Math.round(width * 0.025)));
  const factor = hasCleanWhitePaper ? 0.91 : 0.86;
  const globalInkCutoff = hasCleanWhitePaper ? 198 : 115;

  for (let y = 0; y < height; y++) {
    const y1 = Math.max(0, y - radius);
    const y2 = Math.min(height - 1, y + radius);
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      const val = gray[rowOff + x];
      if (val <= globalInkCutoff) {
        binary[rowOff + x] = 1;
        continue;
      }
      if (val >= 236) {
        binary[rowOff + x] = 0;
        continue;
      }
      const x1 = Math.max(0, x - radius);
      const x2 = Math.min(width - 1, x + radius);
      const area = (x2 - x1 + 1) * (y2 - y1 + 1);
      const sum =
        integral[(y2 + 1) * stride + (x2 + 1)] -
        integral[y1 * stride + (x2 + 1)] -
        integral[(y2 + 1) * stride + x1] +
        integral[y1 * stride + x1];
      const localMean = sum / area;
      binary[rowOff + x] = val < Math.min(226, localMean * factor) ? 1 : 0;
    }
  }
  return binary;
}

function estimateSkewAngleDeg(binary: Uint8Array, width: number, height: number): number {
  const stepX = Math.max(2, Math.floor(width / 260));
  const stepY = Math.max(1, Math.floor(height / 420));
  const cx = width / 2;
  const cy = height / 2;

  const scoreAngle = (deg: number, rowStep = stepY) => {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const bins = new Float32Array(Math.ceil(height / rowStep) + 4);
    for (let y = 0; y < height; y += rowStep) {
      const dy = y - cy;
      const rowOff = y * width;
      for (let x = 0; x < width; x += stepX) {
        if (!binary[rowOff + x]) continue;
        const rotY = Math.round((x - cx) * sinA + dy * cosA + cy);
        const b = Math.floor(rotY / rowStep);
        if (b >= 0 && b < bins.length) bins[b] += 1;
      }
    }
    let score = 0;
    for (let i = 0; i < bins.length; i++) {
      score += bins[i] * bins[i];
    }
    return score;
  };

  let bestAngle = 0;
  let bestScore = scoreAngle(0);
  for (let deg = -4; deg <= 4.01; deg += 0.8) {
    const s = scoreAngle(deg);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = deg;
    }
  }
  const center = bestAngle;
  for (let deg = center - 0.8; deg <= center + 0.81; deg += 0.2) {
    const s = scoreAngle(deg);
    if (s > bestScore) {
      bestScore = s;
      bestAngle = Number(deg.toFixed(1));
    }
  }
  // Fine pass: on a dense page a 0.15° tilt already moves a staff line by 2-3 px from one
  // end to the other, enough to put notes on the wrong line or space.
  // Rows are binned pixel by pixel here, otherwise such small angles do not show.
  const coarse = bestAngle;
  let fineScore = scoreAngle(coarse, 1);
  for (let deg = coarse - 0.2; deg <= coarse + 0.201; deg += 0.05) {
    const s = scoreAngle(deg, 1);
    if (s > fineScore) {
      fineScore = s;
      bestAngle = Number(deg.toFixed(2));
    }
  }
  return Math.abs(bestAngle) < 0.05 ? 0 : bestAngle;
}

function rotateCanvas(source: HTMLCanvasElement, angleDeg: number): HTMLCanvasElement {
  if (Math.abs(angleDeg) < 0.05) return source;
  const out = document.createElement('canvas');
  out.width = source.width;
  out.height = source.height;
  const ctx = out.getContext('2d', {willReadFrequently: true})!;
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, out.width, out.height);
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((angleDeg * Math.PI) / 180);
  ctx.drawImage(source, -source.width / 2, -source.height / 2);
  return out;
}

interface DetectedStaff {
  linesY: [number, number, number, number, number];
  spacePx: number;
  xStart: number;
  xEnd: number;
}

function detectStaves(binary: Uint8Array, width: number, height: number): DetectedStaff[] {
  // Only pixels that belong to long horizontal runs count: stems, noteheads and
  // bar lines make short runs, so a staff full of notes still shows 5 distinct
  // peaks instead of one dark band. Tiny gaps (photo/scan noise) are bridged.
  const rowCounts = new Float32Array(height);
  const minRun = Math.max(12, Math.round(width * 0.012));
  const maxGap = 2;
  for (let y = 0; y < height; y++) {
    let count = 0;
    const rowOff = y * width;
    let runStart = -1;
    let runInk = 0;
    let lastInk = -1;
    for (let x = 0; x <= width; x++) {
      const ink = x < width && binary[rowOff + x] === 1;
      if (ink) {
        if (runStart < 0 || x - lastInk > maxGap + 1) {
          if (runStart >= 0 && lastInk - runStart + 1 >= minRun) count += runInk;
          runStart = x;
          runInk = 0;
        }
        runInk++;
        lastInk = x;
      }
    }
    if (runStart >= 0 && lastInk - runStart + 1 >= minRun) count += runInk;
    rowCounts[y] = count / width;
  }

  // Local maxima of the long-run density, merged only when no clear valley
  // separates them (blurred photos make neighbouring lines bleed together).
  const rawPeaks: Array<{y: number; density: number}> = [];
  for (let y = 1; y < height - 1; y++) {
    const v = rowCounts[y];
    if (v < 0.13 || v <= rowCounts[y - 1] || v < rowCounts[y + 1]) continue;
    const last = rawPeaks[rawPeaks.length - 1];
    if (last) {
      let valley = v;
      for (let k = last.y; k <= y; k++) valley = Math.min(valley, rowCounts[k]);
      if (y - last.y <= 2 || valley > 0.7 * Math.min(last.density, v)) {
        if (v > last.density) rawPeaks[rawPeaks.length - 1] = {y, density: v};
        continue;
      }
    }
    rawPeaks.push({y, density: v});
  }

  const rawLines = rawPeaks.map((p) => p.y);
  const density = rawPeaks.map((p) => p.density);

  // Every plausible group of 5 evenly spaced lines, scored; the best ones are kept first.
  // (Taking the first fit from the top let a stray line above a staff — a beam, a slur —
  // shift the whole staff by one line on dense scans, and every pitch with it.)
  type Candidate = {indices: number[]; avgGap: number; score: number};
  const candidates: Candidate[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    for (let j = i + 1; j < rawLines.length; j++) {
      const gap = rawLines[j] - rawLines[i];
      if (gap < 4.5) continue;
      if (gap > 56) break;

      const tol = Math.max(2.3, gap * 0.24);
      const foundIndices: number[] = [i, j];
      for (let step = 2; step <= 4; step++) {
        // Follow the running average spacing, so 1-px rounding errors on
        // each line do not add up and reject the fifth line.
        const lastY = rawLines[foundIndices[foundIndices.length - 1]];
        const avgSoFar = (lastY - rawLines[i]) / (step - 1);
        const expectedY = lastY + avgSoFar;
        let bestK = -1;
        let bestDiff = tol + 1;
        for (let k = foundIndices[foundIndices.length - 1] + 1; k < rawLines.length; k++) {
          const diff = Math.abs(rawLines[k] - expectedY);
          if (diff <= tol && diff < bestDiff) {
            bestDiff = diff;
            bestK = k;
          }
          if (rawLines[k] > expectedY + tol) break;
        }
        if (bestK === -1) break;
        foundIndices.push(bestK);
      }
      if (foundIndices.length !== 5) continue;
      const ys = foundIndices.map((idx) => rawLines[idx]);
      const avgGap = (ys[4] - ys[0]) / 4;
      let irregularity = 0;
      for (let k = 0; k < 4; k++) irregularity = Math.max(irregularity, Math.abs(ys[k + 1] - ys[k] - avgGap) / avgGap);
      const ds = foundIndices.map((idx) => density[idx]);
      const weakLine = 1 - Math.min(...ds) / Math.max(...ds);
      candidates.push({indices: foundIndices, avgGap, score: irregularity + 0.6 * weakLine});
    }
  }
  candidates.sort((x, y) => x.score - y.score);

  const staves: DetectedStaff[] = [];
  const used = new Uint8Array(rawLines.length);
  for (const cand of candidates) {
    if (cand.indices.some((idx) => used[idx])) continue;
    const group = cand.indices.map((idx) => rawLines[idx]) as [number, number, number, number, number];
    const overlapsExisting = staves.some(
      (st) => !(group[4] < st.linesY[0] - st.spacePx || group[0] > st.linesY[4] + st.spacePx),
    );
    if (overlapsExisting) continue;

    const colHits = new Uint8Array(width);
    for (const ly of group) {
      for (let dy = -1; dy <= 1; dy++) {
        const yy = Math.max(0, Math.min(height - 1, ly + dy));
        const off = yy * width;
        for (let x = 0; x < width; x++) {
          if (binary[off + x]) colHits[x] = Math.min(5, colHits[x] + 1);
        }
      }
    }
    let xStart = width;
    let xEnd = 0;
    for (let x = 0; x < width; x++) {
      if (colHits[x] >= 2) {
        if (x < xStart) xStart = x;
        if (x > xEnd) xEnd = x;
      }
    }
    if (xEnd - xStart <= width * 0.22) continue;
    cand.indices.forEach((idx) => {
      used[idx] = 1;
    });
    staves.push({linesY: group, spacePx: cand.avgGap, xStart, xEnd});
  }
  staves.sort((x, y) => x.linesY[0] - y.linesY[0]);
  return staves;
}

interface RawBlob {
  cx: number;
  cy: number;
  w: number;
  h: number;
  fillRatio: number;
  dotted: boolean;
  staffIdx: number;
}

function buildBinaryIntegral(binary: Uint8Array, width: number, height: number): Int32Array {
  const stride = width + 1;
  const integral = new Int32Array((width + 1) * (height + 1));
  for (let y = 1; y <= height; y++) {
    let rowSum = 0;
    const bRow = (y - 1) * width;
    const iRow = y * stride;
    const prevRow = (y - 1) * stride;
    for (let x = 1; x <= width; x++) {
      rowSum += binary[bRow + x - 1];
      integral[iRow + x] = integral[prevRow + x] + rowSum;
    }
  }
  return integral;
}

function rectDensity(
  integral: Int32Array,
  stride: number,
  width: number,
  height: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
): number {
  const cx1 = Math.max(0, Math.min(width - 1, Math.round(x1)));
  const cy1 = Math.max(0, Math.min(height - 1, Math.round(y1)));
  const cx2 = Math.max(cx1, Math.min(width - 1, Math.round(x2)));
  const cy2 = Math.max(cy1, Math.min(height - 1, Math.round(y2)));
  const area = (cx2 - cx1 + 1) * (cy2 - cy1 + 1);
  if (area <= 0) return 0;
  const sum =
    integral[(cy2 + 1) * stride + (cx2 + 1)] -
    integral[cy1 * stride + (cx2 + 1)] -
    integral[(cy2 + 1) * stride + cx1] +
    integral[cy1 * stride + cx1];
  return sum / area;
}

/**
 * Median height (in px) of the vertical ink run through the centre row, over
 * the columns of a would-be notehead. A filled notehead is ~1 staff space tall;
 * a beam is only ~0.5 space thick, even where a stem joins it.
 */
function medianVerticalInk(
  binary: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  sp: number,
): number {
  const cap = Math.round(sp * 2);
  const runs: number[] = [];
  const x0 = Math.max(0, Math.round(cx - sp * 0.35));
  const x1 = Math.min(width - 1, Math.round(cx + sp * 0.35));
  const yc = Math.round(cy);
  for (let x = x0; x <= x1; x++) {
    let start = -1;
    for (let d = 0; d <= Math.round(sp * 0.15); d++) {
      if (yc - d >= 0 && binary[(yc - d) * width + x]) { start = yc - d; break; }
      if (yc + d < height && binary[(yc + d) * width + x]) { start = yc + d; break; }
    }
    if (start < 0) { runs.push(0); continue; }
    let top = start;
    while (top > 0 && start - top < cap && binary[(top - 1) * width + x]) top--;
    let bot = start;
    while (bot < height - 1 && bot - start < cap && binary[(bot + 1) * width + x]) bot++;
    runs.push(bot - top + 1);
  }
  runs.sort((a, b) => a - b);
  return runs[Math.floor(runs.length / 2)] ?? 0;
}

/**
 * Looks for a stem next to a notehead (right side going up, or left side going
 * down) and for a beam or flag at its tip, which makes it an eighth or shorter.
 */
function detectStemAndBeam(
  binary: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  sp: number,
): {hasStem: boolean; beamed: boolean; beams: number} {
  const inkAt = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && binary[y * width + x] === 1;
  const minStem = sp * 2.3;
  let best: {x: number; tip: number; dir: -1 | 1; len: number} | null = null;
  const tryColumns = (fromX: number, toX: number, dir: -1 | 1) => {
    for (let x = Math.round(fromX); x <= Math.round(toX); x++) {
      let y = Math.round(cy + dir * sp * 0.2);
      let gaps = 0;
      let len = 0;
      while (len < sp * 5 && y > 0 && y < height - 1) {
        if (inkAt(x, y)) gaps = 0;
        else if (++gaps > 1) break;
        y += dir;
        len++;
      }
      if (len >= minStem && (!best || len > best.len)) best = {x, tip: y - dir * gaps, dir, len};
    }
  };
  tryColumns(cx + sp * 0.3, cx + sp * 0.8, -1); // stem up, right of the head
  tryColumns(cx - sp * 0.8, cx - sp * 0.3, 1); // stem down, left of the head
  if (!best) return {hasStem: false, beamed: false, beams: 0};
  const b = best as {x: number; tip: number; dir: -1 | 1; len: number};
  // Windows going inward from the tip (towards the head), on both sides of the stem:
  // the first beam (or flag) sits at the tip, a second one 0.75 space further in.
  const band = (from: number, to: number) => {
    const y0 = b.dir === -1 ? b.tip + sp * from : b.tip - sp * to;
    const y1 = b.dir === -1 ? b.tip + sp * to : b.tip - sp * from;
    return [y0, y1] as const;
  };
  const sideDensity = (x0: number, x1: number, [yA, yB]: readonly [number, number]) => {
    let ink = 0;
    let total = 0;
    for (let y = Math.round(yA); y <= Math.round(yB); y++) {
      for (let x = Math.round(x0); x <= Math.round(x1); x++) {
        total++;
        if (inkAt(x, y)) ink++;
      }
    }
    return total ? ink / total : 0;
  };
  const sides = [
    [b.x + sp * 0.25, b.x + sp * 1.1],
    [b.x - sp * 1.1, b.x - sp * 0.25],
  ] as const;
  const first = band(0, 0.9);
  let beams = 0;
  for (const [x0, x1] of sides) {
    if (sideDensity(x0, x1, first) <= 0.3) continue;
    // Second beam: ink again after a light gap, about 0.75 space in from the tip.
    const second = sideDensity(x0, x1, band(0.8, 1.25));
    const gap = sideDensity(x0, x1, band(0.5, 0.7));
    beams = Math.max(beams, second > 0.45 && gap < second ? 2 : 1);
  }
  return {hasStem: true, beamed: beams > 0, beams};
}

type AccidentalKind = 'sharp' | 'flat' | 'natural';

interface DetectedAccidental {
  kind: AccidentalKind;
  x0: number;
  x1: number;
  y0: number;
  y1: number;
}

/**
 * Looks for a sharp, flat or natural just left of a notehead. They are made of short
 * vertical strokes (about 2 to 3 staff spaces) centred near the note:
 * - sharp: two strokes of the same height;
 * - natural: two strokes, the left one higher than the right one;
 * - flat: one stroke rising above the note, with a bowl on its right.
 * Strokes that end on another notehead are stems and are ignored.
 */
function detectAccidental(
  binary: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  sp: number,
  otherHeads: ReadonlyArray<{cx: number; cy: number}>,
): DetectedAccidental | null {
  const inkAt = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && binary[y * width + x] === 1;
  const xFrom = Math.round(cx - sp * 2.4);
  const xTo = Math.round(cx - sp * 0.8);
  const yc = Math.round(cy);
  const cols: Array<{x: number; top: number; bot: number}> = [];
  for (let x = xFrom; x <= xTo; x++) {
    // Ink run through the note's row (allowing for the gap between strokes and centre).
    let start = -1;
    for (let d = 0; d <= Math.round(sp * 0.6); d++) {
      if (inkAt(x, yc - d)) { start = yc - d; break; }
      if (inkAt(x, yc + d)) { start = yc + d; break; }
    }
    if (start < 0) continue;
    let top = start;
    while (top > 0 && inkAt(x, top - 1) && start - top < sp * 5) top--;
    let bot = start;
    while (bot < height - 1 && inkAt(x, bot + 1) && bot - start < sp * 5) bot++;
    const len = bot - top + 1;
    if (len >= sp * 1.6 && len <= sp * 3.4) cols.push({x, top, bot});
  }
  // Group neighbouring columns into strokes.
  const strokes: Array<{x: number; top: number; bot: number}> = [];
  let group: typeof cols = [];
  const flush = () => {
    if (!group.length) return;
    if (group.length <= Math.max(2, sp * 0.35)) {
      const mid = group[Math.floor(group.length / 2)];
      strokes.push({x: group.reduce((a, c) => a + c.x, 0) / group.length, top: mid.top, bot: mid.bot});
    }
    group = [];
  };
  for (const c of cols) {
    if (group.length && c.x - group[group.length - 1].x > 1) flush();
    group.push(c);
  }
  flush();
  const isStem = (st: {x: number; top: number; bot: number}) =>
    otherHeads.some(
      (h) =>
        Math.abs(h.cx - st.x) < sp * 0.9 &&
        (Math.abs(h.cy - st.top) < sp * 0.7 || Math.abs(h.cy - st.bot) < sp * 0.7),
    );
  const real = strokes.filter((st) => !isStem(st));
  if (real.length === 0) return null;

  const box = (list: typeof real, kind: AccidentalKind): DetectedAccidental => ({
    kind,
    x0: Math.min(...list.map((l) => l.x)) - sp * 0.35,
    x1: Math.max(...list.map((l) => l.x)) + sp * 0.35,
    y0: Math.min(...list.map((l) => l.top)),
    y1: Math.max(...list.map((l) => l.bot)),
  });

  // Two strokes close together: sharp or natural (keep the pair nearest the note).
  for (let i = real.length - 1; i > 0; i--) {
    const a = real[i - 1];
    const b = real[i];
    const dx = b.x - a.x;
    if (dx < sp * 0.25 || dx > sp * 1.05) continue;
    const dTop = a.top - b.top; // > 0 : left stroke starts lower
    const dBot = a.bot - b.bot;
    if (Math.abs(dTop) < sp * 0.45 && Math.abs(dBot) < sp * 0.45) return box([a, b], 'sharp');
    if (dTop < -sp * 0.5 && dBot < -sp * 0.5) return box([a, b], 'natural');
  }

  // Single stroke rising above the note with a bowl on its right: flat.
  const last = real[real.length - 1];
  if (last.top < cy - sp * 1.1 && Math.abs(last.bot - (cy + sp * 0.45)) < sp * 0.55) {
    let ink = 0;
    let total = 0;
    for (let y = Math.round(cy - sp * 0.3); y <= Math.round(cy + sp * 0.3); y++) {
      for (let x = Math.round(last.x + sp * 0.15); x <= Math.round(last.x + sp * 0.75); x++) {
        total++;
        if (inkAt(x, y)) ink++;
      }
    }
    if (total && ink / total > 0.15) {
      const b = box([last], 'flat');
      b.x1 = last.x + sp * 0.85;
      return b;
    }
  }
  return null;
}

/**
 * Key signature at the start of a staff: sharps (pairs of equal strokes) or flats (one
 * stroke with a bowl) between the clef and the time signature / first note.
 */
function detectKeySignatureOnStaff(
  binary: Uint8Array,
  width: number,
  height: number,
  staff: DetectedStaff,
  firstHeadX: number,
): number {
  const sp = staff.spacePx;
  const inkAt = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && binary[y * width + x] === 1;
  const lineHalf = Math.max(1, Math.round(sp * 0.12));
  const blankColumn = (x: number) => {
    for (let y = Math.round(staff.linesY[0] - sp * 1.5); y <= Math.round(staff.linesY[4] + sp * 1.5); y++) {
      if (staff.linesY.some((ly) => Math.abs(y - ly) <= lineHalf)) continue;
      if (inkAt(x, y)) return false;
    }
    return true;
  };
  // Skip the clef. It is one tall connected stroke: follow it from its tallest column and
  // start after its right edge (in tight engravings the key touches the clef's gap, so
  // waiting for a blank column could swallow the first sharp or flat).
  // Wide band: scanned lines can be 3 px thick and bend by 2 px near the binding.
  const lineBand = Math.max(2, Math.round(sp * 0.3));
  const isLineRow = (y: number) => staff.linesY.some((ly) => Math.abs(y - ly) <= lineBand);
  // Ink that is not just a staff line (lines alone must not glue clef and key together).
  const crossT = lineBand + 1;
  const strokeInk = (x: number, y: number) =>
    inkAt(x, y) && (!isLineRow(y) || (inkAt(x, y - crossT) && inkAt(x, y + crossT)));
  const bx0 = Math.max(0, Math.round(staff.xStart - sp));
  const bx1 = Math.min(width - 1, Math.round(staff.xStart + sp * 5));
  const by0 = Math.max(0, Math.round(staff.linesY[0] - sp * 3));
  const by1 = Math.min(height - 1, Math.round(staff.linesY[4] + sp * 3));
  let seed: {x: number; y: number} | null = null;
  let bestExtent = 0;
  for (let x = Math.round(staff.xStart); x <= Math.round(staff.xStart + sp * 3.5); x++) {
    let minY = -1;
    let maxY = -1;
    for (let y = by0; y <= by1; y++) {
      if (!strokeInk(x, y) || isLineRow(y)) continue;
      if (minY < 0) minY = y;
      maxY = y;
    }
    if (minY >= 0 && maxY - minY > bestExtent) {
      bestExtent = maxY - minY;
      const midY = Math.round((minY + maxY) / 2);
      let sy = minY;
      for (let y = minY; y <= maxY; y++) if (strokeInk(x, y) && Math.abs(y - midY) < Math.abs(sy - midY)) sy = y;
      seed = {x, y: sy};
    }
  }
  let xFrom = Math.round(staff.xStart + sp * 1.5);
  if (seed && bestExtent > sp * 4.5) {
    const bw = bx1 - bx0 + 1;
    const seen = new Uint8Array(bw * (by1 - by0 + 1));
    const stack = [seed];
    seen[(seed.y - by0) * bw + (seed.x - bx0)] = 1;
    let clefRight = seed.x;
    while (stack.length) {
      const {x, y} = stack.pop()!;
      if (x > clefRight) clefRight = x;
      for (const [nx, ny] of [[x + 1, y], [x - 1, y], [x, y + 1], [x, y - 1]]) {
        if (nx < bx0 || nx > bx1 || ny < by0 || ny > by1) continue;
        const k = (ny - by0) * bw + (nx - bx0);
        if (seen[k] || !strokeInk(nx, ny)) continue;
        seen[k] = 1;
        stack.push({x: nx, y: ny});
      }
    }
    // Broken scans leave small bits of the clef just past it: keep a small margin.
    xFrom = clefRight + Math.round(sp * 0.9);
  } else {
    const clefLimit = Math.round(staff.xStart + sp * 4.5);
    while (xFrom < clefLimit && !blankColumn(xFrom)) xFrom++;
  }
  let xTo = Math.round(Math.min(firstHeadX - sp * 1.2, staff.xStart + sp * 12));
  // Stop before a time signature: its two stacked digits put ink in all four spaces of
  // a narrow column, which no sharp or flat (at most 3 spaces tall) does.
  const halfW = Math.max(1, Math.round(sp * 0.3));
  // Digits are wide: require the column to stay filled over half a space, so the gap
  // between two neighbouring sharps (F# then C#) is not taken for a time signature.
  const persist = Math.max(2, Math.round(sp * 0.5));
  let run = 0;
  for (let x = xFrom + halfW + 1; x < xTo; x++) {
    let filled = 0;
    for (let i = 0; i < 4; i++) {
      let hit = false;
      for (let y = Math.round(staff.linesY[i] + sp * 0.25); y <= Math.round(staff.linesY[i + 1] - sp * 0.25) && !hit; y++) {
        if (isLineRow(y)) continue;
        for (let dx = -halfW; dx <= halfW; dx++) {
          if (inkAt(x + dx, y)) {
            hit = true;
            break;
          }
        }
      }
      if (hit) filled++;
    }
    run = filled === 4 ? run + 1 : 0;
    if (run >= persist) {
      xTo = x - run + 1 - halfW - Math.round(sp * 0.3);
      break;
    }
  }
  const yMin = Math.round(staff.linesY[0] - sp * 1.6);
  const yMax = Math.round(staff.linesY[4] + sp * 1.2);
  const cols: Array<{x: number; top: number; bot: number}> = [];
  for (let x = xFrom; x <= xTo; x++) {
    let y = yMin;
    while (y <= yMax) {
      if (!inkAt(x, y)) {
        y++;
        continue;
      }
      const top = y;
      while (y <= yMax + sp * 2 && inkAt(x, y)) y++;
      const len = y - top;
      // Sharps and flats are 2 to 3 spaces tall; shorter bits are clef or noise.
      if (len >= sp * 1.7 && len <= sp * 3.4) cols.push({x, top, bot: y - 1});
    }
  }
  const strokes: Array<{x: number; top: number; bot: number}> = [];
  let group: typeof cols = [];
  const flush = () => {
    if (group.length && group.length <= Math.max(2, sp * 0.35)) {
      const mid = group[Math.floor(group.length / 2)];
      strokes.push({x: group.reduce((a, c) => a + c.x, 0) / group.length, top: mid.top, bot: mid.bot});
    }
    group = [];
  };
  for (const c of cols.sort((a, b) => a.x - b.x || a.top - b.top)) {
    const last = group[group.length - 1];
    if (last && (c.x - last.x > 1 || Math.abs(c.top - last.top) > sp * 0.5)) flush();
    group.push(c);
  }
  flush();
  strokes.sort((a, b) => a.x - b.x);

  let sharps = 0;
  let flats = 0;
  // A key signature is one tight group right after the clef: stop at the first gap, so
  // accidentals in the music (or a first note that was missed) are not counted.
  let lastRight = xFrom;
  for (let i = 0; i < strokes.length; i++) {
    const a = strokes[i];
    const b = strokes[i + 1];
    if (a.x - lastRight > sp * 1.6) break;
    // The two strokes of a sharp are often offset (right one a little higher).
    if (b && b.x - a.x >= sp * 0.25 && b.x - a.x <= sp * 1.05 && Math.abs(a.top - b.top) < sp * 0.75 && Math.abs(a.bot - b.bot) < sp * 0.75) {
      if (flats > 0) break;
      sharps++;
      lastRight = b.x;
      i++;
      continue;
    }
    if (sharps > 0) break;
    // Flat: bowl on the right of the lower part of the stroke.
    let ink = 0;
    let total = 0;
    for (let y = Math.round(a.bot - sp * 0.7); y <= Math.round(a.bot - sp * 0.15); y++) {
      for (let x = Math.round(a.x + sp * 0.2); x <= Math.round(a.x + sp * 0.7); x++) {
        total++;
        if (inkAt(x, y)) ink++;
      }
    }
    if (total && ink / total > 0.15) {
      flats++;
      lastRight = a.x + sp * 0.6;
    } else {
      break;
    }
  }
  if (sharps > 0 && sharps >= flats) return Math.min(4, sharps);
  if (flats > 0) return -Math.min(4, flats);
  return 0;
}

/**
 * True when a would-be notehead is really the middle of a sharp (a short vertical stroke
 * on each side) or the bowl of a flat (a short stroke on the left rising well above).
 * Noteheads have at most one stem, and stems are longer.
 */
function isAccidentalBody(binary: Uint8Array, width: number, height: number, cx: number, cy: number, sp: number): boolean {
  const inkAt = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && binary[y * width + x] === 1;
  const strokeIn = (x0: number, x1: number): {top: number; bot: number} | null => {
    for (let x = Math.round(x0); x <= Math.round(x1); x++) {
      let start = -1;
      for (let d = 0; d <= Math.round(sp * 0.3); d++) {
        if (inkAt(x, Math.round(cy) - d)) { start = Math.round(cy) - d; break; }
        if (inkAt(x, Math.round(cy) + d)) { start = Math.round(cy) + d; break; }
      }
      if (start < 0) continue;
      let top = start;
      while (top > 0 && inkAt(x, top - 1) && start - top < sp * 5) top--;
      let bot = start;
      while (bot < height - 1 && inkAt(x, bot + 1) && bot - start < sp * 5) bot++;
      const len = bot - top + 1;
      if (len >= sp * 1.7 && len <= sp * 3.3) return {top, bot};
    }
    return null;
  };
  const left = strokeIn(cx - sp * 0.65, cx - sp * 0.12);
  const right = strokeIn(cx + sp * 0.12, cx + sp * 0.65);
  if (left && right && Math.abs(left.top - right.top) < sp * 0.6) return true; // sharp
  if (left && right && left.top < right.top - sp * 0.4 && left.bot < right.bot - sp * 0.4) return true; // natural
  if (left && !right && left.top < cy - sp * 1.2 && left.bot < cy + sp * 0.9) return true; // flat bowl
  return false;
}

/** x positions of bar lines: vertical strokes covering exactly the staff, not stems. */
function detectBarlines(
  binary: Uint8Array,
  width: number,
  height: number,
  staff: DetectedStaff,
  heads: ReadonlyArray<{cx: number}>,
): number[] {
  const sp = staff.spacePx;
  const inkAt = (x: number, y: number) =>
    x >= 0 && x < width && y >= 0 && y < height && binary[y * width + x] === 1;
  const y0 = Math.round(staff.linesY[0]);
  const y1 = Math.round(staff.linesY[4]);
  const above = Math.round(staff.linesY[0] - sp * 0.8);
  const below = Math.round(staff.linesY[4] + sp * 0.8);
  const xs: number[] = [];
  for (let x = Math.round(staff.xStart + sp * 2); x <= Math.min(width - 1, staff.xEnd + 1); x++) {
    let covered = 0;
    for (let y = y0; y <= y1; y++) if (inkAt(x, y)) covered++;
    if (covered < (y1 - y0 + 1) * 0.95) continue;
    if (inkAt(x, above) || inkAt(x, below)) continue; // stem or text running past the staff
    if (heads.some((h) => Math.abs(h.cx - x) < sp * 1.0)) continue; // stem of a note
    xs.push(x);
  }
  const bars: number[] = [];
  for (const x of xs) {
    if (bars.length && x - bars[bars.length - 1] < sp * 1.2) continue; // thick / double bar
    bars.push(x);
  }
  return bars;
}

/** Ink ratio of a box, staff-line rows excluded. */
function boxInkNoLines(
  binary: Uint8Array,
  width: number,
  height: number,
  x0f: number,
  y0f: number,
  x1f: number,
  y1f: number,
  sp: number,
  staffLinesY: readonly number[],
): number {
  const lineHalf = Math.max(1, Math.round(sp * 0.12));
  const x0 = Math.max(0, Math.round(x0f));
  const x1 = Math.min(width - 1, Math.round(x1f));
  const y0 = Math.max(0, Math.round(y0f));
  const y1 = Math.min(height - 1, Math.round(y1f));
  let ink = 0;
  let total = 0;
  for (let y = y0; y <= y1; y++) {
    if (staffLinesY.some((ly) => Math.abs(y - ly) <= lineHalf)) continue;
    for (let x = x0; x <= x1; x++) {
      total++;
      ink += binary[y * width + x];
    }
  }
  return total === 0 ? 0 : ink / total;
}

/**
 * Hollow notehead (half / whole note) centred on (cx, cy): light inside, ink on all four
 * sides. Sharps and naturals also have a hole but their strokes run on above and below on
 * both sides, whereas a half note has at most one stem.
 */
function looksLikeHollowHead(
  binary: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  sp: number,
  staffLinesY: readonly number[],
): boolean {
  const box = (dx0: number, dy0: number, dx1: number, dy1: number) =>
    boxInkNoLines(binary, width, height, cx + dx0 * sp, cy + dy0 * sp, cx + dx1 * sp, cy + dy1 * sp, sp, staffLinesY);
  if (noteheadInnerInk(binary, width, height, cx, cy, sp, staffLinesY) > 0.25) return false;
  const left = box(-0.66, -0.2, -0.36, 0.2);
  const right = box(0.36, -0.2, 0.66, 0.2);
  if (left < 0.3 || right < 0.3) return false;
  const top = box(-0.2, -0.58, 0.2, -0.3);
  const bottom = box(-0.2, 0.3, 0.2, 0.58);
  if (top < 0.2 || bottom < 0.2) return false;
  const ext = [
    box(-0.66, -1.6, -0.36, -0.85),
    box(0.36, -1.6, 0.66, -0.85),
    box(-0.66, 0.85, -0.36, 1.6),
    box(0.36, 0.85, 0.66, 1.6),
  ].filter((d) => d > 0.3).length;
  return ext <= 1;
}

/** Ink ratio inside a notehead, staff-line rows excluded: low means hollow (half / whole). */
function noteheadInnerInk(
  binary: Uint8Array,
  width: number,
  height: number,
  cx: number,
  cy: number,
  sp: number,
  staffLinesY: readonly number[],
): number {
  const lineHalf = Math.max(1, Math.round(sp * 0.12));
  const x0 = Math.max(0, Math.round(cx - sp * 0.22));
  const x1 = Math.min(width - 1, Math.round(cx + sp * 0.22));
  const y0 = Math.max(0, Math.round(cy - sp * 0.2));
  const y1 = Math.min(height - 1, Math.round(cy + sp * 0.2));
  let ink = 0;
  let total = 0;
  for (let y = y0; y <= y1; y++) {
    if (staffLinesY.some((ly) => Math.abs(y - ly) <= lineHalf)) continue;
    for (let x = x0; x <= x1; x++) {
      total++;
      ink += binary[y * width + x];
    }
  }
  return total === 0 ? 1 : ink / total;
}

function hasAugmentationDot(
  binary: Uint8Array,
  width: number,
  height: number,
  rightEdgeX: number,
  centerY: number,
  sp: number,
  staffLinesY: readonly number[],
): boolean {
  // A dot is a small, round, isolated blob just right of the notehead, in a
  // space (a line note puts its dot in the space above). Staff-line rows are
  // ignored, otherwise the line itself looks like a dot.
  const x0 = Math.min(width - 1, Math.round(rightEdgeX + sp * 0.12));
  const x1 = Math.min(width - 1, Math.round(rightEdgeX + sp * 1.0));
  const y0 = Math.max(0, Math.round(centerY - sp * 0.9));
  const y1 = Math.min(height - 1, Math.round(centerY + sp * 0.45));
  const bw = x1 - x0 + 1;
  const bh = y1 - y0 + 1;
  if (bw < 3 || bh < 3) return false;
  const lineHalf = Math.max(1, Math.round(sp * 0.14));
  const mask = new Uint8Array(bw * bh);
  for (let y = y0; y <= y1; y++) {
    const onLine = staffLinesY.some((ly) => Math.abs(y - ly) <= lineHalf);
    for (let x = x0; x <= x1; x++) {
      if (binary[y * width + x]) mask[(y - y0) * bw + (x - x0)] = onLine ? 2 : 1;
    }
  }
  const seen = new Uint8Array(bw * bh);
  const stack: number[] = [];
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i] || seen[i]) continue;
    let minX = bw, maxX = -1, minY = bh, maxY = -1, area = 0;
    stack.length = 0;
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const cur = stack.pop()!;
      const cy = Math.floor(cur / bw);
      const cx = cur - cy * bw;
      if (mask[cur] === 1) area++;
      if (cx < minX) minX = cx;
      if (cx > maxX) maxX = cx;
      if (cy < minY) minY = cy;
      if (cy > maxY) maxY = cy;
      // Do not walk along staff-line rows: that would glue the dot to the line.
      const nbrs = [cx > 0 ? cur - 1 : -1, cx + 1 < bw ? cur + 1 : -1, cy > 0 ? cur - bw : -1, cy + 1 < bh ? cur + bw : -1];
      for (const n of nbrs) {
        if (n < 0 || !mask[n] || seen[n]) continue;
        if (mask[n] === 2 && mask[cur] === 2) continue;
        seen[n] = 1;
        stack.push(n);
      }
    }
    if (area === 0) continue;
    const w = maxX - minX + 1;
    const h = maxY - minY + 1;
    const touchesEdge = minX === 0 || maxX === bw - 1 || minY === 0 || maxY === bh - 1;
    if (touchesEdge) continue;
    if (w < sp * 0.2 || h < sp * 0.2 || w > sp * 0.75 || h > sp * 0.75) continue;
    const aspect = w / h;
    if (aspect < 0.55 || aspect > 1.8) continue;
    if (area / (w * h) < 0.4) continue;
    return true;
  }
  return false;
}

/**
 * 100% On-Device Optical Music Recognition (OMR) combining:
 * 1. Connected-component analysis (hollow half-notes & isolated notes)
 * 2. 2D integral-image elliptical density matching (beamed 8th/16th notes & chords)
 * 3. Hybrid PDF/photo binarization + coarse-to-fine automatic deskewing
 */
export function runLocalOmrOnCanvas(
  sourceCanvas: HTMLCanvasElement,
  options: {
    title: string;
    sourceType: 'pdf-local' | 'photo-local';
    beatsPerMeasure?: number;
    targetBpm?: number;
    sharpsOrFlats?: KeySignatureChoice;
    cropRegion?: CropRegionPct;
    autoDeskew?: boolean;
    allowEmptyFallback?: boolean;
    maxNotes?: number;
    skipPreviewRender?: boolean;
  },
): LocalOmrResult {
  const t0 = performance.now();
  const isDigitalPdf = options.sourceType === 'pdf-local';
  const allowEmptyFallback = options.allowEmptyFallback !== false;
  const maxNotes = options.maxNotes ?? 1000;

  let workingCanvas = cropCanvas(sourceCanvas, options.cropRegion);
  let width = workingCanvas.width;
  let height = workingCanvas.height;

  const extractGray = (canvas: HTMLCanvasElement) => {
    const c = canvas.getContext('2d', {willReadFrequently: true});
    if (!c) throw new Error('Impossible de lire les pixels du canvas.');
    const d = c.getImageData(0, 0, canvas.width, canvas.height).data;
    const g = new Uint8Array(canvas.width * canvas.height);
    for (let i = 0, p = 0; i < d.length; i += 4, p++) {
      g[p] = Math.round(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    }
    return g;
  };

  let gray = extractGray(workingCanvas);
  let binary = adaptiveBinarize(gray, width, height, isDigitalPdf);

  let deskewAngleDeg = 0;
  if (options.autoDeskew !== false) {
    deskewAngleDeg = estimateSkewAngleDeg(binary, width, height);
    if (Math.abs(deskewAngleDeg) >= 0.05) {
      const rotated = rotateCanvas(workingCanvas, deskewAngleDeg);
      if (workingCanvas !== sourceCanvas) {
        workingCanvas.width = 0;
        workingCanvas.height = 0;
      }
      workingCanvas = rotated;
      width = workingCanvas.width;
      height = workingCanvas.height;
      gray = extractGray(workingCanvas);
      binary = adaptiveBinarize(gray, width, height, isDigitalPdf);
    }
  }

  const staves = detectStaves(binary, width, height);
  const binIntegral = buildBinaryIntegral(binary, width, height);
  const stride = width + 1;

  let previewCanvas: HTMLCanvasElement | null = null;
  let pCtx: CanvasRenderingContext2D | null = null;
  if (!options.skipPreviewRender) {
    previewCanvas = document.createElement('canvas');
    previewCanvas.width = width;
    previewCanvas.height = height;
    pCtx = previewCanvas.getContext('2d');
    pCtx?.drawImage(workingCanvas, 0, 0);
  }

  const detectedBlobs: RawBlob[] = [];
  const beatsPerMeasure = options.beatsPerMeasure ?? 4;

  // Process up to 16 staves per page
  staves.slice(0, 16).forEach((staff, staffIdx) => {
    const sp = staff.spacePx;
    const yTop = Math.max(0, Math.floor(staff.linesY[0] - sp * 2.5));
    const yBot = Math.min(height - 1, Math.ceil(staff.linesY[4] + sp * 2.5));
    const xLeft = Math.min(
      width - 1,
      Math.floor(staff.xStart + sp * 3.4),
    );
    const xRight = Math.min(width - 1, Math.ceil(staff.xEnd - sp * 0.8));

    if (pCtx) {
      pCtx.strokeStyle = 'rgba(154, 52, 18, 0.35)';
      pCtx.lineWidth = Math.max(1.5, sp * 0.12);
      pCtx.strokeRect(
        staff.xStart,
        staff.linesY[0] - sp * 0.5,
        staff.xEnd - staff.xStart,
        staff.linesY[4] - staff.linesY[0] + sp,
      );
    }

    const roiW = Math.max(1, xRight - xLeft);
    const roiH = Math.max(1, yBot - yTop);
    const cleaned = new Uint8Array(roiW * roiH);
    const maxLineThick = Math.max(2, Math.round(sp * 0.32));

    const isNearStaffLine = (gy: number) =>
      staff.linesY.some((ly) => Math.abs(gy - ly) <= maxLineThick);

    for (let rx = 0; rx < roiW; rx++) {
      const gx = xLeft + rx;
      let ry = 0;
      while (ry < roiH) {
        if (binary[(yTop + ry) * width + gx]) {
          const startRy = ry;
          while (ry < roiH && binary[(yTop + ry) * width + gx]) ry++;
          const runLen = ry - startRy;
          const midGy = yTop + (startRy + ry) * 0.5;
          const isPureStaffPixel = runLen <= maxLineThick && isNearStaffLine(midGy);
          const isVerticalStem = runLen >= sp * 2.35;
          if (!isPureStaffPixel && !isVerticalStem) {
            for (let k = startRy; k < ry; k++) {
              cleaned[k * roiW + rx] = 1;
            }
          }
        } else {
          ry++;
        }
      }
    }

    // Pass 1: Connected-component blobs (captures isolated notes & hollow half-notes)
    const visited = new Uint8Array(roiW * roiH);
    const queue = new Int32Array(roiW * roiH);

    for (let ry = 0; ry < roiH; ry++) {
      for (let rx = 0; rx < roiW; rx++) {
        const startIdx = ry * roiW + rx;
        if (!cleaned[startIdx] || visited[startIdx]) continue;

        let qHead = 0;
        let qTail = 0;
        queue[qTail++] = startIdx;
        visited[startIdx] = 1;

        let minX = rx;
        let maxX = rx;
        let minY = ry;
        let maxY = ry;
        let area = 0;

        while (qHead < qTail) {
          const cur = queue[qHead++];
          const cy = Math.floor(cur / roiW);
          const cx = cur - cy * roiW;
          area++;
          if (cx < minX) minX = cx;
          if (cx > maxX) maxX = cx;
          if (cy < minY) minY = cy;
          if (cy > maxY) maxY = cy;

          const neighbors = [
            cx > 0 ? cur - 1 : -1,
            cx + 1 < roiW ? cur + 1 : -1,
            cy > 0 ? cur - roiW : -1,
            cy + 1 < roiH ? cur + roiW : -1,
          ];
          for (const nIdx of neighbors) {
            if (nIdx >= 0 && cleaned[nIdx] && !visited[nIdx]) {
              visited[nIdx] = 1;
              queue[qTail++] = nIdx;
            }
          }
        }

        const bw = maxX - minX + 1;
        const bh = maxY - minY + 1;
        const fillRatio = area / (bw * bh);
        const aspect = bw / Math.max(1, bh);

        // Min width 0.8 sp: augmentation dots (~0.5 sp) must not become notes.
        if (
          bw >= sp * 0.8 &&
          bw <= sp * 2.25 &&
          bh >= sp * 0.48 &&
          bh <= sp * 1.75 &&
          aspect >= 0.5 &&
          aspect <= 2.25 &&
          fillRatio >= 0.25
        ) {
          const gx = xLeft + (minX + maxX) / 2;
          const gy = yTop + (minY + maxY) / 2;
          const dotted = hasAugmentationDot(binary, width, height, xLeft + maxX, gy, sp, staff.linesY);
          const hollow = noteheadInnerInk(binary, width, height, gx, gy, sp, staff.linesY) < 0.5;
          // Pieces of beams left between two removed stems look like small blobs:
          // a filled notehead is much taller than a beam is thick.
          const isBeamPiece = !hollow && medianVerticalInk(binary, width, height, gx, gy, sp) < sp * 0.86;
          if (!isBeamPiece) detectedBlobs.push({
            cx: gx,
            cy: gy,
            w: bw,
            h: bh,
            fillRatio: hollow ? Math.min(fillRatio, 0.4) : Math.max(fillRatio, 0.5),
            dotted,
            staffIdx,
          });
        }
      }
    }

    // Pass 2: 2D integral-image elliptical density scan for beamed 8th/16th notes & stem-fused noteheads
    const nhHalfW = Math.max(3, sp * 0.52);
    const nhHalfH = Math.max(2.5, sp * 0.42);
    const scanStepX = Math.max(2, Math.round(sp * 0.28));
    const scanStepY = Math.max(2, Math.round(sp * 0.25));
    const denseCandidates: Array<{cx: number; cy: number; score: number; hollow: boolean}> = [];

    for (let gy = yTop + Math.ceil(nhHalfH); gy <= yBot - Math.ceil(nhHalfH); gy += scanStepY) {
      for (let gx = xLeft + Math.ceil(nhHalfW); gx <= xRight - Math.ceil(nhHalfW); gx += scanStepX) {
        const core = rectDensity(
          binIntegral,
          stride,
          width,
          height,
          gx - nhHalfW,
          gy - nhHalfH,
          gx + nhHalfW,
          gy + nhHalfH,
        );
        if (core < 0.58) {
          if (core >= 0.2 && looksLikeHollowHead(binary, width, height, gx, gy, sp, staff.linesY)) {
            denseCandidates.push({cx: gx, cy: gy, score: 0.5, hollow: true});
          }
          continue;
        }

        // Reject horizontal beams (which stay dark both left & right across 2.5*sp)
        const leftWing = rectDensity(
          binIntegral,
          stride,
          width,
          height,
          gx - nhHalfW * 2.8,
          gy - nhHalfH * 0.7,
          gx - nhHalfW * 1.15,
          gy + nhHalfH * 0.7,
        );
        const rightWing = rectDensity(
          binIntegral,
          stride,
          width,
          height,
          gx + nhHalfW * 1.15,
          gy - nhHalfH * 0.7,
          gx + nhHalfW * 2.8,
          gy + nhHalfH * 0.7,
        );
        if (leftWing > 0.46 && rightWing > 0.46) continue;

        // Reject solid tall blocks/clefs (noteheads have lighter space immediately above or below)
        const above = rectDensity(
          binIntegral,
          stride,
          width,
          height,
          gx - nhHalfW * 0.85,
          gy - nhHalfH * 2.1,
          gx + nhHalfW * 0.85,
          gy - nhHalfH * 1.1,
        );
        const below = rectDensity(
          binIntegral,
          stride,
          width,
          height,
          gx - nhHalfW * 0.85,
          gy + nhHalfH * 1.1,
          gx + nhHalfW * 0.85,
          gy + nhHalfH * 2.1,
        );
        if (above > 0.42 && below > 0.42) continue;

        const score = core - (above + below) * 0.25 - (leftWing + rightWing) * 0.15;
        if (score >= 0.42) {
          const hollow = noteheadInnerInk(binary, width, height, gx, gy, sp, staff.linesY) < 0.5;
          // Beams (even slanted) are too thin to be a filled notehead.
          if (!hollow && medianVerticalInk(binary, width, height, gx, gy, sp) < sp * 0.86) continue;
          denseCandidates.push({cx: gx, cy: gy, score, hollow});
        }
      }
    }

    // Non-maximum suppression on dense notehead peaks
    denseCandidates.sort((a, b) => b.score - a.score);
    const acceptedDense: Array<{cx: number; cy: number; score: number; hollow: boolean}> = [];
    for (const cand of denseCandidates) {
      const tooClose = acceptedDense.some(
        (p) => Math.abs(p.cx - cand.cx) < sp * 0.85 && Math.abs(p.cy - cand.cy) < sp * 0.75,
      );
      if (!tooClose) {
        acceptedDense.push(cand);
        detectedBlobs.push({
          cx: cand.cx,
          cy: cand.cy,
          w: nhHalfW * 2,
          h: nhHalfH * 2,
          fillRatio: cand.hollow ? 0.4 : 0.78,
          dotted: hasAugmentationDot(binary, width, height, cand.cx + nhHalfW, cand.cy, sp, staff.linesY),
          staffIdx,
        });
      }
    }
  });

  // Time-signature digits (near the start of a staff) fill all four spaces of
  // their column; noteheads and double stops never do.
  const isTimeSignatureColumn = (blob: RawBlob) => {
    const staff = staves[blob.staffIdx];
    if (!staff || blob.cx - staff.xStart > staff.spacePx * 14) return false;
    const sp = staff.spacePx;
    let filledSpaces = 0;
    for (let i = 0; i < 4; i++) {
      const d = rectDensity(binIntegral, stride, width, height,
        blob.cx - sp * 0.3, staff.linesY[i] + sp * 0.25, blob.cx + sp * 0.3, staff.linesY[i + 1] - sp * 0.25);
      if (d > 0.3) filledSpaces++;
    }
    return filledSpaces === 4;
  };
  for (let i = detectedBlobs.length - 1; i >= 0; i--) {
    if (isTimeSignatureColumn(detectedBlobs[i])) detectedBlobs.splice(i, 1);
  }

  detectedBlobs.sort((a, b) => (a.staffIdx !== b.staffIdx ? a.staffIdx - b.staffIdx : a.cx - b.cx));
  const mergedBlobs: RawBlob[] = [];
  for (const blob of detectedBlobs) {
    const sp = staves[blob.staffIdx]?.spacePx ?? 12;
    const prev = mergedBlobs[mergedBlobs.length - 1];
    if (prev && prev.staffIdx === blob.staffIdx && Math.abs(prev.cx - blob.cx) < sp * 0.72) {
      if (blob.fillRatio > prev.fillRatio) {
        mergedBlobs[mergedBlobs.length - 1] = blob;
      }
    } else {
      mergedBlobs.push(blob);
    }
  }

  // Sharps, naturals and flats (key signatures included) can look like heads: drop them.
  for (let i = mergedBlobs.length - 1; i >= 0; i--) {
    const blob = mergedBlobs[i];
    const sp = staves[blob.staffIdx].spacePx;
    if (isAccidentalBody(binary, width, height, blob.cx, blob.cy, sp)) mergedBlobs.splice(i, 1);
  }

  // Accidentals: find them left of each head, then drop heads that were really
  // part of an accidental (the hole of a sharp, the bowl of a flat).
  const accidentalOf = new Map<RawBlob, DetectedAccidental>();
  for (const blob of mergedBlobs) {
    const sp = staves[blob.staffIdx].spacePx;
    const others = mergedBlobs.filter((b) => b !== blob && b.staffIdx === blob.staffIdx && Math.abs(b.cx - blob.cx) < sp * 4);
    const acc = detectAccidental(binary, width, height, blob.cx, blob.cy, sp, others);
    if (acc) accidentalOf.set(blob, acc);
  }
  const withoutAccidentalParts = mergedBlobs.filter((blob) => {
    const sp = staves[blob.staffIdx].spacePx;
    for (const [owner, acc] of accidentalOf) {
      if (owner === blob || owner.staffIdx !== blob.staffIdx) continue;
      if (
        blob.cx > acc.x0 - sp * 0.2 &&
        blob.cx < acc.x1 + sp * 0.2 &&
        blob.cy > acc.y0 - sp * 0.2 &&
        blob.cy < acc.y1 + sp * 0.2
      ) {
        return false;
      }
    }
    return true;
  });

  const limitedBlobs = withoutAccidentalParts.slice(0, maxNotes);

  // Armure : celle choisie, ou la plus fréquente sur les premières portées.
  let sharpsOrFlats = typeof options.sharpsOrFlats === 'number' ? options.sharpsOrFlats : 0;
  if (options.sharpsOrFlats === 'auto' || options.sharpsOrFlats === undefined) {
    // Every staff repeats the key. On scans some staves miss it (broken strokes), while a
    // key that is not there is rarely invented: the most frequent non-zero answer wins as
    // soon as a quarter of the staves agree on it.
    const votes = new Map<number, number>();
    let voters = 0;
    staves.forEach((staff, i) => {
      const first = limitedBlobs.find((b) => b.staffIdx === i);
      if (!first) return;
      const k = detectKeySignatureOnStaff(binary, width, height, staff, first.cx);
      voters++;
      if (k !== 0) votes.set(k, (votes.get(k) ?? 0) + 1);
    });
    let best = 0;
    let bestCount = 0;
    for (const [k, c] of votes) {
      if (c > bestCount) {
        best = k;
        bestCount = c;
      }
    }
    sharpsOrFlats = bestCount > 0 && bestCount >= voters * 0.25 ? best : 0;
  }
  const barlinesByStaff = staves.map((staff, i) =>
    detectBarlines(binary, width, height, staff, limitedBlobs.filter((b) => b.staffIdx === i)),
  );
  const notes: ScoreNote[] = [];
  let currentMeasure = 1;
  let currentBeat = 1;
  let barCursor = 0;
  let measureAccidentals = new Map<number, number>();

  limitedBlobs.forEach((blob, idx) => {
    const staff = staves[blob.staffIdx];
    const bars = barlinesByStaff[blob.staffIdx] ?? [];
    const prevBlob = limitedBlobs[idx - 1];
    if (prevBlob && prevBlob.staffIdx !== blob.staffIdx) {
      // New system: always a new measure.
      barCursor = 0;
      if (currentBeat > 1) {
        currentMeasure++;
        currentBeat = 1;
      }
      measureAccidentals = new Map();
    }
    while (barCursor < bars.length && bars[barCursor] < blob.cx) {
      barCursor++;
      if (prevBlob && prevBlob.staffIdx === blob.staffIdx && currentBeat > 1) {
        currentMeasure++;
        currentBeat = 1;
      }
      measureAccidentals = new Map();
    }
    const bottomLineY = staff.linesY[4];
    const halfSpace = staff.spacePx / 2;
    const stepFromE4 = Math.round((bottomLineY - blob.cy) / halfSpace);
    const naturalMidi = diatonicStepFromE4ToMidi(stepFromE4, 0);
    const acc = accidentalOf.get(blob);
    if (acc) measureAccidentals.set(stepFromE4, acc.kind === 'sharp' ? 1 : acc.kind === 'flat' ? -1 : 0);
    const carried = measureAccidentals.get(stepFromE4);
    const midi =
      carried !== undefined ? naturalMidi + carried : diatonicStepFromE4ToMidi(stepFromE4, sharpsOrFlats);

    const next = limitedBlobs[idx + 1];
    const gapX = next && next.staffIdx === blob.staffIdx ? next.cx - blob.cx : staff.spacePx * 3;
    const stem = detectStemAndBeam(binary, width, height, blob.cx, blob.cy, staff.spacePx);
    let durationBeats = 1;
    if (blob.fillRatio < 0.5) {
      durationBeats = stem.hasStem ? (blob.dotted ? 3 : 2) : 4;
    } else if (stem.beams >= 2) {
      durationBeats = blob.dotted ? 0.375 : 0.25;
    } else if (stem.beamed) {
      durationBeats = blob.dotted ? 0.75 : 0.5;
    } else if (blob.dotted) {
      durationBeats = 1.5;
    } else if (!stem.hasStem && gapX < staff.spacePx * 1.9) {
      // No stem found (faint scan): fall back on spacing.
      durationBeats = 0.5;
    }

    // Without bar lines on this staff, measures are cut by counting beats.
    if (bars.length === 0 && currentBeat + durationBeats - 1 > beatsPerMeasure + 0.01) {
      currentMeasure++;
      currentBeat = 1;
    }

    notes.push({
      id: `omr-${Date.now()}-${idx + 1}`,
      midi,
      durationBeats,
      dotted: blob.dotted || durationBeats === 0.375 || durationBeats === 0.75 || durationBeats === 1.5 || durationBeats === 3,
      measure: currentMeasure,
      beatInMeasure: currentBeat,
      dynamic: 'mf',
      articulation: 'detache',
    });

    currentBeat += durationBeats;
    if (bars.length === 0 && currentBeat > beatsPerMeasure) {
      currentMeasure++;
      currentBeat = 1;
    }

    // A long gap after a short note suggests a rest; long notes (half, whole)
    // are naturally followed by space, so no rest is invented after them.
    if (
      next &&
      next.staffIdx === blob.staffIdx &&
      durationBeats <= 1 &&
      gapX > staff.spacePx * 6.8 &&
      currentBeat <= beatsPerMeasure
    ) {
      notes.push({
        id: `omr-rest-${Date.now()}-${idx + 1}`,
        midi: 0,
        isRest: true,
        durationBeats: 1,
        measure: currentMeasure,
        beatInMeasure: currentBeat,
        dynamic: 'mf',
        articulation: 'detache',
      });
      currentBeat += 1;
      if (bars.length === 0 && currentBeat > beatsPerMeasure) {
        currentMeasure++;
        currentBeat = 1;
      }
    }

    if (pCtx) {
      pCtx.beginPath();
      pCtx.arc(blob.cx, blob.cy, Math.max(4, staff.spacePx * 0.55), 0, Math.PI * 2);
      pCtx.strokeStyle = '#15803D';
      pCtx.lineWidth = Math.max(1.5, staff.spacePx * 0.16);
      pCtx.stroke();
    }
  });

  let confidenceLabel: LocalOmrDiagnostics['confidenceLabel'] = 'Élevée';
  let summary = '';

  if (notes.length < 3 && allowEmptyFallback) {
    confidenceLabel = 'Modèle manuel';
    summary =
      staves.length === 0
        ? 'Aucune portée gravée nette n’a été détectée sur cette page (page de couverture ou texte ?). Un canevas éditable a été préparé — ou choisissez la page musicale correspondante.'
        : 'Portée repérée mais contraste insuffisant pour isoler les notes. Recadrez la zone musicale ou ajustez chaque note ci-dessous.';
    const starterMidis = [62, 64, 66, 67, 69, 71, 73, 74, 71, 69, 67, 66, 62];
    notes.length = 0;
    let m = 1;
    let b = 1;
    starterMidis.forEach((midi, idx) => {
      const dur = idx === starterMidis.length - 1 ? 4 : 1;
      notes.push({
        id: `omr-tpl-${Date.now()}-${idx + 1}`,
        midi,
        durationBeats: dur,
        measure: m,
        beatInMeasure: b,
        dynamic: 'mf',
        articulation: 'detache',
      });
      b += dur;
      if (b > beatsPerMeasure) {
        m++;
        b = 1;
      }
    });
  } else if (notes.length < 3) {
    confidenceLabel = 'Modèle manuel';
    summary = 'Page sans portée musicale détectée (ignorée).';
    notes.length = 0;
  } else {
    confidenceLabel = staves.length >= 1 && notes.length >= 6 ? 'Élevée' : 'Moyenne';
    const deskewNote =
      Math.abs(deskewAngleDeg) >= 0.3
        ? ` (redressée automatiquement de ${deskewAngleDeg > 0 ? '+' : ''}${deskewAngleDeg}°)`
        : '';
    summary = `${staves.length} portée${staves.length > 1 ? 's' : ''} et ${notes.length} symbole${notes.length > 1 ? 's' : ''} détectés 100 % localement${deskewNote}.`;
  }

  const avgStaffSpacePx =
    staves.length > 0
      ? Number((staves.reduce((a, s) => a + s.spacePx, 0) / staves.length).toFixed(1))
      : 0;

  let annotatedPreviewDataUrl = '';
  if (previewCanvas) {
    const thumbCanvas = document.createElement('canvas');
    const maxThumbW = 900;
    const thumbScale = Math.min(1, maxThumbW / width);
    thumbCanvas.width = Math.round(width * thumbScale);
    thumbCanvas.height = Math.round(height * thumbScale);
    thumbCanvas.getContext('2d')!.drawImage(previewCanvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
    annotatedPreviewDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.8);
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
    previewCanvas.width = 0;
    previewCanvas.height = 0;
  }

  if (workingCanvas !== sourceCanvas) {
    workingCanvas.width = 0;
    workingCanvas.height = 0;
  }

  const keySignature = KEY_SIGNATURE_NAMES[sharpsOrFlats] ?? 'Do majeur';

  const piece: ScorePiece = {
    id: `local-${Date.now()}`,
    title: options.title.trim() || 'Partition importée',
    composer: options.sourceType === 'pdf-local' ? 'Import PDF local' : 'Scan photo local',
    pillar: 'repertoire',
    level: 'intermediaire',
    keySignature,
    sharpsOrFlats,
    timeSignature: [beatsPerMeasure, 4],
    targetBpm: options.targetBpm ?? 80,
    droneMidi: 69,
    pedagogicalGoal:
      'Partition convertie 100 % localement sur l’appareil. Travaillez mesure par mesure.',
    source: options.sourceType,
    sourcePreviewDataUrl: annotatedPreviewDataUrl || undefined,
    hasStoredPreview: Boolean(annotatedPreviewDataUrl),
    notes,
    createdAt: new Date().toISOString(),
  };

  return {
    piece,
    annotatedPreviewDataUrl,
    diagnostics: {
      stavesDetected: staves.length,
      notesDetected: limitedBlobs.length,
      avgStaffSpacePx,
      deskewAngleDeg,
      estimatedKeySignature: keySignature,
      processingMs: Math.round(performance.now() - t0),
      confidenceLabel,
      summary,
    },
  };
}

/**
 * Streaming multi-page PDF converter supporting arbitrary page ranges (10, 30, 100+ pages).
 * - Automatically skips cover/blank/text pages with 0 musical staves
 * - Frees GPU canvas memory after each page to prevent mobile Safari/Chrome OOM crashes
 * - Optionally splits large books into playable chapters (e.g. 4 pages per piece)
 */
export async function runLocalOmrOnPdfRange(
  source: File | PdfSession,
  startPage: number,
  endPage: number,
  options: {
    title: string;
    beatsPerMeasure: number;
    sharpsOrFlats: KeySignatureChoice;
    cropRegion?: CropRegionPct;
    splitPagesPerChapter?: number; // 0 or undefined = single unified ScorePiece (up to 1500 notes)
    signal?: AbortSignal;
    onProgress?: (progress: MultiPageOmrProgress) => void;
  },
): Promise<MultiPageOmrBatchResult> {
  const t0 = performance.now();
  const ownsSession = source instanceof File;
  const session = ownsSession ? await openPdfSession(source) : source;

  const clampedStart = Math.max(1, Math.min(session.pageCount, Math.round(startPage)));
  const clampedEnd = Math.max(clampedStart, Math.min(session.pageCount, Math.round(endPage)));
  const totalPages = clampedEnd - clampedStart + 1;
  const chapterSize =
    options.splitPagesPerChapter && options.splitPagesPerChapter > 0
      ? options.splitPagesPerChapter
      : 0;

  // 'auto' : l'armure trouvée sur la première page musicale vaut pour tout le recueil.
  let resolvedKey: number | null = typeof options.sharpsOrFlats === 'number' ? options.sharpsOrFlats : null;
  const keyName = () => KEY_SIGNATURE_NAMES[resolvedKey ?? 0] ?? 'Do majeur';
  const baseTitle = options.title.trim() || 'Partition PDF';

  const pieces: ScorePiece[] = [];
  let currentNotes: ScoreNote[] = [];
  let currentMeasureOffset = 0;
  let currentPreview = '';
  let currentChapterStartPage = clampedStart;
  let pagesInCurrentChapter = 0;

  let totalStaves = 0;
  let totalNotes = 0;
  let skippedPages = 0;
  let processedCount = 0;

  // Morceau trop long pour rester fluide : on coupe en plusieurs morceaux au lieu de perdre la fin.
  const MAX_NOTES_PER_PIECE = 1200;
  let splitForSize = false;
  const flushChapter = (chapterEndPage: number) => {
    if (currentNotes.length === 0) return;
    const rangeSuffix =
      chapterSize > 0 || splitForSize
        ? ` (p. ${currentChapterStartPage}–${chapterEndPage})`
        : totalPages > 1
          ? ` (p. ${clampedStart}–${clampedEnd})`
          : '';
    pieces.push({
      id: `local-pdf-${Date.now()}-${pieces.length + 1}`,
      title: `${baseTitle}${rangeSuffix}`,
      composer: `Import PDF local · ${chapterEndPage - currentChapterStartPage + 1} p.`,
      pillar: 'repertoire',
      level: 'intermediaire',
      keySignature: keyName(),
      sharpsOrFlats: resolvedKey ?? 0,
      timeSignature: [options.beatsPerMeasure, 4],
      targetBpm: 80,
      droneMidi: 69,
      pedagogicalGoal: `Pages ${currentChapterStartPage} à ${chapterEndPage} converties 100 % localement sur l’appareil.`,
      source: 'pdf-local',
      sourcePreviewDataUrl: currentPreview || undefined,
      hasStoredPreview: Boolean(currentPreview),
      notes: currentNotes,
      createdAt: new Date().toISOString(),
    });
    currentNotes = [];
    currentMeasureOffset = 0;
    currentPreview = '';
    pagesInCurrentChapter = 0;
  };

  try {
    for (let pNum = clampedStart; pNum <= clampedEnd; pNum++) {
      if (options.signal?.aborted) {
        break;
      }

      processedCount++;
      options.onProgress?.({
        currentPage: pNum,
        processedCount,
        totalPages,
        stavesFound: totalStaves,
        notesFound: totalNotes,
        skippedPages,
      });

      // Yield to browser paint loop so progress bar & Cancel stay responsive on mobile
      await new Promise((resolve) => window.setTimeout(resolve, 16));
      if (options.signal?.aborted) break;

      const canvas = await session.renderPage(pNum, totalPages > 12 ? 1.7 : 1.9);
      try {
        const res = runLocalOmrOnCanvas(canvas, {
          title: baseTitle,
          sourceType: 'pdf-local',
          beatsPerMeasure: options.beatsPerMeasure,
          sharpsOrFlats: resolvedKey ?? 'auto',
          cropRegion: options.cropRegion,
          allowEmptyFallback: false,
          maxNotes: 1000,
          skipPreviewRender: Boolean(currentPreview),
        });

        if (res.piece.notes.length > 0 && resolvedKey === null) resolvedKey = res.piece.sharpsOrFlats;
        if (res.piece.notes.length === 0) {
          skippedPages++;
        } else {
          if (!currentPreview && res.annotatedPreviewDataUrl) {
            currentPreview = res.annotatedPreviewDataUrl;
          }
          if (currentNotes.length > 0 && currentNotes.length + res.piece.notes.length > MAX_NOTES_PER_PIECE) {
            splitForSize = true;
            flushChapter(pNum - 1);
          }
          if (currentNotes.length === 0) {
            currentChapterStartPage = pNum;
          }
          totalStaves += res.diagnostics.stavesDetected;
          const pageMaxMeasure = Math.max(0, ...res.piece.notes.map((n) => n.measure));
          res.piece.notes.forEach((n, idx) => {
            currentNotes.push({
              ...n,
              id: `omr-p${pNum}-${Date.now()}-${idx + 1}`,
              measure: n.measure + currentMeasureOffset,
            });
            totalNotes++;
          });
          currentMeasureOffset += pageMaxMeasure;
          pagesInCurrentChapter++;

          if (chapterSize > 0 && pagesInCurrentChapter >= chapterSize) {
            flushChapter(pNum);
          }
        }
      } finally {
        // Immediately release GPU canvas memory on mobile Safari/Android
        canvas.width = 0;
        canvas.height = 0;
      }
    }

    flushChapter(clampedEnd);
  } finally {
    if (ownsSession) {
      await session.close();
    }
  }

  if (pieces.length === 0) {
    throw new Error(
      `Aucune portée musicale détectée entre les pages ${clampedStart} et ${clampedEnd} (${skippedPages} page(s) sans portée). Sélectionnez une page contenant des portées ou ajustez le recadrage.`,
    );
  }

  const skippedInfo =
    skippedPages > 0 ? ` (${skippedPages} page(s) de couverture/texte ignorée(s))` : '';
  const chapterInfo =
    pieces.length > 1 ? ` · découpé en ${pieces.length} cahiers jouables` : '';

  return {
    pieces,
    diagnostics: {
      stavesDetected: totalStaves,
      notesDetected: totalNotes,
      avgStaffSpacePx: 12,
      deskewAngleDeg: 0,
      estimatedKeySignature: keyName(),
      processingMs: Math.round(performance.now() - t0),
      confidenceLabel: totalNotes >= 12 ? 'Élevée' : 'Moyenne',
      pagesAnalyzed: processedCount,
      skippedPages,
      summary: `${processedCount} page(s) analysée(s) localement : ${totalStaves} portées et ${totalNotes} symboles extraits${skippedInfo}${chapterInfo}.`,
    },
  };
}

/**
 * Legacy helper preserved for compatibility; delegates to runLocalOmrOnPdfRange.
 */
export async function runLocalOmrOnPdfPages(
  file: File,
  pageNumbers: number[],
  options: {
    title: string;
    beatsPerMeasure: number;
    sharpsOrFlats: number;
    cropRegion?: CropRegionPct;
    onPageProgress?: (pageIdx: number, total: number) => void;
  },
): Promise<LocalOmrResult> {
  const start = pageNumbers[0] ?? 1;
  const end = pageNumbers[pageNumbers.length - 1] ?? start;
  const batch = await runLocalOmrOnPdfRange(file, start, end, {
    title: options.title,
    beatsPerMeasure: options.beatsPerMeasure,
    sharpsOrFlats: options.sharpsOrFlats,
    cropRegion: options.cropRegion,
    onProgress: (p) => options.onPageProgress?.(p.processedCount, p.totalPages),
  });
  const first = batch.pieces[0];
  return {
    piece: first,
    annotatedPreviewDataUrl: first.sourcePreviewDataUrl ?? '',
    diagnostics: batch.diagnostics,
  };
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

/**
 * Local MusicXML (.musicxml / .xml / .mxl) parser running 100% on-device.
 * Supports up to 32 measures / 160 notes, rests, dotted notes, dynamics, slurs, and violin bowings.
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

  // Une seule partie : celle du violon si elle est nommée, sinon la première. Les autres
  // (piano, deuxième violon…) ne doivent pas être lues à la suite de la mélodie.
  const parts = Array.from(doc.querySelectorAll('score-partwise > part'));
  const partName = (id: string | null) =>
    (id ? doc.querySelector(`score-part[id="${id}"] > part-name`)?.textContent : '') ?? '';
  const chosenPart =
    parts.find((p) => /violon|violin|vl\.?\s*1?$|vln/i.test(partName(p.getAttribute('id')))) ?? parts[0];
  const measures = Array.from(chosenPart?.querySelectorAll(':scope > measure') ?? []).slice(0, 32);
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
    const noteEls = Array.from(measureEl.querySelectorAll('note'));
    for (const nEl of noteEls) {
      if (nEl.querySelector('chord') || nEl.querySelector('grace')) continue;
      const voice = nEl.querySelector('voice')?.textContent?.trim() ?? '1';
      if (mainVoice === null) mainVoice = voice;
      if (voice !== mainVoice) continue;
      const durRaw = Number(nEl.querySelector('duration')?.textContent ?? divisions);
      // Au douzième de temps près : doubles croches et triolets gardent leur vraie durée.
      const durationBeats = Math.max(0.25, Math.min(4, Math.round((durRaw / divisions) * 12) / 12));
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
        if (notes.length >= 160) break;
        continue;
      }

      const step = nEl.querySelector('pitch > step')?.textContent?.trim();
      const octave = Number(nEl.querySelector('pitch > octave')?.textContent ?? 4);
      const alter = Number(nEl.querySelector('pitch > alter')?.textContent ?? 0);
      if (!step || !(step in stepOffsets)) continue;

      const midi = Math.max(55, Math.min(93, (octave + 1) * 12 + stepOffsets[step] + alter));
      const hasStaccato = Boolean(nEl.querySelector('notations articulations staccato'));
      const hasSpiccato = Boolean(nEl.querySelector('notations articulations staccatissimo'));
      const hasAccent = Boolean(nEl.querySelector('notations articulations accent, strong-accent'));
      const slurEl = nEl.querySelector('notations slur');
      const slurType = slurEl?.getAttribute('type');

      const hasDownBow = Boolean(nEl.querySelector('notations technical down-bow'));
      const hasUpBow = Boolean(nEl.querySelector('notations technical up-bow'));
      const bowing: ScoreNote['bowing'] = hasDownBow ? 'down' : hasUpBow ? 'up' : undefined;
      const fingerText = nEl.querySelector('notations technical fingering')?.textContent?.trim();

      let articulation: ScoreNote['articulation'] = 'detache';
      if (hasSpiccato) articulation = 'spiccato';
      else if (hasStaccato) articulation = 'staccato';
      else if (hasAccent) articulation = 'martele';
      else if (slurType) articulation = 'legato';

      notes.push({
        id: `mxml-${Date.now()}-${notes.length + 1}`,
        midi,
        accidental: alter > 0 ? 'sharp' : alter < 0 ? 'flat' : undefined,
        durationBeats,
        dotted,
        bowing,
        finger: fingerText || undefined,
        measure: mIdx + 1,
        beatInMeasure: beatCursor,
        dynamic: activeDynamic,
        articulation,
        slurStart: slurType === 'start',
        slurEnd: slurType === 'stop',
      });
      beatCursor += durationBeats;
      if (notes.length >= 160) break;
    }
  });

  if (notes.filter((n) => !n.isRest).length === 0) {
    throw new Error('Aucune note jouable trouvée dans ce fichier MusicXML.');
  }

  // Tonalités de 7 bémols à 7 dièses, majeures puis mineures relatives.
  const MAJOR = ['Dob', 'Solb', 'Réb', 'Lab', 'Mib', 'Sib', 'Fa', 'Do', 'Sol', 'Ré', 'La', 'Mi', 'Si', 'Fa#', 'Do#'];
  const MINOR = ['Lab', 'Mib', 'Sib', 'Fa', 'Do', 'Sol', 'Ré', 'La', 'Mi', 'Si', 'Fa#', 'Do#', 'Sol#', 'Ré#', 'La#'];
  const keyIdx = Math.max(-7, Math.min(7, fifths)) + 7;
  const keySignature = mode === 'minor' ? `${MINOR[keyIdx]} mineur` : `${MAJOR[keyIdx]} majeur`;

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
