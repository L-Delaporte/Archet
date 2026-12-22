/**
 * Conversion d'une partition (pages de PDF ou photo) en morceaux jouables, sur l'appareil.
 * Garde la lecture en mémoire : changer le chiffrage ne demande pas de relire la page.
 */
import type {ScorePiece} from '../../types';
import {keyName} from '../notation';
import {assembleScore, hasClef, looksLikeStaff, violinStaves, type MeasureCheck, type NotePlace, type ReadSection, type ReadStaffLine} from './assemble';
import {loadReader, readPage, type ReadPageResult} from './engine';
import {CROP, cropToPage} from './staves';

export interface PageSource {
  kind: 'pdf-local' | 'photo-local';
  title: string;
  /** Numéros des pages à lire. */
  pages: number[];
  /** Le document a d'autres pages : le titre dit alors lesquelles ont été lues. */
  partial: boolean;
  /** Page dessinée avec ce grand côté, en pixels (ou moins si le fichier n'est pas aussi fin). */
  render: (page: number, longSide: number) => Promise<HTMLCanvasElement>;
}

/** Zone à lire, en pourcentages de la page. */
export interface CropRegionPct {
  topPct: number;
  bottomPct: number;
  leftPct: number;
  rightPct: number;
}

export interface ConvertOptions {
  time: [number, number] | null;
  sharpsOrFlats: number | null;
  split: boolean;
  crop?: CropRegionPct;
  signal?: AbortSignal;
  onProgress?: (p: ConvertProgress) => void;
}

export interface ConvertProgress {
  phase: 'download' | 'read';
  /** Avancement total de la phase, de 0 à 1. */
  fraction: number;
  page: number;
  done: number;
  pages: number;
  staves: number;
}

export interface ConvertedPiece {
  piece: ScorePiece;
  places: Map<string, NotePlace>;
  checks: MeasureCheck[];
  /** Rang du morceau dans la lecture, pour le relire avec un autre chiffrage. */
  section: number;
  timeFound: boolean;
  /** Manuscrit ou image illisible : la lecture est surtout devinée. */
  unreliable: boolean;
}

export interface Conversion {
  pieces: ConvertedPiece[];
  /** Adresse locale de l'image de chaque page lue. */
  pageImages: Map<number, string>;
  staves: number;
  otherStaves: number;
  emptyPages: number;
  /** Le même morceau avec un autre chiffrage ou une autre armure. */
  reread: (section: number, time: [number, number], sharpsOrFlats: number | null) => ConvertedPiece | null;
  dispose: () => void;
}

/** Grand côté d'une page : un interligne de portée y fait environ 16 pixels, ce qu'attend le modèle. */
const PAGE_SIDE = 2800;
const MAX_SIDE = 4200;
/** Au-delà, l'écran de travail devient lent : le morceau est coupé en plusieurs parties. */
const MAX_NOTES = 1200;

function grayOf(canvas: HTMLCanvasElement, crop?: CropRegionPct): Uint8Array {
  const {width, height} = canvas;
  const ctx = canvas.getContext('2d', {willReadFrequently: true});
  if (!ctx) throw new Error('Le navigateur refuse de lire l’image de la page.');
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const gray = new Uint8Array(width * height);
  for (let i = 0, p = 0; i < gray.length; i++, p += 4) {
    gray[i] = (rgba[p] * 77 + rgba[p + 1] * 150 + rgba[p + 2] * 29) >> 8;
  }
  if (crop) {
    // Hors de la zone choisie : du blanc. Les positions restent celles de la page entière.
    const x0 = (crop.leftPct / 100) * width;
    const x1 = (crop.rightPct / 100) * width;
    const y0 = (crop.topPct / 100) * height;
    const y1 = (crop.bottomPct / 100) * height;
    for (let y = 0, i = 0; y < height; y++) {
      for (let x = 0; x < width; x++, i++) if (y < y0 || y >= y1 || x < x0 || x >= x1) gray[i] = 255;
    }
  }
  return gray;
}

function shrink(canvas: HTMLCanvasElement, maxWidth: number): HTMLCanvasElement {
  const k = Math.min(1, maxWidth / canvas.width);
  const out = document.createElement('canvas');
  out.width = Math.round(canvas.width * k);
  out.height = Math.round(canvas.height * k);
  const ctx = out.getContext('2d');
  if (ctx) {
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, out.width, out.height);
  }
  return out;
}

/** La page tournée de `quarters` quarts de tour ; l'original est libéré. */
function turned(canvas: HTMLCanvasElement, quarters: number): HTMLCanvasElement {
  if (quarters === 0) return canvas;
  const out = document.createElement('canvas');
  const sideways = quarters % 2 === 1;
  out.width = sideways ? canvas.height : canvas.width;
  out.height = sideways ? canvas.width : canvas.height;
  const ctx = out.getContext('2d');
  if (!ctx) return canvas;
  ctx.translate(out.width / 2, out.height / 2);
  ctx.rotate((quarters * Math.PI) / 2);
  ctx.drawImage(canvas, -canvas.width / 2, -canvas.height / 2);
  release(canvas);
  return out;
}

const blobUrl = (canvas: HTMLCanvasElement) =>
  new Promise<string>((resolve) => canvas.toBlob((b) => resolve(b ? URL.createObjectURL(b) : ''), 'image/jpeg', 0.75));

/** Libère tout de suite la mémoire d'une page (Safari la garde sinon jusqu'à saturation). */
function release(canvas: HTMLCanvasElement): void {
  canvas.width = 0;
  canvas.height = 0;
}

export async function convertScore(source: PageSource, options: ConvertOptions): Promise<Conversion> {
  const {signal, onProgress} = options;
  const base = {page: source.pages[0], done: 0, pages: source.pages.length, staves: 0};
  await loadReader((fraction) => onProgress?.({...base, phase: 'download', fraction}));

  const lines: ReadStaffLine[] = [];
  const pageImages = new Map<number, string>();
  const previews = new Map<number, string>();
  let staves = 0;
  let otherStaves = 0;
  let emptyPages = 0;
  const dispose = () => pageImages.forEach((url) => url && URL.revokeObjectURL(url));

  try {
    for (let i = 0; i < source.pages.length && !signal?.aborted; i++) {
      const page = source.pages[i];
      const tell = (part: number) =>
        onProgress?.({phase: 'read', fraction: (i + part) / source.pages.length, page, done: i, pages: source.pages.length, staves});
      tell(0);
      const readCanvas = async (c: HTMLCanvasElement): Promise<ReadPageResult> => {
        const result = await readPage(grayOf(c, options.crop), c.width, c.height, {signal, onStaff: (d, n) => tell(0.1 + 0.8 * (d / n))});
        const {staves: found} = result.page;
        return {...result, symbols: result.symbols.map((s, k) => (looksLikeStaff(s, found[k].track.score) ? s : []))};
      };
      let turn = 0;
      let canvas = await source.render(page, PAGE_SIDE);
      let read = await readCanvas(canvas);
      if (!options.crop && !signal?.aborted && !read.symbols.some(hasClef)) {
        // Aucune clé : la page est peut-être couchée, ou à l'envers si l'on y voit des portées.
        for (const quarters of read.symbols.some((s) => s.length > 0) ? [2] : [1, 3]) {
          const other = turned(await source.render(page, PAGE_SIDE), quarters);
          const attempt = await readCanvas(other);
          if (attempt.symbols.some(hasClef)) {
            release(canvas);
            canvas = other;
            read = attempt;
            turn = quarters;
            break;
          }
          release(other);
        }
      }
      // Toutes petites portées (conducteur, format de poche) : on redessine la page plus grande.
      if (read.page.space > 0 && read.page.space < 11 && Math.max(canvas.width, canvas.height) >= PAGE_SIDE * 0.95) {
        const finer = turned(await source.render(page, Math.min(MAX_SIDE, (PAGE_SIDE * CROP.space) / read.page.space)), turn);
        if (finer.width > canvas.width * 1.1) {
          release(canvas);
          canvas = finer;
          read = await readCanvas(canvas);
        } else if (finer !== canvas) release(finer);
      }
      const {width: w, height: h} = canvas;
      const before = lines.length;
      const forViolin = violinStaves(read.symbols);
      read.page.staves.forEach(({track}, k) => {
        const symbols = read.symbols[k];
        if (!forViolin[k]) return;
        lines.push({
          page,
          symbols,
          toPage: (x, step) => {
            const p = cropToPage(track, x, CROP.midY - (step * CROP.space) / 2);
            return {x: p.x / w, y: p.y / h};
          },
        });
      });
      staves += lines.length - before;
      otherStaves += read.page.otherStaves;
      if (lines.length === before) emptyPages++;
      else {
        const small = shrink(canvas, 1500);
        pageImages.set(page, await blobUrl(small));
        const tiny = shrink(small, 1000);
        previews.set(page, tiny.toDataURL('image/jpeg', 0.7));
        release(small);
        release(tiny);
      }
      release(canvas);
    }
    if (signal?.aborted && lines.length === 0) throw new Error('Conversion arrêtée.');
    if (lines.length === 0) {
      throw new Error(
        source.pages.length > 1
          ? 'Aucune portée avec des notes sur ces pages. Vérifiez les numéros de pages choisis.'
          : 'Aucune portée avec des notes sur cette page. Si l’image est floue ou très penchée, reprenez-la bien éclairée et de plus près.',
      );
    }
  } catch (err) {
    dispose();
    throw err;
  }

  const build = (time: [number, number] | null, key: number | null) =>
    assembleScore(lines, {time, sharpsOrFlats: key, split: options.split});
  const sections = build(options.time, options.sharpsOrFlats);
  if (sections.length === 0) {
    dispose();
    throw new Error('Des portées ont été trouvées, mais aucune note lisible. Essayez avec une image plus nette.');
  }
  const titles = titlesFor(source, sections);
  const toPiece = (s: ReadSection, i: number) => makePiece(s, i, titles[i], source.kind, previews.get(s.firstPage));
  return {
    pieces: sections.flatMap((s, i) => splitLong(toPiece(s, i))),
    pageImages,
    staves,
    otherStaves,
    emptyPages,
    reread: (section, time, key) => {
      const s = build(time, key)[section];
      return s ? toPiece(s, section) : null;
    },
    dispose,
  };
}

function titlesFor(source: PageSource, sections: ReadSection[]): string[] {
  const title = source.title.trim() || (source.kind === 'pdf-local' ? 'Partition PDF' : 'Partition photographiée');
  if (sections.length === 1) {
    if (!source.partial) return [title];
    const from = source.pages[0];
    const to = source.pages[source.pages.length - 1];
    return [`${title} (p. ${from === to ? from : `${from}–${to}`})`];
  }
  return sections.map((s, i) => {
    const samePage = sections.filter((o) => o.firstPage === s.firstPage);
    const where = source.kind === 'pdf-local' ? `p. ${s.firstPage}` : '';
    const rank = samePage.length > 1 ? `n° ${samePage.indexOf(s) + 1}` : '';
    return `${title} (${[where, rank].filter(Boolean).join(', ') || i + 1})`;
  });
}

function makePiece(s: ReadSection, section: number, title: string, source: PageSource['kind'], preview?: string): ConvertedPiece {
  return {
    piece: {
      id: `${source}-${Date.now()}-${section + 1}`,
      title,
      composer: source === 'pdf-local' ? 'Partition importée' : 'Partition photographiée',
      pillar: 'repertoire',
      level: 'intermediaire',
      keySignature: keyName(s.sharpsOrFlats, s.minor),
      sharpsOrFlats: s.sharpsOrFlats,
      timeSignature: s.time,
      targetBpm: 72,
      droneMidi: 69,
      pedagogicalGoal: 'Partition lue sur votre appareil. Vérifiez-la avec l’original avant de la travailler.',
      source,
      sourcePreviewDataUrl: preview,
      hasStoredPreview: Boolean(preview),
      notes: s.notes,
      createdAt: new Date().toISOString(),
    },
    places: s.places,
    checks: s.measures,
    section,
    timeFound: s.timeFound,
    unreliable: s.unreliable,
  };
}

/** Coupe un très long morceau en parties, entre deux mesures. */
function splitLong(c: ConvertedPiece): ConvertedPiece[] {
  const {notes} = c.piece;
  if (notes.length <= MAX_NOTES) return [c];
  const parts = Math.ceil(notes.length / MAX_NOTES);
  const out: ConvertedPiece[] = [];
  let from = 0;
  for (let k = 0; k < parts && from < notes.length; k++) {
    let to = k === parts - 1 ? notes.length : Math.min(notes.length, from + Math.ceil(notes.length / parts));
    while (to < notes.length && notes[to].measure === notes[to - 1].measure) to++;
    const first = notes[from].measure;
    const last = notes[to - 1].measure;
    out.push({
      ...c,
      piece: {
        ...c.piece,
        id: `${c.piece.id}-${k + 1}`,
        title: `${c.piece.title} · partie ${k + 1}`,
        notes: notes.slice(from, to).map((n) => ({...n, measure: n.measure - first + 1})),
      },
      checks: c.checks.filter((m) => m.number >= first && m.number <= last).map((m) => ({...m, number: m.number - first + 1})),
    });
    from = to;
  }
  return out;
}
