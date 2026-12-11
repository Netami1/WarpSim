// Resin worker: scans a range of layers at the analysis pixel and returns what each layer says (LayerFacts).
// The layers come from slicing the triangles it is sent, or from decoding a sliced file's layer images. It
// also surveys a sliced file when it is opened: each layer's extent and a coarse grid for the preview mesh.
import { factBuffers, LayerSweep, scanLayers, type Grid, type LayerFacts, type Runs } from './layerscan';
import { coarseCells, decodeLayer, runsBox, toGrid, type FileLayers } from './formats/sliced';
import { fixedSource, type FixGeom } from './fix/shapes';
import { probeColumns, type ColumnHits } from './fix/columns';

/**
 * Where a scan's layers come from, with fixes drawn in: triangles (plain xyz) or a sliced file's layers. Triangles
 * sent with a `band` number are kept under it, and a later request may name the band alone; `drop` lists bands to
 * forget.
 */
export type LayerFrom =
  | { soup?: Float32Array; band: number; drop?: number[]; src?: undefined; fix?: FixGeom }
  | { src: FileLayers; soup?: undefined; band?: undefined; drop?: undefined; fix?: FixGeom };
export type ScanRequest =
  | ({ kind: 'scan'; id: number; grid: Grid; reach: number; k0: number; k1: number; gaps: Uint8Array } & LayerFrom)
  | ({ kind: 'layers'; id: number; grid: Grid; k0: number; k1: number; want: Int32Array } & LayerFrom)
  | ({ kind: 'columns'; id: number; grid: Grid; k0: number; k1: number; q: Float64Array } & LayerFrom)
  | { kind: 'survey'; id: number; src: FileLayers; k0: number; k1: number; ci: number; cj: number; every: number; phase: number };
export interface CoarseLayer { k: number; I0: number; J0: number; w: number; h: number; cells: Uint8Array }
export type ScanReply =
  | { kind: 'facts'; id: number; k0: number; facts: LayerFacts[] }
  | { kind: 'layers'; id: number; k0: number; k1: number; ks: number[]; runs: Runs[] }
  | { kind: 'columns'; id: number; k0: number; k1: number; hits: ColumnHits }
  | { kind: 'survey'; id: number; k0: number; boxes: Int32Array; coarse: CoarseLayer[] }
  | { kind: 'error'; id: number; message: string };

const post = (m: ScanReply, t: ArrayBuffer[] = []) => (self as unknown as Worker).postMessage(m, t);
/** the triangles kept, by band */
const bands = new Map<number, Float32Array>();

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
    // layers asked for in increasing order, from the triangles (a sweep) or the file
    let at: (k: number) => Runs;
    if (q.band !== undefined) {
      for (const b of q.drop ?? []) bands.delete(b);
      if (q.soup) bands.set(q.band, q.soup);
      const soup = bands.get(q.band);
      if (!soup) throw new Error('Layer scan worker lost its triangles');
      const sw = new LayerSweep({ P: soup, I: null }, q.grid);
      at = (k) => sw.at(k);
    } else { const src = q.src!; at = (k) => toGrid(decodeLayer(src, k), src.map, q.grid); }
    at = fixedSource(at, q.fix, q.grid);
    if (q.kind === 'scan') {
      const facts = scanLayers(at, q.grid, q.reach, q.k0, q.k1, q.gaps);
      post({ kind: 'facts', id: q.id, k0: q.k0, facts }, facts.flatMap(factBuffers));
    } else if (q.kind === 'layers') {
      const ks = [...q.want].sort((a, b) => a - b), runs = ks.map(at);
      post({ kind: 'layers', id: q.id, k0: q.k0, k1: q.k1, ks, runs }, runs.flatMap((r) => [r.start.buffer, r.x0.buffer, r.x1.buffer] as ArrayBuffer[]));
    } else {
      const hits = probeColumns(at, q.grid, q.k0, q.k1, q.q);
      post({ kind: 'columns', id: q.id, k0: q.k0, k1: q.k1, hits }, [hits.solidBelow.buffer, hits.emptyBelow.buffer, hits.emptyAbove.buffer] as ArrayBuffer[]);
    }
  } catch (e) {
    post({ kind: 'error', id: q.id, message: (e as Error).message });
  }
};
