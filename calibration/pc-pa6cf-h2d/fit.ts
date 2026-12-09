// Scores WarpSim against the scanned PC / PA6-CF pieces (runs.md), measured the way the scans were:
// a face after removal, levelled on its best-fit plane, then the mean of the outer 10 mm at each end
// minus the middle 20 mm (negative: the ends sit lower than the middle). The bar is read on its bed
// face; the block on its bed face, and on its top for scans that have one.
// Run from the repo root: npx vite-node calibration/pc-pa6cf-h2d/fit.ts
// Options (environment): ROOM=25 (room °C), RES=fast|normal|fine (default normal), GLUE=0,
// RUNS=1 (only that run), SET='{"material":{"adhesion":1}}' (overrides, merged into the settings),
// JSON=1 (one JSON line per run, for scripts).
import { buildSettings } from '../../src/io/bambu';
import { WarpSession } from '../../src/sim/warp';
import { liftKind, pieceKind } from '../../src/sim/lift';
import type { MeshData, SimResult, SimSettings } from '../../src/sim/types';

const ROOM = process.env.ROOM ? Number(process.env.ROOM) : 25;
const RES = (process.env.RES as SimSettings['resolution']) || 'normal';
const GLUE = process.env.GLUE !== '0';
const ONLY = process.env.RUNS ? process.env.RUNS.split(',').map(Number) : null;
const SET = process.env.SET ? JSON.parse(process.env.SET) : {};

// what the scans measured, mm (runs.md); null where the scan doesn't show it
// blockLift: how much thinner the block's ends came out than its middle, i.e. how far they sat off the plate
// while its top went on (the scan's top minus bed face)
const MEASURED: Record<number, { bar: number | null; block: number | null; blockTop: number | null; blockLift: number | null }> = {
  1: { bar: -0.13, block: 0.17, blockTop: 0.06, blockLift: 0.10 },
  2: { bar: -0.48, block: 0.10, blockTop: 0.09, blockLift: 0.01 },
};

function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
// build.py's layout relative to the plate centre: the bar at y -20, the block at y +20 (as predict.ts)
const BAR_Y = -20, BLOCK_Y = 20, SPLIT = 0;
const sess = new WarpSession(boxes([
  [-100, BAR_Y - 10, 0, 100, BAR_Y + 10, 4], [-100, BAR_Y - 2, 4, 100, BAR_Y + 2, 8],
  [-75, BLOCK_Y - 10, 0, 75, BLOCK_Y + 10, 30],
]));

const RUNS: { run: number; label: string; filament: string; set?: (s: SimSettings) => void }[] = [
  { run: 1, label: 'PC', filament: 'Generic PC @BBL H2D', set: (s) => { s.temps.nozzle = 270; s.temps.nozzleFirst = 270; s.temps.bed = 105; s.temps.chamberTarget = 65; } },
  { run: 2, label: 'PA6-CF', filament: 'Bambu PA6-CF @BBL H2D' },
];

function merge(dst: any, src: any) {
  for (const k of Object.keys(src)) {
    if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k])) merge(dst[k], src[k]);
    else dst[k] = src[k];
  }
}

/** A piece's face after removal (layer 'bottom' or 'top' of its nodes), levelled; ends minus middle.
 *  'lift': the bottom's height off the plate during the print, ends minus middle (not levelled). */
function ends(r: SimResult, front: boolean, half: number, face: 'bottom' | 'top' | 'lift') {
  const { nx, ny, dx, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const all: { x: number; y: number; k: number; after: number; on: number }[] = [];
  r.nodes.forEach((g, i) => {
    const k = Math.floor(g / (NX * NY));
    const x = origin[0] + (g % NX) * dx, y = origin[1] + (Math.floor(g / NX) % NY) * dx;
    if ((y < SPLIT) !== front) return;
    all.push({ x, y, k, after: r.dispAfter[3 * i + 2], on: r.dispOnBed[3 * i + 2] });
  });
  // top: the highest node layer each column reaches (the bar's rib and base both count, as a scan of its top would)
  const topK = new Map<string, number>();
  for (const p of all) { const key = `${p.x},${p.y}`; topK.set(key, Math.max(topK.get(key) ?? 0, p.k)); }
  const pts = all.filter((p) => (face === 'top' ? p.k === topK.get(`${p.x},${p.y}`) : p.k === 0));
  const n = pts.length;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y; sz += p.after; sxz += p.x * p.after; syz += p.y * p.after; }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], rhs = [sxz, syz, sz];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  const [a, b, c] = [0, 1, 2].map((k) => det(M.map((row, i) => row.map((v, j) => (j === k ? rhs[i] : v)))) / D);
  const res = pts.map((p) => (face === 'lift' ? p.on : p.after - (a * p.x + b * p.y + c)));
  const cx = sx / n;
  const mean = (f: (i: number) => boolean) => {
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) if (f(i)) { s += res[i]; k++; }
    return k ? s / k : 0;
  };
  return mean((i) => Math.abs(pts[i].x - cx) >= half - 10) - mean((i) => Math.abs(pts[i].x - cx) <= 10);
}

const f = (v: number | null) => (v == null ? '-' : (v >= 0 ? '+' : '') + v.toFixed(2));
if (!process.env.JSON) console.log(`res ${RES}  room ${ROOM} °C  glue ${GLUE}  overrides ${JSON.stringify(SET)}`);
if (!process.env.JSON) console.log('| Run | Bar bed face: model / scan | Block bed face: model / scan | Block top: model / scan | Block lift while printing: model / scan | Chamber at end |\n|---|---|---|---|---|---|');
for (const run of RUNS) {
  if (ONLY && !ONLY.includes(run.run)) continue;
  const s = buildSettings('H2D', run.filament, '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimType = 'none';
  s.process.infill = 0.1;
  s.process.bottomLayers = 5;
  s.bed.glue = GLUE;
  s.resolution = RES;
  s.temps.room = ROOM;
  run.set?.(s);
  merge(s, SET);
  const r = sess.run(s, undefined, true);
  const m = MEASURED[run.run];
  const model = { bar: ends(r, true, 100, 'bottom'), block: ends(r, false, 75, 'bottom'), blockTop: ends(r, false, 75, 'top'), blockLift: ends(r, false, 75, 'lift') };
  if (process.env.JSON) {
    const met = r.metrics, peel = (front: boolean) => met.pieces.filter((p) => (p.at[1] < SPLIT) === front);
    const worst = (front: boolean) => peel(front).reduce((a, b) => (b.peelRisk > a.peelRisk ? b : a));
    console.log(JSON.stringify({ run: run.run, material: run.label, model, measured: m, plate: liftKind(met).kind,
      barPeel: +worst(true).peelRisk.toFixed(3), barSays: pieceKind(worst(true), met), blockPeel: +worst(false).peelRisk.toFixed(3), blockSays: pieceKind(worst(false), met) }));
    continue;
  }
  console.log(`| ${run.run} ${run.label} | ${f(model.bar)} / ${f(m.bar)} | ${f(model.block)} / ${f(m.block)} | ${f(model.blockTop)} / ${f(m.blockTop)} | ${f(model.blockLift)} / ${f(m.blockLift)} | ${r.metrics.chamberTemp.toFixed(0)} °C |`);
}
