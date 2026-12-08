// WarpSim's prediction for the ASA thin-part plate (build.py): ASA run 1's settings (chamber heater 65 °C,
// bed 100 °C, textured PEI, no brim), with low bars only, so nothing tall keeps them on the plate longer.
// Each piece is reported as the app would see it on the plate, and on its own (ONLY=name).
// Run from the repo root: node calibration/asa-thin-h2d/predict.mjs   (all, in parallel, and the table)
//   npx vite-node calibration/asa-thin-h2d/predict.ts [ONLY=ribbed8]   (one JSON line)
// Options (environment): ROOM=24.2 (room °C), RES=fast|normal|fine, CAL='{"buildStep":6}', PLAN='[...]'.
import { buildSettings } from '../../src/io/bambu';
import { WarpSession } from '../../src/sim/warp';
import { liftKind } from '../../src/sim/lift';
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
/** A piece: name, y of its centre on the plate (mm, from the plate's middle), and its boxes about y = 0. */
export interface PieceSpec { name: string; y: number; length: number; width: number; height: number; rib?: number }
export const PLAN: PieceSpec[] = process.env.PLAN ? JSON.parse(process.env.PLAN) : [
  { name: 'flat4', y: -80, length: 200, width: 20, height: 4 },
  { name: 'ribbed8', y: 0, length: 200, width: 20, height: 8, rib: 4 },
  { name: 'flat8', y: 80, length: 200, width: 20, height: 8 },
];
export function pieceBoxes(p: PieceSpec): number[][] {
  const L = p.length / 2, W = p.width / 2;
  if (p.rib) return [[-L, p.y - W, 0, L, p.y + W, p.height / 2], [-L, p.y - p.rib / 2, p.height / 2, L, p.y + p.rib / 2, p.height]];
  return [[-L, p.y - W, 0, L, p.y + W, p.height]];
}
const only = process.env.ONLY;
const pieces = only ? PLAN.filter((p) => p.name === only) : PLAN;
const s = buildSettings('H2D', 'Bambu ASA @BBL H2D 0.4 nozzle', '0.20mm Standard @BBL H2D', 'textured_pei');
s.process.brimType = 'none'; s.process.infill = 0.1; s.process.bottomLayers = 5;
s.resolution = (process.env.RES as any) || 'normal';
s.temps.room = Number(process.env.ROOM || 24.2);
Object.assign(s.calib, JSON.parse(process.env.CAL || '{}'));
const r: SimResult = new WarpSession(boxes(pieces.flatMap(pieceBoxes))).run(s, undefined, true);

/** Per piece, by which piece's footprint a bottom node is under: lift on the bed, let go, peel load, ends minus middle after removal. */
function perPiece(p: PieceSpec) {
  const { nx, ny, dx, origin } = r.grid; const NX = nx + 1, NY = ny + 1;
  const pts: { x: number; z: number }[] = [];
  let lift = 0, n = 0, off = 0; const use: number[] = [];
  r.nodes.forEach((g, i) => {
    if (Math.floor(g / (NX * NY)) !== 0) return;
    const x = origin[0] + (g % NX) * dx, y = origin[1] + (Math.floor(g / NX) % NY) * dx;
    if (Math.abs(y - p.y) > p.width / 2 + 0.01) return;
    pts.push({ x, z: r.dispAfter[3 * i + 2] });
    if (!r.bedState[i]) return;
    n++; if (r.bedState[i] === 2) off++; else use.push(r.adhesionUse[i]);
    lift = Math.max(lift, r.dispOnBed[3 * i + 2]);
  });
  // ends minus middle along x, after a least-squares line (the bars are narrow: x is what bows)
  const m = pts.length, mx = pts.reduce((a, q) => a + q.x, 0) / m, mz = pts.reduce((a, q) => a + q.z, 0) / m;
  const sl = pts.reduce((a, q) => a + (q.x - mx) * (q.z - mz), 0) / Math.max(1e-9, pts.reduce((a, q) => a + (q.x - mx) ** 2, 0));
  const res = pts.map((q) => ({ x: q.x, d: q.z - mz - sl * (q.x - mx) }));
  const mean = (f: (x: number) => boolean) => { const v = res.filter((q) => f(q.x)); return v.reduce((a, q) => a + q.d, 0) / Math.max(1, v.length); };
  const ends = mean((x) => Math.abs(x - mx) >= p.length / 2 - 10) - mean((x) => Math.abs(x - mx) <= 10);
  use.sort((a, b) => b - a); const k = Math.max(3, Math.ceil(0.03 * use.length));
  return { name: p.name, lift: +lift.toFixed(3), letGo: +(n ? off / n : 0).toFixed(3), use: +(use.slice(0, k).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(k, use.length))).toFixed(3), ends: +ends.toFixed(3) };
}
const mt = r.metrics, f = (v: number) => +v.toFixed(3);
console.log(JSON.stringify({
  only: only || 'plate', kind: liftKind(mt).kind, peelRisk: f(mt.peelRisk), runaway: mt.runaway, lift: f(mt.maxLiftOnBed), letGo: f(mt.detachedFraction), offBed: mt.offBed,
  flat: f(mt.flatnessAfter), chamber: f(mt.chamberTemp), printMin: Math.round(mt.printTime / 60), pieces: pieces.map(perPiece),
}));
