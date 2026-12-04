// WarpSim's predictions for the four ASA runs, with the same pieces, places and settings as the 3MFs
// build.py writes. Run from the repo root: npx vite-node calibration/asa-bar-h2d/predict.ts
// Optional: ROOM=26 (room °C, default 25) and RUNS=2,3 (only those runs), e.g. to redo a run for the room it printed in.
const ROOM = process.env.ROOM ? Number(process.env.ROOM) : 25;
const ONLY = process.env.RUNS ? process.env.RUNS.split(',').map((x) => x.trim()) : null;
import { buildSettings } from '../../src/io/bambu';
import { WarpSession } from '../../src/sim/warp';
import type { MeshData, SimResult, SimSettings } from '../../src/sim/types';

// the plate as build.py lays it out, relative to the plate centre (175, 160): bar in front, block behind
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
const plate = boxes([
  [-100, BAR_Y - 10, 0, 100, BAR_Y + 10, 4], [-100, BAR_Y - 2, 4, 100, BAR_Y + 2, 8], // ribbed bar
  [-75, BLOCK_Y - 10, 0, 75, BLOCK_Y + 10, 30], // block
]);
const sess = new WarpSession(plate);

const base = () => {
  const s = buildSettings('H2D', 'Bambu ASA @BBL H2D 0.4 nozzle', '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimType = 'none'; // every run: no brim (Bambu's auto brim adds none to these pieces either)
  // the process the plates printed with ("0.20mm Standard @BBL H2D - Copy"): 10% gyroid, 5 bottom layers
  s.process.infill = 0.10;
  s.process.bottomLayers = 5;
  s.resolution = 'normal';
  s.temps.room = ROOM;
  return s;
};
const runs: [string, (s: SimSettings) => void][] = [
  ['1 heater 65', () => {}],
  ['2 heater off', (s) => { s.temps.chamberTarget = 0; }],
  ['3 heater off, bed 90', (s) => { s.temps.chamberTarget = 0; s.temps.bed = 90; }],
  ['4 heater off, bed 85', (s) => { s.temps.chamberTarget = 0; s.temps.bed = 85; }],
];

/** Per piece, from the bottom (z = 0) nodes on its side of the plate. */
function piece(r: SimResult, front: boolean) {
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
  // best-fit plane through the bottom after removal (least squares, z = a x + b y + c)
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y; sz += p.after; sxz += p.x * p.after; syz += p.y * p.after; }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], rhs = [sxz, syz, sz];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  const [a, b, c] = [0, 1, 2].map((k) => det(M.map((row, i) => row.map((v, j) => (j === k ? rhs[i] : v)))) / D);
  const res = pts.map((p) => p.after - (a * p.x + b * p.y + c));
  const cx = sx / n;
  // middle (inner 30% of the length) vs ends (outer 15%), along x
  const order = pts.map((p, i) => i).sort((i, j) => Math.abs(pts[i].x - cx) - Math.abs(pts[j].x - cx));
  const mean = (ids: number[]) => ids.reduce((s, i) => s + res[i], 0) / Math.max(1, ids.length);
  const uses = pts.filter((p) => !p.gone).map((p) => p.use).sort((u, v) => v - u);
  const top = uses.slice(0, Math.max(3, Math.ceil(0.03 * uses.length)));
  return {
    load: top.reduce((s, u) => s + u, 0) / Math.max(1, top.length),
    lift: Math.max(0, ...pts.map((p) => p.on)),
    gone: pts.filter((p) => p.gone).length / n,
    flat: Math.max(...res) - Math.min(...res),
    ends: mean(order.slice(Math.floor(0.85 * n))) - mean(order.slice(0, Math.floor(0.3 * n))),
  };
}

const f2 = (v: number) => v.toFixed(2);
console.log('Per piece. Bond load: worst edges at the end of the print, 1 = at the bond limit (pieces that let go read lower).');
console.log('Ends: bottom at the ends minus the middle after removal, + = ends curl up.');
console.log(`Room ${ROOM} °C.\n`);
console.log('| Run | Piece | Bond load | Lift on bed | Let go | Bottom flatness | Ends | Block flatness w/o build steps | Chamber |');
console.log('|---|---|---|---|---|---|---|---|---|');
for (const [label, f] of runs) {
  if (ONLY && !ONLY.includes(label.split(' ')[0])) continue;
  const s = base(); f(s);
  const r = sess.run(s, undefined, true);
  const once = base(); f(once); once.calib.buildStep = 1000;
  const ro = sess.run(once, undefined, true);
  for (const [name, front] of [['bar', true], ['block', false]] as const) {
    const p = piece(r, front);
    const po = piece(ro, front);
    console.log(`| ${label} | ${name} | ${f2(p.load)} | ${f2(p.lift)} mm | ${(100 * p.gone).toFixed(0)}% | ${f2(p.flat)} mm | ${f2(p.ends)} mm | ${front ? '' : `${f2(po.flat)} mm`} | ${r.metrics.chamberTemp.toFixed(0)} °C |`);
  }
}
