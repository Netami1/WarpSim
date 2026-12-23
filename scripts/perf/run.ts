// Times Simulate and Optimize the way the page runs them: the same worker code (on worker threads),
// the same pool and queue (src/sim/pool.ts), the same optimizer. See README.md.
//
//   WARPSIM_LEGSHELL=<path to 3mf> npx vite-node scripts/perf/run.ts -- --case leg-nobrim --mode optimize [--repeat 3] [--workers 8] [--out file.json]
//
// Modes: optimize, simulate, quick (one optimizer run on one worker), full (one Simulate main run).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Worker } from 'node:worker_threads';
import { build } from 'esbuild';
import { earlySweep, optimize, removalAdvice, removalTemps, reusingEvaluate } from '../../src/sim/optimize';
import { createPool, poolOptContext, type PoolTraceEntry, type WorkerLike } from '../../src/sim/pool';
import type { SimSettings, WorkerResponse } from '../../src/sim/types';
import { caseById } from './cases';

const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const caseId = arg('case', 'leg-nobrim')!, mode = arg('mode', 'optimize')!, repeat = +arg('repeat', '1')!;
const workers = +arg('workers', String(Math.max(1, Math.min(8, Math.floor(os.availableParallelism() / 2)))))!;
const out = arg('out');
// --variant base|new, or alternate (base, new, base, ...): the switch back to the code before the change
const variant = arg('variant', 'new')!;
const variantOf = (rep: number) => (variant === 'alternate' ? (rep % 2 ? 'new' : 'base') : variant);

// the page's own constants (src/main.ts)
const OPT_CREEP_SUBSTEPS = 4, OPT_MAX_EVALS = 90;
const optSettings = (s: SimSettings): SimSettings => ({ ...s, resolution: 'fast', calib: { ...s.calib, creepSubsteps: Math.min(s.calib.creepSubsteps || 1, OPT_CREEP_SUBSTEPS) } });

const bundle = path.resolve('node_modules/.cache/warpsim-perf/worker.mjs');
await build({ entryPoints: ['scripts/perf/nodeWorker.ts'], bundle: true, platform: 'node', format: 'esm', outfile: bundle, logLevel: 'error', define: { 'import.meta.env.DEV': 'false' } });

let id = 0;
const spawn = (): WorkerLike => {
  const w = new Worker(bundle);
  const like: WorkerLike = { onmessage: null, onerror: null, postMessage: (m) => w.postMessage(m), terminate: () => { void w.terminate(); } };
  w.on('message', (data: WorkerResponse) => like.onmessage?.({ data }));
  w.on('error', (e) => like.onerror?.({ message: e.message }));
  return like;
};

const c = caseById(caseId);
console.log(`# ${c.id}: ${c.note}; ${workers} workers; node ${process.version}; ${os.cpus()[0].model}; ${(os.totalmem() / 2 ** 30).toFixed(0)} GB`);

function summarise(trace: PoolTraceEntry[], t0: number) {
  const byType: Record<string, { n: number; ms: number; queueMs: number; counters: Record<string, number> }> = {};
  for (const e of trace) {
    const b = (byType[e.type + (e.outcome && e.outcome !== 'ok' ? `:${e.outcome}` : '')] ??= { n: 0, ms: 0, queueMs: 0, counters: {} });
    b.n++;
    if (e.dispatched != null) b.queueMs += e.dispatched - e.queued;
    if (e.done != null && e.dispatched != null) b.ms += e.done - e.dispatched;
    for (const [k, v] of Object.entries(e.counters ?? {})) b.counters[k] = (b.counters[k] ?? 0) + v;
  }
  // worker occupancy over time: how much of the wall time ran with fewer workers busy than the pool has
  const ev: [number, number][] = [];
  for (const e of trace) if (e.dispatched != null && e.done != null) { ev.push([e.dispatched, 1], [e.done, -1]); }
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const busyHist = new Array(workers + 1).fill(0);
  let busy = 0, last = t0;
  for (const [t, d] of ev) { busyHist[Math.min(busy, workers)] += t - last; last = t; busy += d; }
  for (const k of Object.keys(byType)) {
    const b = byType[k];
    b.ms = Math.round(b.ms); b.queueMs = Math.round(b.queueMs);
    b.counters = Object.fromEntries(Object.entries(b.counters).map(([k2, v]) => [k2, Math.round(v)]));
  }
  return { byType, busySeconds: busyHist.map((v) => +(v / 1000).toFixed(1)) };
}

const results: unknown[] = [];
for (let rep = 0; rep < repeat; rep++) {
  const v = variantOf(rep);
  earlySweep.byMechanics = v === 'new';
  const pool = createPool(workers, spawn, () => ++id);
  pool.trace = [];
  const t0 = performance.now();
  const at = () => +((performance.now() - t0) / 1000).toFixed(2);
  const marks: Record<string, number> = {};
  const mark = (k: string) => { marks[k] ??= at(); };
  let row: Record<string, unknown> = {};
  if (mode === 'optimize') {
    const base = optSettings(c.settings);
    const ctx = poolOptContext(pool, c.mesh, c.settings.calib.creepSubsteps);
    let firstRun = true;
    ctx.evaluate = reusingEvaluate(
      (s) => { const p = pool.call({ type: 'evaluate', mesh: c.mesh, settings: s }).then((m) => m as Extract<WorkerResponse, { type: 'evaluate' }>); if (firstRun) { firstRun = false; void p.then(() => mark('baseline')); } return p; },
      (s, from) => pool.call({ type: 'rescore', mesh: c.mesh, settings: s, from }, undefined, true).then((m) => (m as Extract<WorkerResponse, { type: 'evaluate' }>).metrics),
    );
    const r = await optimize(ctx, base, c.params, OPT_MAX_EVALS, (_f, status) => {
      if (status.startsWith('Ranking')) mark('bestFound');
      if (status.startsWith('Last step')) { mark('bestFound'); mark('ranked'); }
    });
    mark('done');
    row = { values: r.values, baseValues: r.baseValues, evaluations: r.evaluations, impact: r.impact, best: pick(r.best), baseline: pick(r.baseline), removal: r.removal && { kind: r.removal.kind, from: r.removal.from, to: r.removal.to, best: r.removal.best, points: r.removal.points.map((p) => [p.bedC, +p.flatnessAfter.toFixed(4)]) }, history: r.history.map((h) => h.values) };
    if (out) row.fullResult = r;
  } else if (mode === 'simulate') {
    // the page: the main run on its own worker, the removal sweep beside it in the pool
    const main = createPool(1, spawn, () => ++id); main.trace = pool.trace;
    const temps = removalTemps(c.settings);
    const sweep = temps.length < 2 ? Promise.resolve(null) : pool.call({ type: 'sweep', mesh: c.mesh, settings: c.settings, temps }).then((m) => (m.type === 'sweep' && m.points?.length ? removalAdvice(m.points, c.settings) : null));
    const m = await main.call({ type: 'simulate', mesh: c.mesh, settings: c.settings });
    mark('metrics');
    const advice = await sweep;
    mark('advice');
    main.stop();
    const res = (m as Extract<WorkerResponse, { type: 'simulate' }>).result;
    row = { metrics: pick(res.metrics), advice: advice && { kind: advice.kind, from: advice.from, to: advice.to, points: advice.points.map((p) => [p.bedC, +p.flatnessAfter.toFixed(4)]) } };
  } else {
    const s = mode === 'quick' ? optSettings(c.settings) : c.settings;
    const m = await pool.call(mode === 'quick' ? { type: 'evaluate', mesh: c.mesh, settings: s } : { type: 'simulate', mesh: c.mesh, settings: s });
    mark('done');
    row = { metrics: pick(m.type === 'evaluate' ? m.metrics : (m as Extract<WorkerResponse, { type: 'simulate' }>).result.metrics) };
  }
  pool.stop();
  const sum = summarise(pool.trace, t0);
  const rss = Math.round(process.resourceUsage().maxRSS / 1024);
  console.log(`run ${rep + 1}/${repeat} ${mode} [${v}]: ${JSON.stringify(marks)} s, peak RSS ${rss} MB, busy-worker seconds [0..${workers}] ${JSON.stringify(sum.busySeconds)}`);
  for (const [k, b] of Object.entries(sum.byType)) console.log(`  ${k}: n=${b.n} worker ${b.ms} ms, queued ${b.queueMs} ms ${JSON.stringify(b.counters)}`);
  const jobs = pool.trace.map((e) => ({ type: e.type, worker: e.worker, outcome: e.outcome, q: +((e.queued - t0) / 1000).toFixed(2), s: e.dispatched != null ? +((e.dispatched - t0) / 1000).toFixed(2) : null, e: e.done != null ? +((e.done - t0) / 1000).toFixed(2) : null }));
  results.push({ case: c.id, mode, variant: v, workers, marks, rss, ...sum, ...row, jobs });
  console.log(`  outcome [${v}]`, JSON.stringify({ values: row.values, best: row.best, removal: row.removal, metrics: row.metrics, advice: row.advice }));
}
if (out) fs.writeFileSync(out, JSON.stringify(results, null, 1));
const last = results[results.length - 1] as Record<string, unknown>;
console.log('result', JSON.stringify({ values: last.values, best: last.best, baseline: last.baseline, metrics: last.metrics, removal: last.removal, advice: last.advice, evaluations: last.evaluations }));
process.exit(0);

function pick(m: { peelRisk: number; detachedFraction: number; runaway: boolean; offBed: boolean; toppleRisk: number; maxLiftOnBed: number; flatnessAfter: number; score: number }) {
  return { peel: m.peelRisk, detached: m.detachedFraction, runaway: m.runaway, offBed: m.offBed, topple: m.toppleRisk, lift: m.maxLiftOnBed, flat: m.flatnessAfter, score: m.score };
}
