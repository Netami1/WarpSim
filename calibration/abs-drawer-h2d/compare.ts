// Scan against prediction for the drawer front, region by region, over the same points.
// Run from the repo root: npx vite-node calibration/abs-drawer-h2d/compare.ts "<scan aligned.ply>" "<predicted fine.json>"
// The scan: ScanRuler's point cloud (x y z nx ny nz floats), exported after its best fit onto `_work/plate7 placed.stl`
// (deviation_align, auto). The prediction: predict.ts's JSON, in the same plate coordinates.
// Each scan point (every STEP-th; STEP=8) is paired with the nearest surface vertex of the predicted mesh within 3 mm
// whose normal agrees within 25°: measured deviation (q - p)·n, predicted dA·n. Both are then best-fitted the same way,
// over the same points: rigid (6), and rigid with an even scale (7), as small motions along the normal; the residuals
// are compared in the README's regions (u along the bottom edge, z up, the ribbed back is the -v face).
import { readFileSync } from 'node:fs';

const [plyPath, predPath] = process.argv.slice(2);
const STEP = Number(process.env.STEP || 8);
const pred = JSON.parse(readFileSync(predPath, 'utf-8'));
const { centre, u: U, v: V, uMin, length: L, height: H } = pred.frame;
const pv: number[][] = pred.vertices;

// predicted vertices hashed on a 3 mm grid
const G = 3, key = (x: number, y: number, z: number) => `${Math.floor(x / G)},${Math.floor(y / G)},${Math.floor(z / G)}`;
const grid = new Map<string, number[]>();
pv.forEach((r, i) => { const k = key(r[0], r[1], r[2]); (grid.get(k) ?? grid.set(k, []).get(k)!).push(i); });

const buf = readFileSync(plyPath);
const hdrEnd = buf.indexOf('end_header\n') + 'end_header\n'.length;
const nV = Number(/element vertex (\d+)/.exec(buf.subarray(0, hdrEnd).toString())![1]);
type Pt = { p: number[]; n: number[]; dm: number; dp: number; u: number; z: number; face: string };
const pts: Pt[] = [];
for (let i = 0; i < nV; i += STEP) {
  const o = hdrEnd + 24 * i, q = [0, 1, 2].map((k) => buf.readFloatLE(o + 4 * k)), qn = [3, 4, 5].map((k) => buf.readFloatLE(o + 4 * k));
  let best = -1, bd = 9;
  const [cx, cy, cz] = q.map((x) => Math.floor(x / G));
  for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (let c = -1; c <= 1; c++) {
    for (const j of grid.get(`${cx + a},${cy + b},${cz + c}`) ?? []) {
      const r = pv[j];
      if (r[3] * qn[0] + r[4] * qn[1] + r[5] * qn[2] < 0.906) continue; // 25°
      const d2 = (r[0] - q[0]) ** 2 + (r[1] - q[1]) ** 2 + (r[2] - q[2]) ** 2;
      if (d2 < bd) { bd = d2; best = j; }
    }
  }
  if (best < 0) continue;
  const r = pv[best], n = [r[3], r[4], r[5]];
  const dm = (q[0] - r[0]) * n[0] + (q[1] - r[1]) * n[1] + (q[2] - r[2]) * n[2];
  const dp = r[6] * n[0] + r[7] * n[1] + r[8] * n[2];
  const nvv = n[0] * V[0] + n[1] * V[1], nuu = n[0] * U[0] + n[1] * U[1];
  const face = nvv < -0.9 ? 'back' : nvv > 0.9 ? 'front' : n[2] < -0.9 && r[2] < 1 ? 'bottom' : n[2] > 0.9 && r[2] > H - 1 ? 'top' : Math.abs(n[2]) > 0.9 ? 'ledge' : Math.abs(nuu) > 0.9 ? 'end' : 'other';
  pts.push({ p: [r[0], r[1], r[2]], n, dm, dp, u: (r[0] - centre[0]) * U[0] + (r[1] - centre[1]) * U[1] - uMin, z: r[2], face });
}
console.log(`${pts.length} scan points paired (every ${STEP}th of ${nV}); faces: ` + Object.entries(pts.reduce((m, p) => ((m[p.face] = (m[p.face] ?? 0) + 1), m), {} as Record<string, number>)).map(([k, v]) => `${k} ${v}`).join(', '));

function solve(A: number[][], b: number[]) {
  const n = b.length, M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c; for (let q = c + 1; q < n; q++) if (Math.abs(M[q][c]) > Math.abs(M[p][c])) p = q;
    [M[c], M[p]] = [M[p], M[c]];
    for (let q = 0; q < n; q++) if (q !== c) { const k = M[q][c] / M[c][c]; for (let j = c; j <= n; j++) M[q][j] -= k * M[c][j]; }
  }
  return M.map((r, i) => r[n] / r[i]);
}
const C = [centre[0], centre[1], H / 2];
const row = (p: Pt, scale: boolean) => {
  const q = [p.p[0] - C[0], p.p[1] - C[1], p.p[2] - C[2]], n = p.n;
  const r = [n[0], n[1], n[2], q[1] * n[2] - q[2] * n[1], q[2] * n[0] - q[0] * n[2], q[0] * n[1] - q[1] * n[0]];
  if (scale) r.push(q[0] * n[0] + q[1] * n[1] + q[2] * n[2]);
  return r;
};
function fit(val: (p: Pt) => number, scale: boolean, keep: (p: Pt) => boolean) {
  const k = scale ? 7 : 6, A = Array.from({ length: k }, () => new Array(k).fill(0)), b = new Array(k).fill(0);
  for (const p of pts) { if (!keep(p)) continue; const r = row(p, scale), y = val(p); for (let i = 0; i < k; i++) { b[i] += r[i] * y; for (let j = 0; j < k; j++) A[i][j] += r[i] * r[j]; } }
  const x = solve(A, b);
  return { x, res: (p: Pt) => val(p) - row(p, scale).reduce((s, c, i) => s + c * x[i], 0) };
}
// the scan: drop gross outliers (spray, edges caught on the far wall) before fitting: 3 sigma about the first fit
let keep = (_: Pt) => true;
for (let it = 0; it < 2; it++) {
  const f = fit((p) => p.dm, true, keep);
  const s = Math.sqrt(pts.filter(keep).reduce((a, p) => a + f.res(p) ** 2, 0) / pts.filter(keep).length);
  const k0 = keep; keep = (p) => k0(p) && Math.abs(f.res(p)) < 3 * s;
}
const used = pts.filter(keep);
console.log(`kept ${used.length} after a 3-sigma cut (twice)`);
const sg = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(2);
const rms = (f: (p: Pt) => number) => Math.sqrt(used.reduce((a, p) => a + f(p) ** 2, 0) / used.length);

for (const scale of [false, true]) {
  const M = fit((p) => p.dm, scale, keep), P = fit((p) => p.dp, scale, keep);
  const rm = M.res, rp = P.res;
  const k = used.reduce((a, p) => a + rm(p) * rp(p), 0) / used.reduce((a, p) => a + rp(p) ** 2, 0);
  const corr = used.reduce((a, p) => a + rm(p) * rp(p), 0) / Math.sqrt(used.reduce((a, p) => a + rm(p) ** 2, 0) * used.reduce((a, p) => a + rp(p) ** 2, 0));
  console.log(`\n== best fit ${scale ? 'rigid + even scale' : 'rigid'}${scale ? `: scale scan ${sg(100 * M.x[6])}%, prediction ${sg(100 * P.x[6])}%` : ''}`);
  console.log(`rms: scan ${rms(rm).toFixed(3)} mm, prediction ${rms(rp).toFixed(3)} mm, scan minus prediction ${rms((p) => rm(p) - rp(p)).toFixed(3)} mm; correlation ${corr.toFixed(2)}, scan = ${k.toFixed(2)} x prediction (least squares)`);
  // the back face, 3 x 3
  const ub = (u: number) => (u < L / 6 ? 0 : u > (5 * L) / 6 ? 2 : u > L / 3 && u < (2 * L) / 3 ? 1 : -1);
  const zb = (z: number) => (z < H / 6 ? 0 : z > (5 * H) / 6 ? 2 : z > H / 3 && z < (2 * H) / 3 ? 1 : -1);
  for (const face of ['back', 'front']) {
    const S = Array.from({ length: 3 }, () => Array.from({ length: 3 }, () => [0, 0, 0]));
    for (const p of used) { if (p.face !== face) continue; const i = ub(p.u), j = zb(p.z); if (i < 0 || j < 0) continue; S[j][i][0] += rm(p); S[j][i][1] += rp(p); S[j][i][2]++; }
    if (!S.flat().some((c) => c[2])) continue;
    console.log(`  ${face} face, mean normal deviation, scan / predicted mm (+ = outward):`);
    for (const j of [2, 1, 0]) console.log(`    ${['bottom', 'middle', 'top'][j].padEnd(6)} ` + [0, 1, 2].map((i) => `${['u=0 end', 'centre', 'u=410 end'][i]} ${S[j][i][2] ? `${sg(S[j][i][0] / S[j][i][2])} / ${sg(S[j][i][1] / S[j][i][2])}` : '  -  '}`).join('   '));
  }
  for (const face of ['bottom', 'top']) {
    const nb = 10, S = Array.from({ length: nb }, () => [0, 0, 0]);
    for (const p of used) { if (p.face !== face) continue; const b = Math.min(nb - 1, Math.max(0, Math.floor((p.u / L) * nb))); S[b][0] += rm(p); S[b][1] += rp(p); S[b][2]++; }
    // as height: outward is -z on the bottom face, +z on the top
    const sgn = face === 'bottom' ? -1 : 1;
    const hm = S.map((c) => (c[2] ? (sgn * c[0]) / c[2] : NaN)), hp = S.map((c) => (c[2] ? (sgn * c[1]) / c[2] : NaN));
    console.log(`  ${face} face height along u (41 mm bins), scan: ${hm.map((v) => (isNaN(v) ? ' - ' : sg(v))).join(' ')}`);
    console.log(`  ${face} face height along u (41 mm bins), pred: ${hp.map((v) => (isNaN(v) ? ' - ' : sg(v))).join(' ')}`);
    const em = (h: number[]) => { const e = [h[0], h[nb - 1]].filter((v) => !isNaN(v)), m = h.slice(4, 6).filter((v) => !isNaN(v)); return e.reduce((a, b) => a + b, 0) / e.length - m.reduce((a, b) => a + b, 0) / m.length; };
    console.log(`    ends minus middle: scan ${sg(em(hm))} mm, predicted ${sg(em(hp))} mm (counts ${S.map((c) => c[2]).join(' ')})`);
  }
}
