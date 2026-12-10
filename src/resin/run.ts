// Runs the resin layer scan on a pool of workers. The layers are split into short ranges; each worker gets only
// what its range needs (the triangles that reach into it, as plain xyz, or a sliced file's encoded layers),
// makes the layers, and sends back the per-layer facts.
import type { MeshData } from '../sim/types';
import { firstSliced, layerZ, zRanges, type Grid, type LayerFacts } from './layerscan';
import { fileLayers, type SlicedFile } from './formats/sliced';
import type { CoarseLayer, ScanReply, ScanRequest } from './worker';

const POOL = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));

/** The triangles crossing any slicing plane from layer `first` to k1−1, as 9 floats each. */
function soupFor(mesh: MeshData, zr: { zlo: Float32Array; zhi: Float32Array }, g: Grid, first: number, k1: number) {
  const lo = layerZ(g, first), hi = layerZ(g, k1 - 1);
  const P = mesh.positions, I = mesh.indices, n = zr.zlo.length;
  let count = 0;
  for (let t = 0; t < n; t++) if (zr.zhi[t] >= lo && zr.zlo[t] <= hi) count++;
  const soup = new Float32Array(9 * count);
  let o = 0;
  for (let t = 0; t < n; t++) {
    if (!(zr.zhi[t] >= lo && zr.zlo[t] <= hi)) continue;
    for (let c = 0; c < 3; c++) { const v = I[3 * t + c] * 3; soup[o++] = P[v]; soup[o++] = P[v + 1]; soup[o++] = P[v + 2]; }
  }
  return soup;
}

/**
 * Runs `n` layers through the pool in short ranges: `make(k0, k1, id)` builds a range's request (and what to
 * transfer), `take` stores a reply and says how many layers it covered.
 */
async function pool(n: number, make: (k0: number, k1: number, id: number) => [ScanRequest, ArrayBuffer[]], take: (r: ScanReply) => number,
  onProgress: (f: number) => void, signal?: AbortSignal) {
  if (!n) return;
  const chunk = Math.max(4, Math.ceil(n / (POOL * 8)));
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

/**
 * Scans every layer of `mesh` on `g` across the worker pool. `reach` is the overhang reach in pixels, `gaps` the
 * gap heights (layers) that fill in under each layer's downward faces. `onProgress` gets the fraction done;
 * aborting `signal` stops the workers and rejects.
 */
export async function scanInWorkers(mesh: MeshData, g: Grid, reach: number, gaps: Uint8Array, onProgress: (f: number) => void, signal?: AbortSignal): Promise<LayerFacts[]> {
  const facts: LayerFacts[] = new Array(g.nLayers);
  const zr = zRanges({ P: mesh.positions, I: mesh.indices });
  await pool(g.nLayers, (k0, k1, id) => {
    const soup = soupFor(mesh, zr, g, firstSliced(k0, gaps), k1);
    return [{ kind: 'mesh', id, soup, grid: g, reach, k0, k1, gaps }, [soup.buffer]];
  }, storeFacts(facts), onProgress, signal);
  return facts;
}

/** scanInWorkers on a sliced file's own layers; `g` is in the file's plate coordinates. */
export async function scanFileInWorkers(f: SlicedFile, g: Grid, reach: number, gaps: Uint8Array, onProgress: (f: number) => void, signal?: AbortSignal): Promise<LayerFacts[]> {
  const facts: LayerFacts[] = new Array(g.nLayers);
  await pool(g.nLayers, (k0, k1, id) => {
    const src = fileLayers(f, firstSliced(k0, gaps), k1);
    return [{ kind: 'file', id, src, grid: g, reach, k0, k1, gaps }, src.blobs.map((b) => b.buffer as ArrayBuffer)];
  }, storeFacts(facts), onProgress, signal);
  return facts;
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
