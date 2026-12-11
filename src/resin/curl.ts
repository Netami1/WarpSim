// Curl from cure shrinkage, on the voxel FE solver the FDM mode uses.
//
// Resin shrinks as it cures. Most of that happens while the fresh layer is still liquid or a soft gel against
// the film and costs nothing; the part that happens after it has gelled onto the layer before is locked in
// (LOCKED of the linear print shrinkage). The print is followed as it grows, in stages: each new slab is born
// at the size the screen draws it, but taking on how the surface it is cured onto is locally stretched and
// bent, and then shrinks by the locked amount. Where the part under it is stiff and held, that only stresses
// the part; where it bends (plates parallel to the film, thin walls, parts on flexible supports) the layers
// pull it further, the way a bimetal strip curls.
//
// (Taking on the surface's overall shrink too, the textbook element-birth rule, lets the shrink build up stage
// on stage: a plain 40 mm block came out 2% smaller at the top than at the base, which real prints do not
// show. Without it, the curl of an unsupported overhang, which the overhang check flags anyway, comes out
// low: part of that curl is the peel bending the soft overhang and the extra cure on its underside.)
//
// Calibration run 1b (45° plates 1-3 mm thick, scanned cut free, then after post-cure): the locked-in part
// shows as no more than a few hundredths of a millimetre on those plates; what curled the thinnest most, and
// more again in post-cure, is the less-cured skin under their top faces (see underCure).
//
// Three shapes come out:
// - on the plate at the end of the print: bodies that reach the plate are held at their bottom; a body held
//   only by supports thinner than a voxel floats (slender supports barely resist curl);
// - after removal, washed and dry: free, from the same locked-in state, plus the skin's shrink so far (supports
//   the finer grid resolves stay on, as off the plate before they are cut);
// - after post-cure: stiffer, with the post-cure shrinkage on top, more near the surface than deep inside
//   (the post-cure light and heat reach the skin first), and the skin's further shrink, which bends thin
//   sections with their faces that look away from the plate concave.
// The free shapes have the uniform shrink fitted out (it only scales the part) and are reported as what is
// left: distortion against the original, best-fit aligned.
import { pcg } from '../sim/fem';
import { assemble, bottomFaceStrain, buildFEModel, type FEModel } from '../sim/mechanics';
import { addDiag, buildMultigrid, diagOf, type BlockOp } from '../sim/multigrid';
import type { GridInfo, SimResult } from '../sim/types';
import { chooseResolution, voxelModel, type VoxelModel } from '../sim/voxelize';
import { gridFor, LayerSweep, type Tris } from './layerscan';
import type { ResinSettings } from './types';

/**
 * Fraction of the linear print shrinkage that is locked in after the layer gels. Fitted on run 1b's curl plates
 * with the skin: 0.012, where anything from 0 to about 0.03 fits about as well (it was 0.15, an estimate).
 */
export const LOCKED = 0.01;
/** Post-cure shrinkage falls off with depth below the surface over this length, mm (estimate). */
export const POSTCURE_DEPTH = 1.5;
/**
 * The less-cured skin. Each layer's light also reaches the layers under it, through the part: resin deep in the
 * part is cured again and again, resin just under a face that looks away from the plate (nothing printed above
 * it) only once. That skin leaves the printer less cured and shrinks afterwards: some by the time the part is
 * washed and dry (SKIN_GREEN), more in post-cure (SKIN_POST), linear, for resin that got its own layer's light
 * only. A thin plate bends with that face concave, a thick one barely: the skin's pull falls with the thickness
 * squared. Both fitted on run 1b's curl plates.
 */
export const SKIN_GREEN = 0.0005;
export const SKIN_POST = 0.0008;
/**
 * The print is followed in stages this tall (mm): each stage's slabs are born together on the surface as it
 * was, so the shrink mismatch builds once per stage. It is part of the model, fitted with LOCKED: a thinner
 * stack is held flat against the film while it cures and bends little on its own. Tall parts get fewer,
 * taller stages (at most MAX_STAGES), which understates their curl somewhat.
 */
export const STAGE_MM = 0.5;
export const MAX_STAGES = 60;
/** A thin part's typical thickness gets this many voxels across, within MAX_VOXELS. */
export const THIN_VOXELS = 3.5;
export const MAX_VOXELS = 120000;
/** A finer grid that would get fewer voxels than this across the typical thickness is not worth its cost. */
export const MIN_ACROSS = 2;
/** Bodies smaller than this share of the voxels (support stubs the grid cut loose) are left out of the solve. */
export const MIN_BODY = 0.01;
export const curlTuning = { stageMm: STAGE_MM, maxStages: MAX_STAGES, tol: 1e-4, ghost: 1e-2, pen: 10, soft: 1e-12, detail: 'fast' as 'fast' | 'normal', dx: 0, dz: 0, skinGreen: SKIN_GREEN, skinPost: SKIN_POST, skinTol: 1e-4, maxIt: 1000, debug: false };
const NU = 0.38;

export type At = [number, number, number];

export interface CurlShape {
  /** largest deviation, mm, and where */
  max: number;
  at: At;
  /** uniform scale fitted out (free shapes), fraction: −0.004 = 0.4% smaller */
  scale: number;
}

export interface CurlResult {
  grid: GridInfo;
  /** grid index (i + nx·(j + ny·k)) per voxel, and per FE node (i + (nx+1)·(j + (ny+1)·k)) */
  voxels: Int32Array;
  nodes: Int32Array;
  /** displacement per node, xyz: on the plate, and best-fit aligned after removal and after post-cure */
  dispPlate: Float32Array;
  dispFree: Float32Array;
  dispPost: Float32Array;
  plate: CurlShape;
  free: CurlShape;
  post: CurlShape;
  /** bodies held at three points on the plate (they reach it only through supports finer than a voxel) */
  pinned: number;
  stages: number;
  /** voxels across the part's typical thickness (under about 3: thin sections' curl is understated) */
  across: number;
}

/** Voxels of the triangles from the resin slicer (nonzero rule, nothing dropped): voxel (i, j, k) is solid where slab k's middle cuts the part at the voxel's centre. */
export function voxelizeLayers(t: Tris, dx: number, dz: number): VoxelModel {
  const g = gridFor(t, dx, dz);
  const grid: GridInfo = { nx: g.nx, ny: g.ny, nz: g.nLayers, dx, dz, origin: [g.origin[0], g.origin[1], g.z0] };
  const solid = new Uint8Array(g.nx * g.ny * g.nLayers);
  const sweep = new LayerSweep(t, g);
  for (let k = 0; k < g.nLayers; k++) {
    const R = sweep.at(k), o = g.nx * g.ny * k;
    for (let j = 0; j < g.ny; j++) for (let q = R.start[j]; q < R.start[j + 1]; q++) solid.fill(1, o + g.nx * j + R.x0[q], o + g.nx * j + R.x1[q] + 1);
  }
  const vm = voxelModel(solid, grid, [], false);
  // leave out bodies too small to matter (support stubs the grid cut loose from the part)
  const size = new Int32Array(vm.nComp);
  for (let v = 0; v < vm.voxels.length; v++) size[vm.comp[v]]++;
  let dropped = 0;
  for (let v = 0; v < vm.voxels.length; v++) if (size[vm.comp[v]] < MIN_BODY * vm.voxels.length) { solid[vm.voxels[v]] = 0; dropped++; }
  return dropped ? voxelModel(solid, grid, [], false) : vm;
}

/**
 * Voxel sizes for the curl solve. `coarse`, for following the print stage by stage: the FDM mode's choice for
 * the same volume, at its 'fast' detail (about 4,000 voxels). The result's own (dx, dz), for the skin and the
 * shapes drawn: the same, made finer for a thin part so its typical thickness (2 × volume ÷ surface) is
 * THIN_VOXELS voxels across, up to MAX_VOXELS (or not at all when that would leave under MIN_ACROSS); a plate one
 * voxel thick cannot bend, and the skin that bends it is thinner still. `across` is how many voxels the typical
 * thickness got.
 */
export function curlResolution(t: Tris, layerHeight: number) {
  if (curlTuning.dx > 0) { const g = { dx: curlTuning.dx, dz: curlTuning.dz || curlTuning.dx }; return { ...g, across: Infinity, coarse: g }; }
  const P = t.P, I = t.I ?? Uint32Array.from({ length: P.length / 3 }, (_, i) => i);
  const base = chooseResolution({ positions: P, indices: I }, layerHeight, curlTuning.detail);
  let V = 0, A = 0;
  for (let q = 0; q < I.length; q += 3) {
    const a = 3 * I[q], b = 3 * I[q + 1], c = 3 * I[q + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    A += Math.hypot(nx, ny, nz) / 2;
    V += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  V = Math.abs(V);
  const T = A > 0 ? (2 * V) / A : Infinity, snap = (z: number) => Math.max(layerHeight, Math.round(z / layerHeight) * layerHeight);
  let { dx, dz } = base;
  if (T / dx < THIN_VOXELS) {
    dx = T / THIN_VOXELS;
    dz = Math.min(base.dz, snap(dx / 2));
    const n = V / (dx * dx * dz);
    if (n > MAX_VOXELS) { const f = Math.cbrt(n / MAX_VOXELS); dx = Math.min(base.dx, dx * f); dz = Math.min(base.dz, snap(dz * f)); dx = Math.min(base.dx, Math.max(dx, Math.sqrt(V / (MAX_VOXELS * dz)))); }
    // too big for how thin it is (a large part on many thin supports): the finer grid would still not resolve
    // its thickness, at many times the cost, so the coarse one is kept
    if (T / dx < MIN_ACROSS) { dx = base.dx; dz = base.dz; }
  }
  return { dx, dz, across: T / dx, coarse: { dx: base.dx, dz: base.dz } };
}

/** Holds `nodes` (all three directions) with a spring of stiffness k. */
const hold = (A: BlockOp, nodes: Iterable<number>, k: number) => { for (const n of nodes) for (let c = 0; c < 3; c++) addDiag(A, 3 * n + c, k); };

/** Least-squares translation, small rotation and uniform scale of `u` over `nodes`; returns the residual and the scale. */
function fitOut(fe: FEModel, u: Float64Array, nodes: number[], out: Float64Array) {
  const X = (n: number, a: number) => fe.nodeIJK[3 * n + a] * fe.spacing[a];
  const c = [0, 0, 0];
  for (const n of nodes) for (let a = 0; a < 3; a++) c[a] += X(n, a) / nodes.length;
  const M = Array.from({ length: 7 }, () => new Float64Array(7)), b = new Float64Array(7), row = new Float64Array(7);
  const rowsOf = (r: number[], a: number) => {
    row.fill(0); row[a] = 1;
    // ω × r, then s·r
    if (a === 0) { row[4] = r[2]; row[5] = -r[1]; } else if (a === 1) { row[3] = -r[2]; row[5] = r[0]; } else { row[3] = r[1]; row[4] = -r[0]; }
    row[6] = r[a];
  };
  for (const n of nodes) {
    const r = [X(n, 0) - c[0], X(n, 1) - c[1], X(n, 2) - c[2]];
    for (let a = 0; a < 3; a++) {
      rowsOf(r, a);
      for (let i = 0; i < 7; i++) { b[i] += row[i] * u[3 * n + a]; for (let j = 0; j < 7; j++) M[i][j] += row[i] * row[j]; }
    }
  }
  const p = solveSmall(M, b);
  let max = 0, at = nodes[0] ?? 0;
  for (const n of nodes) {
    const r = [X(n, 0) - c[0], X(n, 1) - c[1], X(n, 2) - c[2]];
    let m2 = 0;
    for (let a = 0; a < 3; a++) {
      rowsOf(r, a);
      let f = 0;
      for (let i = 0; i < 7; i++) f += row[i] * p[i];
      out[3 * n + a] = u[3 * n + a] - f;
      m2 += out[3 * n + a] ** 2;
    }
    if (m2 > max) { max = m2; at = n; }
  }
  return { max: Math.sqrt(max), at, scale: p[6] };
}

/** Gaussian elimination with partial pivoting; a singular direction (too few nodes) gives 0. */
function solveSmall(M: Float64Array[], b: Float64Array) {
  const n = b.length, A = M.map((r, i) => [...r, b[i]]);
  for (let i = 0; i < n; i++) {
    let p = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[p][i])) p = r;
    [A[i], A[p]] = [A[p], A[i]];
    if (Math.abs(A[i][i]) < 1e-12) continue;
    for (let r = 0; r < n; r++) {
      if (r === i) continue;
      const f = A[r][i] / A[i][i];
      for (let c = i; c <= n; c++) A[r][c] -= f * A[i][c];
    }
  }
  return A.map((r, i) => (Math.abs(r[i]) < 1e-12 ? 0 : r[n] / r[i]));
}

/**
 * How much of the light resin deep in the part gets from the layers printed after it each voxel missed, 0 to 1.
 * Resin s mm under the top of the solid above it got the layers within s, missing the share exp(−(s + h)/Dp) of
 * the light the layers further up would have added: over a column that adds up to Dp·exp(−h/Dp) mm of resin that
 * missed it all, a skin about 0.1 mm deep. On the voxel grid a sloping face is a staircase whose steps are taller
 * than that skin, and a skin on each step would not reach the next one to pull along the face; so each column's
 * skin is spread over a band a step and a voxel tall, and made stronger so that it bends the column as much as the
 * thin skin would: bending goes by strain × its distance from the column's middle, so the band's strain is scaled
 * by (L/2 − Dp)/(L/2 − b/2) for a column L tall, the real skin's middle Dp under the top, the band's b/2.
 */
export function underCure(vm: VoxelModel, s: ResinSettings) {
  const n = vm.voxels.length, { dx, dz } = vm.grid, Dp = s.material.penetrationDepth, h = s.layerHeight;
  const out = new Float64Array(n), top = new Int32Array(n), run = new Int32Array(n);
  const band = Math.ceil(dx / dz - 1e-9) + 1, skin = Dp * Math.exp(-h / Dp);
  const down = Array.from({ length: n }, (_, v) => v).sort((a, b) => vm.vk[b] - vm.vk[a]);
  for (const v of down) { const up = vm.nbr[6 * v + 5]; top[v] = up < 0 ? 0 : top[up] + 1; } // voxels over it
  for (let q = n - 1; q >= 0; q--) { const v = down[q], lo = vm.nbr[6 * v + 4]; run[v] = lo < 0 ? top[v] + 1 : run[lo]; } // the column's length
  for (let v = 0; v < n; v++) {
    if (top[v] >= band) continue;
    const L = run[v] * dz, b = Math.min(band, run[v]) * dz;
    const arm = L / 2 - b / 2 > 1e-9 ? Math.min(MAX_ARM, Math.max(1, (L / 2 - Dp) / (L / 2 - b / 2))) : 1;
    out[v] = (skin / b) * arm;
  }
  return out;
}

/** The most the skin's band is strengthened for acting nearer its column's middle than the real skin. */
const MAX_ARM = 4;

/** Distance (mm) from each voxel's centre to the outside of the part, along voxel faces. */
function surfaceDepth(vm: VoxelModel) {
  const n = vm.voxels.length, { dx, dz } = vm.grid, step = [dx, dx, dx, dx, dz, dz];
  const d = new Float64Array(n).fill(Infinity);
  // Dijkstra on a binary heap of (distance, voxel)
  const hd: number[] = [], hv: number[] = [];
  const push = (dist: number, v: number) => {
    let i = hd.length; hd.push(dist); hv.push(v);
    while (i > 0) { const p = (i - 1) >> 1; if (hd[p] <= hd[i]) break; [hd[p], hd[i]] = [hd[i], hd[p]]; [hv[p], hv[i]] = [hv[i], hv[p]]; i = p; }
  };
  const pop = () => {
    const top = hv[0], last = hd.length - 1;
    hd[0] = hd[last]; hv[0] = hv[last]; hd.pop(); hv.pop();
    for (let i = 0; ;) {
      const l = 2 * i + 1, r = l + 1;
      let m = i;
      if (l < hd.length && hd[l] < hd[m]) m = l;
      if (r < hd.length && hd[r] < hd[m]) m = r;
      if (m === i) break;
      [hd[m], hd[i]] = [hd[i], hd[m]]; [hv[m], hv[i]] = [hv[i], hv[m]]; i = m;
    }
    return top;
  };
  for (let v = 0; v < n; v++) {
    let s = Infinity;
    for (let f = 0; f < 6; f++) if (vm.nbr[6 * v + f] < 0) s = Math.min(s, step[f] / 2);
    if (s < Infinity) { d[v] = s; push(s, v); }
  }
  while (hd.length) {
    const dist = hd[0], v = pop();
    if (dist > d[v]) continue;
    for (let f = 0; f < 6; f++) {
      const q = vm.nbr[6 * v + f];
      if (q >= 0 && dist + step[f] < d[q]) { d[q] = dist + step[f]; push(d[q], q); }
    }
  }
  return d;
}

/**
 * Curl of the part in `t` (plate coordinates, z up from the plate) for settings `s`. `onProgress` gets the
 * fraction done.
 */
export function solveCurl(t: Tris, s: ResinSettings, onProgress?: (f: number) => void): CurlResult | null {
  const res = curlResolution(t, s.layerHeight), { across } = res, { dx, dz } = res.coarse;
  const vm = voxelizeLayers(t, dx, dz);
  const n = vm.voxels.length, nz = vm.grid.nz;
  if (n < 2) return null;
  const fe = buildFEModel(vm, () => 0), m = s.material;
  const eps = (LOCKED * m.shrinkPrint) / 3;
  const E = new Float64Array(n), noIso = new Float64Array(n), plane = new Float64Array(3 * n), birth = new Float64Array(3 * n), own = new Float64Array(n);

  // what holds each body on the plate: its bottom nodes, or three points at its lowest layer
  const onPlate = new Uint8Array(fe.nComp);
  for (let v = 0; v < n; v++) if (vm.vk[v] === 0) onPlate[vm.comp[v]] = 1;
  const compNodes: number[][] = Array.from({ length: fe.nComp }, () => []);
  for (let i = 0; i < fe.nNodes; i++) compNodes[fe.nodeComp[i]].push(i);
  let pinned = 0;
  for (let c = 0; c < fe.nComp; c++) if (!onPlate[c]) pinned++;
  // a body not held at the plate floats on a very weak spring at every node: its load balances itself, so
  // the springs only take away the free drift a solver cannot pin down. They add up over a body like a soft
  // bed under it, holding back bending over (EI / k)^¼; at 1e-12 of the stiffness that is some 0.4 m for a
  // 1 mm plate (at 1e-7 it was 22 mm, and flattened thin plates)
  const cradle = (A: BlockOp, nodes: number[], k: number) => hold(A, nodes, (curlTuning.soft / curlTuning.pen) * k);
  const penalty = (A: BlockOp) => { let sum = 0; for (let i = 0; i < A.n; i++) sum += diagOf(A, i); return (curlTuning.pen * sum) / A.n; };
  const solve = (A: BlockOp, load: Float64Array, u: Float64Array, tol: number, f: FEModel = fe) => {
    const mg = buildMultigrid(A, f.nodeIJK, f.dims, f.spacing);
    const r = pcg(A.n, mg.mul, load, u, mg.apply, tol, curlTuning.maxIt);
    if (curlTuning.debug) console.log(`pcg ${A.n / 3} nodes: ${r.iterations} iterations, residual ${r.residual.toExponential(1)}`);
    return u;
  };

  // ---- the print, stage by stage
  const stages = Math.max(1, Math.min(nz, curlTuning.maxStages, Math.round((nz * dz) / curlTuning.stageMm)));
  let u: Float64Array = new Float64Array(3 * fe.nNodes), born = 0;
  let order = Array.from({ length: n }, (_, v) => v).sort((a, b) => vm.vk[a] - vm.vk[b]);
  let prevTop = 0;
  for (let st = 0; st < stages; st++) {
    const top = Math.round(((st + 1) * nz) / stages); // slabs below `top` are printed
    // a stage taller than STAGE_MM stands for that many: its mismatch is theirs added up
    const lump = ((top - prevTop) * dz) / curlTuning.stageMm;
    prevTop = top;
    // new voxels are born on the surface as it is now, at the size the screen draws them: they take on how
    // the surface under them is stretched and bent relative to its average, not the average itself (each
    // layer is exposed at its designed size, so the overall shrink does not build up stage on stage)
    const first = born;
    while (born < n && vm.vk[order[born]] < top) {
      const v = order[born++];
      if (st > 0) bottomFaceStrain(fe, u, v, dx, birth, 3 * v);
      own[v] = eps * Math.max(1, lump);
    }
    if (st > 0) {
      const sum = new Float64Array(4 * fe.nComp);
      for (let q = first; q < born; q++) { const v = order[q], c = vm.comp[v]; for (let a = 0; a < 3; a++) sum[4 * c + a] += birth[3 * v + a]; sum[4 * c + 3]++; }
      for (let q = first; q < born; q++) { const v = order[q], c = vm.comp[v]; for (let a = 0; a < 3; a++) birth[3 * v + a] -= sum[4 * c + a] / sum[4 * c + 3]; }
    }
    for (let q = 0; q < n; q++) {
      const v = order[q];
      if (q < born) { E[v] = m.eGreen; plane[3 * v] = birth[3 * v] - own[v]; plane[3 * v + 1] = birth[3 * v + 1] - own[v]; plane[3 * v + 2] = birth[3 * v + 2]; }
      else { E[v] = curlTuning.ghost * m.eGreen; plane[3 * v] = plane[3 * v + 1] = plane[3 * v + 2] = 0; }
    }
    const sys = assemble(fe, dx, dz, NU, E, noIso, plane);
    const k = penalty(sys.A);
    hold(sys.A, fe.bottom, k);
    for (let c = 0; c < fe.nComp; c++) if (!onPlate[c]) cradle(sys.A, compNodes[c], k);
    u = solve(sys.A, sys.load, u, curlTuning.tol);
    onProgress?.(((st + 1) / stages) * 0.8);
  }
  order = [];
  const dispPlate = u;
  // on the plate: the distortion, each body's drift and overall shrink fitted out. A body on fine supports
  // can drift as a whole; and as each stage is born on the surface as it is, the model lets the overall shrink
  // build up stage on stage, where the printer exposes every layer at its designed size.
  const platePart = new Float64Array(u.length);
  let pm = 0, pAt = 0;
  for (let c = 0; c < fe.nComp; c++) {
    const f = fitOut(fe, u, compNodes[c], platePart);
    if (f.max > pm) { pm = f.max; pAt = f.at; }
  }

  // ---- free shapes from what locked in while printing, on the same grid (each body drifts on its own)
  const freeLocked = (Ev: number, iso: Float64Array) => {
    E.fill(Ev);
    const sys = assemble(fe, dx, dz, NU, E, iso, plane);
    const k = penalty(sys.A);
    for (let c = 0; c < fe.nComp; c++) cradle(sys.A, compNodes[c], k);
    return solve(sys.A, sys.load, Float64Array.from(dispPlate), curlTuning.tol);
  };
  const lockedFree = freeLocked(m.eGreen, noIso);
  onProgress?.(0.84);
  const depth = surfaceDepth(vm), iso = new Float64Array(n), epc = m.shrinkPostCure / 3;
  for (let v = 0; v < n; v++) iso[v] = -epc * Math.exp(-depth[v] / POSTCURE_DEPTH);
  const lockedPost = freeLocked(m.eCured, iso);
  onProgress?.(0.88);

  // ---- the skin, on the finer grid when the part is thin; the coarse shapes are carried over onto it
  const same = res.dx === dx && res.dz === dz;
  const vmF = same ? vm : voxelizeLayers(t, res.dx, res.dz), nF = vmF.voxels.length;
  if (nF < 2) return null;
  const feF = same ? fe : buildFEModel(vmF, () => 0);
  const nodesF: number[][] = Array.from({ length: feF.nComp }, () => []);
  for (let i = 0; i < feF.nNodes; i++) nodesF[feF.nodeComp[i]].push(i);
  const carry = same ? (u: Float64Array) => u : carryOver(vm, fe, vmF, feF);
  const skin = underCure(vmF, s), EF = new Float64Array(nF), isoF = new Float64Array(nF);
  const skinShape = (Ev: number, amount: number) => {
    if (!(amount > 0)) return new Float64Array(3 * feF.nNodes);
    EF.fill(Ev);
    for (let v = 0; v < nF; v++) isoF[v] = -amount * skin[v];
    const sys = assemble(feF, res.dx, res.dz, NU, EF, isoF);
    const k = penalty(sys.A);
    for (let c = 0; c < feF.nComp; c++) cradle(sys.A, nodesF[c], k);
    return solve(sys.A, sys.load, new Float64Array(3 * feF.nNodes), curlTuning.skinTol, feF);
  };
  // each body is fitted on its own; the biggest body's scale is reported
  let big = 0;
  for (let c = 1; c < feF.nComp; c++) if (nodesF[c].length > nodesF[big].length) big = c;
  const shape = (u: Float64Array) => {
    const out = new Float64Array(u.length);
    let max = 0, at = 0, scale = 0;
    for (let c = 0; c < feF.nComp; c++) {
      const f = fitOut(feF, u, nodesF[c], out);
      if (f.max > max) { max = f.max; at = f.at; }
      if (c === big) scale = f.scale;
    }
    return { u: out, shape: { max, at: nodeAt(vmF.grid, feF, at), scale } };
  };
  const add = (a: Float64Array, b: Float64Array) => { for (let i = 0; i < a.length; i++) a[i] += b[i]; return a; };
  const free = shape(add(Float64Array.from(carry(lockedFree)), skinShape(m.eGreen, curlTuning.skinGreen)));
  onProgress?.(0.94);
  const post = shape(add(Float64Array.from(carry(lockedPost)), skinShape(m.eCured, curlTuning.skinGreen + curlTuning.skinPost)));
  onProgress?.(1);
  const plate = same ? { u: platePart, max: pm, at: pAt } : (() => { const r = shape(carry(platePart)); return { u: r.u, max: r.shape.max, at: -1, where: r.shape.at }; })();

  return {
    grid: vmF.grid, voxels: vmF.voxels, nodes: feF.nodeGrid,
    dispPlate: Float32Array.from(plate.u), dispFree: Float32Array.from(free.u), dispPost: Float32Array.from(post.u),
    plate: { max: plate.max, at: 'where' in plate ? plate.where : nodeAt(vm.grid, fe, plate.at), scale: 0 }, free: free.shape, post: post.shape,
    pinned, stages, across,
  };
}

/**
 * Carries a displacement field from one voxel grid's nodes onto another's (the same part on a finer grid):
 * trilinear over the coarse cell each fine node falls in, from those of its corners the coarse part has, or the
 * nearest coarse node within three cells.
 */
function carryOver(vmC: VoxelModel, feC: FEModel, vmF: VoxelModel, feF: FEModel) {
  const C = vmC.grid, F = vmF.grid, NX = C.nx + 1, NY = C.ny + 1, NZ = C.nz + 1;
  const map = new Int32Array(NX * NY * NZ).fill(-1);
  for (let i = 0; i < feC.nNodes; i++) map[feC.nodeGrid[i]] = i;
  const at = (i: number, j: number, k: number) => (i < 0 || j < 0 || k < 0 || i >= NX || j >= NY || k >= NZ ? -1 : map[i + NX * (j + NY * k)]);
  // per fine node: up to 8 coarse nodes and weights
  const idx = new Int32Array(8 * feF.nNodes).fill(-1), w = new Float64Array(8 * feF.nNodes);
  for (let q = 0; q < feF.nNodes; q++) {
    const x = F.origin[0] + feF.nodeIJK[3 * q] * F.dx, y = F.origin[1] + feF.nodeIJK[3 * q + 1] * F.dx, z = F.origin[2] + feF.nodeIJK[3 * q + 2] * F.dz;
    const fx = (x - C.origin[0]) / C.dx, fy = (y - C.origin[1]) / C.dx, fz = (z - C.origin[2]) / C.dz;
    const i0 = Math.min(C.nx - 1, Math.max(0, Math.floor(fx))), j0 = Math.min(C.ny - 1, Math.max(0, Math.floor(fy))), k0 = Math.min(C.nz - 1, Math.max(0, Math.floor(fz)));
    const ax = Math.min(1, Math.max(0, fx - i0)), ay = Math.min(1, Math.max(0, fy - j0)), az = Math.min(1, Math.max(0, fz - k0));
    let sum = 0, m = 0;
    for (let c = 0; c < 8; c++) {
      const di = c & 1, dj = (c >> 1) & 1, dk = c >> 2, nC = at(i0 + di, j0 + dj, k0 + dk);
      if (nC < 0) continue;
      const wc = (di ? ax : 1 - ax) * (dj ? ay : 1 - ay) * (dk ? az : 1 - az);
      if (wc <= 0) continue;
      idx[8 * q + m] = nC; w[8 * q + m] = wc; sum += wc; m++;
    }
    if (sum > 0) { for (let c = 0; c < m; c++) w[8 * q + c] /= sum; continue; }
    // no corner of its cell in the coarse part: the nearest coarse node within three cells
    const ri = Math.round(fx), rj = Math.round(fy), rk = Math.round(fz);
    let best = -1, bd = Infinity;
    for (let r = 1; r <= 3 && best < 0; r++)
      for (let di = -r; di <= r; di++) for (let dj = -r; dj <= r; dj++) for (let dk = -r; dk <= r; dk++) {
        const nC = at(ri + di, rj + dj, rk + dk);
        if (nC < 0) continue;
        const d = ((ri + di - fx) * C.dx) ** 2 + ((rj + dj - fy) * C.dx) ** 2 + ((rk + dk - fz) * C.dz) ** 2;
        if (d < bd) { bd = d; best = nC; }
      }
    if (best >= 0) { idx[8 * q] = best; w[8 * q] = 1; }
  }
  return (u: Float64Array) => {
    const out = new Float64Array(3 * feF.nNodes);
    for (let q = 0; q < feF.nNodes; q++) for (let c = 0; c < 8; c++) {
      const nC = idx[8 * q + c];
      if (nC < 0) break;
      for (let a = 0; a < 3; a++) out[3 * q + a] += w[8 * q + c] * u[3 * nC + a];
    }
    return out;
  };
}

const nodeAt = (g: GridInfo, fe: FEModel, i: number): At =>
  [g.origin[0] + fe.nodeIJK[3 * i] * g.dx, g.origin[1] + fe.nodeIJK[3 * i + 1] * g.dx, g.origin[2] + fe.nodeIJK[3 * i + 2] * g.dz];

/** The curl result in the shape the viewer's warp views draw (only the fields they read are filled). */
export function curlSimResult(c: CurlResult): SimResult {
  const n = c.voxels.length;
  return {
    grid: c.grid, voxels: c.voxels, nodes: c.nodes, slabOf: new Int16Array(n), fill: new Float32Array(n).fill(1),
    tempEnd: new Float32Array(n), depositTime: new Float32Array(n), strainOnBed: new Float32Array(n), relaxed: new Float32Array(n),
    dispOnBed: c.dispPlate, dispAfter: c.dispFree, dispPost: c.dispPost,
    bedState: new Uint8Array(c.nodes.length), adhesionUse: new Float32Array(c.nodes.length),
    snapshots: [], layers: [], metrics: { offBed: false } as SimResult['metrics'], warnings: [], timings: {}, resin: true,
  };
}
