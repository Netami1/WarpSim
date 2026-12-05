// WarpSim's predictions for the PLA and PETG test plates, with the same pieces, places and settings as
// the 3MFs build.py writes. Run from the repo root: npx vite-node calibration/pla-petg-h2d/predict.ts
// Options (environment): ROOM=26 (room °C, default 25), PLATE=textured_pei|cool|supertack (default
// textured_pei), RUNS=1 (only that run), RES=fast|normal|fine (default normal),
// CALIB='{"creepScale":0,"bondShear":1}' (calibration overrides; that one is the model before the ASA refit).
import { buildSettings } from '../../src/io/bambu';
import { WarpSession } from '../../src/sim/warp';
import type { MeshData, SimResult, SimSettings } from '../../src/sim/types';

const ROOM = process.env.ROOM ? Number(process.env.ROOM) : 25;
const PLATE = (process.env.PLATE || 'textured_pei') as SimSettings['bed']['plate'];
const RES = (process.env.RES as SimSettings['resolution']) || 'normal';
const CALIB = process.env.CALIB ? JSON.parse(process.env.CALIB) : {};
const ONLY = process.env.RUNS ? process.env.RUNS.split(',').map(Number) : null;

// the layout build.py writes, relative to the plate centre (175, 160): bar in front, flat plate behind
export const BAR_Y = -90, PLATE_Y = 45;
function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
const sess = new WarpSession(boxes([
  [-100, BAR_Y - 10, 0, 100, BAR_Y + 10, 4], [-100, BAR_Y - 2, 4, 100, BAR_Y + 2, 8], // ribbed bar 200 x 20 x 8
  [-75, PLATE_Y - 75, 0, 75, PLATE_Y + 75, 3], // flat plate 150 x 150 x 3
]));

export const RUNS: { run: number; label: string; filament: string }[] = [
  { run: 1, label: 'PLA', filament: 'Bambu PLA Basic @BBL H2D' },
  { run: 2, label: 'PETG', filament: 'Bambu PETG Basic @BBL H2D 0.4 nozzle' },
];
export function settings(filament: string): SimSettings {
  const s = buildSettings('H2D', filament, '0.20mm Standard @BBL H2D', PLATE);
  s.process.brimType = 'none';
  s.process.infill = 0.10; // the user's process: 10% gyroid, 5 bottom layers
  s.process.bottomLayers = 5;
  s.resolution = RES;
  s.temps.room = ROOM;
  Object.assign(s.calib, CALIB);
  return s;
}

/** Bottom (z = 0) nodes of one piece after removal, levelled on their best-fit plane. */
function piece(r: SimResult, front: boolean) {
  const { nx, ny, dx, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const pts: { x: number; y: number; on: number; after: number; gone: boolean; use: number }[] = [];
  r.nodes.forEach((g, i) => {
    if (Math.floor(g / (NX * NY)) !== 0) return;
    const x = origin[0] + (g % NX) * dx, y = origin[1] + (Math.floor(g / NX) % NY) * dx;
    if ((y < (BAR_Y + PLATE_Y) / 2) !== front) return;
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
  const cx = sx / n, cy = sy / n;
  const mean = (f: (i: number) => boolean, v: (i: number) => number) => {
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) if (f(i)) { s += v(i); k++; }
    return k ? s / k : 0;
  };
  const mid = (i: number) => Math.hypot(pts[i].x - cx, front ? 0 : pts[i].y - cy) <= 10;
  // bar: outer 10 mm at each end; plate: the four 10 mm corner squares
  const end = front
    ? (i: number) => Math.abs(pts[i].x - cx) >= 90
    : (i: number) => Math.abs(pts[i].x - cx) >= 65 && Math.abs(pts[i].y - cy) >= 65;
  const uses = pts.filter((p) => !p.gone).map((p) => p.use).sort((u, v) => v - u);
  const top = uses.slice(0, Math.max(3, Math.ceil(0.03 * uses.length)));
  return {
    ends: mean(end, (i) => res[i]) - mean(mid, (i) => res[i]),
    flat: Math.max(...res) - Math.min(...res),
    lift: mean(end, (i) => pts[i].on) - mean(mid, (i) => pts[i].on),
    load: top.reduce((s, u) => s + u, 0) / Math.max(1, top.length),
    gone: pts.filter((p) => p.gone).length / n,
  };
}

const f2 = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
console.log(`Room ${ROOM} °C, ${PLATE}, ${RES} resolution.`);
console.log('Ends: bottom face after removal, levelled; bar: outer 10 mm minus middle 20 mm; plate: 10 mm corners minus');
console.log('middle 20 mm circle. + = ends/corners curl up, - = domed (ends down). Lift: the same, on the plate at the end');
console.log('of the print. Let go: share of the first layer off the plate. Bond load: 1 = at the bond limit.\n');
console.log('| Run | Piece | Ends / corners | Bottom flatness | Lift on bed | Let go | Bond load | Bed | Chamber |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const { run, label, filament } of RUNS) {
  if (ONLY && !ONLY.includes(run)) continue;
  const s = settings(filament);
  const r = sess.run(s, undefined, true);
  for (const [name, front] of [['bar', true], ['plate', false]] as const) {
    const p = piece(r, front);
    console.log(`| ${run} ${label} | ${name} | ${f2(p.ends)} mm | ${p.flat.toFixed(2)} mm | ${f2(p.lift)} mm | ${(100 * p.gone).toFixed(0)}% | ${p.load.toFixed(2)} | ${s.temps.bed} °C | ${r.metrics.chamberTemp.toFixed(0)} °C |`);
  }
}
