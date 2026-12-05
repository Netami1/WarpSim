// Scores WarpSim against the eight scanned ASA pieces (runs.md), measured the way the scans were:
// bottom face after removal, levelled on its best-fit plane, then the mean of the outer 10 mm at
// each end minus the middle 20 mm. Run from the repo root:
//   npx vite-node calibration/asa-bar-h2d/fit.ts
// Options (environment):
//   SET='{"material":{"relaxDecadeK":6},"calib":{"buildStep":5}}'  overrides, merged into each run's settings
//   RES=fast|normal|fine (default normal), RUNS=1,3 (only those runs), JSON=1 (one JSON line, for scripts)
import { buildSettings } from '../../src/io/bambu';
import { WarpSession } from '../../src/sim/warp';
import type { MeshData, SimResult, SimSettings } from '../../src/sim/types';

const ROOM = [24.2, 26.1, 25.6, 25.6]; // per run, as logged
const RES = (process.env.RES as SimSettings['resolution']) || 'normal';
const ONLY = process.env.RUNS ? process.env.RUNS.split(',').map(Number) : null;
const SET = process.env.SET ? JSON.parse(process.env.SET) : {};

// what the scans measured (runs.md), mm. lift: how much thinner the block's ends came out than its
// middle, i.e. how far they sat off the plate while its top went on.
export const MEASURED = [
  { run: 1, bar: -0.53, block: 0.03, blockLift: 0.0 },
  { run: 2, bar: -0.83, block: 0.11, blockLift: 0.1 },
  { run: 3, bar: -0.73, block: 0.37, blockLift: 0.35 },
  { run: 4, bar: -0.52, block: 0.70, blockLift: 0.7 },
];

function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
const BAR_Y = -45, BLOCK_Y = 45;
const sess = new WarpSession(boxes([
  [-100, BAR_Y - 10, 0, 100, BAR_Y + 10, 4], [-100, BAR_Y - 2, 4, 100, BAR_Y + 2, 8],
  [-75, BLOCK_Y - 10, 0, 75, BLOCK_Y + 10, 30],
]));

function merge(dst: any, src: any) {
  for (const k of Object.keys(src)) {
    if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k])) merge(dst[k], src[k]);
    else dst[k] = src[k];
  }
}
export function settings(run: number): SimSettings {
  const s = buildSettings('H2D', 'Bambu ASA @BBL H2D 0.4 nozzle', '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimType = 'none';
  s.process.infill = 0.10;
  s.process.bottomLayers = 5;
  s.resolution = RES;
  s.temps.room = ROOM[run - 1];
  if (run > 1) s.temps.chamberTarget = 0;
  if (run === 3) s.temps.bed = 90;
  if (run === 4) s.temps.bed = 85;
  merge(s, SET);
  return s;
}

/** One piece's bottom: scan-style ends minus middle after removal, lift on the bed, bond load, let go. */
function piece(r: SimResult, front: boolean, halfLen: number) {
  const { nx, ny, dx, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const pts: { x: number; y: number; on: number; after: number; gone: boolean; use: number }[] = [];
  r.nodes.forEach((g, i) => {
    if (Math.floor(g / (NX * NY)) !== 0) return;
    const x = origin[0] + (g % NX) * dx, y = origin[1] + (Math.floor(g / NX) % NY) * dx;
    if ((y < 0) !== front) return;
    pts.push({ x, y, on: r.dispOnBed[3 * i + 2], after: r.dispAfter[3 * i + 2], gone: r.bedState[i] === 2, use: r.adhesionUse[i] });
  });
  const n = pts.length;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y; sz += p.after; sxz += p.x * p.after; syz += p.y * p.after; }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], rhs = [sxz, syz, sz];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  const [a, b, c] = [0, 1, 2].map((k) => det(M.map((row, i) => row.map((v, j) => (j === k ? rhs[i] : v)))) / D);
  const res = pts.map((p) => p.after - (a * p.x + b * p.y + c));
  const cx = sx / n;
  const mean = (f: (i: number) => boolean, val: (i: number) => number) => {
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) if (f(i)) { s += val(i); k++; }
    return k ? s / k : 0;
  };
  const isEnd = (i: number) => Math.abs(pts[i].x - cx) >= halfLen - 10;
  const isMid = (i: number) => Math.abs(pts[i].x - cx) <= 10;
  const uses = pts.filter((p) => !p.gone).map((p) => p.use).sort((u, v) => v - u);
  const top = uses.slice(0, Math.max(3, Math.ceil(0.03 * uses.length)));
  return {
    ends: mean(isEnd, (i) => res[i]) - mean(isMid, (i) => res[i]),
    lift: mean(isEnd, (i) => pts[i].on) - mean(isMid, (i) => pts[i].on),
    load: top.reduce((s, u) => s + u, 0) / Math.max(1, top.length),
    gone: pts.filter((p) => p.gone).length / n,
  };
}

/** Mean end-of-print temperature in a piece's bottom slab and top slab (diagnostic). */
function temps(r: SimResult, front: boolean) {
  const { nx, ny } = r.grid;
  let kTop = 0;
  const sel: number[] = [];
  r.voxels.forEach((g, v) => {
    const j = Math.floor(g / nx) % ny;
    const y = r.grid.origin[1] + (j + 0.5) * r.grid.dx;
    if ((y < 0) !== front) return;
    sel.push(v); kTop = Math.max(kTop, r.slabOf[v]);
  });
  const avg = (k: number) => { let s = 0, m = 0; for (const v of sel) if (r.slabOf[v] === k) { s += r.tempEnd[v]; m++; } return s / Math.max(1, m); };
  const rel = (k: number) => { let s = 0, m = 0; for (const v of sel) if (r.slabOf[v] === k) { s += r.relaxed[v]; m++; } return s / Math.max(1, m); };
  return { bottom: avg(0), top: avg(kTop), relBottom: rel(0), relTop: rel(kTop) };
}

const rows: any[] = [];
let err = 0, errN = 0;
for (const m of MEASURED) {
  if (ONLY && !ONLY.includes(m.run)) continue;
  const s = settings(m.run);
  const t0 = performance.now();
  const r = sess.run(s, undefined, true);
  const bar = piece(r, true, 100), block = piece(r, false, 75);
  const tb = temps(r, true), tk = temps(r, false);
  const row = {
    run: m.run, secs: +((performance.now() - t0) / 1000).toFixed(1), chamber: +r.metrics.chamberTemp.toFixed(1),
    bar: { ...bar, measured: m.bar, T: tb }, block: { ...block, measured: m.block, measuredLift: m.blockLift, T: tk },
  };
  rows.push(row);
  err += (bar.ends - m.bar) ** 2 + (block.ends - m.block) ** 2; errN += 2;
}
const rms = Math.sqrt(err / Math.max(1, errN));
if (process.env.JSON) console.log(JSON.stringify({ rms, rows }));
else {
  const f = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
  console.log(`res ${RES}  overrides ${JSON.stringify(SET)}`);
  console.log('run | bar ends model / scan | bar lift, load, gone | block ends model / scan | block lift model / scan, load, gone | T bar bot/top | T block bot/top | relaxed bar bot/top, block bot/top | s');
  for (const r of rows) {
    console.log(`${r.run} | ${f(r.bar.ends)} / ${f(r.bar.measured)} | ${r.bar.lift.toFixed(2)} ${r.bar.load.toFixed(2)} ${(100 * r.bar.gone).toFixed(0)}% | ${f(r.block.ends)} / ${f(r.block.measured)} | ${r.block.lift.toFixed(2)} / ${r.block.measuredLift.toFixed(2)} ${r.block.load.toFixed(2)} ${(100 * r.block.gone).toFixed(0)}% | ${r.bar.T.bottom.toFixed(0)}/${r.bar.T.top.toFixed(0)} | ${r.block.T.bottom.toFixed(0)}/${r.block.T.top.toFixed(0)} | ${r.bar.T.relBottom.toFixed(2)}/${r.bar.T.relTop.toFixed(2)} ${r.block.T.relBottom.toFixed(2)}/${r.block.T.relTop.toFixed(2)} | ${r.secs}`);
  }
  console.log(`rms (ends, 8 pieces) ${rms.toFixed(3)} mm`);
}
