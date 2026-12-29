import { expect, it } from 'vitest';
import { block } from '../src/io/samples';
import { defaultParams, getParam, optimize } from '../src/sim/optimize';
import { createPool, poolOptContext, type WorkerLike } from '../src/sim/pool';
import type { Metrics, QuickBed, WorkerRequest, WorkerResponse } from '../src/sim/types';
import { pla } from './sim/helpers';

function workers(size: number, reply: (m: WorkerRequest) => WorkerResponse | undefined) {
  let id = 0;
  const started: WorkerRequest[] = [];
  const pool = createPool(size, () => {
    let stopped = false;
    const worker: WorkerLike = {
      onmessage: null, onerror: null,
      terminate() { stopped = true; },
      postMessage(message) {
        const m = message as WorkerRequest;
        started.push(m);
        queueMicrotask(() => {
          if (stopped) return;
          const data = reply(m);
          if (data?.type === 'sweep') worker.onmessage!({ data: { type: 'progress', id: m.id, stage: 'sweep', fraction: 1 } });
          if (data) worker.onmessage!({ data });
        });
      },
    };
    return worker;
  }, () => ++id);
  return { pool, started };
}

it('refills spare slots out of order and yields them to search and sweep jobs', async () => {
  const mesh = block(), settings = pla();
  const req = { type: 'evaluate', mesh, settings } as const;
  const { pool, started } = workers(2, m => m.id === 2 ? { id: m.id, type: 'evaluate', metrics: {} as Metrics } : undefined);
  const abort = new AbortController();
  const jobs = [pool.call(req), pool.call(req), pool.speculate(req, abort.signal), pool.speculate(req, abort.signal)];
  expect(started).toHaveLength(2);
  await jobs[1];
  expect(started).toHaveLength(3);
  jobs.push(pool.call({ ...req, type: 'sweep', temps: [] }));
  expect(started.at(-1)?.type).toBe('sweep');
  abort.abort();
  pool.stop();
  expect((await Promise.allSettled(jobs)).map(r => r.status)).toEqual(['rejected', 'fulfilled', 'rejected', 'rejected', 'rejected']);
});

it('keeps workers through a cached round and the search batch immediately after it', async () => {
  const mesh = block(), settings = pla();
  const req = { type: 'evaluate', mesh, settings } as const;
  const { pool, started } = workers(2, m => ({ type: 'evaluate', id: m.id, metrics: {} as Metrics }));
  pool.trace = [];
  const abort = new AbortController();
  // As in reusingEvaluate, awaiting a cached bed queues each rescore in a microtask.
  const cached = Promise.resolve({} as QuickBed);
  const round = [1, 2].map(async () => pool.call({ ...req, type: 'rescore', from: await cached }, undefined, true));
  const checks = [pool.speculate(req, abort.signal), pool.speculate(req, abort.signal)];
  await Promise.all(round);
  expect(started.map(m => m.type)).toEqual(['rescore', 'rescore']);
  await Promise.all([pool.call(req), pool.call(req)]);
  await Promise.all(checks);
  expect(pool.trace.map(job => job.outcome)).toEqual(Array(6).fill('ok'));
  pool.stop();
});

function search(size: number, optimum: number, mode: 'normal' | 'fail' | 'cancel' | 'reference') {
  const s = pla();
  Object.assign(s.process, { brimType: 'none', wallLoops: 4, bottomLayers: 3, topLayers: 3, infill: 0.1 });
  s.process.byPart = [{ wallLoops: 4, bottomLayers: 3 }, { wallLoops: 2, bottomLayers: 2 }];
  const checks: number[] = [], progress: number[] = [];
  let ranking = false;
  const { pool } = workers(size, m => {
    if (m.type === 'sweep') return { type: 'sweep', id: m.id };
    if (m.type !== 'evaluate') throw new Error('Unexpected job');
    const t = m.settings, width = getParam(t, 'brimWidth');
    if (mode === 'cancel' && width === 12) return; // leave a search move outstanding
    if (t.process.wallLoops !== 4) {
      checks.push(width);
      expect(t.process.byPart!.map(p => p.wallLoops)).toEqual([t.process.wallLoops, t.process.wallLoops]);
      expect(t.process.byPart!.map(p => p.bottomLayers)).toEqual([3, 2]);
      if (size === 1) expect(ranking).toBe(true);
      if (mode === 'cancel') { pool.stop(); return; }
      if (mode === 'fail' && checks.length === 1) return { type: 'error', id: m.id, message: 'failed guess' };
    }
    const score = (width - optimum) ** 2 + t.process.wallLoops;
    return { type: 'evaluate', id: m.id, metrics: { score, chamberTemp: 25 } as Metrics };
  });
  const ctx = poolOptContext(pool, block(), 4);
  ctx.autoBrimWidth = t => getParam(t, 'brimWidth');
  if (mode === 'reference') delete ctx.prepareChecks;
  const result = optimize(ctx, s, defaultParams(s).filter(p => p.key === 'brimWidth'), 90, (fraction, text) => {
    progress.push(fraction);
    if (text.startsWith('Ranking')) ranking = true;
  }).finally(pool.stop);
  return { result, checks, progress };
}

it('discards mixed-plate checks after a late brim-only improvement', async () => {
  const { result, checks, progress } = search(8, 10, 'normal');
  expect(await result).toEqual(await search(8, 10, 'reference').result);
  expect(checks).toEqual([8, 8, 10, 10]);
  expect(progress).toEqual([...progress].sort((a, b) => a - b));
  expect(progress.at(-1)).toBe(1);
});

it('retries only the failed check and does no speculative work on one worker', async () => {
  const failed = search(8, 8, 'fail'), single = search(1, 8, 'normal');
  expect(await failed.result).toEqual(await single.result);
  expect(failed.checks).toEqual([8, 8, 8]);
  expect(single.checks).toEqual([8, 8]);
});

it('does not restart workers on cancellation during checks', async () => {
  const { result, checks } = search(8, 8, 'cancel');
  await expect(result).rejects.toThrow('Cancelled');
  expect(checks).toHaveLength(1);
});
