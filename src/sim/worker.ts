/// <reference lib="webworker" />
import { autoOrient } from '../io/orient';
import { hollowMesh } from '../resin/hollow';
import { meshScores, orientCandidates, partScale, sliceScore } from '../resin/orient';
import type { MeshData, WorkerRequest, WorkerResponse } from './types';
import { count, perf, perfReset } from './perf';
import { compute } from './compute';
import { WarpSession } from './warp';

let session: WarpSession | null = null;

const post = (m: WorkerResponse, transfer: Transferable[] = []) => {
  // development only: a request with `perf` gets its counters back with the reply (src/sim/perf.ts)
  if (perf.on && m.type !== 'progress') (m as { counters?: Record<string, number> }).counters = perf.c;
  (self as unknown as Worker).postMessage(m, transfer);
};

function equalArray(a?: Float32Array | Uint32Array, b?: Float32Array | Uint32Array) {
  if (a === b) return true;
  if (!a || !b || a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

function sessionFor(mesh: MeshData) {
  // Worker requests are structured clones. Topology and part boundaries matter too.
  const prev = session?.mesh;
  count('worker.meshCompares');
  if (!session || !prev || !equalArray(prev.positions, mesh.positions) ||
      !equalArray(prev.indices, mesh.indices) || !equalArray(prev.parts, mesh.parts)) { session = new WarpSession(mesh); count('worker.newSession'); }
  return session;
}

// One request at a time: async GPU readbacks must not interleave two
// simulations sharing a session, hierarchy or performance counters.
let pending = Promise.resolve();
self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  pending = pending.then(() => handle(ev));
};
async function handle(ev: MessageEvent<WorkerRequest>) {
  const req = ev.data;
  perf.on = !!(req as { perf?: boolean }).perf;
  if (perf.on) perfReset();
  const progress = (stage: string, fraction: number) => post({ id: req.id, type: 'progress', stage, fraction });
  try {
    if (req.type === 'orient') { post({ id: req.id, type: 'orient', result: autoOrient(req.mesh, undefined, req.toPlate) }); return; }
    if (req.type === 'resin-orient') {
      if (req.step === 'candidates') post({ id: req.id, type: 'resin-orient', downs: orientCandidates(req.mesh, undefined, undefined, req.toPlate), scale: partScale(req.mesh) });
      else if (req.step === 'mesh') post({ id: req.id, type: 'resin-orient', mesh: meshScores(req.mesh, req.downs!, req.plate, req.clean, req.toPlate) });
      else post({ id: req.id, type: 'resin-orient', slice: req.downs!.map((d) => sliceScore(req.mesh, d)) });
      return;
    }
    if (req.type === 'resin-hollow') {
      const result = hollowMesh(req.mesh, req.wall);
      post({ id: req.id, type: 'resin-hollow', result }, 'inner' in result ? [result.inner.positions.buffer, result.inner.indices.buffer] : []);
      return;
    }
    const s = sessionFor(req.mesh);
    if (req.type === 'simulate') {
      const result = await compute(s, req.settings, progress, true);
      post({ id: req.id, type: 'simulate', result });
    } else if (req.type === 'evaluate') {
      // the optimizer's runs: one of a pool of workers, each with the part loaded (src/main.ts)
      const r = await compute(s, req.settings, undefined, false);
      if (perf.on) for (const [k, v] of Object.entries(r.timings)) count(`run.${k}.ms`, v);
      post({ id: req.id, type: 'evaluate', metrics: r.metrics, quickBed: r.quickBed });
    } else if (req.type === 'rescore') {
      post({ id: req.id, type: 'evaluate', metrics: s.rescore(req.settings, req.from) });
    } else if (req.type === 'sweep') {
      const r = await compute(s, req.settings, progress, false, req.temps);
      if (perf.on) for (const [k, v] of Object.entries(r.timings)) count(`run.${k}.ms`, v);
      post({ id: req.id, type: 'sweep', points: r.removal });
    }
  } catch (e) {
    post({ id: req.id, type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
}
