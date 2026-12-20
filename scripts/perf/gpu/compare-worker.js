import { createPool, poolOptContext } from '../../../src/sim/pool';
import { optimize } from '../../../src/sim/optimize';

const log = (msg) => fetch('log', { method: 'POST', body: msg });
const fail = (e) => log('ERROR ' + (e.message || e) + ' ' + (e.stack || ''));
onunhandledrejection = (e) => fail(e.reason);
onerror = (msg) => fail(msg);

function maxDelta(a, b) {
  let max = 0;
  for (let i = 0; i < a.length; i++) max = Math.max(max, Math.abs(a[i] - b[i]));
  return max;
}
async function run(c, compute, search) {
  const { positions, indices, parts, settings, params } = c;
  const mesh = {
    positions: Float32Array.from(positions),
    indices: Uint32Array.from(indices),
    parts: parts && Uint32Array.from(parts),
  };
  const start = performance.now();
  let id = 0;
  const pool = createPool(
    search ? 8 : 1,
    () => new Worker('worker.js', { type: 'module' }),
    () => ++id,
  );
  pool.trace = [];
  const timer = setInterval(
    () =>
      log(
        c.id +
          ' ' +
          compute +
          ' ' +
          Math.round((performance.now() - start) / 1000) +
          's ' +
          pool.trace.filter((j) => j.outcome === 'ok').length +
          ' complete',
      ),
    60000,
  );
  try {
    const s = { ...settings, compute };
    const result = search
      ? await optimize(
          poolOptContext(pool, mesh, s.calib.creepSubsteps),
          { ...s, resolution: 'fast', calib: { ...s.calib, creepSubsteps: 4 } },
          params,
          90,
        )
      : (await pool.call({ type: 'simulate', mesh, settings: s })).result;
    const sum = (k) => pool.trace.reduce((v, j) => v + (j.counters?.[k] || 0), 0);
    const stats = {
      compute,
      seconds: (performance.now() - start) / 1000,
      gpu: sum('gpu.solves'),
      cpu: sum('cpu.runs'),
      fallback: sum('gpu.fallback'),
    };
    if (search)
      Object.assign(stats, {
        values: result.values,
        impact: result.impact,
        removal: result.removal.kind,
        evaluations: result.evaluations,
      });
    const m = search ? result.best : result.metrics;
    Object.assign(stats, {
      score: m.score,
      peel: m.peelRisk,
      topple: m.toppleRisk,
      detached: m.detachedFraction,
      flat: m.flatnessAfter,
      off: m.offBed,
      runaway: m.runaway,
    });
    await log(c.id + ' ' + JSON.stringify(stats));
    return result;
  } finally {
    clearInterval(timer);
    pool.stop();
  }
}
const { cases, autoOnly, optimize: search } = await (await fetch('case')).json();
await log(navigator.userAgent + ' isolated=' + crossOriginIsolated);
for (const c of cases) {
  await log(c.note);
  if (autoOnly) { await run(c, 'auto', search); continue; }
  const a = await run(c, 'cpu', search),
    b = await run(c, 'auto', search);
  if (!search)
    await log(
      c.id +
        ' ' +
        JSON.stringify({
          voxels: b.voxels.length,
          bed: maxDelta(a.dispOnBed, b.dispOnBed),
          after: maxDelta(a.dispAfter, b.dispAfter),
          contacts: b.bedState.filter((v, i) => v !== a.bedState[i]).length,
        }),
    );
}
await log('done');
