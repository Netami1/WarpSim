// Scores WarpSim against every scanned calibration piece at once: the eleven ASA pieces
// (asa-bar-h2d/runs.md, and run 5's three bars in asa-thin-h2d/runs.md) and the four PLA/PETG pieces (pla-petg-h2d/runs.md), each modelled with the
// layout and settings it printed with and measured the way its scan was: bottom face after removal,
// levelled on its best-fit plane; a bar or block's outer 10 mm at each end minus its middle 20 mm; the
// plate's four 10 mm corner squares minus a 20 mm circle in its middle. Run from the repo root:
//   npx vite-node calibration/joint-fit.ts
// Options (environment):
//   CALIB='{"creepScale":5}'  calibration overrides, applied to every run (the shared settings)
//   MAT='{"PETG":{"relaxTau0":50}}'  per-material overrides, by the label in the table
//   PROC='{"printSpeed":50}'  process overrides, applied to every run
//   RES=fast|normal|fine (default normal), ONLY=ASA1,PETG2 (only those runs), JSON=1 (one JSON line)
import { buildSettings } from '../src/io/bambu';
import { WarpSession } from '../src/sim/warp';
import type { MeshData, SimResult, SimSettings } from '../src/sim/types';

const RES = (process.env.RES as SimSettings['resolution']) || 'normal';
const CALIB = process.env.CALIB ? JSON.parse(process.env.CALIB) : {};
const MAT: Record<string, any> = process.env.MAT ? JSON.parse(process.env.MAT) : {};
const PROC = process.env.PROC ? JSON.parse(process.env.PROC) : {}; // process overrides, e.g. '{"printSpeed":50}'
const ONLY = process.env.ONLY ? process.env.ONLY.split(',') : null;
// SWAP='PLA1:ASA' runs that print with another material's filament (same layout, bed, room), to tell
// what the layout does from what the material does
const SWAP: Record<string, string> = Object.fromEntries((process.env.SWAP || '').split(',').filter(Boolean).map((p) => p.split(':')));

function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
const bar = (y: number) => [[-100, y - 10, 0, 100, y + 10, 4], [-100, y - 2, 4, 100, y + 2, 8]]; // ribbed bar 200 x 20 x 8
// ASA plates: bar in front (y -45), block 150 x 20 x 30 behind (y +45)
const ASA = new WarpSession(boxes([...bar(-45), [-75, 35, 0, 75, 55, 30]]));
// PLA / PETG plates: bar in front (y -90), flat plate 150 x 150 x 3 behind (y +45)
// TOWER=30 adds a 10 x 10 mm tower that tall, well away from both pieces (a diagnostic: it makes the
// print taller and longer without touching the pieces)
const TOWER = process.env.TOWER ? Number(process.env.TOWER) : 0;
// ASA run 5 (asa-thin-h2d): three 200 x 20 mm bars alone, flat 4 mm (y -80), ribbed 8 mm (y 0), flat 8 mm (y +80)
const THIN = new WarpSession(boxes([[-100, -90, 0, 100, -70, 4], ...bar(0), [-100, 70, 0, 100, 90, 8]]));
const PP = new WarpSession(boxes([...bar(-90), [-75, -30, 0, 75, 120, 3], ...(TOWER ? [[130, 100, 0, 140, 110, TOWER]] : [])]));

type Kind = 'bar' | 'block' | 'plate';
interface Run {
  id: string; mat: string; filament: string; sess: WarpSession; split: number;
  pieces: { kind: Kind; front: boolean; scan: number; name?: string; ys?: [number, number] }[];
  set: (s: SimSettings) => void;
}
const asaRun = (n: number, room: number, bed: number, heater: boolean, barScan: number, blockScan: number): Run => ({
  id: `ASA${n}`, mat: 'ASA', filament: 'Bambu ASA @BBL H2D 0.4 nozzle', sess: ASA, split: 0,
  pieces: [{ kind: 'bar', front: true, scan: barScan }, { kind: 'block', front: false, scan: blockScan }],
  set: (s) => { s.temps.room = room; if (!SWAP[`ASA${n}`]) s.temps.bed = bed; if (!heater) s.temps.chamberTarget = 0; }, // swapped: that filament's own bed
});
// scanned results, mm (the plates' mid-thickness figure, which takes the thickness variation out)
export const RUNS: Run[] = [
  asaRun(1, 24.2, 100, true, -0.53, 0.03),
  asaRun(2, 26.1, 100, false, -0.83, 0.11),
  asaRun(3, 25.6, 90, false, -0.73, 0.37),
  asaRun(4, 25.6, 85, false, -0.52, 0.70),
  { id: 'ASA5', mat: 'ASA', filament: 'Bambu ASA @BBL H2D 0.4 nozzle', sess: THIN, split: 0,
    pieces: [{ kind: 'bar', name: 'flat4', front: true, ys: [-95, -65], scan: -0.49 }, { kind: 'bar', name: 'ribbed8', front: true, ys: [-15, 15], scan: -0.32 },
      { kind: 'bar', name: 'flat8', front: false, ys: [65, 95], scan: -0.35 }],
    set: (s) => { s.temps.room = 27; s.temps.bed = 100; } },
  { id: 'PLA1', mat: 'PLA', filament: 'Bambu PLA Basic @BBL H2D', sess: PP, split: -22.5,
    pieces: [{ kind: 'bar', front: true, scan: -0.33 }, { kind: 'plate', front: false, scan: -0.15 }],
    set: (s) => { s.temps.room = 25.6; } },
  { id: 'PETG2', mat: 'PETG', filament: 'Bambu PETG Basic @BBL H2D 0.4 nozzle', sess: PP, split: -22.5,
    pieces: [{ kind: 'bar', front: true, scan: -0.24 }, { kind: 'plate', front: false, scan: -0.45 }],
    set: (s) => { s.temps.room = 25; } }, // room not logged
];

function merge(dst: any, src: any) {
  for (const k of Object.keys(src)) {
    if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k])) merge(dst[k], src[k]);
    else dst[k] = src[k];
  }
}
const FILAMENT: Record<string, string> = { ASA: 'Bambu ASA @BBL H2D 0.4 nozzle', PLA: 'Bambu PLA Basic @BBL H2D', PETG: 'Bambu PETG Basic @BBL H2D 0.4 nozzle' };
function settings(run: Run): SimSettings {
  const s = buildSettings('H2D', SWAP[run.id] ? FILAMENT[SWAP[run.id]] : run.filament, '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimType = 'none';
  s.process.infill = 0.10; // the process all six plates printed with: 10% gyroid, 5 bottom layers
  s.process.bottomLayers = 5;
  s.resolution = RES;
  run.set(s);
  Object.assign(s.calib, CALIB);
  Object.assign(s.process, PROC);
  const mat = SWAP[run.id] || run.mat;
  if (MAT[mat]) merge(s.material, MAT[mat]);
  return s;
}

/** One piece's bottom after removal, levelled; ends (or corners) minus middle. */
function measure(r: SimResult, front: boolean, split: number, kind: Kind, ys?: [number, number]) {
  const { nx, ny, dx, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const pts: { x: number; y: number; after: number }[] = [];
  r.nodes.forEach((g, i) => {
    if (Math.floor(g / (NX * NY)) !== 0) return;
    const x = origin[0] + (g % NX) * dx, y = origin[1] + (Math.floor(g / NX) % NY) * dx;
    if (ys ? y < ys[0] || y > ys[1] : (y < split) !== front) return;
    pts.push({ x, y, after: r.dispAfter[3 * i + 2] });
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
  const mean = (f: (i: number) => boolean) => {
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) if (f(i)) { s += res[i]; k++; }
    return k ? s / k : 0;
  };
  const half = kind === 'bar' ? 100 : 75;
  const mid = (i: number) => Math.hypot(pts[i].x - cx, kind === 'plate' ? pts[i].y - cy : 0) <= 10;
  const end = kind === 'plate'
    ? (i: number) => Math.abs(pts[i].x - cx) >= 65 && Math.abs(pts[i].y - cy) >= 65
    : (i: number) => Math.abs(pts[i].x - cx) >= half - 10;
  return mean(end) - mean(mid);
}

const rows: { id: string; mat: string; kind: string; model: number; scan: number; chamber: number; minutes: number; coolMin: number }[] = [];
for (const run of RUNS) {
  if (ONLY && !ONLY.includes(run.id)) continue;
  const r = run.sess.run(settings(run), undefined, true);
  for (const p of run.pieces) rows.push({ id: SWAP[run.id] ? `${run.id} as ${SWAP[run.id]}` : run.id, mat: run.mat, kind: p.name ?? p.kind, model: measure(r, p.front, run.split, p.kind, p.ys), scan: p.scan, chamber: r.metrics.chamberTemp, minutes: r.metrics.printTime / 60, coolMin: r.metrics.coolTime / 60 });
}
const rms = (f: (r: (typeof rows)[number]) => boolean) => {
  const sel = rows.filter(f);
  return sel.length ? Math.sqrt(sel.reduce((s, r) => s + (r.model - r.scan) ** 2, 0) / sel.length) : NaN;
};
const out = { calib: CALIB, mat: MAT, rmsAll: rms(() => true), rmsASA: rms((r) => r.mat === 'ASA'), rmsPP: rms((r) => r.mat !== 'ASA'), rows };
if (process.env.JSON) console.log(JSON.stringify(out));
else {
  const f = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
  console.log(`res ${RES}  calib ${JSON.stringify(CALIB)}  mat ${JSON.stringify(MAT)}`);
  console.log('| Run | Piece | Model | Scan | Model - scan | Chamber |\n|---|---|---|---|---|---|');
  for (const r of rows) console.log(`| ${r.id} | ${r.kind} | ${f(r.model)} | ${f(r.scan)} | ${f(r.model - r.scan)} | ${r.chamber.toFixed(0)} °C | ${r.minutes.toFixed(0)} min |`);
  console.log(`rms: all ${out.rmsAll.toFixed(3)}  ASA ${out.rmsASA.toFixed(3)}  PLA/PETG ${out.rmsPP.toFixed(3)} mm`);
}
