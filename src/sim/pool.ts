import { partBrims } from './autobrim';
import { reusingEvaluate, type OptContext } from './optimize';
import type { MeshData, WorkerRequest, WorkerResponse } from './types';

// The optimizer's and the sensitivity sweep's runs are independent of each other, so they go to a
// pool of workers, each keeping the part loaded between its runs. The pool is started for one
// optimisation or sweep and stopped after it. The page (src/main.ts) and scripts/perf share this, so
// timings taken outside the browser follow the same queue.

export type DistOmit<T, K extends keyof any> = T extends any ? Omit<T, K> : never;
export type PoolRequest = DistOmit<WorkerRequest, 'id'>;

/** What the pool needs from a worker: a Web Worker, or scripts/perf's worker_threads adapter. */
export interface WorkerLike {
  postMessage(m: unknown): void;
  terminate(): void;
  onmessage: ((ev: { data: WorkerResponse }) => void) | null;
  onerror: ((e: { message?: string }) => void) | null;
}

/** One job's life in the pool, kept only when tracing (Pool.trace). Times in ms from performance.now(). */
export interface PoolTraceEntry {
  type: WorkerRequest['type'];
  queued: number;
  dispatched?: number;
  done?: number;
  worker?: number;
  outcome?: 'ok' | 'error' | 'cancelled';
  /** what the worker counted (src/sim/perf.ts), when the request asked for it */
  counters?: Record<string, number>;
}

interface PoolJob { req: PoolRequest; resolve: (m: WorkerResponse) => void; reject: (e: Error) => void; onProgress?: (f: number) => void; trace?: PoolTraceEntry }
interface Slot { w: WorkerLike; job: PoolJob | null; n: number }

export interface Pool {
  readonly size: number;
  /** `first`: ahead of the runs already waiting (a rescore takes milliseconds); `signal` drops the job, stopping its worker if it has started */
  call(req: PoolRequest, onProgress?: (f: number) => void, first?: boolean, signal?: AbortSignal): Promise<WorkerResponse>;
  stop(): void;
  /** set to an array to record every job's queue, dispatch and finish times (development only) */
  trace: PoolTraceEntry[] | null;
}

export function createPool(size: number, spawn: () => WorkerLike, nextId: () => number): Pool {
  let slots: Slot[] = [];
  const queue: PoolJob[] = [];
  let spawned = 0;
  const pool: Pool = { size, call, stop, trace: null };

  function next() {
    for (const slot of slots) {
      if (slot.job || !queue.length) continue;
      slot.job = queue.shift()!;
      if (slot.job.trace) { slot.job.trace.dispatched = performance.now(); slot.job.trace.worker = slot.n; }
      slot.w.postMessage({ ...slot.job.req, id: nextId(), ...(slot.job.trace ? { perf: true } : {}) });
    }
  }
  function finish(j: PoolJob, outcome: PoolTraceEntry['outcome'], counters?: Record<string, number>) {
    if (!j.trace) return;
    j.trace.done = performance.now(); j.trace.outcome = outcome;
    if (counters) j.trace.counters = counters;
  }
  function add() {
    const slot: Slot = { w: spawn(), job: null, n: spawned++ };
    slot.w.onmessage = (ev) => {
      const m = ev.data, j = slot.job;
      if (m.type === 'progress') { j?.onProgress?.(m.fraction); return; }
      slot.job = null;
      if (j) {
        finish(j, m.type === 'error' ? 'error' : 'ok', (m as { counters?: Record<string, number> }).counters);
        if (m.type === 'error') j.reject(new Error(m.message)); else j.resolve(m);
      }
      next();
    };
    slot.w.onerror = (e) => { const j = slot.job; slot.job = null; if (j) { finish(j, 'error'); j.reject(new Error(e.message || 'Worker crashed')); } next(); };
    slots.push(slot);
  }
  function call(req: PoolRequest, onProgress?: (f: number) => void, first = false, signal?: AbortSignal): Promise<WorkerResponse> {
    while (slots.length < size) add();
    return new Promise((resolve, reject) => {
      const j: PoolJob = { req, resolve, reject, onProgress };
      if (pool.trace) { j.trace = { type: req.type, queued: performance.now() }; pool.trace.push(j.trace); }
      if (first) queue.unshift(j); else queue.push(j);
      signal?.addEventListener('abort', () => {
        const q = queue.indexOf(j);
        if (q >= 0) queue.splice(q, 1);
        const i = slots.findIndex((slot) => slot.job === j);
        if (q < 0 && i < 0) return; // done already
        if (i >= 0) { slots[i].w.terminate(); slots.splice(i, 1); add(); }
        finish(j, 'cancelled');
        j.reject(new Error('Cancelled'));
        next();
      }, { once: true });
      next();
    });
  }
  function stop() {
    for (const slot of slots) { slot.w.terminate(); if (slot.job) { finish(slot.job, 'cancelled'); slot.job.reject(new Error('Cancelled')); } }
    slots = [];
    for (const j of queue.splice(0)) { finish(j, 'cancelled'); j.reject(new Error('Cancelled')); }
  }
  return pool;
}

/** The optimizer's view of the part: its runs go to the pool. The removal sweep runs at `creepSubsteps`. */
export function poolOptContext(pool: Pool, mesh: MeshData, creepSubsteps: number): OptContext {
  const brimWidths = new Map<string, number>();
  return {
    parallel: pool.size,
    autoBrimWidth(s) {
      const p = s.process, k = `${p.brimType}|${p.brimWidth}|${p.maxSpeed}|${p.firstLayerHeight}|${p.lineWidth}|${s.filamentType}|${JSON.stringify(p.byPart)}`;
      if (!brimWidths.has(k)) brimWidths.set(k, Math.max(0, ...partBrims(mesh, s).map((b) => b.width)));
      return brimWidths.get(k)!;
    },
    evaluate: reusingEvaluate(
      (settings) => pool.call({ type: 'evaluate', mesh, settings }).then((m) => {
        if (m.type !== 'evaluate') throw new Error(`unexpected reply ${m.type}`);
        return m;
      }),
      (settings, from) => pool.call({ type: 'rescore', mesh, settings, from }, undefined, true).then((m) => {
        if (m.type !== 'evaluate') throw new Error(`unexpected reply ${m.type}`);
        return m.metrics;
      }),
    ),
    sweep: (settings, temps, onProgress, signal) => pool.call({ type: 'sweep', mesh, settings: { ...settings, calib: { ...settings.calib, creepSubsteps } }, temps }, onProgress, false, signal).then((m) => (m.type === 'sweep' ? m.points : undefined)),
  };
}
