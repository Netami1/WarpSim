// WarpSim's predictions for the PC and PA6-CF test plates, with the pieces, places and settings build.py
// writes. Run from the repo root: npx vite-node calibration/pc-pa6cf-h2d/predict.ts
// Options (environment): ROOM=26 (room °C, default 25), RUNS=1 (only that run), RES=fast|normal|fine
// (default normal), GLUE=0 (without glue, to see what it buys).
import { buildSettings } from '../../src/io/bambu';
import { WarpSession } from '../../src/sim/warp';
import { liftKind, pieceKind } from '../../src/sim/lift';
import type { MeshData, SimSettings } from '../../src/sim/types';

const ROOM = process.env.ROOM ? Number(process.env.ROOM) : 25;
const RES = (process.env.RES as SimSettings['resolution']) || 'normal';
const GLUE = process.env.GLUE !== '0';
const ONLY = process.env.RUNS ? process.env.RUNS.split(',').map(Number) : null;

function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
// build.py's layout relative to the plate centre (175, 160): the bar at y 140, the block at y 180
const BAR_Y = -20, BLOCK_Y = 20, SPLIT = (BAR_Y + BLOCK_Y) / 2;
const sess = new WarpSession(boxes([
  [-100, BAR_Y - 10, 0, 100, BAR_Y + 10, 4], [-100, BAR_Y - 2, 4, 100, BAR_Y + 2, 8], // ribbed bar 200 x 20 x 8
  [-75, BLOCK_Y - 10, 0, 75, BLOCK_Y + 10, 30], // block 150 x 20 x 30
]));

const RUNS: { run: number; label: string; filament: string; set?: (s: SimSettings) => void }[] = [
  // Overture PC Professional on Generic PC, inside Overture's figures (build.py)
  { run: 1, label: 'PC', filament: 'Generic PC @BBL H2D', set: (s) => { s.temps.nozzle = 270; s.temps.nozzleFirst = 270; s.temps.bed = 105; s.temps.chamberTarget = 65; } },
  { run: 2, label: 'PA6-CF', filament: 'Bambu PA6-CF @BBL H2D' },
];

const f = (v: number, d = 2) => +v.toFixed(d);
for (const r of RUNS) {
  if (ONLY && !ONLY.includes(r.run)) continue;
  const s = buildSettings('H2D', r.filament, '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimType = 'none';
  s.process.infill = 0.1; // the earlier plates' process: 10% gyroid, 5 bottom layers
  s.process.bottomLayers = 5;
  s.bed.glue = GLUE;
  s.resolution = RES;
  s.temps.room = ROOM;
  r.set?.(s);
  const t0 = Date.now();
  const res = sess.run(s, undefined, true);
  const m = res.metrics;
  const pieces = (front: boolean) => m.pieces.filter((p) => (p.at[1] < SPLIT) === front);
  const piece = (name: string, front: boolean) => {
    const ps = pieces(front);
    const worst = ps.reduce((a, b) => (b.peelRisk > a.peelRisk ? b : a));
    return { piece: name, says: pieceKind(worst, m), peel: f(worst.peelRisk), liftMm: f(worst.maxLiftOnBed), letGo: f(worst.detachedFraction) };
  };
  console.log(JSON.stringify({
    run: r.run, material: r.label, glue: GLUE, room: ROOM, res: RES,
    nozzle: s.temps.nozzle, bed: s.temps.bed, chamberHeater: s.temps.chamberTarget, chamberAir: f(m.chamberTemp, 1),
    plate: liftKind(m).kind, flatAfterMm: f(m.flatnessAfter), printMin: Math.round(m.printTime / 60), secs: Math.round((Date.now() - t0) / 1000),
    pieces: [piece('bar', true), piece('block', false)],
  }));
}
