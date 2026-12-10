// Resin worker: scans a range of layers at the analysis pixel and returns what each layer says (LayerFacts).
// The layers come from slicing the triangles it is sent, or from decoding a sliced file's layer images. It
// also surveys a sliced file when it is opened: each layer's extent and a coarse grid for the preview mesh.
import { factBuffers, scanLayers, scanStack, type Grid, type LayerFacts } from './layerscan';
import { coarseCells, decodeLayer, runsBox, toGrid, type FileLayers } from './formats/sliced';

export type ScanRequest =
  | { kind: 'mesh'; id: number; soup: Float32Array; grid: Grid; reach: number; k0: number; k1: number; gaps: Uint8Array }
  | { kind: 'file'; id: number; src: FileLayers; grid: Grid; reach: number; k0: number; k1: number; gaps: Uint8Array }
  | { kind: 'survey'; id: number; src: FileLayers; k0: number; k1: number; ci: number; cj: number; every: number; phase: number };
export interface CoarseLayer { k: number; I0: number; J0: number; w: number; h: number; cells: Uint8Array }
export type ScanReply =
  | { kind: 'facts'; id: number; k0: number; facts: LayerFacts[] }
  | { kind: 'survey'; id: number; k0: number; boxes: Int32Array; coarse: CoarseLayer[] }
  | { kind: 'error'; id: number; message: string };

const post = (m: ScanReply, t: ArrayBuffer[] = []) => (self as unknown as Worker).postMessage(m, t);

self.onmessage = (ev: MessageEvent<ScanRequest>) => {
  const q = ev.data;
  try {
    if (q.kind === 'survey') {
      const n = q.k1 - q.k0, boxes = new Int32Array(4 * n).fill(-1), coarse: CoarseLayer[] = [];
      for (let k = q.k0; k < q.k1; k++) {
        const R = decodeLayer(q.src, k), b = runsBox(R, q.src.map.ny);
        if (b) boxes.set(b, 4 * (k - q.k0));
        if (b && k % q.every === q.phase) { const c = coarseCells(R, q.src.map, q.ci, q.cj)!; coarse.push({ k, I0: c.I0, J0: c.J0, w: c.w, h: c.h, cells: c.cells }); }
      }
      post({ kind: 'survey', id: q.id, k0: q.k0, boxes, coarse }, [boxes.buffer, ...coarse.map((c) => c.cells.buffer as ArrayBuffer)]);
      return;
    }
    const facts = q.kind === 'mesh'
      ? scanStack({ P: q.soup, I: null }, q.grid, q.reach, q.k0, q.k1, q.gaps)
      : scanLayers((k) => toGrid(decodeLayer(q.src, k), q.src.map, q.grid), q.grid, q.reach, q.k0, q.k1, q.gaps);
    post({ kind: 'facts', id: q.id, k0: q.k0, facts }, facts.flatMap(factBuffers));
  } catch (e) {
    post({ kind: 'error', id: q.id, message: (e as Error).message });
  }
};
