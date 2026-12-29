import { partBrims } from './autobrim';
import { reusingEvaluate, type OptContext } from './optimize';
import type { MeshData, SimSettings, WorkerRequest, WorkerResponse } from './types';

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

class PoolStopped extends Error {}
interface PoolJob { req: PoolRequest; resolve: (m: WorkerResponse) => void; reject: (e: Error) => void; onProgress?: (f: number) => void; trace?: PoolTraceEntry; idle?: AbortSignal }
interface Slot { w: WorkerLike; job: PoolJob | null; n: number; started: number }

export interface Pool {
  readonly size: number;
  /** `first` puts a rescore ahead of waiting jobs. Aborting drops even a running job. */
  call(req: PoolRequest, onProgress?: (f: number) => void, first?: boolean, signal?: AbortSignal): Promise<WorkerResponse>;
  /** Use spare slots only. Aborting drops queued checks and lets running ones yield to demand. */
  speculate(req: PoolRequest, signal: AbortSignal): Promise<WorkerResponse>;
  stop(): void;
  /** set to an array to record every job's queue, dispatch and finish times (development only) */
  trace: PoolTraceEntry[] | null;
}

export function createPool(size: number, spawn: () => WorkerLike, nextId: () => number): Pool {
  let slots: Slot[] = [];
  const queue: PoolJob[] = [];
  const idle: PoolJob[] = [];
  let spawned = 0;
  let dispatched = 0;
  const pool: Pool = { size, call, stop, trace: null, speculate: (req, signal) => call(req, undefined, false, signal, true) };

  let checksScheduled = false;
  function next(deferChecks = false) {
    // After a bed solve or rescore, give the optimizer until the next task
    // to queue dependent scores or the next batch. Only checks wait.
    if (deferChecks && idle.length && !checksScheduled) {
      checksScheduled = true;
      setTimeout(() => { checksScheduled = false; next(); }, 0);
    }
    for (const slot of slots) {
      if (slot.job) continue;
      if (!queue.length && (checksScheduled || slots.some(s => s.job?.req.type === 'rescore'))) break;
      slot.job = queue.shift() ?? idle.shift() ?? null;
      if (!slot.job) break;
      slot.started = ++dispatched;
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
    const slot: Slot = { w: spawn(), job: null, n: spawned++, started: 0 };
    slot.w.onmessage = (ev) => {
      const m = ev.data, j = slot.job;
      if (m.type === 'progress') { j?.onProgress?.(m.fraction); return; }
      slot.job = null;
      if (j) {
        finish(j, m.type === 'error' ? 'error' : 'ok', (m as { counters?: Record<string, number> }).counters);
        if (m.type === 'error') j.reject(new Error(m.message)); else j.resolve(m);
      }
      next(j?.req.type === 'rescore' || (m.type === 'evaluate' && !!m.quickBed));
    };
    slot.w.onerror = (e) => { const j = slot.job; slot.job = null; if (j) { finish(j, 'error'); j.reject(new Error(e.message || 'Worker crashed')); } next(); };
    slots.push(slot);
  }
  function trace(j: PoolJob) {
    if (pool.trace) { j.trace = { type: j.req.type, queued: performance.now() }; pool.trace.push(j.trace); }
  }
  function call(req: PoolRequest, onProgress?: (f: number) => void, first = false, signal?: AbortSignal, speculative = false): Promise<WorkerResponse> {
    while (slots.length < size) add();
    return new Promise((resolve, reject) => {
      const j: PoolJob = { req, resolve, reject, onProgress, idle: speculative ? signal : undefined };
      trace(j);
      const waiting = j.idle ? idle : queue;
      if (first) waiting.unshift(j); else waiting.push(j);
      signal?.addEventListener('abort', () => {
        const q = waiting.indexOf(j);
        if (q >= 0) waiting.splice(q, 1);
        // An obsolete check can finish on a spare worker. It remains
        // interruptible if a search job needs the slot.
        if (j.idle && q < 0) return;
        const i = slots.findIndex((slot) => slot.job === j);
        if (q < 0 && i < 0) return; // done already
        if (i >= 0) { slots[i].w.terminate(); slots.splice(i, 1); add(); }
        finish(j, 'cancelled');
        j.reject(new Error('Cancelled'));
        next();
      }, { once: true });
      // Rescores from already cached beds are queued by earlier microtasks.
      if (speculative) queueMicrotask(() => next());
      else next();
      // A new batch can need more workers than the previous one. Never
      // make a move, rescore or sweep wait behind a speculative solve.
      if (queue.length) {
        let i = slots.findIndex(slot => slot.job?.idle?.aborted);
        // Otherwise interrupt the most recent start, losing the least work.
        if (i < 0) slots.forEach((slot, n) => {
          if (slot.job?.idle && (i < 0 || slot.started > slots[i].started)) i = n;
        });
        if (i < 0) return;
        const guess = slots[i].job!;
        slots[i].w.terminate(); slots.splice(i, 1); add();
        finish(guess, 'cancelled');
        if (guess.idle?.aborted) guess.reject(new Error('Cancelled'));
        else { trace(guess); idle.push(guess); }
        next();
      }
    });
  }
  function stop() {
    for (const slot of slots) { slot.w.terminate(); if (slot.job) { finish(slot.job, 'cancelled'); slot.job.reject(new PoolStopped('Cancelled')); } }
    slots = [];
    for (const j of [...queue.splice(0), ...idle.splice(0)]) { finish(j, 'cancelled'); j.reject(new PoolStopped('Cancelled')); }
  }
  return pool;
}

/** The optimizer's view of the part: its runs go to the pool. The removal sweep runs at `creepSubsteps`. */
export function poolOptContext(pool: Pool, mesh: MeshData, creepSubsteps: number): OptContext {
  const brimWidths = new Map<string, number>();
  const quick = async (settings: SimSettings, signal?: AbortSignal) => {
    const req = { type: 'evaluate', mesh, settings } as const;
    const m = await (signal ? pool.speculate(req, signal) : pool.call(req));
    if (m.type !== 'evaluate') throw new Error(`unexpected reply ${m.type}`);
    return m;
  };
  // A mechanics key alone cannot identify a score. Only the exact objects
  // passed back for final ranking can claim these speculative results.
  const guesses = new WeakMap<SimSettings, ReturnType<typeof quick>>();
  return {
    prepareChecks(list, signal) {
      for (const settings of list) {
        const guess = quick(settings, signal);
        guesses.set(settings, guess);
        guess.catch(() => {}); // may never be claimed
      }
    },
    parallel: pool.size,
    autoBrimWidth(s) {
      const p = s.process, k = `${p.brimType}|${p.brimWidth}|${p.maxSpeed}|${p.firstLayerHeight}|${p.lineWidth}|${s.filamentType}|${JSON.stringify(p.byPart)}`;
      if (!brimWidths.has(k)) brimWidths.set(k, Math.max(0, ...partBrims(mesh, s).map((b) => b.width)));
      return brimWidths.get(k)!;
    },
    evaluate: reusingEvaluate(
      async settings => {
        const guess = guesses.get(settings);
        if (guess) {
          try { return await guess; } catch (e) {
            if (e instanceof PoolStopped) throw e;
          }
        }
        return quick(settings);
      },
      (settings, from) => pool.call({ type: 'rescore', mesh, settings, from }, undefined, true).then((m) => {
        if (m.type !== 'evaluate') throw new Error(`unexpected reply ${m.type}`);
        return m.metrics;
      }),
    ),
    sweep: (settings, temps, onProgress, signal) => pool.call({ type: 'sweep', mesh, settings: { ...settings, calib: { ...settings.calib, creepSubsteps } }, temps }, onProgress, false, signal).then((m) => (m.type === 'sweep' ? m.points : undefined)),
  };
}
