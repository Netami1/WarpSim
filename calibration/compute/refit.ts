// Refits WarpSim's settings to every scanned piece at once with CMA-ES (derivative-free; a population of passes per
// generation, run in parallel), holding some pieces out to check the fit isn't just bending to the few it sees.
// Run from the repo root:
//   npx vite-node calibration/compute/refit.ts
// Options (environment):
//   RES=fast|normal|fine (default fast), or several, RES=normal,fine: every pass scored at each and fitted to all
//            at once, so the settings can't lean on one grid's own error   THREADS   EVALS=240 (passes, the budget)
//   PARAMS='creepScale,shrinkScale'  the settings to fit (default: those the sensitivity study at this resolution
//            found pinned down, spread under SPREAD=0.7, from results/sensitivity-<res>.json)
//   HOLDOUT='ASA3,PLA1:plate'  pieces left out of the fit (a run's id: all its pieces; id:piece: one); '' for none
//   NOISE=0.06 PRIOR=2  as in the study: the fit minimises Σ (model - scan)² / NOISE² over the fitted pieces plus
//            Σ (steps / PRIOR)², a pull back to WarpSim's defaults that keeps settings the scans barely see from
//            wandering
//   SIGMA=1 (first search width, steps)  SEED=1  DRAWER=<project.3mf>  CHECK=normal (score the best at this res too)
//   STUDY=results/sensitivity-normal-fromfit.json  the study to choose settings from (default: as above)
//   FROM=results/refit-fast.json  start the search at that refit's best (the pull still goes to the defaults)
//   TAG=name  names the outputs (default: the resolution)
// Every pass is cached (pool.ts), and the search is seeded, so a refit stopped part-way and started again replays
// what it had done from the cache and carries on.
// Writes results/refit-<res>.json and .md, and prints the .md.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { type Row, type RunOptions } from '../fit-core';
import { eigSym, rng, zeros } from './linalg';
import { allParams, pick, stepText, toOverrides, valueOf, type Param } from './params';
import { Pool, RESULTS, type PassResult } from './pool';

const RESES = ((process.env.RES as string) || 'fast').split(',') as any[], RES = RESES[0];
const EVALS = Number(process.env.EVALS || 240), NOISE = Number(process.env.NOISE || 0.06), PRIOR = Number(process.env.PRIOR || 2);
const opts: RunOptions = { drawer: process.env.DRAWER };
const ALL = allParams(opts.drawer ? ['ASA', 'PLA', 'PETG', 'ABS'] : ['ASA', 'PLA', 'PETG']);
function chooseParams(): Param[] {
  if (process.env.PARAMS) return pick(ALL, process.env.PARAMS);
  const f = process.env.STUDY || join(RESULTS, `sensitivity-${RES}${opts.drawer ? '-drawer' : ''}.json`);
  if (!existsSync(f)) throw new Error(`no ${f}: run sensitivity.ts at RES=${RES} first, or give PARAMS`);
  const st = JSON.parse(readFileSync(f, 'utf8')), cut = Number(process.env.SPREAD || 0.7);
  const names = (st.params as Param[]).filter((_, j) => st.sd[j] / st.prior < cut).map((p) => p.name);
  return pick(ALL, names.join(','));
}
const PS = chooseParams(), N = PS.length;
const HOLD = (process.env.HOLDOUT ?? 'ASA3,PLA1:plate').split(',').map((s) => s.trim()).filter(Boolean);
// with several resolutions a piece's kind carries its resolution, "plate (fine)"
const held = (r: Row) => HOLD.some((h) => { const [id, kind] = h.split(':'); return r.id === id && (!kind || r.kind === kind || r.kind.startsWith(`${kind} (`)); });
const rmsOf = (rows: Row[]) => (rows.length ? Math.sqrt(rows.reduce((a, r) => a + (r.model - r.scan) ** 2, 0) / rows.length) : NaN);
const lo = PS.map((p) => p.lo), hi = PS.map((p) => p.hi);
const clamp = (x: number[]) => x.map((v, j) => Math.min(hi[j], Math.max(lo[j], v)));
const objective = (x: number[], r: PassResult) =>
  r.rows.filter((w) => !held(w)).reduce((a, w) => a + ((w.model - w.scan) / NOISE) ** 2, 0) + x.reduce((a, v) => a + (v / PRIOR) ** 2, 0);

(async () => {
  const pool = new Pool();
  const t0 = Date.now();
  console.error(`[refit] ${N} settings (${PS.map((p) => p.name).join(', ')}), res ${RESES.join('+')}, budget ${EVALS} passes, ${pool.threads} threads, holdout ${HOLD.join(', ') || 'none'}`);
  const passes = async (ovs: ReturnType<typeof toOverrides>[]): Promise<PassResult[]> => {
    const per = await Promise.all(RESES.map((res) => pool.passes(ovs, res, opts)));
    if (RESES.length === 1) return per[0];
    return ovs.map((ov, k) => {
      const rows = per.flatMap((p, i) => p[k].rows.map((r) => ({ ...r, kind: `${r.kind} (${RESES[i]})` })));
      return { ov, rows, rms: rmsOf(rows), secs: per.reduce((a, p) => a + p[k].secs, 0) };
    });
  };
  const score = async (xs: number[][]) => (await passes(xs.map((x) => toOverrides(PS, x)))).map((r, k) => ({ x: xs[k], r, f: objective(xs[k], r) }));
  const [start] = await score([new Array(N).fill(0)]);
  let best = start, evals = 1;
  const history: { gen: number; evals: number; best: number; sigma: number; rmsFit: number; rmsHeld: number }[] = [];

  // CMA-ES (Hansen's (μ/μ_w, λ) form, rank-one and rank-μ updates); bounds by clamping, plus a penalty on the
  // distance clamped so the search is steered back inside
  const R = rng(Number(process.env.SEED || 1));
  const lambda = Number(process.env.LAMBDA) || 4 + Math.floor(3 * Math.log(N)), mu = Math.floor(lambda / 2);
  const wRaw = Array.from({ length: mu }, (_, i) => Math.log(mu + 0.5) - Math.log(i + 1)), wSum = wRaw.reduce((a, b) => a + b, 0);
  const w = wRaw.map((v) => v / wSum), mueff = 1 / w.reduce((a, v) => a + v * v, 0);
  const cc = (4 + mueff / N) / (N + 4 + (2 * mueff) / N), cs = (mueff + 2) / (N + mueff + 5);
  const c1 = 2 / ((N + 1.3) ** 2 + mueff), cmu = Math.min(1 - c1, (2 * (mueff - 2 + 1 / mueff)) / ((N + 2) ** 2 + mueff));
  const damps = 1 + 2 * Math.max(0, Math.sqrt((mueff - 1) / (N + 1)) - 1) + cs, chiN = Math.sqrt(N) * (1 - 1 / (4 * N) + 1 / (21 * N * N));
  const from = process.env.FROM ? (JSON.parse(readFileSync(process.env.FROM, 'utf8')).best as Record<string, number>) : {};
  let mean = PS.map((p) => from[p.name] ?? 0), sigma = Number(process.env.SIGMA || 1);
  let pc = new Array(N).fill(0), ps = new Array(N).fill(0), C = zeros(N).map((r, i) => (r[i] = 1, r)), B = C.map((r) => r.slice()), D = new Array(N).fill(1);
  let gen = 0;
  while (evals + lambda <= EVALS) {
    gen++;
    const z = Array.from({ length: lambda }, () => PS.map(() => R.normal()));
    const y = z.map((zk) => B.map((row) => row.reduce((a, b, j) => a + b * D[j] * zk[j], 0)));
    const xs = y.map((yk) => mean.map((m, j) => m + sigma * yk[j]));
    const scored = await score(xs.map(clamp));
    evals += lambda;
    const fs = scored.map((s, k) => s.f + 1e3 * xs[k].reduce((a, v, j) => a + (v - s.x[j]) ** 2, 0));
    const order = fs.map((_, k) => k).sort((a, b) => fs[a] - fs[b]);
    for (const s of scored) if (s.f < best.f) best = s;
    const old = mean;
    mean = PS.map((_, j) => order.slice(0, mu).reduce((a, k, i) => a + w[i] * xs[k][j], 0));
    const step = mean.map((m, j) => (m - old[j]) / sigma);
    // C^-1/2 · step, through the eigen-decomposition
    const bt = B[0].map((_, k) => B.reduce((a, row, j) => a + row[k] * step[j], 0) / D[k]);
    const invSqrt = B.map((row) => row.reduce((a, b, k) => a + b * bt[k], 0));
    ps = ps.map((v, j) => (1 - cs) * v + Math.sqrt(cs * (2 - cs) * mueff) * invSqrt[j]);
    const psN = Math.sqrt(ps.reduce((a, v) => a + v * v, 0));
    const hsig = psN / Math.sqrt(1 - (1 - cs) ** (2 * gen)) / chiN < 1.4 + 2 / (N + 1) ? 1 : 0;
    pc = pc.map((v, j) => (1 - cc) * v + hsig * Math.sqrt(cc * (2 - cc) * mueff) * step[j]);
    const art = order.slice(0, mu).map((k) => xs[k].map((v, j) => (v - old[j]) / sigma));
    C = C.map((row, i) => row.map((v, j) =>
      (1 - c1 - cmu) * v + c1 * (pc[i] * pc[j] + (1 - hsig) * cc * (2 - cc) * v) + cmu * art.reduce((a, ak, l) => a + w[l] * ak[i] * ak[j], 0)));
    sigma *= Math.exp((cs / damps) * (psN / chiN - 1));
    const e = eigSym(C);
    B = e.V; D = e.values.map((v) => Math.sqrt(Math.max(v, 1e-20)));
    const rows = best.r.rows;
    history.push({ gen, evals, best: best.f, sigma, rmsFit: rmsOf(rows.filter((r) => !held(r))), rmsHeld: rmsOf(rows.filter(held)) });
    console.error(`[refit] gen ${gen}, ${evals} passes: best objective ${best.f.toFixed(2)}, fitted rms ${history.at(-1)!.rmsFit.toFixed(3)}, held-out rms ${history.at(-1)!.rmsHeld.toFixed(3)}, sigma ${sigma.toFixed(2)}`);
    if (sigma * Math.max(...D) < 0.02) break; // converged to within 1/50 of a step
  }
  let check: { res: string; before: PassResult; after: PassResult } | null = null;
  if (process.env.CHECK) {
    const [b, a] = await pool.passes([toOverrides(PS, new Array(N).fill(0)), toOverrides(PS, best.x)], process.env.CHECK as any, opts);
    check = { res: process.env.CHECK, before: b, after: a };
  }
  pool.close();

  const f = (v: number, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d);
  const L: string[] = [`# Refit, res ${RESES.join(' + ')}`, '', `Code ${pool.code}; ${N} settings; ${evals} passes in ${gen} generations (λ ${lambda}), ${((Date.now() - t0) / 60000).toFixed(1)} min on ${pool.threads} threads; noise ${NOISE} mm, prior ${PRIOR} steps; held out: ${HOLD.join(', ') || 'none'}.`, ''];
  const sum = (r: PassResult) => `fitted ${rmsOf(r.rows.filter((w) => !held(w))).toFixed(3)}, held out ${rmsOf(r.rows.filter(held)).toFixed(3)}, all ${rmsOf(r.rows).toFixed(3)} mm`;
  L.push(`rms before: ${sum(start.r)}`, `rms after: ${sum(best.r)}`, '');
  if (check) L.push(`Checked at ${check.res}: before ${sum(check.before)}; after ${sum(check.after)}.`, '');
  L.push('| Setting | Step | Default | Fitted | Steps |', '|---|---|---|---|---|');
  PS.forEach((p, j) => L.push(`| ${p.name} | ${stepText(p)} | ${+p.base.toPrecision(4)} | ${+valueOf(p, best.x[j]).toPrecision(4)} | ${f(best.x[j])} |`));
  L.push('', '| Piece | Scan | Before | After | Held out |', '|---|---|---|---|---|');
  best.r.rows.forEach((r, i) => L.push(`| ${r.id} ${r.kind} | ${f(r.scan)} | ${f(start.r.rows[i].model - r.scan)} | ${f(r.model - r.scan)} | ${held(r) ? 'yes' : ''} |`));
  L.push('', 'Before and After are model minus scan, mm.');
  const md = L.join('\n'), tag = process.env.TAG || `${RESES.join('+')}${opts.drawer ? '-drawer' : ''}`;
  writeFileSync(join(RESULTS, `refit-${tag}.md`), md + '\n');
  writeFileSync(join(RESULTS, `refit-${tag}.json`), JSON.stringify({
    res: RESES.join('+'), code: pool.code, holdout: HOLD, noise: NOISE, prior: PRIOR, evals, params: PS.map((p) => p.name),
    best: Object.fromEntries(PS.map((p, j) => [p.name, best.x[j]])), values: Object.fromEntries(PS.map((p, j) => [p.name, valueOf(p, best.x[j])])),
    overrides: toOverrides(PS, best.x), history, check: check && { res: check.res, before: rmsOf(check.before.rows), after: rmsOf(check.after.rows) },
  }, null, 1));
  console.log(md);
})().catch((e) => { console.error(e); process.exit(1); });
