// Runs resin work on a pool of workers: slicing is split into layer ranges, one range per worker at a time.
import type { MeshData } from '../sim/types';
import { stackFor } from './slice';
import type { LayerStack } from './types';
import type { SliceReply, SliceRequest } from './worker';

const POOL = Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) / 2)));

/**
 * Slices `mesh` at `pitch` × `layerHeight` across up to POOL workers. `onProgress` gets the fraction done;
 * aborting `signal` stops the workers and rejects.
 */
export async function sliceInWorkers(mesh: MeshData, layerHeight: number, pitch: number, onProgress: (f: number) => void, signal?: AbortSignal): Promise<LayerStack> {
  const stack = stackFor(mesh, pitch, layerHeight);
  const n = stack.layers.length;
  const { layers: _unused, ...meta } = stack;
  // ranges small enough that the workers finish close together and progress moves
  const chunk = Math.max(8, Math.ceil(n / (POOL * 6)));
  const ranges: [number, number][] = [];
  for (let k = 0; k < n; k += chunk) ranges.push([k, Math.min(n, k + chunk)]);
  const workers = Array.from({ length: Math.min(POOL, ranges.length) }, () => new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }));
  const stop = () => workers.forEach((w) => w.terminate());
  let done = 0, next = 0, id = 0;
  try {
    await new Promise<void>((resolve, reject) => {
      if (signal?.aborted) { reject(new DOMException('Cancelled', 'AbortError')); return; }
      signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      const feed = (w: Worker) => {
        if (next >= ranges.length) return;
        const [k0, k1] = ranges[next++];
        w.postMessage({ id: id++, mesh, stack: meta, nLayers: n, k0, k1 } satisfies SliceRequest);
      };
      for (const w of workers) {
        w.onmessage = (ev: MessageEvent<SliceReply>) => {
          ev.data.layers.forEach((l, i) => { stack.layers[ev.data.k0 + i] = l; });
          done += ev.data.layers.length;
          onProgress(done / n);
          if (done >= n) resolve(); else feed(w);
        };
        w.onerror = (e) => reject(new Error(e.message || 'Slicing failed'));
        feed(w);
      }
    });
  } finally {
    stop();
  }
  return stack;
}
