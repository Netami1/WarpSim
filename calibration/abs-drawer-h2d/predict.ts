// WarpSim's prediction for plate 7 of the "Bambu Station L Drawer Fronts" project (the bottom drawer's left
// front panel, ABS), read straight from the project: the part where the slicer has it, the project's settings
// applied the way the app applies them (Bambu ABS @BBL H2D, textured PEI at 100 °C, chamber 65 °C, 10 mm brim).
// Run from the repo root: npx vite-node calibration/abs-drawer-h2d/predict.ts <project.3mf>
// Options (environment): RES=fast|normal|fine (default normal), ROOM=25, PLATE=7, CAL='{...}' (calibration
// overrides), REMOVE=27 (bed °C at removal), TAG=name (names the outputs), OUT=calibration/abs-drawer-h2d/_work (where the predicted shape goes; never committed).
//
// The panel stands on its long edge, set diagonally across the plate. Its frame here: u along the bottom edge
// (0 at the end nearer the plate's front-left), v through the panel (the face normal), z up.
// Written to OUT:
//   predicted <res>.stl       the part after removal and cool-down, moved by WarpSim's displacement (1x)
//   predicted <res> x20.stl   the same, displacement exaggerated 20x, for looking at
//   predicted <res>.json      per surface vertex: position, normal, displacement after removal and on the bed,
//                             and the frame; the deviation a scan is compared with
import { mkdirSync, writeFileSync } from 'node:fs';
import { WarpSession } from '../../src/sim/warp';
import { buildWarpMesh, warpAt } from '../../src/ui/meshwarp';
import { readPlate, writeSTL } from './place';

const path = process.argv[2];
const plate = Number(process.env.PLATE || 7);
const rp = readPlate(path, plate);
const s = rp.settings;
s.resolution = (process.env.RES as any) || 'normal';
const tag = process.env.TAG || s.resolution;
s.temps.room = Number(process.env.ROOM || 25);
Object.assign(s.calib, JSON.parse(process.env.CAL || '{}'));
const out = process.env.OUT || 'calibration/abs-drawer-h2d/_work';
mkdirSync(out, { recursive: true });
const mesh = rp.mesh;
const t0 = Date.now();
// REMOVE=27: take it off once the bed has cooled to this (°C); the default is WarpSim's usual removal point
const removeAt = process.env.REMOVE ? [Number(process.env.REMOVE)] : undefined;
const r = new WarpSession(mesh).run(s, undefined, true, removeAt);
const secs = (Date.now() - t0) / 1000;
const m = r.metrics, f2 = (v: number) => v.toFixed(2), sg = (v: number, d = 2) => (v >= 0 ? '+' : '') + v.toFixed(d);

console.log(`plate ${plate}: ${rp.parts.map((p) => p.name).join(', ')}; ${s.resolution} (voxel ${f2(r.grid.dx)} x ${f2(r.grid.dz)} mm, ${r.voxels.length} voxels, ${secs.toFixed(0)} s)`);
console.log(`settings: ${s.printer.id}, ${s.filamentType} (${rp.summary.find((x) => x.startsWith('filament')) ?? '?'}), plate ${s.bed.plate} ${s.temps.bed} °C, nozzle ${s.temps.nozzle}/${s.temps.nozzleFirst} °C, chamber target ${s.temps.chamberTarget} °C, room ${s.temps.room} °C`);
console.log(`  layer ${s.process.layerHeight}/${s.process.firstLayerHeight} mm, walls ${s.process.wallLoops}, top/bottom ${s.process.topLayers}/${s.process.bottomLayers}, infill ${Math.round(100 * s.process.infill)}%, brim ${s.process.brimType} ${s.process.brimWidth} mm`);
console.log(`  fans ${s.cooling.fanMin}-${s.cooling.fanMax}%, aux ${s.cooling.auxFan}%, off for ${s.cooling.closeFanFirstLayers} layers, chamber fan ${JSON.stringify({ mode: (s.cooling as any).chamberFan, exhaust: (s.cooling as any).exhaustFan })}`);
console.log(`peel risk ${f2(m.peelRisk)}, first layer let go ${(100 * m.detachedFraction).toFixed(0)}%, runaway ${m.runaway}, off the bed ${m.offBed}`);
console.log(`lift on the bed ${f2(m.maxLiftOnBed)} mm; after removal: bottom flatness ${f2(m.flatnessAfter)} mm, rock ${m.rockAfter.toFixed(3)} mm, most movement ${f2(m.maxDispAfter)} mm`);
console.log(`print ${(m.printTime / 3600).toFixed(1)} h, chamber ${m.chamberTemp.toFixed(0)} °C, taken off after ${(m.coolTime / 60).toFixed(0)} min`);
for (const w of r.warnings) console.log('warning: ' + w);

// ---- the panel's frame, from the footprint (vertices within 0.5 mm of the plate)
const P = mesh.positions;
let cx = 0, cy = 0, n0 = 0, zTop = 0;
for (let k = 0; k < P.length; k += 3) { zTop = Math.max(zTop, P[k + 2]); if (P[k + 2] < 0.5) { cx += P[k]; cy += P[k + 1]; n0++; } }
cx /= n0; cy /= n0;
let sxx = 0, sxy = 0, syy = 0;
for (let k = 0; k < P.length; k += 3) if (P[k + 2] < 0.5) { const x = P[k] - cx, y = P[k + 1] - cy; sxx += x * x; sxy += x * y; syy += y * y; }
const th = 0.5 * Math.atan2(2 * sxy, sxx - syy);
let U = [Math.cos(th), Math.sin(th)];
if (U[0] < 0) U = [-U[0], -U[1]]; // u runs towards +x
const V = [-U[1], U[0]];
const toU = (x: number, y: number) => (x - cx) * U[0] + (y - cy) * U[1], toV = (x: number, y: number) => (x - cx) * V[0] + (y - cy) * V[1];
let uMin = Infinity, uMax = -Infinity, vMin = Infinity, vMax = -Infinity;
for (let k = 0; k < P.length; k += 3) { const u = toU(P[k], P[k + 1]), v = toV(P[k], P[k + 1]); uMin = Math.min(uMin, u); uMax = Math.max(uMax, u); vMin = Math.min(vMin, v); vMax = Math.max(vMax, v); }
const L = uMax - uMin;
console.log(`panel: ${L.toFixed(1)} long x ${(vMax - vMin).toFixed(1)} thick (overall) x ${zTop.toFixed(1)} tall; u along (${U.map((x) => x.toFixed(3))}) from (${(cx + uMin * U[0]).toFixed(1)}, ${(cy + uMin * U[1]).toFixed(1)}), v = (${V.map((x) => x.toFixed(3))})`);

// ---- on the bed: the bottom's lift along the edge
const { nx, ny, dx, dz, origin } = r.grid; const NX = nx + 1, NY = ny + 1;
const nb = 12, liftBin = new Array(nb).fill(0), offBin = new Array(nb).fill(0), cntBin = new Array(nb).fill(0);
let peak = { lift: 0, u: 0, v: 0 };
r.nodes.forEach((g, i) => {
  if (!r.bedState[i]) return;
  const x = origin[0] + (g % NX) * dx, y = origin[1] + (Math.floor(g / NX) % NY) * dx;
  const u = toU(x, y) - uMin, b = Math.min(nb - 1, Math.max(0, Math.floor((u / L) * nb)));
  const lift = r.dispOnBed[3 * i + 2];
  cntBin[b]++; if (r.bedState[i] === 2) offBin[b]++; liftBin[b] = Math.max(liftBin[b], lift);
  if (lift > peak.lift) peak = { lift, u, v: toV(x, y) };
});
console.log(`on the bed at the end of the print, along the bottom edge (u from 0 to ${L.toFixed(0)} mm, ${nb} stations): most lift mm / % let go`);
console.log('  ' + liftBin.map((l, b) => `${(((b + 0.5) * L) / nb).toFixed(0)}:${f2(l)}/${cntBin[b] ? ((100 * offBin[b]) / cntBin[b]).toFixed(0) : '-'}%`).join('  '));
console.log(`  peak ${f2(peak.lift)} mm at u = ${peak.u.toFixed(0)} mm`);

// ---- after removal: the part's surface moved by the field, with and without a best-fit (as a scan is aligned)
const voxMap = new Int32Array(nx * ny * (r.grid.nz)).fill(-1); r.voxels.forEach((g, v) => { voxMap[g] = v; });
const nodeMap = new Int32Array(NX * NY * (r.grid.nz + 1)).fill(-1); r.nodes.forEach((g, i) => { nodeMap[g] = i; });
const wm = buildWarpMesh(mesh, r, nodeMap, voxMap);
const nv = wm.pos.length / 3;
const dA = new Float32Array(3 * nv), dB = new Float32Array(3 * nv), d = [0, 0, 0];
for (let v = 0; v < nv; v++) {
  warpAt(wm, r.dispAfter, v, d); dA.set(d, 3 * v);
  warpAt(wm, r.dispOnBed, v, d); dB.set(d, 3 * v);
}
const Pd = new Float32Array(3 * nv), Px = new Float32Array(3 * nv);
for (let k = 0; k < 3 * nv; k++) { Pd[k] = wm.pos[k] + dA[k]; Px[k] = wm.pos[k] + 20 * dA[k]; }
writeSTL(`${out}/predicted ${tag}.stl`, Pd, wm.index);
writeSTL(`${out}/predicted ${tag} x20.stl`, Px, wm.index);

// best fit of the displacement by a small rigid motion (t + w x p), optionally with an even scale: least squares
function solve(A: number[][], b: number[]) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let q = c + 1; q < n; q++) if (Math.abs(M[q][c]) > Math.abs(M[p][c])) p = q;
    [M[c], M[p]] = [M[p], M[c]];
    for (let q = 0; q < n; q++) if (q !== c) { const k = M[q][c] / M[c][c]; for (let j = c; j <= n; j++) M[q][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
const C = [cx, cy, zTop / 2];
function bestFit(scale: boolean) {
  const nP = scale ? 7 : 6, A = Array.from({ length: nP }, () => new Array(nP).fill(0)), b = new Array(nP).fill(0);
  const rows = (v: number) => {
    const p = [wm.pos[3 * v] - C[0], wm.pos[3 * v + 1] - C[1], wm.pos[3 * v + 2] - C[2]];
    // displacement model: t + w x p (+ s p); one row per component
    const R = [[1, 0, 0, 0, p[2], -p[1]], [0, 1, 0, -p[2], 0, p[0]], [0, 0, 1, p[1], -p[0], 0]];
    if (scale) R.forEach((row, a) => row.push(p[a]));
    return R;
  };
  for (let v = 0; v < nv; v += 3) rows(v).forEach((row, a) => { for (let i = 0; i < nP; i++) { b[i] += row[i] * dA[3 * v + a]; for (let j = 0; j < nP; j++) A[i][j] += row[i] * row[j]; } });
  const x = solve(A, b);
  const res = new Float32Array(3 * nv);
  for (let v = 0; v < nv; v++) rows(v).forEach((row, a) => { let fit = 0; for (let i = 0; i < nP; i++) fit += row[i] * x[i]; res[3 * v + a] = dA[3 * v + a] - fit; });
  return { x, res };
}
const fitR = bestFit(false), fitS = bestFit(true);
const nDev = (res: Float32Array, v: number) => res[3 * v] * wm.nrm[3 * v] + res[3 * v + 1] * wm.nrm[3 * v + 1] + res[3 * v + 2] * wm.nrm[3 * v + 2];
const rms = (res: Float32Array) => { let q = 0; for (let v = 0; v < nv; v++) q += nDev(res, v) ** 2; return Math.sqrt(q / nv); };
console.log(`after removal, best-fit to the model: rigid rms ${f2(rms(fitR.res))} mm; with an even scale (${sg(100 * fitS.x[6], 3)}%) rms ${f2(rms(fitS.res))} mm`);

// regions of the panel's big faces: 3 x 3 over (u, z), each face (front: +v normal, back: -v normal)
const ub = (u: number) => (u < L / 6 ? 0 : u > (5 * L) / 6 ? 2 : u > L / 3 && u < (2 * L) / 3 ? 1 : -1);
const zb = (z: number) => (z < zTop / 6 ? 0 : z > (5 * zTop) / 6 ? 2 : z > zTop / 3 && z < (2 * zTop) / 3 ? 1 : -1);
const rowName = ['bottom', 'middle', 'top'], colName = ['end u=0', 'centre', `end u=${L.toFixed(0)}`];
function regions(label: string, val: (v: number) => number) {
  for (const side of [1, -1]) {
    const sum = Array.from({ length: 3 }, () => [0, 0, 0]), cnt = Array.from({ length: 3 }, () => [0, 0, 0]);
    for (let v = 0; v < nv; v++) {
      const nvv = wm.nrm[3 * v] * V[0] + wm.nrm[3 * v + 1] * V[1];
      if (nvv * side < 0.9) continue;
      const u = toU(wm.pos[3 * v], wm.pos[3 * v + 1]) - uMin, i = ub(u), j = zb(wm.pos[3 * v + 2]);
      if (i < 0 || j < 0) continue;
      sum[j][i] += val(v); cnt[j][i]++;
    }
    console.log(`  ${label}, ${side > 0 ? 'front (+v)' : 'back (-v)'} face, mean normal deviation mm (+ = outward):`);
    for (const j of [2, 1, 0]) console.log(`    ${rowName[j].padEnd(6)} ` + [0, 1, 2].map((i) => `${colName[i]} ${cnt[j][i] ? sg(sum[j][i] / cnt[j][i]) : '  -  '}`).join('   '));
  }
}
regions('rigid best fit', (v) => nDev(fitR.res, v));
regions('rigid + even scale', (v) => nDev(fitS.res, v));
// the bottom and top edges after removal: z of the bottom face and the top face along u (rigid best fit)
for (const [name, want] of [['bottom face', -1], ['top face', 1]] as const) {
  const bins = 10, sum = new Array(bins).fill(0), cnt = new Array(bins).fill(0);
  for (let v = 0; v < nv; v++) {
    if (wm.nrm[3 * v + 2] * want < 0.9) continue;
    if (want < 0 && wm.pos[3 * v + 2] > 0.5) continue;
    if (want > 0 && wm.pos[3 * v + 2] < zTop - 15) continue;
    const u = toU(wm.pos[3 * v], wm.pos[3 * v + 1]) - uMin, b = Math.min(bins - 1, Math.floor((u / L) * bins));
    sum[b] += fitR.res[3 * v + 2]; cnt[b]++;
  }
  console.log(`  ${name} height along u after removal (rigid best fit), mm: ` + sum.map((s, b) => (cnt[b] ? sg(s / cnt[b]) : '-')).join(' '));
}
// the same face regions straight from the field (no fit): how the part sits after removal with its bottom as it came off
regions('no fit (raw displacement after removal)', (v) => dA[3 * v] * wm.nrm[3 * v] + dA[3 * v + 1] * wm.nrm[3 * v + 1] + dA[3 * v + 2] * wm.nrm[3 * v + 2]);

const r4 = (x: number) => Math.round(x * 1e4) / 1e4;
writeFileSync(`${out}/predicted ${tag}.json`, JSON.stringify({
  note: 'WarpSim prediction, plate ' + plate + ', derived from third-party geometry: do not commit',
  settings: { res: s.resolution, tag, voxel: [r.grid.dx, r.grid.dz], room: s.temps.room, bed: s.temps.bed, chamber: s.temps.chamberTarget, calib: s.calib },
  metrics: m, frame: { centre: [cx, cy], u: U, v: V, uMin, length: L, height: zTop },
  fit: { rigid: fitR.x, scaled: fitS.x, rmsRigid: rms(fitR.res), rmsScaled: rms(fitS.res) },
  // x y z, nx ny nz, displacement after removal xyz, on the bed xyz (every vertex of the split surface mesh)
  vertices: Array.from({ length: nv }, (_, v) => [...wm.pos.slice(3 * v, 3 * v + 3), ...wm.nrm.slice(3 * v, 3 * v + 3), ...dA.slice(3 * v, 3 * v + 3), ...dB.slice(3 * v, 3 * v + 3)].map(r4)),
}));
console.log(`wrote ${out}/predicted ${tag}.stl, ... x20.stl, ... .json (${nv} vertices)`);
