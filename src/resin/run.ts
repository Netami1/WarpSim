// Runs the resin layer scan on a pool of workers. The layers are split into short ranges; each worker gets only
// what its range needs (the triangles that reach into it, as plain xyz, or a sliced file's encoded layers),
// makes the layers, and sends back the per-layer facts.
import type { MeshData } from '../sim/types';
import { firstSliced, layerZ, slopeWindow, trisInZ, zRanges, type Grid, type LayerFacts, type Runs } from './layerscan';
import { fileLayers, type SlicedFile } from './formats/sliced';
import { geomEmpty, geomFor, type FixGeom } from './fix/shapes';
import { mergeHits, QSTRIDE, type ColumnHits } from './fix/columns';
import type { CoarseLayer, LayerFrom, ScanReply, ScanRequest } from './worker';

const POOL = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));

/** The triangles crossing any slicing plane from layer `first` to k1−1, as 9 floats each. */
function soupFor(mesh: MeshData, zr: { zlo: Float32Array; zhi: Float32Array }, g: Grid, first: number, k1: number) {
  const P = mesh.positions, I = mesh.indices, ts = trisInZ(zr, layerZ(g, first), layerZ(g, k1 - 1));
  const soup = new Float32Array(9 * ts.length);
  let o = 0;
  for (const t of ts)
    for (let c = 0; c < 3; c++) { const v = I[3 * t + c] * 3; soup[o++] = P[v]; soup[o++] = P[v + 1]; soup[o++] = P[v + 2]; }
  return soup;
}

/**
 * Runs `n` layers through the pool in short ranges: `make(k0, k1, id)` builds a range's request (and what to
 * transfer), `take` stores a reply and says how many layers it covered.
 */
async function pool(n: number, make: (k0: number, k1: number, id: number) => [ScanRequest, ArrayBuffer[]], take: (r: ScanReply) => number,
  onProgress: (f: number) => void, signal?: AbortSignal, step?: number) {
  if (!n) return;
  const chunk = step ?? Math.max(4, Math.ceil(n / (POOL * 8)));
  const ranges: [number, number][] = [];
  for (let k = 0; k < n; k += chunk) ranges.push([k, Math.min(n, k + chunk)]);
  const workers = Array.from({ length: Math.min(POOL, ranges.length) }, () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
  let done = 0, next = 0, id = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
      signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      const feed = (w: Worker) => {
        if (next >= ranges.length) return;
        const [k0, k1] = ranges[next++];
        const [msg, transfer] = make(k0, k1, id++);
        w.postMessage(msg, transfer);
      };
      for (const w of workers) {
        w.onmessage = (ev: MessageEvent<ScanReply>) => {
          if (ev.data.kind === 'error') { reject(new Error(ev.data.message)); return; }
          done += take(ev.data);
          onProgress(done / n);
          if (done >= n) resolve(); else feed(w);
        };
        w.onerror = (e) => reject(new Error(e.message || 'Layer scan failed'));
        feed(w);
      }
    });
  } finally {
    workers.forEach((w) => w.terminate());
  }
}

const storeFacts = (facts: LayerFacts[]) => (r: ScanReply) => {
  if (r.kind !== 'facts') return 0;
  r.facts.forEach((f, i) => { facts[r.k0 + i] = f; });
  return r.facts.length;
};

/** What the layers are made from: a mesh (plate mm) or a sliced file (its own coordinates, as `g` is). */
export type LayerInput = { mesh: MeshData; zr?: { zlo: Float32Array; zhi: Float32Array } } | { file: SlicedFile };

/** Each mesh's triangle z ranges (and the height index made on them), kept while the mesh lives. */
const zrs = new WeakMap<MeshData, { zlo: Float32Array; zhi: Float32Array }>();
function zrOf(mesh: MeshData) {
  let zr = zrs.get(mesh);
  if (!zr) zrs.set(mesh, (zr = zRanges({ P: mesh.positions, I: mesh.indices })));
  return zr;
}

/** What a worker needs for layers `first` … k1 − 1, and the buffers to hand over. */
function fromFor(input: LayerInput, g: Grid, first: number, k1: number, fix: FixGeom | null | undefined): [LayerFrom, ArrayBuffer[]] {
  const f = geomEmpty(fix) ? undefined : geomFor(fix!, g, first, k1);
  if ('file' in input) {
    const src = fileLayers(input.file, first, k1);
    return [{ src, fix: f }, src.blobs.map((b) => b.buffer as ArrayBuffer)];
  }
  input.zr ??= zrOf(input.mesh);
  const soup = soupFor(input.mesh, input.zr, g, first, k1);
  return [{ soup, fix: f }, [soup.buffer]];
}

/**
 * Scans every layer on `g` across the worker pool, with the fixes drawn in. `reach` is the overhang reach in
 * pixels, `gaps` the gap heights (layers) that fill in under each layer's downward faces. `onProgress` gets the
 * fraction done; aborting `signal` stops the workers and rejects.
 */
export async function scanWith(input: LayerInput, g: Grid, reach: number, gaps: Uint8Array, fix: FixGeom | null, onProgress: (f: number) => void, signal?: AbortSignal): Promise<LayerFacts[]> {
  const facts: LayerFacts[] = new Array(g.nLayers);
  await pool(g.nLayers, (k0, k1, id) => {
    const [from, tr] = fromFor(input, g, firstSliced(k0, gaps, slopeWindow(g)), k1, fix);
    return [{ kind: 'scan', id, grid: g, reach, k0, k1, gaps, ...from } as ScanRequest, tr];
  }, storeFacts(facts), onProgress, signal);
  return facts;
}

export const scanInWorkers = (mesh: MeshData, g: Grid, reach: number, gaps: Uint8Array, onProgress: (f: number) => void, signal?: AbortSignal) =>
  scanWith({ mesh }, g, reach, gaps, null, onProgress, signal);
/** scanInWorkers on a sliced file's own layers; `g` is in the file's plate coordinates. */
export const scanFileInWorkers = (f: SlicedFile, g: Grid, reach: number, gaps: Uint8Array, onProgress: (f: number) => void, signal?: AbortSignal) =>
  scanWith({ file: f }, g, reach, gaps, null, onProgress, signal);

/** Layers `ks` (any order) with the fixes drawn in, made on the pool. */
export async function layersWith(input: LayerInput, g: Grid, ks: Iterable<number>, fix: FixGeom | null, signal?: AbortSignal): Promise<Map<number, Runs>> {
  const want = [...new Set(ks)].filter((k) => k >= 0 && k < g.nLayers).sort((a, b) => a - b), out = new Map<number, Runs>();
  if (!want.length) return out;
  // ranges of nearby layers, each sliced by one worker
  const groups: number[][] = [];
  for (const k of want) { const last = groups[groups.length - 1]; if (last && k - last[last.length - 1] <= 8 && last.length < 32) last.push(k); else groups.push([k]); }
  let gi = 0;
  await pool(groups.length, (_a, _b, id) => {
    const gr = groups[gi++], k0 = gr[0], k1 = gr[gr.length - 1] + 1;
    const [from, tr] = fromFor(input, g, k0, k1, fix);
    return [{ kind: 'layers', id, grid: g, k0, k1, want: Int32Array.from(gr), ...from } as ScanRequest, tr];
  }, (r) => {
    if (r.kind !== 'layers') return 0;
    r.ks.forEach((k, i) => out.set(k, r.runs[i]));
    return 1;
  }, () => {}, signal, 1);
  return out;
}

/** probeColumns (fix/columns.ts) over the whole print, on the pool. */
export async function columnsWith(input: LayerInput, g: Grid, q: Float64Array, fix: FixGeom | null, signal?: AbortSignal): Promise<ColumnHits> {
  const n = q.length / QSTRIDE;
  const hits: ColumnHits = { solidBelow: new Int32Array(n).fill(-1), emptyBelow: new Int32Array(n).fill(-1), emptyAbove: new Int32Array(n).fill(g.nLayers) };
  if (!n) return hits;
  await pool(g.nLayers, (k0, k1, id) => {
    const [from, tr] = fromFor(input, g, k0, k1, fix);
    return [{ kind: 'columns', id, grid: g, k0, k1, q, ...from } as ScanRequest, tr];
  }, (r) => {
    if (r.kind !== 'columns') return 0;
    mergeHits(hits, r.hits);
    return r.k1 - r.k0;
  }, () => {}, signal);
  return hits;
}

/**
 * Decodes every layer of a sliced file once: each layer's cured box in screen pixels (4 ints, −1 when empty),
 * and every `every`-th layer (from `phase`) as coarse cells of ci × cj pixels for the preview mesh.
 */
export async function surveyInWorkers(f: SlicedFile, ci: number, cj: number, every: number, phase: number, onProgress: (f: number) => void) {
  const boxes = new Int32Array(4 * f.nLayers).fill(-1), coarse: CoarseLayer[] = [];
  await pool(f.nLayers, (k0, k1, id) => {
    const src = fileLayers(f, k0, k1);
    return [{ kind: 'survey', id, src, k0, k1, ci, cj, every, phase }, src.blobs.map((b) => b.buffer as ArrayBuffer)];
  }, (r) => {
    if (r.kind !== 'survey') return 0;
    boxes.set(r.boxes, 4 * r.k0);
    coarse.push(...r.coarse);
    return r.boxes.length / 4;
  }, onProgress);
  return { boxes, coarse };
}
