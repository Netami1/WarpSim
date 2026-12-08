// WarpSim's prediction for the PETG block-and-wall plate, with the pieces, places and settings build.py
// writes: the 150 x 20 x 30 block 45 mm behind the plate's centre, the 150 x 5 x 30 wall 45 mm in front.
// Each bottom is measured the way the ASA blocks' scans were: levelled on its best-fit plane, the outer
// 10 mm at each end minus the middle 20 mm (positive: the ends stand proud of the middle, a dome).
// Run from the repo root: npx vite-node calibration/petg-wall-h2d/predict.ts
// Options (environment): ROOM=25 (room °C), RES=fast|normal|fine (default normal), MAT=PETG|ASA|PLA,
// W=5 / H=30 (the wall's thickness and both pieces' height, mm), CAL='{"buildStep":200}' (calibration overrides),
// RUN=2 (run 2's settings: bed 50 °C, part and aux fans 100%, door open; BED=45 for another bed temperature),
// ONLY=block (the block alone, as run 2 printed once its wall failed on the first layer).
import { buildSettings } from '../../src/io/bambu';
import { WarpSession } from '../../src/sim/warp';
import type { MeshData, SimResult } from '../../src/sim/types';
function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
const W = Number(process.env.W || 5), H = Number(process.env.H || 30);
const FIL: Record<string, string> = { ASA: 'Bambu ASA @BBL H2D 0.4 nozzle', PETG: 'Bambu PETG Basic @BBL H2D 0.4 nozzle', PLA: 'Bambu PLA Basic @BBL H2D' };
const mat = process.env.MAT || 'PETG';
const s = buildSettings('H2D', FIL[mat], '0.20mm Standard @BBL H2D', 'textured_pei');
s.process.brimType = 'none'; s.process.infill = 0.1; s.process.bottomLayers = 5;
s.resolution = (process.env.RES as any) || 'normal'; s.temps.room = Number(process.env.ROOM || 25);
Object.assign(s.calib, JSON.parse(process.env.CAL || '{}'));
if (process.env.RUN === '2') {
  s.temps.bed = 50;
  Object.assign(s.cooling, { fanMin: 100, fanMax: 100, auxFan: 100, doorOpen: true });
}
if (process.env.BED) s.temps.bed = Number(process.env.BED);
const pieces = [[-75, 35, 0, 75, 55, H], [-75, -45 - W / 2, 0, 75, -45 + W / 2, H]];
const r = new WarpSession(boxes(process.env.ONLY === 'block' ? pieces.slice(0, 1) : pieces)).run(s, undefined, true);
function measure(r: SimResult, front: boolean) {
  const { nx, ny, dx, origin } = r.grid; const NX = nx + 1, NY = ny + 1;
  const pts: { x: number; y: number; z: number }[] = [];
  r.nodes.forEach((g, i) => {
    if (Math.floor(g / (NX * NY)) !== 0) return;
    const x = origin[0] + (g % NX) * dx, y = origin[1] + (Math.floor(g / NX) % NY) * dx;
    if ((y < 0) !== front) return;
    pts.push({ x, y, z: r.dispAfter[3 * i + 2] });
  });
  // least-squares plane, then ends minus middle along x
  const n = pts.length; const A = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (const p of pts) { const v = [p.x, p.y, 1]; for (let i = 0; i < 3; i++) { b[i] += v[i] * p.z; for (let j = 0; j < 3; j++) A[i][j] += v[i] * v[j]; } }
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(A); const c = [0, 1, 2].map((k) => det(A.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)))) / D);
  const res = pts.map((p) => p.z - (c[0] * p.x + c[1] * p.y + c[2]));
  const cx = pts.reduce((s, p) => s + p.x, 0) / n;
  const mean = (f: (i: number) => boolean) => { let s = 0, k = 0; for (let i = 0; i < n; i++) if (f(i)) { s += res[i]; k++; } return k ? s / k : 0; };
  return mean((i) => Math.abs(pts[i].x - cx) >= 65) - mean((i) => Math.abs(pts[i].x - cx) <= 10);
}
const m = r.metrics, f = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
console.log(`${mat}, ${s.resolution}, room ${s.temps.room} °C, bed ${s.temps.bed} °C${s.cooling.doorOpen ? ', door open' : ''}, fans ${s.cooling.fanMin}-${s.cooling.fanMax}% aux ${s.cooling.auxFan}%, calibration overrides ${JSON.stringify(JSON.parse(process.env.CAL || '{}'))}`);
console.log(`block 150 x 20 x ${H}: ends minus middle ${f(measure(r, false))} mm`);
if (process.env.ONLY !== 'block') console.log(`wall 150 x ${W} x ${H}: ends minus middle ${f(measure(r, true))} mm`);
console.log(`peel risk ${m.peelRisk.toFixed(2)}, first layer let go ${(100 * m.detachedFraction).toFixed(0)}%, lift on the bed ${m.maxLiftOnBed.toFixed(2)} mm, worst flatness after ${m.flatnessAfter.toFixed(2)} mm`);
{ // each piece on the bed: how far its bottom rose, and how much of it let go
  const { nx, ny, dx, origin } = r.grid; const NX = nx + 1, NY = ny + 1;
  for (const [name, front] of [['block', false], ['wall', true]] as const) {
    if (front && process.env.ONLY === 'block') continue;
    let lift = 0, n = 0, off = 0;
    r.nodes.forEach((g, i) => {
      if (!r.bedState[i] || (origin[1] + (Math.floor(g / NX) % NY) * dx < 0) !== front) return;
      n++; if (r.bedState[i] === 2) off++; lift = Math.max(lift, r.dispOnBed[3 * i + 2]);
    });
    console.log(`  ${name} on the bed: lift ${lift.toFixed(2)} mm, ${(100 * off / n).toFixed(0)}% of its bottom let go`);
  }
}
console.log(`print ${(m.printTime / 60).toFixed(0)} min, chamber ${m.chamberTemp.toFixed(0)} °C, taken off after ${(m.coolTime / 60).toFixed(0)} min`);
