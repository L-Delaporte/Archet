/**
 * Lecture d'une page dans un fil à part : l'écran reste fluide pendant le calcul.
 * Le moteur (onnxruntime) et le modèle sont fournis une fois par engine.ts.
 */
import * as ort from 'onnxruntime-web/wasm';
import {readStaff, type StaffSymbol} from './decode';
import {preparePage, type PreparedPage} from './page';

export type WorkerRequest =
  | {id: number; kind: 'init'; wasm: ArrayBuffer; model: ArrayBuffer}
  | {id: number; kind: 'prepare'; gray: Uint8Array; width: number; height: number}
  | {id: number; kind: 'read'; data: Float32Array; width: number; height: number};
export type WorkerAnswer =
  | {id: number; kind: 'done'; result: null | PreparedPage | StaffSymbol[]}
  | {id: number; kind: 'error'; message: string};

const scope = self as unknown as {
  onmessage: ((e: MessageEvent<WorkerRequest>) => void) | null;
  postMessage: (message: WorkerAnswer, transfer?: Transferable[]) => void;
};

let session: ort.InferenceSession | null = null;

async function handle(req: WorkerRequest): Promise<{result: null | PreparedPage | StaffSymbol[]; transfer?: Transferable[]}> {
  switch (req.kind) {
    case 'init':
      // GitHub Pages n'autorise pas la mémoire partagée : un seul fil par moteur.
      ort.env.wasm.numThreads = 1;
      ort.env.wasm.wasmBinary = req.wasm;
      session = await ort.InferenceSession.create(new Uint8Array(req.model), {executionProviders: ['wasm']});
      return {result: null};
    case 'prepare': {
      const page = preparePage(req.gray, req.width, req.height);
      return {result: page, transfer: page.staves.map((s) => s.crop.data.buffer as ArrayBuffer)};
    }
    case 'read': {
      if (!session) throw new Error('Moteur de lecture non chargé.');
      const input = new ort.Tensor('float32', req.data, [1, 1, req.height, req.width]);
      const out = await session.run({staff: input});
      const lanes = out.lanes;
      const symbols = readStaff({
        grid: out.grid.data as Float32Array,
        lanes: lanes.data as Float32Array,
        cols: lanes.dims[2],
      });
      input.dispose();
      out.grid.dispose();
      lanes.dispose();
      return {result: symbols};
    }
  }
}

scope.onmessage = (e) => {
  const {id} = e.data;
  handle(e.data).then(
    ({result, transfer}) => scope.postMessage({id, kind: 'done', result}, transfer ?? []),
    (err: unknown) => scope.postMessage({id, kind: 'error', message: err instanceof Error ? err.message : String(err)}),
  );
};
