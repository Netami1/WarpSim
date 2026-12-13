// Which of WarpSim's settings the scanned pieces actually pin down, which trade off against each other, which are
// left free, and which new test print would pin those down. Run from the repo root:
//   npx vite-node calibration/compute/sensitivity.ts
// Options (environment):
//   RES=fast|normal|fine (default fast)   THREADS=16 (default: one per core)
//   PARAMS='creepScale,ASA.*'  only these settings (default: all of params.ts)
//   NOISE=0.06   mm: how far a piece's scan and WarpSim may differ for reasons no setting fixes (scan noise, the
//                model's own error); the yardstick the slopes are measured against
//   PRIOR=2      steps: how far a setting may plausibly be from its default before any scan is seen
//   MORRIS=10    also a Morris screening with this many trajectories (default 0: off), for how non-linear each is
//   DESIGN=1     also score candidate test prints (CANDIDATES below): how much each would pin down
//   DRAWER=<project.3mf>  include the ABS drawer front's box model (and the ABS settings)
//   FROM=results/refit-fast.json  study round the refit's best point instead of WarpSim's defaults
// Writes results/sensitivity-<res>.json and .md, and prints the .md.
//
// Stage 1, the slopes: each setting one step up and one step down from the base point (each run only where the
// setting can matter: a material's settings only on that material's runs), the other settings at the base. The
// slope of each piece's prediction per step, J, gives the linear (Laplace) picture of what the scans say: with a
// Gaussian prior of PRIOR steps on each setting and NOISE on each piece, the posterior covariance is
// (JᵀJ / NOISE² + I / PRIOR²)⁻¹. A setting whose posterior spread is well under its prior's is pinned down by the
// scans; one near its prior's is free (the scans can't tell); a strong posterior correlation means two settings
// trade off (the scans fix only a combination of them).
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUNS, runIds, type Overrides, type Row, type RunOptions } from '../fit-core';
import { eigSym, invSym, mul, rng, transpose, type Mat } from './linalg';
import { allParams, pick, stepText, toOverrides, type Param } from './params';
import { Pool, RESULTS } from './pool';

const RES = (process.env.RES as any) || 'fast';
const NOISE = Number(process.env.NOISE || 0.06), PRIOR = Number(process.env.PRIOR || 2);
const MORRIS = Number(process.env.MORRIS || 0), DESIGN = !!process.env.DESIGN;
const opts: RunOptions = { drawer: process.env.DRAWER };
const PS: Param[] = pick(allParams(opts.drawer ? ['ASA', 'PLA', 'PETG', 'ABS'] : ['ASA', 'PLA', 'PETG']), process.env.PARAMS);
const K = PS.length;
let base: number[] = new Array(K).fill(0);
if (process.env.FROM) {
  const best = JSON.parse(readFileSync(process.env.FROM, 'utf8')).best as Record<string, number>;
  base = PS.map((p) => best[p.name] ?? 0);
}

// Candidate test prints: normal calibration plates (no tear-off pieces), printed differently from the scanned ones.
// `run` is the layout, `extra` how it is printed differently, `opts` another filament on that layout.
interface Candidate { label: string; run: string; extra?: Overrides; opts?: RunOptions }
const CANDIDATES: Candidate[] = [
  { label: 'PETG bar + plate, bed 80 °C', run: 'PETG2', extra: { set: { temps: { bed: 80 } } } },
  { label: 'PETG bar + plate, taken off hot (bed 60 °C)', run: 'PETG2', extra: { calib: { removeBedC: 60 } } },
  { label: 'PLA bar + plate, bed 65 °C', run: 'PLA1', extra: { set: { temps: { bed: 65 } } } },
  { label: 'PLA bar + plate, taken off hot (bed 50 °C)', run: 'PLA1', extra: { calib: { removeBedC: 50 } } },
  { label: 'Three thin bars (ASA run 5 layout) in PETG', run: 'ASA5', opts: { swap: { ASA5: 'PETG' } }, extra: { set: { temps: { bed: 70 } } } },
  { label: 'Three thin bars (ASA run 5 layout) in PLA', run: 'ASA5', opts: { swap: { ASA5: 'PLA' } }, extra: { set: { temps: { bed: 55 } } } },
  { label: 'Bar + flat plate (PLA layout) in ASA, heater on', run: 'PLA1', opts: { swap: { PLA1: 'ASA' } } },
  { label: 'ASA bar + block, bed 110 °C, heater off', run: 'ASA1', extra: { set: { temps: { bed: 110, chamberTarget: 0 } } } },
  // printed in a new way: bar heights (peel: grip against stiffness), the part fan, a long wait before removal
  { label: 'Bars 3 / 6 / 12 mm tall, PLA, engineering plate', run: 'HEIGHTS', extra: { set: { bed: { plate: 'engineering' } } } },
  { label: 'Bars 3 / 6 / 12 mm tall, PLA, textured PEI', run: 'HEIGHTS' },
  { label: 'Bars 3 / 6 / 12 mm tall, PETG, textured PEI', run: 'HEIGHTS', opts: { swap: { HEIGHTS: 'PETG' } } },
  { label: 'Bars 3 / 6 / 12 mm tall, ASA, heater off', run: 'HEIGHTS', opts: { swap: { HEIGHTS: 'ASA' } }, extra: { set: { temps: { chamberTarget: 0 } } } },
  { label: 'PLA bar + plate, part fan off', run: 'PLA1', extra: { set: { cooling: { fanMin: 0, fanMax: 0 } } } },
  { label: 'ASA bar + block, part fan 100%, heater off', run: 'ASA2', extra: { set: { cooling: { fanMin: 100, fanMax: 100 } } } },
  // (removeBedC 0: by time, or the default removal at a 37.5 °C bed overrides removeMin)
  { label: 'PLA bar + plate, left on the plate 4 h', run: 'PLA1', extra: { calib: { removeBedC: 0, removeMin: 240 } } },
  { label: 'PETG bar + plate, left on the plate 4 h', run: 'PETG2', extra: { calib: { removeBedC: 0, removeMin: 240 } } },
  { label: 'ASA bar + block, left on the plate 4 h, heater off', run: 'ASA2', extra: { calib: { removeBedC: 0, removeMin: 240 } } },
  // the plate-thickness series (2 mm all shell; 3, 4, 5 mm with a sparse core), taken off as usual, hot, or cold
  { label: 'Plates 2 / 3 / 4 / 5 mm, PETG', run: 'THICK' },
  { label: 'Plates 2 / 3 / 4 / 5 mm, PLA', run: 'THICK', opts: { swap: { THICK: 'PLA' } } },
  { label: 'Plates 2 / 3 / 4 / 5 mm, PETG, taken off at a 55 °C bed', run: 'THICK', extra: { calib: { removeBedC: 55 } } },
  { label: 'Plates 2 / 3 / 4 / 5 mm, PETG, left on the plate 4 h', run: 'THICK', extra: { calib: { removeBedC: 0, removeMin: 240 } } },
];

const matOf = (run: string, o: RunOptions) => o.swap?.[run] || RUNS.find((r) => r.id === run)!.mat;
const touches = (p: Param, run: string, o: RunOptions) => p.group === 'calib' || p.group === matOf(run, o);
const pieceKey = (r: Row) => `${r.id} ${r.kind}`;

/** Slopes (mm per step) of every piece of `runs` to every setting, central differences round `at`. */
async function slopes(pool: Pool, runs: string[], o: RunOptions, extra: Overrides = {}) {
  const at = toOverrides(PS, base, extra);
  const [b] = await pool.passes([at], RES, o, runs);
  const keys = b.rows.map(pieceKey), idx = new Map(keys.map((k, i) => [k, i]));
  const J: Mat = keys.map(() => new Array(K).fill(0)), curv: Mat = keys.map(() => new Array(K).fill(0));
  await Promise.all(PS.map(async (p, j) => {
    const rs = runs.filter((r) => touches(p, r, o));
    if (!rs.length) return;
    const pt = (d: number) => toOverrides(PS, base.map((v, k) => (k === j ? v + d : v)), extra);
    const [up, dn] = await pool.passes([pt(1), pt(-1)], RES, o, rs);
    up.rows.forEach((r, n) => {
      const i = idx.get(pieceKey(r))!, m0 = b.rows[i].model;
      J[i][j] = (r.model - dn.rows[n].model) / 2;
      curv[i][j] = r.model + dn.rows[n].model - 2 * m0;
    });
  }));
  return { base: b, keys, J, curv };
}

/** Posterior covariance of the settings (in steps) given slopes J of scanned pieces. */
const posterior = (J: Mat) => {
  const JtJ = mul(transpose(J), J).map((r, i) => r.map((v, j) => v / NOISE ** 2 + (i === j ? 1 / PRIOR ** 2 : 0)));
  return invSym(JtJ);
};

(async () => {
  const pool = new Pool();
  const t0 = Date.now();
  const runs = runIds(opts);
  console.error(`[study] ${K} settings, ${runs.length} runs, res ${RES}, ${pool.threads} threads, code ${pool.code}`);
  const s1 = await slopes(pool, runs, opts);
  const scans = s1.base.rows.map((r) => r.scan), resid = s1.base.rows.map((r) => r.model - r.scan);
  const C = posterior(s1.J);
  const sd = PS.map((_, j) => Math.sqrt(C[j][j]));
  const corr = PS.map((_, i) => PS.map((_, j) => C[i][j] / (sd[i] * sd[j])));
  // what the scans would move each setting to, linearly (the Gauss-Newton step from the base, with the prior)
  const Jt = transpose(s1.J), g = Jt.map((row) => row.reduce((a, v, i) => a + v * -resid[i], 0) / NOISE ** 2);
  const shift = C.map((row) => row.reduce((a, v, k) => a + v * g[k], 0));
  const predResid = resid.map((r, i) => r + s1.J[i].reduce((a, v, j) => a + v * shift[j], 0));
  const { values, V } = eigSym(mul(Jt, s1.J).map((r) => r.map((v) => v / NOISE ** 2)));
  const pinned = values.filter((v) => v > 1 / PRIOR ** 2).length;

  // Morris screening: random one-at-a-time walks over a 4-level grid of ±2 steps round the base
  let morris: { name: string; muStar: number; sigma: number }[] | null = null;
  if (MORRIS > 0) {
    const R = rng(1), levels = [-2, -2 / 3, 2 / 3, 2], D = 4 / 3 * 2; // a jump of two levels
    const walks: number[][][] = [], orders: number[][] = [];
    for (let t = 0; t < MORRIS; t++) {
      let x = PS.map(() => levels[Math.floor(R.u() * 2)]); // start low enough that +D stays on the grid
      const order = PS.map((_, j) => j).sort(() => R.u() - 0.5), path = [x.slice()];
      for (const j of order) { x = x.slice(); x[j] += D; path.push(x); }
      walks.push(path); orders.push(order);
    }
    const pts = walks.flat().map((x) => toOverrides(PS, x.map((v, j) => v + base[j])));
    const res = await pool.passes(pts, RES, opts);
    const ee: number[][] = PS.map(() => []);
    let n = 0;
    walks.forEach((path, t) => { for (let s = 0; s < K; s++) ee[orders[t][s]].push((res[n + s + 1].rms - res[n + s].rms) / D); n += path.length; });
    morris = PS.map((p, j) => {
      const m = ee[j].reduce((a, v) => a + Math.abs(v), 0) / ee[j].length, mu = ee[j].reduce((a, v) => a + v, 0) / ee[j].length;
      return { name: p.name, muStar: m, sigma: Math.sqrt(ee[j].reduce((a, v) => a + (v - mu) ** 2, 0) / Math.max(1, ee[j].length - 1)) };
    });
  }

  // candidate prints: their slopes, and the posterior spread of each setting if their pieces were scanned too
  let design: { label: string; pieces: string[]; sdAfter: number[]; gain: number }[] | null = null;
  if (DESIGN) {
    design = await Promise.all(CANDIDATES.map(async (c) => {
      const o = { ...opts, ...(c.opts ?? {}) };
      const s = await slopes(pool, [c.run], o, c.extra);
      const C2 = posterior([...s1.J, ...s.J]);
      const sdAfter = PS.map((_, j) => Math.sqrt(C2[j][j]));
      // information gain: half the log of how much the posterior volume shrinks (nats), from the eigenvalues
      const lv = (M: Mat) => eigSym(M).values.reduce((a, v) => a + Math.log(Math.max(v, 1e-300)), 0);
      return { label: c.label, pieces: s.keys, sdAfter, gain: 0.5 * (lv(C) - lv(C2)) };
    }));
    design.sort((a, b) => b.gain - a.gain);
  }
  pool.close();

  // ---- report ----
  const f = (v: number, d = 3) => (v >= 0 ? '+' : '') + v.toFixed(d);
  const L: string[] = [];
  L.push(`# Sensitivity study, res ${RES}`, '');
  L.push(`Code ${pool.code}; ${K} settings, ${s1.keys.length} scanned pieces; noise ${NOISE} mm, prior ${PRIOR} steps; ${((Date.now() - t0) / 60000).toFixed(1)} min on ${pool.threads} threads.`);
  L.push(`Base point: ${process.env.FROM ? `the refit's best (${process.env.FROM})` : "WarpSim's defaults"}. Base rms ${Math.sqrt(resid.reduce((a, r) => a + r * r, 0) / resid.length).toFixed(3)} mm;`
    + ` the linear fit to these slopes would reach ${Math.sqrt(predResid.reduce((a, r) => a + r * r, 0) / predResid.length).toFixed(3)} mm.`, '');
  L.push(`The scans pin down **${pinned}** independent combinations of settings out of ${K} (eigenvalues of JᵀJ/noise² above 1/prior²).`, '');
  L.push('## Each setting', '', 'Slope: the largest change one step makes to any piece (mm). Spread: the posterior spread as a fraction of the prior (under 0.5: pinned down; over 0.85: free). Trades off with: posterior correlation over 0.7.', '');
  L.push('| Setting | Step | Default | Slope (mm/step) | Most affected piece | Spread | Linear fit moves it | Trades off with |', '|---|---|---|---|---|---|---|---|');
  const order = PS.map((_, j) => j).sort((a, b) => sd[a] - sd[b]);
  for (const j of order) {
    const p = PS[j], col = s1.J.map((r) => r[j]), big = col.reduce((a, v, i) => (Math.abs(v) > Math.abs(col[a]) ? i : a), 0);
    const partners = PS.map((q, k) => ({ q, c: corr[j][k], k })).filter((x) => x.k !== j && Math.abs(x.c) > 0.7).sort((a, b) => Math.abs(b.c) - Math.abs(a.c)).slice(0, 3);
    L.push(`| ${p.name} | ${stepText(p)} | ${+p.base.toPrecision(4)} | ${Math.max(...col.map(Math.abs)).toFixed(3)} | ${s1.keys[big]} (${f(col[big])}) | ${(sd[j] / PRIOR).toFixed(2)} | ${f(shift[j], 2)} steps | ${partners.map((x) => `${x.q.name} (${x.c.toFixed(2)})`).join(', ')} |`);
  }
  L.push('', '## Each piece', '', '| Piece | Scan | Model | Model - scan | After the linear fit | Settings that move it most (mm/step) |', '|---|---|---|---|---|---|');
  s1.keys.forEach((k, i) => {
    const top = PS.map((p, j) => ({ p, v: s1.J[i][j] })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 3);
    L.push(`| ${k} | ${f(scans[i], 2)} | ${f(s1.base.rows[i].model, 2)} | ${f(resid[i], 2)} | ${f(predResid[i], 2)} | ${top.map((t) => `${t.p.name} ${f(t.v)}`).join(', ')} |`);
  });
  L.push('', '## What the scans see', '', 'The strongest combinations of settings (eigenvectors of JᵀJ), with how many prior-widths the scans pin each to.', '');
  for (let e = 0; e < Math.min(6, K); e++) {
    const comp = PS.map((p, j) => ({ p, v: V[j][e] })).sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 4);
    L.push(`${e + 1}. ${(Math.sqrt(values[e]) * PRIOR).toFixed(1)}x: ${comp.map((c) => `${f(c.v, 2)} ${c.p.name}`).join(', ')}`);
  }
  const nonlin = PS.map((p, j) => ({ p, c: Math.max(...s1.curv.map((r) => Math.abs(r[j]))), s: Math.max(...s1.J.map((r) => Math.abs(r[j]))) }))
    .filter((x) => x.s > 0.01 && x.c > 0.5 * x.s).map((x) => `${x.p.name} (curvature ${x.c.toFixed(3)} vs slope ${x.s.toFixed(3)})`);
  if (nonlin.length) L.push('', `Strongly non-linear over one step (the linear picture is rough for these): ${nonlin.join(', ')}.`);
  if (morris) {
    L.push('', `## Morris screening (${MORRIS} trajectories, ±2 steps)`, '', 'μ*: mean size of a setting\'s effect on the joint rms per step; σ: how much that effect varies with the other settings (σ near or over μ*: non-linear or interacting).', '');
    L.push('| Setting | μ* (mm/step) | σ |', '|---|---|---|');
    for (const m of morris.slice().sort((a, b) => b.muStar - a.muStar)) L.push(`| ${m.name} | ${m.muStar.toFixed(4)} | ${m.sigma.toFixed(4)} |`);
  }
  if (design) {
    const free = PS.map((_, j) => j).filter((j) => sd[j] / PRIOR > 0.85);
    L.push('', '## Candidate test prints', '', `Information gain (nats; how much the posterior shrinks) if the print's pieces were scanned too, and the free settings (spread over 0.85 now) it would pin under 0.5.`, '');
    L.push('| Print | Gain | Free settings it pins down |', '|---|---|---|');
    for (const d of design) L.push(`| ${d.label} | ${d.gain.toFixed(2)} | ${free.filter((j) => d.sdAfter[j] / PRIOR < 0.5).map((j) => PS[j].name).join(', ') || 'none'} |`);
  }
  const md = L.join('\n');
  const tag = `${RES}${opts.drawer ? '-drawer' : ''}${process.env.FROM ? '-fromfit' : ''}`;
  writeFileSync(join(RESULTS, `sensitivity-${tag}.md`), md + '\n');
  writeFileSync(join(RESULTS, `sensitivity-${tag}.json`), JSON.stringify({ res: RES, code: pool.code, noise: NOISE, prior: PRIOR, params: PS, base, pieces: s1.keys, scans, model: s1.base.rows.map((r) => r.model), J: s1.J, curv: s1.curv, sd, shift, corr, eig: values, morris, design }, null, 1));
  console.log(md);
})().catch((e) => { console.error(e); process.exit(1); });
