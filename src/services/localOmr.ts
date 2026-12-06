import JSZip from 'jszip';
import * as pdfjsLib from 'pdfjs-dist/legacy/build/pdf.mjs';
import type {ScoreNote, ScorePiece} from '../types';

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
  await ensureBundledPdfWorker();
  const rawBytes = new Uint8Array(await file.arrayBuffer());

  let task: pdfjsLib.PDFDocumentLoadingTask;
  let pdf: pdfjsLib.PDFDocumentProxy;
  try {
    task = pdfjsLib.getDocument({
      data: rawBytes,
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

  const scoreAngle = (deg: number) => {
    const rad = (deg * Math.PI) / 180;
    const sinA = Math.sin(rad);
    const cosA = Math.cos(rad);
    const bins = new Float32Array(Math.ceil(height / stepY) + 4);
    for (let y = 0; y < height; y += stepY) {
      const dy = y - cy;
      const rowOff = y * width;
      for (let x = 0; x < width; x += stepX) {
        if (!binary[rowOff + x]) continue;
        const rotY = Math.round((x - cx) * sinA + dy * cosA + cy);
        const b = Math.floor(rotY / stepY);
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
  return Math.abs(bestAngle) < 0.3 ? 0 : bestAngle;
}

function rotateCanvas(source: HTMLCanvasElement, angleDeg: number): HTMLCanvasElement {
  if (Math.abs(angleDeg) < 0.3) return source;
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
  const rowCounts = new Float32Array(height);
  for (let y = 0; y < height; y++) {
    let count = 0;
    const rowOff = y * width;
    for (let x = 0; x < width; x++) {
      count += binary[rowOff + x];
    }
    rowCounts[y] = count / width;
  }

  const rawPeaks: Array<{y: number; density: number}> = [];
  let y = 2;
  while (y < height - 2) {
    const d = Math.max(rowCounts[y], (rowCounts[y - 1] + rowCounts[y] + rowCounts[y + 1]) * 0.55);
    if (d >= 0.13) {
      let peakY = y;
      let peakVal = rowCounts[y];
      while (
        y < height - 2 &&
        Math.max(rowCounts[y], (rowCounts[y - 1] + rowCounts[y] + rowCounts[y + 1]) * 0.55) >= 0.1
      ) {
        if (rowCounts[y] > peakVal) {
          peakVal = rowCounts[y];
          peakY = y;
        }
        y++;
      }
      if (rawPeaks.length > 0 && peakY - rawPeaks[rawPeaks.length - 1].y <= 2) {
        if (peakVal > rawPeaks[rawPeaks.length - 1].density) {
          rawPeaks[rawPeaks.length - 1] = {y: peakY, density: peakVal};
        }
      } else {
        rawPeaks.push({y: peakY, density: peakVal});
      }
    } else {
      y++;
    }
  }

  const rawLines = rawPeaks.map((p) => p.y);
  const staves: DetectedStaff[] = [];
  const used = new Uint8Array(rawLines.length);

  for (let i = 0; i < rawLines.length; i++) {
    if (used[i]) continue;
    let bestMatch: {indices: [number, number, number, number, number]; avgGap: number; err: number} | null =
      null;

    for (let j = i + 1; j < rawLines.length; j++) {
      if (used[j]) continue;
      const gap = rawLines[j] - rawLines[i];
      if (gap < 4.5) continue;
      if (gap > 56) break;

      const tol = Math.max(2.3, gap * 0.24);
      const foundIndices: number[] = [i, j];
      let totalErr = 0;

      for (let step = 2; step <= 4; step++) {
        const expectedY = rawLines[i] + gap * step;
        let bestK = -1;
        let bestDiff = tol + 1;
        for (let k = foundIndices[foundIndices.length - 1] + 1; k < rawLines.length; k++) {
          if (used[k]) continue;
          const diff = Math.abs(rawLines[k] - expectedY);
          if (diff <= tol && diff < bestDiff) {
            bestDiff = diff;
            bestK = k;
          }
          if (rawLines[k] > expectedY + tol) break;
        }
        if (bestK === -1) break;
        foundIndices.push(bestK);
        totalErr += bestDiff;
      }

      if (foundIndices.length === 5) {
        const ys = foundIndices.map((idx) => rawLines[idx]);
        const avgGap = (ys[4] - ys[0]) / 4;
        if (!bestMatch || totalErr < bestMatch.err) {
          bestMatch = {
            indices: foundIndices as [number, number, number, number, number],
            avgGap,
            err: totalErr,
          };
        }
      }
    }

    if (bestMatch) {
      const group = bestMatch.indices.map((idx) => rawLines[idx]) as [
        number,
        number,
        number,
        number,
        number,
      ];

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

      if (xEnd - xStart > width * 0.22) {
        const overlapsExisting = staves.some(
          (s) => !(group[4] < s.linesY[0] - s.spacePx || group[0] > s.linesY[4] + s.spacePx),
        );
        if (!overlapsExisting) {
          bestMatch.indices.forEach((idx) => {
            used[idx] = 1;
          });
          staves.push({
            linesY: group,
            spacePx: bestMatch.avgGap,
            xStart,
            xEnd,
          });
        }
      }
    }
  }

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

function hasAugmentationDot(
  binary: Uint8Array,
  width: number,
  height: number,
  rightEdgeX: number,
  centerY: number,
  sp: number,
): boolean {
  let dotPixels = 0;
  const dotXStart = Math.min(width - 1, Math.round(rightEdgeX + sp * 0.2));
  const dotXEnd = Math.min(width - 1, Math.round(rightEdgeX + sp * 0.75));
  const dotYStart = Math.max(0, Math.round(centerY - sp * 0.42));
  const dotYEnd = Math.min(height - 1, Math.round(centerY + sp * 0.42));
  for (let dy = dotYStart; dy <= dotYEnd; dy++) {
    for (let dx = dotXStart; dx <= dotXEnd; dx++) {
      if (binary[dy * width + dx]) dotPixels++;
    }
  }
  const dotBoxArea = Math.max(1, (dotXEnd - dotXStart + 1) * (dotYEnd - dotYStart + 1));
  return dotPixels >= 4 && dotPixels / dotBoxArea >= 0.14 && dotPixels / dotBoxArea <= 0.55;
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
    sharpsOrFlats?: number;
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
  const maxNotes = options.maxNotes ?? 140;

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
    if (Math.abs(deskewAngleDeg) >= 0.3) {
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
  const sharpsOrFlats = options.sharpsOrFlats ?? 0;

  // Process up to 16 staves per page
  staves.slice(0, 16).forEach((staff, staffIdx) => {
    const sp = staff.spacePx;
    const yTop = Math.max(0, Math.floor(staff.linesY[0] - sp * 2.5));
    const yBot = Math.min(height - 1, Math.ceil(staff.linesY[4] + sp * 2.5));
    const xLeft = Math.min(
      width - 1,
      Math.floor(staff.xStart + Math.max(sp * 4.5, (staff.xEnd - staff.xStart) * 0.08)),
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

        if (
          bw >= sp * 0.48 &&
          bw <= sp * 2.25 &&
          bh >= sp * 0.48 &&
          bh <= sp * 1.75 &&
          aspect >= 0.5 &&
          aspect <= 2.25 &&
          fillRatio >= 0.25
        ) {
          const gx = xLeft + (minX + maxX) / 2;
          const gy = yTop + (minY + maxY) / 2;
          const dotted = hasAugmentationDot(binary, width, height, xLeft + maxX, gy, sp);
          detectedBlobs.push({
            cx: gx,
            cy: gy,
            w: bw,
            h: bh,
            fillRatio,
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
    const denseCandidates: Array<{cx: number; cy: number; score: number}> = [];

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
        if (core < 0.58) continue;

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
          denseCandidates.push({cx: gx, cy: gy, score});
        }
      }
    }

    // Non-maximum suppression on dense notehead peaks
    denseCandidates.sort((a, b) => b.score - a.score);
    const acceptedDense: Array<{cx: number; cy: number; score: number}> = [];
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
          fillRatio: 0.78,
          dotted: hasAugmentationDot(binary, width, height, cand.cx + nhHalfW, cand.cy, sp),
          staffIdx,
        });
      }
    }
  });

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

  const limitedBlobs = mergedBlobs.slice(0, maxNotes);
  const notes: ScoreNote[] = [];
  let currentMeasure = 1;
  let currentBeat = 1;

  limitedBlobs.forEach((blob, idx) => {
    const staff = staves[blob.staffIdx];
    const bottomLineY = staff.linesY[4];
    const halfSpace = staff.spacePx / 2;
    const stepFromE4 = Math.round((bottomLineY - blob.cy) / halfSpace);
    const midi = diatonicStepFromE4ToMidi(stepFromE4, sharpsOrFlats);

    const next = limitedBlobs[idx + 1];
    const gapX = next && next.staffIdx === blob.staffIdx ? next.cx - blob.cx : staff.spacePx * 3;
    let durationBeats = 1;
    if (blob.fillRatio < 0.5) {
      durationBeats = blob.dotted ? 3 : 2;
    } else if (blob.dotted && gapX >= staff.spacePx * 2.2) {
      durationBeats = 1.5;
    } else if (gapX < staff.spacePx * 1.9) {
      durationBeats = 0.5;
    }

    if (currentBeat + durationBeats - 1 > beatsPerMeasure + 0.01) {
      currentMeasure++;
      currentBeat = 1;
    }

    notes.push({
      id: `omr-${Date.now()}-${idx + 1}`,
      midi,
      durationBeats,
      dotted: blob.dotted || durationBeats === 1.5 || durationBeats === 3,
      measure: currentMeasure,
      beatInMeasure: currentBeat,
      dynamic: 'mf',
      articulation: 'detache',
    });

    currentBeat += durationBeats;
    if (currentBeat > beatsPerMeasure) {
      currentMeasure++;
      currentBeat = 1;
    }

    if (next && next.staffIdx === blob.staffIdx && gapX > staff.spacePx * 6.8 && currentBeat <= beatsPerMeasure) {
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
      if (currentBeat > beatsPerMeasure) {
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

  const keyNames: Record<number, string> = {
    [-2]: 'Sib majeur',
    [-1]: 'Fa majeur',
    0: 'Do majeur',
    1: 'Sol majeur',
    2: 'Ré majeur',
    3: 'La majeur',
  };
  const keySignature = keyNames[sharpsOrFlats] ?? 'Do majeur';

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
    sharpsOrFlats: number;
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

  const keyNames: Record<number, string> = {
    [-2]: 'Sib majeur',
    [-1]: 'Fa majeur',
    0: 'Do majeur',
    1: 'Sol majeur',
    2: 'Ré majeur',
    3: 'La majeur',
  };
  const keySignature = keyNames[options.sharpsOrFlats] ?? 'Do majeur';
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

  const flushChapter = (chapterEndPage: number) => {
    if (currentNotes.length === 0) return;
    const rangeSuffix =
      chapterSize > 0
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
      keySignature,
      sharpsOrFlats: options.sharpsOrFlats,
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
          sharpsOrFlats: options.sharpsOrFlats,
          cropRegion: options.cropRegion,
          allowEmptyFallback: false,
          maxNotes: 140,
          skipPreviewRender: Boolean(currentPreview),
        });

        if (res.piece.notes.length === 0) {
          skippedPages++;
        } else {
          if (!currentPreview && res.annotatedPreviewDataUrl) {
            currentPreview = res.annotatedPreviewDataUrl;
          }
          if (currentNotes.length === 0) {
            currentChapterStartPage = pNum;
          }
          totalStaves += res.diagnostics.stavesDetected;
          const pageMaxMeasure = Math.max(0, ...res.piece.notes.map((n) => n.measure));
          const maxCap = chapterSize > 0 ? 450 : 1500;
          res.piece.notes.forEach((n, idx) => {
            if (currentNotes.length < maxCap) {
              currentNotes.push({
                ...n,
                id: `omr-p${pNum}-${Date.now()}-${idx + 1}`,
                measure: n.measure + currentMeasureOffset,
              });
              totalNotes++;
            }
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
      estimatedKeySignature: keySignature,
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

  const measures = Array.from(doc.querySelectorAll('part > measure')).slice(0, 32);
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
      if (nEl.querySelector('chord')) continue;
      const durRaw = Number(nEl.querySelector('duration')?.textContent ?? divisions);
      const durationBeats = Math.max(0.5, Math.min(4, Math.round((durRaw / divisions) * 2) / 2));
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

  const keyNames: Record<number, string> = {
    '-3': 'Mib majeur',
    '-2': 'Sib majeur',
    '-1': 'Fa majeur',
    0: 'Do majeur',
    1: 'Sol majeur',
    2: 'Ré majeur',
    3: 'La majeur',
    4: 'Mi majeur',
  };

  return {
    id: `mxml-${Date.now()}`,
    title,
    composer,
    pillar: 'repertoire',
    level: 'intermediaire',
    keySignature: keyNames[fifths] ?? 'Do majeur',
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
