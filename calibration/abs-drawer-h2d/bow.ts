// What makes WarpSim bow the drawer front sideways, one thing at a time, on a box model of the panel laid along x
// (the real part's ribs, simplified: see SHAPES), printed with plate 7's settings read from the project.
// Run from the repo root: npx vite-node calibration/abs-drawer-h2d/bow.ts "<project.3mf>"
// Options (environment): SHAPE=ribbed|slab14|skin5|ribsfront (default ribbed), RES=normal, CAL='{"buildStep":0}',
// MAT='{"relaxTau0":0}' (material overrides), SET='{"temps":{"chamberTarget":0}}' (settings, merged), TAG=label.
// Prints one JSON line: the bow of the smooth (+y) face after removal in three rows (ends minus centre, mm,
// + = the ends stand out: a concave face; the scans have it about -0.4), the bottom edge's curl after removal (ends
// minus middle, mm; the scan +0.8 to +1.0) and the most lift on the plate (seen: about 1 mm or more).
import { WarpSession } from '../../src/sim/warp';
import type { MeshData, SimResult } from '../../src/sim/types';
import { readPlate } from './place';

function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
// The panel, 410 long (x), 14 deep (y from -7 to 7), 237 tall, centred on the H2D plate (175, 160).
// Smooth face at y = +7; the 5 mm skin is y 2..7; the ribs stand out behind it to y = -7:
// along the bottom (z 0-10), across at z 56-86, along the top (z 222-237); at the ends (|x| > 190, and > 155 up to
// z 56) and down the middle (|x| < 28). Overlapping boxes are fine: the voxeliser fills their union.
const L = 205, X = 175, Y = 160;
const at = (b: number[]) => [X + b[0], Y + b[1], b[2], X + b[3], Y + b[4], b[5]];
const ribsBack = [
  [-L, -7, 0, L, 2, 10], [-L, -7, 56, L, 2, 86], [-L, -7, 222, L, 2, 237],
  [-L, -7, 0, -190, 2, 237], [190, -7, 0, L, 2, 237], [-L, -7, 0, -155, 2, 56], [155, -7, 0, L, 2, 56], [-28, -7, 0, 28, 2, 237],
];
const SHAPES: Record<string, number[][]> = {
  ribbed: [[-L, 2, 0, L, 7, 237], ...ribsBack],
  slab14: [[-L, -7, 0, L, 7, 237]],
  skin5: [[-L, 2, 0, L, 7, 237]],
  // mirrored through y = 0: the ribs on the +y side, the face measured; a bow made by the ribs turns round
  ribsfront: [[-L, 2, 0, L, 7, 237], ...ribsBack].map((b) => [b[0], -b[4], b[2], b[3], -b[1], b[5]]),
};
const shape = process.env.SHAPE || 'ribbed';
const rp = readPlate(process.argv[2], 7);
const s = rp.settings;
s.resolution = (process.env.RES as any) || 'normal';
s.temps.room = 25;
const merge = (d: any, o: any) => { for (const k of Object.keys(o)) { if (o[k] && typeof o[k] === 'object' && !Array.isArray(o[k])) merge(d[k], o[k]); else d[k] = o[k]; } };
Object.assign(s.calib, JSON.parse(process.env.CAL || '{}'));
Object.assign(s.material, JSON.parse(process.env.MAT || '{}'));
merge(s, JSON.parse(process.env.SET || '{}'));
const t0 = Date.now();
const r: SimResult = new WarpSession(boxes(SHAPES[shape].map(at))).run(s, undefined, true);

const { nx, ny, dx, dz, origin } = r.grid, NX = nx + 1, NY = ny + 1;
const xyz = (g: number) => [origin[0] + (g % NX) * dx - X, origin[1] + (Math.floor(g / NX) % NY) * dx - Y, Math.floor(g / (NX * NY)) * dz];
// the smooth face: for each (x, z) column of nodes, the one furthest towards +y
const front = new Map<string, number>();
r.nodes.forEach((g, i) => { const [x, y, z] = xyz(g); const k = `${x.toFixed(2)},${z.toFixed(2)}`; const j = front.get(k); if (j === undefined || xyz(r.nodes[j])[1] < y) front.set(k, i); });
const rows: Record<string, [number, number]> = { bottom: [0, 40], middle: [100, 140], top: [195, 237] };
const bow: Record<string, number> = {};
for (const [name, [z0, z1]] of Object.entries(rows)) {
  let e = 0, ne = 0, c = 0, nc = 0;
  for (const i of front.values()) {
    const [x, , z] = xyz(r.nodes[i]); if (z < z0 || z > z1) continue;
    const uy = r.dispAfter[3 * i + 1];
    if (Math.abs(x) > 170) { e += uy; ne++; } else if (Math.abs(x) < 35) { c += uy; nc++; }
  }
  bow[name] = +(e / ne - c / nc).toFixed(3);
}
// bottom edge after removal: z of the bottom nodes, tilt taken out, ends minus middle; and lift on the bed
const pts: number[][] = [];
let lift = 0;
r.nodes.forEach((g, i) => { const [x, , z] = xyz(g); if (z > 1e-6) return; pts.push([x, r.dispAfter[3 * i + 2]]); lift = Math.max(lift, r.dispOnBed[3 * i + 2]); });
const n = pts.length, mx = pts.reduce((a, p) => a + p[0], 0) / n, mz = pts.reduce((a, p) => a + p[1], 0) / n;
const k = pts.reduce((a, p) => a + (p[0] - mx) * (p[1] - mz), 0) / pts.reduce((a, p) => a + (p[0] - mx) ** 2, 0);
const res = pts.map((p) => [p[0], p[1] - mz - k * (p[0] - mx)]);
const mean = (f: (x: number) => boolean) => { const q = res.filter((p) => f(p[0])); return q.reduce((a, p) => a + p[1], 0) / q.length; };
const curl = mean((x) => Math.abs(x) > 185) - mean((x) => Math.abs(x) < 20);
const m = r.metrics;
console.log(JSON.stringify({ tag: process.env.TAG || shape, shape, res: s.resolution, dx: +dx.toFixed(2), dz: +dz.toFixed(2), secs: Math.round((Date.now() - t0) / 1000),
  bow, curl: +curl.toFixed(3), lift: +lift.toFixed(3), peel: +m.peelRisk.toFixed(2), letGo: +m.detachedFraction.toFixed(2), flat: +m.flatnessAfter.toFixed(3) }));
