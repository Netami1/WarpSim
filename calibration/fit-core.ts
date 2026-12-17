// The scanned calibration pieces as WarpSim runs, and how each is measured: shared by joint-fit.ts (one pass, a
// table) and calibration/compute/ (many passes in parallel: the sensitivity study and the refit).
// Each run models one printed plate with the layout and settings it printed with; each piece is measured the way
// its scan was: bottom face after removal, levelled on its best-fit plane; a bar or block's outer 10 mm at each end
// minus its middle 20 mm; the plate's four 10 mm corner squares minus a 20 mm circle in its middle.
// The ABS drawer front (abs-drawer-h2d) runs as its box model when the project's path is given (it supplies the
// print settings; the geometry is the box model's own), and is measured the way its scans were.
import { buildSettings } from '../src/io/bambu';
import { WarpSession } from '../src/sim/warp';
import type { LayerStudy } from '../src/sim/layerHistory';
import { maxwell, type Branch } from './maxwell';
import { bridgeTrial, type BridgeOptions } from './bridge';
import { cooldownTrial, type Release, type Trace } from './cooldown';
import { coolDownBed } from '../src/sim/thermal';
import type { MeshData, SimResult, SimSettings } from '../src/sim/types';

export type Res = SimSettings['resolution'];
/**
 * What one pass changes from WarpSim's settings: shared calibration, per-material (by label), process, and `set`:
 * anything else in the settings, merged last (a run printed differently: another bed or chamber temperature).
 */
export interface Overrides { calib?: Record<string, number>; mat?: Record<string, Record<string, any>>; proc?: Record<string, any>; set?: Record<string, any> }
/** Options that change the runs themselves (diagnostics): swap a run's filament, add a tower, the drawer's project. */
// Keep options serializable: the pool hashes them and sends them to workers via JSON.
export interface RunOptions { swap?: Record<string, string>; tower?: number; drawer?: string; spectrum?: Branch[]; bridge?: BridgeOptions; history?: LayerStudy; profile?: boolean; release?: Release }
export interface Row { id: string; mat: string; kind: string; model: number; scan: number; chamber: number; minutes: number; coolMin: number;
  cooldown?: { warm: number; warmMin: number; trace: Trace[] };
  profile?: { ms: Record<string, number>; voxels: number; nodes: number; dz: number } }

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

// sessions are made when first used (a worker builds only the ones its jobs need)
const sessions = new Map<string, WarpSession>();
const session = (key: string, make: () => MeshData) => {
  let s = sessions.get(key);
  if (!s) sessions.set(key, (s = new WarpSession(make())));
  return s;
};
// ASA plates: bar in front (y -45), block 150 x 20 x 30 behind (y +45)
const ASA = () => session('ASA', () => boxes([...bar(-45), [-75, 35, 0, 75, 55, 30]]));
// ASA run 5 (asa-thin-h2d): three 200 x 20 mm bars alone, flat 4 mm (y -80), ribbed 8 mm (y 0), flat 8 mm (y +80)
const THIN = () => session('THIN', () => boxes([[-100, -90, 0, 100, -70, 4], ...bar(0), [-100, 70, 0, 100, 90, 8]]));
// PLA / PETG plates: bar in front (y -90), flat plate 150 x 150 x 3 behind (y +45); `tower` adds a 10 x 10 mm
// tower that tall, well away from both pieces (a diagnostic: a taller, longer print that touches neither)
const PP = (tower = 0) => session(`PP${tower}`, () => boxes([...bar(-90), [-75, -30, 0, 75, 120, 3], ...(tower ? [[130, 100, 0, 140, 110, tower]] : [])]));
// A candidate layout, not yet printed: three flat 200 x 20 mm bars 3, 6 and 12 mm tall (y -80, 0, +80). The same
// footprint at three stiffnesses (a bar's bending stiffness goes with its height cubed, the bed's grip doesn't).
const HEIGHTS = () => session('HEIGHTS', () => boxes([[-100, -90, 0, 100, -70, 3], [-100, -10, 0, 100, 10, 6], [-100, 70, 0, 100, 90, 12]]));
// A candidate layout: four 120 x 120 mm plates 2, 3, 4 and 5 mm thick, 10 mm apart. At 5 bottom and 5 top layers
// the 2 mm plate is all shell; the others have 1, 2 and 3 mm of sparse infill between the shells.
const THICK_AT: [number, number, number][] = [[-65, -65, 2], [65, -65, 3], [-65, 65, 4], [65, 65, 5]];
const THICK = () => session('THICK', () => boxes(THICK_AT.map(([x, y, t]) => [x - 60, y - 60, 0, x + 60, y + 60, t])));

type Kind = 'bar' | 'block' | 'plate';
/** rect: the piece's footprint on the plate, [x0, x1, y0, y1] mm */
interface Piece { kind: Kind; rect: [number, number, number, number]; scan: number; name?: string }
export interface Run {
  id: string; mat: string; filament: string; pieces: Piece[];
  sess: (o: RunOptions) => WarpSession;
  set: (s: SimSettings, o: RunOptions) => void;
  /** a run measured its own way (the drawer) */
  custom?: (o: RunOptions, ov: Overrides, res: Res) => Row[];
  /** a layout not yet printed (no scans): only for scoring candidate test prints, never in a fit */
  candidate?: boolean;
}
const asaRun = (n: number, room: number, bed: number, heater: boolean, barScan: number, blockScan: number): Run => ({
  id: `ASA${n}`, mat: 'ASA', filament: 'Bambu ASA @BBL H2D 0.4 nozzle', sess: ASA,
  pieces: [{ kind: 'bar', rect: [-100, 100, -55, -35], scan: barScan }, { kind: 'block', rect: [-75, 75, 35, 55], scan: blockScan }],
  // swapped: that filament's own bed
  set: (s, o) => { s.temps.room = room; if (!o.swap?.[`ASA${n}`]) s.temps.bed = bed; if (!heater) s.temps.chamberTarget = 0; },
});
// scanned results, mm (the plates' mid-thickness figure, which takes the thickness variation out)
export const RUNS: Run[] = [
  asaRun(1, 24.2, 100, true, -0.53, 0.03),
  asaRun(2, 26.1, 100, false, -0.83, 0.11),
  asaRun(3, 25.6, 90, false, -0.73, 0.37),
  asaRun(4, 25.6, 85, false, -0.52, 0.70),
  { id: 'ASA5', mat: 'ASA', filament: 'Bambu ASA @BBL H2D 0.4 nozzle', sess: THIN,
    pieces: [{ kind: 'bar', name: 'flat4', rect: [-100, 100, -90, -70], scan: -0.49 }, { kind: 'bar', name: 'ribbed8', rect: [-100, 100, -10, 10], scan: -0.32 },
      { kind: 'bar', name: 'flat8', rect: [-100, 100, 70, 90], scan: -0.35 }],
    set: (s) => { s.temps.room = 27; s.temps.bed = 100; } },
  { id: 'PLA1', mat: 'PLA', filament: 'Bambu PLA Basic @BBL H2D', sess: (o) => PP(o.tower),
    pieces: [{ kind: 'bar', rect: [-100, 100, -100, -80], scan: -0.33 }, { kind: 'plate', rect: [-75, 75, -30, 120], scan: -0.15 }],
    set: (s) => { s.temps.room = 25.6; } },
  { id: 'PETG2', mat: 'PETG', filament: 'Bambu PETG Basic @BBL H2D 0.4 nozzle', sess: (o) => PP(o.tower),
    pieces: [{ kind: 'bar', rect: [-100, 100, -100, -80], scan: -0.24 }, { kind: 'plate', rect: [-75, 75, -30, 120], scan: -0.45 }],
    set: (s) => { s.temps.room = 25; } }, // room not logged
  // the plate-thickness series, taken off at a 48 °C bed
  { id: 'PETG3', mat: 'PETG', filament: 'Bambu PETG Basic @BBL H2D 0.4 nozzle', sess: THICK,
    pieces: THICK_AT.map(([x, y, t], i) => ({ kind: 'plate' as const, name: `t${t}`, rect: [x - 60, x + 60, y - 60, y + 60] as [number, number, number, number], scan: [-0.05, -0.37, -0.30, -0.23][i] })),
    set: (s) => { s.temps.room = 25; s.calib.removeBedC = 48; } }, // room not logged
  // the same print again, left on the plate and taken off 94 min after it ended
  { id: 'PETG3b', mat: 'PETG', filament: 'Bambu PETG Basic @BBL H2D 0.4 nozzle', sess: THICK,
    pieces: THICK_AT.map(([x, y, t], i) => ({ kind: 'plate' as const, name: `t${t}`, rect: [x - 60, x + 60, y - 60, y + 60] as [number, number, number, number], scan: [0.07, -0.28, -0.22, -0.13][i] })),
    set: (s) => { s.temps.room = 25; s.calib.removeBedC = 0; s.calib.removeMin = 94; } },
  // the plate-thickness print in PLA (run 4), taken off at a 34 °C bed about 55 min after it ended
  { id: 'PLA4', mat: 'PLA', filament: 'Bambu PLA Basic @BBL H2D', sess: THICK,
    pieces: THICK_AT.map(([x, y, t], i) => ({ kind: 'plate' as const, name: `t${t}`, rect: [x - 60, x + 60, y - 60, y + 60] as [number, number, number, number], scan: [-0.17, -0.17, -0.08, -0.05][i] })),
    set: (s) => { s.temps.room = 25; s.calib.removeBedC = 34; } },
  { id: 'ABS1', mat: 'ABS', filament: 'Bambu ABS @BBL H2D', sess: ASA, pieces: [], set: () => {},
    custom: (o, ov, res) => drawerRows(o, ov, res) },
  // candidate: the bar-height series in PLA (swap it for the other filaments); scans 0 = not printed
  { id: 'HEIGHTS', mat: 'PLA', filament: 'Bambu PLA Basic @BBL H2D', sess: HEIGHTS, candidate: true,
    pieces: [{ kind: 'bar', name: 'h3', rect: [-100, 100, -90, -70], scan: 0 }, { kind: 'bar', name: 'h6', rect: [-100, 100, -10, 10], scan: 0 },
      { kind: 'bar', name: 'h12', rect: [-100, 100, 70, 90], scan: 0 }],
    set: (s) => { s.temps.room = 25; } },
  // candidate: the plate-thickness series, in PETG (swap it for the other filaments)
  { id: 'THICK', mat: 'PETG', filament: 'Bambu PETG Basic @BBL H2D 0.4 nozzle', sess: THICK, candidate: true,
    pieces: THICK_AT.map(([x, y, t]) => ({ kind: 'plate' as const, name: `t${t}`, rect: [x - 60, x + 60, y - 60, y + 60] as [number, number, number, number], scan: 0 })),
    set: (s) => { s.temps.room = 25; } },
];
/** The runs a pass includes: the drawer only when its project is given; never a candidate layout. */
export const runIds = (o: RunOptions) => RUNS.filter((r) => !r.candidate && (!r.custom || o.drawer)).map((r) => r.id);

function merge(dst: any, src: any) {
  for (const k of Object.keys(src)) {
    if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k])) merge(dst[k], src[k]);
    else dst[k] = src[k];
  }
}
const FILAMENT: Record<string, string> = { ASA: 'Bambu ASA @BBL H2D 0.4 nozzle', PLA: 'Bambu PLA Basic @BBL H2D', PETG: 'Bambu PETG Basic @BBL H2D 0.4 nozzle' };
export function settings(run: Run, ov: Overrides, res: Res, o: RunOptions): SimSettings {
  const swap = o.swap?.[run.id];
  const s = buildSettings('H2D', swap ? FILAMENT[swap] : run.filament, '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimType = 'none';
  s.process.infill = 0.10; // the process all six plates printed with: 10% gyroid, 5 bottom layers
  s.process.bottomLayers = 5;
  s.resolution = res;
  run.set(s, o);
  Object.assign(s.calib, ov.calib ?? {});
  Object.assign(s.process, ov.proc ?? {});
  const mat = swap || run.mat;
  if (ov.mat?.[mat]) merge(s.material, ov.mat[mat]);
  if (ov.set) merge(s, ov.set);
  return s;
}

/**
 * One piece's bottom after removal, levelled; ends (or corners) minus middle. The bottom is sampled every
 * millimetre over the piece's own footprint, between the nodes of the element under each point, as the scan
 * sees the real part: the nodes of a voxel at the outline can stand up to a voxel past the real edge, where
 * the curl is larger, by how far depending on where the grid falls.
 */
export function measure(r: SimResult, kind: Kind, [x0, x1, y0, y1]: [number, number, number, number]) {
  const { nx, ny, dx, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const bottom = new Map<number, number>(); // grid node -> uz after removal
  r.nodes.forEach((g, i) => { if (g < NX * NY) bottom.set(g, r.dispAfter[3 * i + 2]); });
  const pts: { x: number; y: number; after: number }[] = [];
  for (let y = y0 + 0.5; y < y1; y++) for (let x = x0 + 0.5; x < x1; x++) {
    const fx = (x - origin[0]) / dx, fy = (y - origin[1]) / dx, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
    const z00 = bottom.get(i + NX * j), z10 = bottom.get(i + 1 + NX * j), z01 = bottom.get(i + NX * (j + 1)), z11 = bottom.get(i + 1 + NX * (j + 1));
    if (z00 === undefined || z10 === undefined || z01 === undefined || z11 === undefined) continue;
    pts.push({ x, y, after: (1 - v) * ((1 - u) * z00 + u * z10) + v * ((1 - u) * z01 + u * z11) });
  }
  const n = pts.length;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  for (const p of pts) { sx += p.x; sy += p.y; sxx += p.x * p.x; syy += p.y * p.y; sxy += p.x * p.y; sz += p.after; sxz += p.x * p.after; syz += p.y * p.after; }
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], rhs = [sxz, syz, sz];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  const [a, b, c] = [0, 1, 2].map((k) => det(M.map((row, i) => row.map((v, j) => (j === k ? rhs[i] : v)))) / D);
  const res = pts.map((p) => p.after - (a * p.x + b * p.y + c));
  const cx = (x0 + x1) / 2, cy = (y0 + y1) / 2;
  const mean = (f: (i: number) => boolean) => {
    let s = 0, k = 0;
    for (let i = 0; i < n; i++) if (f(i)) { s += res[i]; k++; }
    return k ? s / k : 0;
  };
  const hx = (x1 - x0) / 2, hy = (y1 - y0) / 2; // the outer 10 mm: a bar's ends, a plate's corner squares
  const mid = (i: number) => Math.hypot(pts[i].x - cx, kind === 'plate' ? pts[i].y - cy : 0) <= 10;
  const end = kind === 'plate'
    ? (i: number) => Math.abs(pts[i].x - cx) >= hx - 10 && Math.abs(pts[i].y - cy) >= hy - 10
    : (i: number) => Math.abs(pts[i].x - cx) >= hx - 10;
  return mean(end) - mean(mid);
}

/** One run with these overrides at this resolution: a row per piece. */
export function evalRun(id: string, ov: Overrides, res: Res, o: RunOptions = {}): Row[] {
  const run = RUNS.find((r) => r.id === id);
  if (!run) throw new Error(`no run ${id}`);
  if (run.custom) return run.custom(o, ov, res);
  const s = settings(run, ov, res, o);
  if (o.release && id !== 'PETG3b') throw Error('Paired cooldown study expects PETG3b');
  const cd = o.release && cooldownTrial(s, o.release, run.pieces.map(p => p.rect));
  const sweep = cd ? [48, coolDownBed(s, s.calib.removeMin * 60)] : undefined;
  const r = run.sess(o).run(s, undefined, true, sweep, o.spectrum && maxwell(o.spectrum),
    o.bridge && bridgeTrial(id, o.bridge), o.history, cd?.trial);
  const label = o.swap?.[run.id] ? `${run.id} as ${o.swap[run.id]}` : run.id;
  return run.pieces.map((p, i) => ({ id: label, mat: run.mat, kind: p.name ?? p.kind, model: measure(r, p.kind, p.rect), scan: p.scan,
    ...(cd ? { cooldown: { warm: measure({ ...r, dispAfter: cd.shapes[0] }, p.kind, p.rect),
      warmMin: r.removal![0].coolTime / 60, trace: cd.traces[i] } } : {}),
    chamber: r.metrics.chamberTemp, minutes: r.metrics.printTime / 60, coolMin: r.metrics.coolTime / 60,
    ...(o.profile ? { profile: { ms: r.timings, voxels: r.voxels.length, nodes: r.nodes.length, dz: r.grid.dz } } : {}) }));
}

export const rms = (rows: Row[]) => (rows.length ? Math.sqrt(rows.reduce((s, r) => s + (r.model - r.scan) ** 2, 0) / rows.length) : NaN);

// The ABS drawer front as abs-drawer-h2d/bow.ts models it: a 410 x 237 panel, 14 deep, its 5 mm smooth skin and
// the ribs behind it as boxes, printed with plate 7's settings from the project. Measured as the scans were: the
// smooth face's bow in three rows (ends minus centre, + = concave; scans: the mean of the front- and back-face
// scans) and the bottom edge's curl after removal (ends minus middle; scans 0.8-1.0). The box model simplifies the
// ribs, so its numbers are a stand-in for the real part's.
const L = 205, DX = 175, DY = 160;
const DRAWER_BOXES = [
  [-L, 2, 0, L, 7, 237], [-L, -7, 0, L, 2, 10], [-L, -7, 56, L, 2, 86], [-L, -7, 222, L, 2, 237],
  [-L, -7, 0, -190, 2, 237], [190, -7, 0, L, 2, 237], [-L, -7, 0, -155, 2, 56], [155, -7, 0, L, 2, 56], [-28, -7, 0, 28, 2, 237],
].map((b) => [DX + b[0], DY + b[1], b[2], DX + b[3], DY + b[4], b[5]]);
const DRAWER_SCAN = { bottom: -0.41, middle: -0.41, top: -0.52, curl: 0.9 };
let drawerBase: SimSettings | null = null;
async function loadDrawer(path: string) {
  const { readPlate } = await import('./abs-drawer-h2d/place');
  return readPlate(path, 7).settings;
}
/** Read the drawer project's settings once (call before evalRun on ABS1). */
export async function prepareDrawer(o: RunOptions) {
  if (o.drawer && !drawerBase) drawerBase = await loadDrawer(o.drawer);
}
function drawerRows(o: RunOptions, ov: Overrides, res: Res): Row[] {
  if (!drawerBase) throw new Error('prepareDrawer() first');
  const s: SimSettings = structuredClone(drawerBase);
  s.resolution = res;
  s.temps.room = 25;
  Object.assign(s.calib, ov.calib ?? {});
  Object.assign(s.process, ov.proc ?? {});
  if (ov.mat?.ABS) merge(s.material, ov.mat.ABS);
  if (ov.set) merge(s, ov.set);
  const r = session('DRAWER', () => boxes(DRAWER_BOXES)).run(s, undefined, true, undefined, o.spectrum && maxwell(o.spectrum));
  const { nx, ny, dx, dz, origin } = r.grid, NX = nx + 1, NY = ny + 1;
  const xyz = (g: number) => [origin[0] + (g % NX) * dx - DX, origin[1] + (Math.floor(g / NX) % NY) * dx - DY, Math.floor(g / (NX * NY)) * dz];
  const front = new Map<string, number>();
  r.nodes.forEach((g, i) => { const [x, y, z] = xyz(g); const k = `${x.toFixed(2)},${z.toFixed(2)}`; const j = front.get(k); if (j === undefined || xyz(r.nodes[j])[1] < y) front.set(k, i); });
  const band: Record<string, [number, number]> = { bottom: [0, 40], middle: [100, 140], top: [195, 237] };
  const meta = { chamber: r.metrics.chamberTemp, minutes: r.metrics.printTime / 60, coolMin: r.metrics.coolTime / 60 };
  const out: Row[] = [];
  for (const [name, [z0, z1]] of Object.entries(band)) {
    let e = 0, ne = 0, c = 0, nc = 0;
    for (const i of front.values()) {
      const [x, , z] = xyz(r.nodes[i]); if (z < z0 || z > z1) continue;
      const uy = r.dispAfter[3 * i + 1];
      if (Math.abs(x) > 170) { e += uy; ne++; } else if (Math.abs(x) < 35) { c += uy; nc++; }
    }
    out.push({ id: 'ABS1', mat: 'ABS', kind: `bow ${name}`, model: e / ne - c / nc, scan: DRAWER_SCAN[name as keyof typeof DRAWER_SCAN], ...meta });
  }
  const pts: number[][] = [];
  r.nodes.forEach((g, i) => { const [x, , z] = xyz(g); if (z <= 1e-6) pts.push([x, r.dispAfter[3 * i + 2]]); });
  const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, mz = pts.reduce((a, p) => a + p[1], 0) / n;
  const k = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - mz), 0) / pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
  const res2 = pts.map((p) => [p[0], p[1] - mz - k * (p[0] - mx)]);
  const mean = (f: (x: number) => boolean) => { const q = res2.filter((p) => f(p[0])); return q.reduce((a, p) => a + p[1], 0) / q.length; };
  out.push({ id: 'ABS1', mat: 'ABS', kind: 'curl', model: mean((x) => Math.abs(x) > 185) - mean((x) => Math.abs(x) < 20), scan: DRAWER_SCAN.curl, ...meta });
  return out;
}
