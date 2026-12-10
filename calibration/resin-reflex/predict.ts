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
import { curlTuning, solveCurl, type CurlResult } from '../../src/resin/curl';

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
const TIP_D = [0.2, 0.3, 0.45, 0.6], PAD_L = [4, 6, 8, 11];
const CUP_BORE = [8, 12, 16];
const LEDGES = [0.5, 1.0, 1.5, 2.0, 3.0, 4.0];
const SLOTS = [1, 2, 3, 4, 5, 6, 7, 8];

const only = process.env.ONLY;
const want = (name: string) => !only || only === name;
const files = readdirSync(DIR).filter((f) => f.endsWith('.stl')).map((f) => f.replace(/\.stl$/, ''));

if (want('B_tip_ladder') && files.includes('B_tip_ladder')) {
  const R = run(stl(join(DIR, 'B_tip_ladder.stl')));
  const step = 14, x0 = -60 - 1.5 * step, y0 = 1.5 * step;
  console.log('Tip ladder (plate B): load ratio of each pad on its one tip (above 1 it tears off); in brackets the');
  console.log('green strength, MPa, below which it would tear off with this peel stress');
  console.log(`| tip \\ pad | ${PAD_L.map((L) => `${L} mm`).join(' | ')} |`);
  console.log(`|---|${PAD_L.map(() => '---').join('|')}|`);
  TIP_D.forEach((d, row) => {
    const cells = PAD_L.map((L, col) => {
      const q = ratioNear(R, x0 + col * step, y0 - row * step, 1.0, PAD_Z, PAD_Z + 0.3);
      return `${fmt(q)} (${fmt(q * s.material.strengthGreen, 1)})`;
    });
    console.log(`| ${row + 1}: ${d} mm | ${cells.join(' | ')} |`);
  });
  console.log();
}

if (want('B_cups') && files.includes('B_cups')) {
  const R = run(stl(join(DIR, 'B_cups.stl')));
  const xs = [25 - 22, 25 - 2, 25 + 22];
  console.log('Cups (plate B), each on three 0.45 mm tips: load ratio unvented (N) and vented (V), and the suction');
  console.log('(MPa) above which the unvented one would tear off, from the pair (the ratio grows in step with it)');
  console.log('| bore | N | V | cup found (N / V) | tears off unvented above |');
  console.log('|---|---|---|---|---|');
  CUP_BORE.forEach((b, i) => {
    const zf = PAD_Z, z1 = zf + 1.4;
    const n = ratioNear(R, xs[i], 15 + 11, b / 2 + 1, zf, z1), v = ratioNear(R, xs[i], 15 - 11, b / 2 + 1, zf, z1);
    const found = (y: number) => R.r.issues.cups.some((c) => Math.hypot(c.at[0] - xs[i], c.at[1] - y) < b / 2 + 1);
    const perMPa = (n - v) / CUP_PRESSURE;
    console.log(`| ${i + 1}: ${b} mm | ${fmt(n)} | ${fmt(v)} | ${found(26) ? 'yes' : 'no'} / ${found(4) ? 'yes' : 'no'} | ${perMPa > 0 ? fmt((1 - v) / perMPa, 3) : '-'} MPa |`);
  });
  console.log();
}

if (want('B_ledges') && files.includes('B_ledges')) {
  // the ledges are all one piece with their wall, so each is measured on its own first layer
  const t = stl(join(DIR, 'B_ledges.stl')), g = gridFor(t, s.pitch, s.layerHeight), zr = zRanges(t);
  const k = Math.round((RAFT + 2.0) / s.layerHeight);
  const C = sliceOne(t, zr, g, k), u = unsupportedSpans(C, layerParts(C, g.nx).sl.label, sliceOne(t, zr, g, k - 1), reach / s.pitch);
  const x0 = 30 - 18, px2 = s.pitch * s.pitch;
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

if (process.env.CURL !== '0') {
  curlTuning.detail = 'normal';
  console.log('Curl (plate A), from LOCKED = 0.15 of the print shrinkage: flatness (peak to valley, best-fit plane removed)');
  console.log('of the scanned face, as printed (after removal) and after post-cure. Curl scales with LOCKED: the scans fit it.');
  console.log('| piece | face | after removal | after post-cure |');
  console.log('|---|---|---|---|');
  for (const [i, t] of [1, 2, 3].entries()) {
    const name = `A_curl_plate_${t}mm`;
    if (!want(name) || !files.includes(name)) continue;
    const c = solveCurl(stl(join(DIR, `${name}.stl`)), s);
    if (!c) continue;
    // tilted 45° (build.py curl_frame): a along its length, c through it from the lower face
    const cx = -70 + 50 * i, cy = 30, th = Math.PI / 4, cs = Math.cos(th), sn = Math.sin(th), z0 = RAFT + 3;
    const ox = cx - (40 * cs + t * sn) / 2 + t * sn;
    const toLocal = (p: number[]) => { const dx = p[0] - ox, dz = p[2] - z0; return [dx * cs + dz * sn, p[1] - cy, -dx * sn + dz * cs]; };
    const step = Math.max(c.grid.dx, c.grid.dz);
    // the top face's nodes: within a voxel under it, away from its ends and sides (and the markers' corners)
    const pick = (p: number[]) => { const [a, b, cc] = toLocal(p); return cc <= t + 1e-6 && cc > t - step && a > 5 && a < 35 && Math.abs(b) < 8; };
    const nrm = [-sn, 0, cs];
    console.log(`| curl plate ${t} mm | top | ${fmt(flatnessTilted(c, c.dispFree, pick, toLocal, nrm), 3)} mm | ${fmt(flatnessTilted(c, c.dispPost, pick, toLocal, nrm), 3)} mm |`);
  }
  for (const [i, t] of [1, 2].entries()) {
    const name = `A_wall_${t}mm`;
    if (!want(name) || !files.includes(name)) continue;
    const c = solveCurl(stl(join(DIR, `${name}.stl`)), s);
    if (!c) continue;
    // the +y face above its markers (they stand 0.3 mm proud from 2 to 4 mm up): the outermost node of each column
    const cx = -60 + 55 * i, cy = -15, face = cy + t / 2;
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
