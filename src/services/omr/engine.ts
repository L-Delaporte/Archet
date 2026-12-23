/**
 * Lecteur de partitions : télécharge une fois le moteur et le modèle (environ 20 Mo, gardés sur
 * l'appareil), puis lit les portées dans plusieurs fils en parallèle. Rien n'est envoyé.
 */
import wasmUrl from 'onnxruntime-web/ort-wasm-simd-threaded.wasm?url';
import {reloadForNewVersion} from '../staleChunk';
import type {StaffSymbol} from './decode';
import modelUrl from './portees.onnx?url';
import type {PreparedPage} from './page';
import type {WorkerAnswer, WorkerRequest} from './worker';

/** Taille attendue des deux fichiers : la compression du serveur fausse l'en-tête de taille. */
const EXPECTED_BYTES = 14_850_000 + 6_450_000;
/** Mémoire rendue après ce délai sans conversion. */
const IDLE_MS = 90_000;

type Task =
  | {kind: 'prepare'; gray: Uint8Array; width: number; height: number}
  | {kind: 'read'; data: Float32Array; width: number; height: number};

interface Seat {
  worker: Worker;
  busy: boolean;
}

const CACHE = 'lecteur-partitions';

/**
 * Fichier gardé sur l'appareil, sinon téléchargé puis gardé. On le range ici plutôt que dans le
 * service worker : il ne voit pas encore passer les requêtes à la toute première visite.
 */
async function keptOrDownloaded(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  // En développement, l'adresse des fichiers ne change pas avec leur contenu : rien n'est gardé.
  const cache = import.meta.env.PROD && 'caches' in globalThis ? await caches.open(CACHE).catch(() => null) : null;
  const kept = await cache?.match(url).catch(() => undefined);
  if (kept) {
    const all = await kept.arrayBuffer();
    onBytes(all.byteLength);
    return all;
  }
  const all = await download(url, onBytes);
  // Mémoire pleine ou navigation privée : on lira quand même, sans garder.
  await cache?.put(url, new Response(all)).catch(() => {});
  return all;
}

/** Les fichiers des versions précédentes ne servent plus. */
async function forgetOldFiles(): Promise<void> {
  if (!import.meta.env.PROD || !('caches' in globalThis)) return;
  const current = [wasmUrl, modelUrl].map((u) => new URL(u, location.href).href);
  const cache = await caches.open(CACHE);
  for (const request of await cache.keys()) if (!current.includes(request.url)) await cache.delete(request);
}

async function download(url: string, onBytes: (n: number) => void): Promise<ArrayBuffer> {
  let res: Response;
  try {
    res = await fetch(url);
  } catch {
    throw new Error(
      'Le lecteur de partitions n’a pas pu être téléchargé. La toute première conversion a besoin d’Internet ; les suivantes marchent hors ligne.',
    );
  }
  if (res.status === 404 && reloadForNewVersion()) {
    throw new Error('Une nouvelle version de L’Archet vient d’être installée : rechargement de la page…');
  }
  if (!res.ok) throw new Error(`Le lecteur de partitions n’a pas pu être téléchargé (erreur ${res.status}).`);
  if (!res.body) {
    const all = await res.arrayBuffer();
    onBytes(all.byteLength);
    return all;
  }
  const reader = res.body.getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const {done, value} = await reader.read();
    if (done) break;
    parts.push(value);
    size += value.byteLength;
    onBytes(value.byteLength);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.byteLength;
  }
  return out.buffer;
}

function seatCount(): number {
  const cores = navigator.hardwareConcurrency || 4;
  const touch = window.matchMedia?.('(pointer: coarse)').matches ?? false;
  // Chaque fil garde sa copie du moteur : deux suffisent sur un téléphone ou une tablette.
  return Math.max(1, Math.min(touch ? 2 : 4, Math.floor(cores / 2)));
}

class ReaderEngine {
  private seats: Seat[] = [];
  private waiting: Array<() => void> = [];
  private nextId = 1;
  private pending = new Map<number, {resolve: (v: unknown) => void; reject: (e: Error) => void; seat: Seat}>();

  private spawn(): Seat {
    const worker = new Worker(new URL('./worker.ts', import.meta.url), {type: 'module'});
    const seat: Seat = {worker, busy: false};
    worker.onmessage = (e: MessageEvent<WorkerAnswer>) => {
      const p = this.pending.get(e.data.id);
      if (!p) return;
      this.pending.delete(e.data.id);
      if (e.data.kind === 'done') p.resolve(e.data.result);
      else p.reject(new Error(e.data.message));
    };
    worker.onerror = (e) => {
      e.preventDefault?.();
      for (const [id, p] of this.pending) {
        if (p.seat !== seat) continue;
        this.pending.delete(id);
        p.reject(new Error('Le lecteur de partitions s’est arrêté : mémoire insuffisante ou navigateur trop ancien.'));
      }
    };
    return seat;
  }

  private ask<T>(seat: Seat, req: WorkerRequest, transfer: Transferable[] = []): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      this.pending.set(req.id, {resolve: resolve as (v: unknown) => void, reject, seat});
      seat.worker.postMessage(req, transfer);
    });
  }

  async start(wasm: ArrayBuffer, model: ArrayBuffer): Promise<void> {
    // Le premier fil prouve que le moteur marche ici ; les autres s'ajoutent ensuite.
    const first = this.spawn();
    await this.ask(first, {id: this.nextId++, kind: 'init', wasm, model});
    this.seats.push(first);
    for (let i = 1; i < seatCount(); i++) {
      const seat = this.spawn();
      void this.ask(seat, {id: this.nextId++, kind: 'init', wasm, model}).then(
        () => {
          this.seats.push(seat);
          this.waiting.shift()?.();
        },
        () => seat.worker.terminate(),
      );
    }
  }

  async run<T>(task: Task): Promise<T> {
    let seat = this.seats.find((s) => !s.busy);
    while (!seat) {
      await new Promise<void>((r) => this.waiting.push(r));
      seat = this.seats.find((s) => !s.busy);
    }
    seat.busy = true;
    try {
      const transfer = [(task.kind === 'read' ? task.data : task.gray).buffer as ArrayBuffer];
      return await this.ask<T>(seat, {...task, id: this.nextId++}, transfer);
    } finally {
      seat.busy = false;
      this.waiting.shift()?.();
    }
  }

  stop(): void {
    for (const s of this.seats) s.worker.terminate();
    this.seats = [];
    for (const p of this.pending.values()) p.reject(new Error('Conversion arrêtée.'));
    this.pending.clear();
  }
}

let current: Promise<ReaderEngine> | null = null;
let idle: ReturnType<typeof setTimeout> | null = null;

/** Moteur prêt à lire. `onDownload` reçoit l'avancement du téléchargement (0 à 1). */
async function engine(onDownload?: (fraction: number) => void): Promise<ReaderEngine> {
  if (!current) {
    current = (async () => {
      let got = 0;
      const onBytes = (n: number) => {
        got += n;
        onDownload?.(Math.min(0.99, got / EXPECTED_BYTES));
      };
      const [wasm, model] = await Promise.all([keptOrDownloaded(wasmUrl, onBytes), keptOrDownloaded(modelUrl, onBytes)]);
      const e = new ReaderEngine();
      try {
        await e.start(wasm, model);
      } catch (err) {
        e.stop();
        throw err;
      }
      onDownload?.(1);
      void forgetOldFiles().catch(() => {});
      return e;
    })();
    current.catch(() => {
      current = null;
    });
  }
  return current;
}

function rest(): void {
  if (idle) clearTimeout(idle);
  idle = setTimeout(() => {
    const old = current;
    current = null;
    void old?.then((e) => e.stop(), () => {});
  }, IDLE_MS);
}

export interface ReadPageResult {
  page: PreparedPage;
  /** Symboles de chaque portée de `page.staves`. */
  symbols: StaffSymbol[][];
}

export async function loadReader(onDownload?: (fraction: number) => void): Promise<void> {
  if (idle) clearTimeout(idle);
  await engine(onDownload);
  rest();
}

export async function readPage(
  gray: Uint8Array,
  width: number,
  height: number,
  opts: {signal?: AbortSignal; onStaff?: (done: number, total: number) => void} = {},
): Promise<ReadPageResult> {
  if (idle) clearTimeout(idle);
  try {
    const e = await engine();
    const page = await e.run<PreparedPage>({kind: 'prepare', gray, width, height});
    let done = 0;
    const symbols = await Promise.all(
      page.staves.map(async (s) => {
        if (opts.signal?.aborted) return [];
        const read = await e.run<StaffSymbol[]>({kind: 'read', data: s.crop.data, width: s.crop.width, height: s.crop.height});
        opts.onStaff?.(++done, page.staves.length);
        return read;
      }),
    );
    return {page, symbols};
  } finally {
    rest();
  }
}
