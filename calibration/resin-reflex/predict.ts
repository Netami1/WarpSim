// WarpSim's prediction for every piece of the resin calibration plates (build.py), on the HeyGears Reflex RS
// with its Sunlu ABS-Like profile. Each piece is checked on its own, from pieces/*.stl, at the printer's pixel.
// Run from the repo root: npx vite-node calibration/resin-reflex/predict.ts
// Options (environment):
//   EXP=1.3            normal exposure, s (run 2 prints plate A at a second exposure)
//   PITCH=0.0297       analysis pixel, mm (default: the Reflex's own)
//   CAL='{"strengthGreen":10,"penetrationDepth":0.1,"criticalDose":1.5,"peelStress":0.02,"cupPressure":0.03}'
//                      resin and film numbers to try instead of the current estimates (cupPressure is reported
//                      through the vented/unvented pairs, see below)
//   ONLY=B_cups        one piece
//   CURL=0             skip the curl solves
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { findResinPrinter } from '../../src/resin/printers';
import { defaultResinSettings } from '../../src/resin/settings';
import { RELEASE } from '../../src/resin/resins';
import { gridFor, layerParts, scanStack, sliceOne, unsupportedSpans, zRanges, type Tris } from '../../src/resin/layerscan';
import { overhangReach } from '../../src/resin/issues';
import { bleedDepth, cureDepth, dose, gapLayers } from '../../src/resin/cure';
import { resinRun } from '../../src/resin/result';
import { CUP_PRESSURE, peelStress } from '../../src/resin/peel';
import { solveCurl, type CurlResult } from '../../src/resin/curl';

const DIR = 'calibration/resin-reflex/pieces';
const s = defaultResinSettings(findResinPrinter('heygears-reflex-rs')!);
s.material = { ...s.material };
const cal = JSON.parse(process.env.CAL || '{}');
for (const k of ['strengthGreen', 'penetrationDepth', 'criticalDose', 'shrinkPrint', 'shrinkPostCure'] as const) if (cal[k] !== undefined) s.material[k] = cal[k];
if (cal.peelStress !== undefined) RELEASE[s.release].peelStress = cal.peelStress;
if (process.env.EXP) s.exposure = Number(process.env.EXP);
s.pitch = Number(process.env.PITCH || (s.printer.pixelUm[0] + s.printer.pixelUm[1]) / 2000);

/** A binary STL as plain xyz triangles. */
function stl(path: string): Tris {
  const b = readFileSync(path), n = b.readUInt32LE(80), P = new Float32Array(9 * n);
  for (let t = 0; t < n; t++) for (let i = 0; i < 9; i++) P[9 * t + i] = b.readFloatLE(84 + 50 * t + 12 + 4 * i);
  return { P, I: null };
}

const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '-');
const reach = overhangReach(s);
console.log(`Reflex RS, ${s.material.name}: layers ${s.layerHeight} mm, exposure ${s.exposure} s (bottom ${s.bottomExposure} s × ${s.bottomLayers}), light ${s.irradiance} mW/cm², lift ${s.liftSpeed} mm/min`);
console.log(`cure depth ${fmt(cureDepth(s.material, dose(s, s.exposure)), 3)} mm, Z-bleed ${fmt(bleedDepth(s, 100, 400), 3)} mm, overhang reach ${fmt(reach)} mm, peel stress ${fmt(peelStress(s), 4)} MPa, green strength ${s.material.strengthGreen} MPa, cup suction ${CUP_PRESSURE} MPa; checked at ${(s.pitch * 1000).toFixed(1)} µm\n`);

function run(t: Tris) {
  const g = gridFor(t, s.pitch, s.layerHeight), gaps = gapLayers(s, g.nLayers);
  const facts = scanStack(t, g, reach / s.pitch, 0, g.nLayers, gaps);
  return { g, facts, gaps, r: resinRun(facts, g, s, reach, gaps) };
}
type Run = ReturnType<typeof run>;
/** The worst load ratio of any piece whose centre is within `rad` mm of (x, y), on layers from z0 to z1 mm. */
function ratioNear({ g, facts, r }: Run, x: number, y: number, rad: number, z0: number, z1: number) {
  let worst = 0;
  for (let k = 0; k < g.nLayers; k++) {
    const z = g.z0 + (k + 0.5) * g.layerHeight;
    if (z < z0 || z > z1) continue;
    const S = facts[k].solid, R = r.loads.ratio[k];
    for (let c = 0; c < S.n; c++) {
      if (!S.area[c]) continue;
      const cx = g.origin[0] + (S.sx[c] / S.area[c]) * g.pitch, cy = g.origin[1] + (S.sy[c] / S.area[c]) * g.pitch;
      if (Math.hypot(cx - x, cy - y) <= rad && R[c] > worst) worst = R[c];
    }
  }
  return worst;
}

// ------------------------------------------------------------------ the pieces (same numbers as build.py)
const RAFT = 1.0, PAD_Z = RAFT + 2.0;
const TIP_D = [0.3, 0.45, 0.6, 0.8], LADDER_S = [0.25, 0.35, 0.5, 0.7, 1.0, 1.4, 2.0], LADDER_STEP = 12;
const CUP_BORE = [12, 16, 20], CUP_WALL = 1.2, CUP_TUBE = 1.5, CUP_Z0 = RAFT + 5, CUP_STEP = 2;
const CUP_ORDER: [number, boolean][] = [[0, false], [0, true], [1, false], [1, true], [2, false], [2, true]];
const LEDGES = [0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.5, 2.0];
// where build.py puts them
const CURL_X = [-40, 0, 40], CURL_Y = 18, WALL_X = [-25, 25], WALL_Y = -8;
const LADDER_AT = [-41, 2], CUPS_AT = [50, 10], LEDGES_AT = [48, -36];
const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8];

const only = process.env.ONLY;
const want = (name: string) => !only || only === name;
const files = readdirSync(DIR).filter((f) => f.endsWith('.stl')).map((f) => f.replace(/\.stl$/, ''));

if (want('B_tip_ladder') && files.includes('B_tip_ladder')) {
  const R = run(stl(join(DIR, 'B_tip_ladder.stl')));
  const step = LADDER_STEP, x0 = LADDER_AT[0] - ((LADDER_S.length - 1) / 2) * step, y0 = LADDER_AT[1] + 1.5 * step;
  console.log('Tip ladder (plate B): each pad is sized to need the column\'s green strength (at 0.009 MPa of pull) to stay on');
  console.log('its one tip. Load ratio of each (above 1 it tears off), and in brackets the green strength it needs, MPa');
  console.log(`| tip \\ column | ${LADDER_S.map((S, c) => `${c + 1}: ${S}`).join(' | ')} |`);
  console.log(`|---|${LADDER_S.map(() => '---').join('|')}|`);
  TIP_D.forEach((d, row) => {
    const cells = LADDER_S.map((_, col) => {
      const q = ratioNear(R, x0 + col * step, y0 - row * step, 1.0, PAD_Z, PAD_Z + 0.3);
      return `${fmt(q)} (${fmt(q * s.material.strengthGreen, 2)})`;
    });
    console.log(`| ${row + 1}: ${d} mm | ${cells.join(' | ')} |`);
  });
  console.log();
}

if (want('B_cups') && files.includes('B_cups')) {
  // the cups stand on the raft (nothing tears): the printer's force curve reads them, each over its own tube's layers
  const R = run(stl(join(DIR, 'B_cups.stl')));
  const xs = [CUPS_AT[0] - 23, CUPS_AT[0], CUPS_AT[0] + 23], h = s.layerHeight, F = R.r.loads.force, sig = R.r.loads.peelStress;
  const layer = (z: number) => Math.round((z - R.g.z0) / h); // index of the layer from z to z + h
  const avg = (k0: number, k1: number) => { let t = 0; for (let k = k0; k < k1; k++) t += F[k] ?? 0; return t / (k1 - k0); };
  console.log(`Cups (plate B), on the raft: the plate's pull layer by layer from the force curve. Over each cup's tube`);
  console.log(`it is the pedestals still printing (read over the gap after it) + the tube's ring + its suction. WarpSim's`);
  console.log(`cups alone, with its suction of ${CUP_PRESSURE} MPa on an unvented bore and the film at ${fmt(sig, 4)} MPa:`);
  console.log('| cup | tube: layers | pull over the tube | gap after: layers | pull over the gap | ring | suction, at 0.05 MPa | cup found |');
  console.log('|---|---|---|---|---|---|---|---|');
  CUP_ORDER.forEach(([bi, vented], j) => {
    const b = CUP_BORE[bi], zt = CUP_Z0 + CUP_STEP * j, ro = b / 2 + CUP_WALL;
    const kt0 = layer(zt), kt1 = layer(zt + CUP_TUBE), kg1 = layer(zt + CUP_STEP);
    const y = CUPS_AT[1] + (vented ? -12.5 : 12.5);
    const found = R.r.issues.cups.some((c) => Math.hypot(c.at[0] - xs[bi], c.at[1] - y) < b / 2 + 1);
    const ring = sig * Math.PI * (ro * ro - (b / 2) ** 2);
    console.log(`| ${bi + 1}${vented ? 'V' : 'N'}: ${b} mm | ${kt0 + 1}–${kt1} | ${fmt(avg(kt0, kt1), 1)} N | ${kt1 + 1}–${kg1} | ${fmt(avg(kt1, kg1), 1)} N | ${fmt(ring, 1)} N | ${vented ? '-' : `${fmt(CUP_PRESSURE * Math.PI * (b / 2) ** 2, 1)} N`} | ${found ? 'yes' : 'no'} |`);
  });
  console.log();
}

if (want('B_ledges') && files.includes('B_ledges')) {
  // the ledges are all one piece with their wall, so each is measured on its own first layer
  const t = stl(join(DIR, 'B_ledges.stl')), g = gridFor(t, s.pitch, s.layerHeight), zr = zRanges(t);
  const k = Math.round((RAFT + 2.0) / s.layerHeight);
  const C = sliceOne(t, zr, g, k), u = unsupportedSpans(C, layerParts(C, g.nx).sl.label, sliceOne(t, zr, g, k - 1), reach / s.pitch);
  const x0 = LEDGES_AT[0] - (LEDGES.length * 6) / 2, px2 = s.pitch * s.pitch;
  const area = LEDGES.map(() => 0);
  for (let q = 0; q < u.row.length; q++)
    for (let i = u.x0[q]; i <= u.x1[q]; i++) {
      const x = g.origin[0] + (i + 0.5) * s.pitch, e = Math.floor((x - x0) / 6);
      if (e >= 0 && e < LEDGES.length) area[e] += px2;
    }
  console.log(`Ledges (plate B), 4 mm wide, nothing under them: WarpSim's overhang reach is ${fmt(reach)} mm. Past it, a ledge's`);
  console.log('first layer has nothing to hold it (flagged): expect those to droop, tear or print short.');
  console.log('| ledge | length | flagged | unsupported on its first layer |');
  console.log('|---|---|---|---|');
  LEDGES.forEach((e, i) => console.log(`| ${i + 1} | ${e} mm | ${area[i] > 0.05 ? 'yes' : 'no'} | ${area[i] > 0.05 ? `${fmt(area[i])} mm² (${fmt(area[i] / 4)} mm of its length)` : '-'} |`));
  console.log();
}

for (const name of ['A_slots_1', 'A_slots_2']) {
  if (!want(name) || !files.includes(name)) continue;
  const R = run(stl(join(DIR, `${name}.stl`)));
  const k = Math.round(3.0 / s.layerHeight) + 10;
  const fill = R.gaps[Math.min(k, R.gaps.length - 1)];
  const found = R.r.gaps.length;
  console.log(`${name} (plate A): Z-bleed ${fmt(bleedDepth(s, k, R.g.nLayers), 3)} mm, so slots up to ${fill} layer${fill === 1 ? '' : 's'} (${fmt(fill * s.layerHeight)} mm) close`);
  console.log(`  open: slots ${SLOTS.filter((n) => n > fill).join(', ') || 'none'}; closed: ${SLOTS.filter((n) => n <= fill).join(', ') || 'none'} (the scan found ${found} filling-in place${found === 1 ? '' : 's'})`);
}
console.log();

/** Flatness (peak to valley after removing the best-fit plane) of the nodes picked, displaced by `d`, along axis `n`. */
function flatness(c: CurlResult, d: Float32Array, pick: (x: number, y: number, z: number) => boolean, n: 0 | 1 | 2) {
  const G = c.grid, NX = G.nx + 1, NY = G.ny + 1, pts: number[][] = [];
  c.nodes.forEach((g, i) => {
    const ii = g % NX, jj = Math.floor(g / NX) % NY, kk = Math.floor(g / (NX * NY));
    const p = [G.origin[0] + ii * G.dx, G.origin[1] + jj * G.dx, G.origin[2] + kk * G.dz];
    if (pick(p[0], p[1], p[2])) pts.push([p[0] + d[3 * i], p[1] + d[3 * i + 1], p[2] + d[3 * i + 2]]);
  });
  if (pts.length < 4) return NaN;
  // fit w = a + b·u + c·v, w along n
  const [ua, va] = n === 2 ? [0, 1] : n === 1 ? [0, 2] : [1, 2];
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], rhs = [0, 0, 0];
  for (const p of pts) { const r = [1, p[ua], p[va]]; for (let a = 0; a < 3; a++) { rhs[a] += r[a] * p[n]; for (let b = 0; b < 3; b++) M[a][b] += r[a] * r[b]; } }
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M), co = [0, 1, 2].map((a) => det(M.map((row, i) => row.map((x, j) => (j === a ? rhs[i] : x)))) / D);
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { const e = p[n] - (co[0] + co[1] * p[ua] + co[2] * p[va]); lo = Math.min(lo, e); hi = Math.max(hi, e); }
  return hi - lo;
}

/**
 * Flatness of a tilted face: the nodes picked, in the face's own frame (toLocal gives a, b along it), their
 * displacement through it (along normal nrm) with the best-fit plane over (a, b) removed, peak to valley. On the
 * voxel grid a tilted face is a staircase, so its nodes' own heights are not flat: their movement is measured.
 */
function flatnessTilted(c: CurlResult, d: Float32Array, pick: (p: number[]) => boolean, toLocal: (p: number[]) => number[], nrm: number[]) {
  const G = c.grid, NX = G.nx + 1, NY = G.ny + 1, pts: number[][] = [];
  c.nodes.forEach((g, i) => {
    const p = [G.origin[0] + (g % NX) * G.dx, G.origin[1] + (Math.floor(g / NX) % NY) * G.dx, G.origin[2] + Math.floor(g / (NX * NY)) * G.dz];
    if (!pick(p)) return;
    const [a, b] = toLocal(p);
    pts.push([a, b, d[3 * i] * nrm[0] + d[3 * i + 1] * nrm[1] + d[3 * i + 2] * nrm[2]]);
  });
  if (pts.length < 4) return NaN;
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], rhs = [0, 0, 0];
  for (const p of pts) { const r = [1, p[0], p[1]]; for (let a = 0; a < 3; a++) { rhs[a] += r[a] * p[2]; for (let b = 0; b < 3; b++) M[a][b] += r[a] * r[b]; } }
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M), co = [0, 1, 2].map((a) => det(M.map((row, i) => row.map((x, j) => (j === a ? rhs[i] : x)))) / D);
  let lo = Infinity, hi = -Infinity;
  for (const p of pts) { const e = p[2] - (co[0] + co[1] * p[0] + co[2] * p[1]); lo = Math.min(lo, e); hi = Math.max(hi, e); }
  return hi - lo;
}

/** Bow along a tilted plate's length (µm, + with its ends toward the top face, which is then concave): a quadratic fit over the face. */
function bowTilted(c: CurlResult, d: Float32Array, pick: (p: number[]) => boolean, toLocal: (p: number[]) => number[], nrm: number[], mid: number, half: number) {
  const G = c.grid, NX = G.nx + 1, NY = G.ny + 1, M = Array.from({ length: 6 }, () => new Float64Array(6)), r = new Float64Array(6);
  c.nodes.forEach((g, i) => {
    const p = [G.origin[0] + (g % NX) * G.dx, G.origin[1] + (Math.floor(g / NX) % NY) * G.dx, G.origin[2] + Math.floor(g / (NX * NY)) * G.dz];
    if (!pick(p)) return;
    const [a0, b] = toLocal(p), a = a0 - mid, z = d[3 * i] * nrm[0] + d[3 * i + 1] * nrm[1] + d[3 * i + 2] * nrm[2], f = [1, a, b, a * a, a * b, b * b];
    for (let q = 0; q < 6; q++) { r[q] += f[q] * z; for (let k = 0; k < 6; k++) M[q][k] += f[q] * f[k]; }
  });
  for (let q = 0; q < 6; q++) { let p = q; for (let k = q + 1; k < 6; k++) if (Math.abs(M[k][q]) > Math.abs(M[p][q])) p = k; [M[q], M[p]] = [M[p], M[q]]; [r[q], r[p]] = [r[p], r[q]];
    if (!M[q][q]) return NaN; for (let k = 0; k < 6; k++) if (k !== q) { const f = M[k][q] / M[q][q]; for (let j = 0; j < 6; j++) M[k][j] -= f * M[q][j]; r[k] -= f * r[q]; } }
  return (r[3] / M[3][3]) * half * half * 1000;
}

/** A tilted curl plate's top face (build.py curl_frame) for the bare plate in ref/, tilted into place: the scans are of plates cut off their tips. */
function curlPiece(ref: string, t: number, cx: number, cy: number, L: number, W: number) {
  const P = stl(join('calibration/resin-reflex/ref', `${ref}.stl`)).P;
  const th = Math.PI / 4, cs = Math.cos(th), sn = Math.sin(th), z0 = RAFT + 3, ox = cx - (L * cs + t * sn) / 2 + t * sn;
  for (let k = 0; k < P.length; k += 3) { const a = P[k] + L / 2, b = P[k + 1], cc = P[k + 2]; P[k] = ox + a * cs - cc * sn; P[k + 1] = cy + b; P[k + 2] = z0 + a * sn + cc * cs; }
  const c = solveCurl({ P, I: null }, s);
  if (!c) return null;
  // a along its length, c through it from the lower face
  const toLocal = (p: number[]) => { const dx = p[0] - ox, dz = p[2] - z0; return [dx * cs + dz * sn, p[1] - cy, -dx * sn + dz * cs]; };
  const step = Math.max(c.grid.dx, c.grid.dz), nrm = [-sn, 0, cs];
  // the top face's nodes within a voxel under it, 1.5 mm in from its edges as the scans were cropped
  const pick = (p: number[]) => { const [a, b, cc] = toLocal(p); return cc <= t + 1e-6 && cc > t - step && a > 1.5 && a < L - 1.5 && Math.abs(b) < W / 2 - 1.5; };
  const f = (d: Float32Array) => `${fmt(flatnessTilted(c, d, pick, toLocal, nrm), 3)} mm (bow ${fmt(bowTilted(c, d, pick, toLocal, nrm, L / 2, L / 2 - 1.5), 0)} µm)`;
  return `${f(c.dispFree)} | ${f(c.dispPost)} |`;
}

if (process.env.CURL !== '0') {
  console.log('Curl: flatness of the scanned face (peak to valley, best-fit plane removed) and its bow along the length');
  console.log('(+ with the top face concave), after removal (washed and dry) and after post-cure. Curl plates and strips');
  console.log('cut off their tips, as scanned; walls on their rafts.');
  console.log('| piece | face | after removal | after post-cure |');
  console.log('|---|---|---|---|');
  for (const [i, t] of [1, 2, 3].entries()) {
    if (!want(`A_curl_plate_${t}mm`)) continue;
    const r = curlPiece(`curl_plate_${t}mm`, t, CURL_X[i], CURL_Y, 40, 20);
    if (r) console.log(`| curl plate ${t} mm | top | ${r}`);
  }
  for (const [i, t] of [1, 1.5, 2].entries()) {
    if (!want(`C_curl_strip_${i + 1}`)) continue;
    const r = curlPiece(`curl_strip_${i + 1}`, t, 0, [22, 0, -22][i], 70, 15);
    if (r) console.log(`| curl strip ${i + 1} (${t} mm) | top | ${r}`);
  }
  for (const [i, t] of [1, 2].entries()) {
    const name = `A_wall_${t}mm`;
    if (!want(name) || !files.includes(name)) continue;
    const c = solveCurl(stl(join(DIR, `${name}.stl`)), s);
    if (!c) continue;
    // the +y face above its markers (they stand 0.3 mm proud from 2 to 4 mm up): the outermost node of each column
    const cx = WALL_X[i], cy = WALL_Y, face = cy + t / 2;
    const out = new Map<string, number>();
    const G = c.grid, NX = G.nx + 1, NY = G.ny + 1;
    for (const g of c.nodes) {
      const x = G.origin[0] + (g % NX) * G.dx, y = G.origin[1] + (Math.floor(g / NX) % NY) * G.dx, z = G.origin[2] + Math.floor(g / (NX * NY)) * G.dz;
      const key = `${x.toFixed(4)},${z.toFixed(4)}`;
      if (Math.abs(x - cx) < 18 && z > RAFT + 6 && z < RAFT + 14.5 && y > cy && y > (out.get(key) ?? -Infinity)) out.set(key, y);
    }
    const pick = (x: number, y: number, z: number) => out.get(`${x.toFixed(4)},${z.toFixed(4)}`) === y && Math.abs(y - face) < G.dx;
    console.log(`| wall ${t} mm | long side | ${fmt(flatness(c, c.dispFree, pick, 1), 3)} mm | ${fmt(flatness(c, c.dispPost, pick, 1), 3)} mm |`);
  }
}
