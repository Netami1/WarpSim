// Runs the resin layer scan on a pool of workers. The layers are split into short ranges; each worker gets only
// the triangles that reach into its range (as plain xyz), slices them, and sends back the per-layer facts.
import type { MeshData } from '../sim/types';
import { firstSliced, layerZ, zRanges, type Grid, type LayerFacts } from './layerscan';
import type { ScanReply, ScanRequest } from './worker';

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
 * Scans every layer of `mesh` on `g` across the worker pool. `reach` is the overhang reach in pixels, `gaps` the
 * gap heights (layers) that fill in under each layer's downward faces. `onProgress` gets the fraction done;
 * aborting `signal` stops the workers and rejects.
 */
export async function scanInWorkers(mesh: MeshData, g: Grid, reach: number, gaps: Uint8Array, onProgress: (f: number) => void, signal?: AbortSignal): Promise<LayerFacts[]> {
  const n = g.nLayers;
  const facts: LayerFacts[] = new Array(n);
  if (!n) return facts;
  const zr = zRanges({ P: mesh.positions, I: mesh.indices });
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
        const soup = soupFor(mesh, zr, g, firstSliced(k0, gaps), k1);
        w.postMessage({ id: id++, soup, grid: g, reach, k0, k1, gaps } satisfies ScanRequest, [soup.buffer]);
      };
      for (const w of workers) {
        w.onmessage = (ev: MessageEvent<ScanReply>) => {
          ev.data.facts.forEach((f, i) => { facts[ev.data.k0 + i] = f; });
          done += ev.data.facts.length;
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
  return facts;
}
