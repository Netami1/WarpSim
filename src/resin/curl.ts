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
// Three shapes come out:
// - on the plate at the end of the print: bodies that reach the plate are held at their bottom; a body held
//   only by supports thinner than a voxel floats (slender supports barely resist curl);
// - after removal: free, from the same locked-in state;
// - after post-cure: stiffer, with the post-cure shrinkage on top, more near the surface than deep inside
//   (the post-cure light and heat reach the skin first), which bends thin and uneven sections.
// The free shapes have the uniform shrink fitted out (it only scales the part) and are reported as what is
// left: distortion against the original, best-fit aligned.
import { pcg } from '../sim/fem';
import { assemble, bottomFaceStrain, buildFEModel, type FEModel } from '../sim/mechanics';
import { addDiag, buildMultigrid, diagOf, type BlockOp } from '../sim/multigrid';
import type { GridInfo, SimResult } from '../sim/types';
import { chooseResolution, voxelModel, type VoxelModel } from '../sim/voxelize';
import { gridFor, LayerSweep, type Tris } from './layerscan';
import type { ResinSettings } from './types';

/** Fraction of the linear print shrinkage that is locked in after the layer gels (estimate, to be fitted). */
export const LOCKED = 0.15;
/** Post-cure shrinkage falls off with depth below the surface over this length, mm (estimate). */
export const POSTCURE_DEPTH = 1.5;
/**
 * The print is followed in stages this tall (mm): each stage's slabs are born together on the surface as it
 * was, so the shrink mismatch builds once per stage. It is part of the model, fitted with LOCKED: a thinner
 * stack is held flat against the film while it cures and bends little on its own. Tall parts get fewer,
 * taller stages (at most MAX_STAGES), which understates their curl somewhat.
 */
export const STAGE_MM = 0.5;
export const MAX_STAGES = 60;
/** Bodies smaller than this share of the voxels (support stubs the grid cut loose) are left out of the solve. */
export const MIN_BODY = 0.01;
export const curlTuning = { stageMm: STAGE_MM, maxStages: MAX_STAGES, tol: 1e-4, ghost: 1e-2, pen: 10, soft: 1e-7, detail: 'fast' as 'fast' | 'normal' };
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

/** Voxel size for the curl solve: the FDM mode's choice for the same volume, at its 'fast' detail (about 4,000 voxels). */
export function curlResolution(t: Tris, layerHeight: number) {
  const P = t.P, I = t.I ?? Uint32Array.from({ length: P.length / 3 }, (_, i) => i);
  return chooseResolution({ positions: P, indices: I }, layerHeight, curlTuning.detail);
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
  const { dx, dz } = curlResolution(t, s.layerHeight);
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
  // the springs only take away the free drift a solver cannot pin down, and bend nothing measurably
  const cradle = (A: BlockOp, nodes: number[], k: number) => hold(A, nodes, (curlTuning.soft / curlTuning.pen) * k);
  const penalty = (A: BlockOp) => { let sum = 0; for (let i = 0; i < A.n; i++) sum += diagOf(A, i); return (curlTuning.pen * sum) / A.n; };
  const solve = (A: BlockOp, load: Float64Array, u: Float64Array, tol: number) => {
    const mg = buildMultigrid(A, fe.nodeIJK, fe.dims, fe.spacing);
    pcg(A.n, mg.mul, load, u, mg.apply, tol, 600);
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

  // ---- free shapes; each body is fitted on its own, and the biggest body's scale is reported
  let big = 0;
  for (let c = 1; c < fe.nComp; c++) if (compNodes[c].length > compNodes[big].length) big = c;
  const freeShape = (Ev: number, iso: Float64Array) => {
    E.fill(Ev);
    const sys = assemble(fe, dx, dz, NU, E, iso, plane);
    const k = penalty(sys.A);
    for (let c = 0; c < fe.nComp; c++) cradle(sys.A, compNodes[c], k);
    const uf = solve(sys.A, sys.load, Float64Array.from(dispPlate), curlTuning.tol);
    const out = new Float64Array(uf.length);
    let max = 0, at = 0, scale = 0;
    for (let c = 0; c < fe.nComp; c++) {
      const f = fitOut(fe, uf, compNodes[c], out);
      if (f.max > max) { max = f.max; at = f.at; }
      if (c === big) scale = f.scale;
    }
    return { u: out, shape: { max, at: nodeAt(vm.grid, fe, at), scale } };
  };
  const free = freeShape(m.eGreen, noIso);
  onProgress?.(0.9);
  const depth = surfaceDepth(vm), iso = new Float64Array(n), epc = m.shrinkPostCure / 3;
  for (let v = 0; v < n; v++) iso[v] = -epc * Math.exp(-depth[v] / POSTCURE_DEPTH);
  const post = freeShape(m.eCured, iso);
  onProgress?.(1);

  return {
    grid: vm.grid, voxels: vm.voxels, nodes: fe.nodeGrid,
    dispPlate: Float32Array.from(platePart), dispFree: Float32Array.from(free.u), dispPost: Float32Array.from(post.u),
    plate: { max: pm, at: nodeAt(vm.grid, fe, pAt), scale: 0 }, free: free.shape, post: post.shape,
    pinned, stages,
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
