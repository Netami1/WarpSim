import { count, lap, maxOf, now } from './perf';
import { prepareSolver, type Product } from './solver';

// Geometric multigrid V-cycle preconditioner for the voxel FE system.
// Every level is a 3×3-block operator on a structured node grid in which a node couples only to its
// 27 grid neighbours (Galerkin coarsening with trilinear interpolation keeps that stencil), so a level
// is stored as 27 blocks per node: one neighbour index per 9 values, no general sparse matrix.
// Trilinear prolongation (exact for rigid-body modes), Galerkin coarse operators (Pᵀ A P, so irregular
// part outlines are handled automatically), semi-coarsening along the finest spacing first (voxels are
// usually flatter than they are wide), symmetric block Gauss-Seidel smoothing and a dense Cholesky
// solve on the coarsest level.
// Which nodes each level has and how they connect depends only on the part, not on the stiffness, so
// it is kept across solves. Each solve refills the rows whose stiffness changed.
// The solve's own loops (the smoother, the residuals, Pᵀ A P and the CG product) run on a packed form
// of each level that holds only the blocks a node actually has (a thin shell has half its 27 slots
// empty). With every core busy the solves wait on memory more than on arithmetic, so the V-cycle
// (smoothing and its residuals) reads a 32-bit copy of those blocks, half as much again: it only
// preconditions, so CG still converges to the same tolerance on the exact 64-bit operator, and the
// answers move by about one part in a billion. Pᵀ A P and the CG product keep 64 bits.

/** A 3×3-block operator on voxel grid nodes; slot s = (dx+1) + 3(dy+1) + 9(dz+1) of a node holds the neighbour at that offset. */
export interface BlockOp {
  /** unknowns: 3 per node */
  n: number;
  nN: number;
  /** 27 per node: the neighbour node in each slot, -1 = none; slot 13 is the node itself */
  nbr: Int32Array;
  /** Row-major 3×3 blocks in slot order, omitting empty slots when packed. */
  blk: Float64Array;
  /** Tracked assemblers own their hierarchy so other matrices cannot overwrite blk. */
  /** Possible changes since this assembler last supplied its own hierarchy. */
  packed?: Shape[];
  pending?: { nodes: Int32Array; rows: Uint8Array };
}

/** the slot of a node's own block */
export const SELF = 13;

/** add v to the diagonal entry of unknown `dof` */
export function addDiag(A: BlockOp, dof: number, v: number) {
  const i = (dof / 3) | 0, c = dof - 3 * i;
  A.blk[(A.packed?.[0].index?.[27 * i + SELF] ?? 27 * i + SELF) * 9 + 4 * c] += v;
  if (A.pending) A.pending.rows[i] = 1;
}
export function diagOf(A: BlockOp, dof: number) {
  const i = (dof / 3) | 0, c = dof - 3 * i;
  return A.blk[(A.packed?.[0].index?.[27 * i + SELF] ?? 27 * i + SELF) * 9 + 4 * c];
}

/** y = A x */
export function blockMul(A: BlockOp, x: Float64Array, y: Float64Array) {
  const { nN, nbr, blk } = A;
  for (let i = 0; i < nN; i++) {
    let y0 = 0, y1 = 0, y2 = 0;
    for (let s = 0; s < 27; s++) {
      const j = nbr[27 * i + s];
      if (j < 0) continue;
      const o = (A.packed?.[0].index?.[27 * i + s] ?? 27 * i + s) * 9, q = 3 * j;
      const x0 = x[q], x1 = x[q + 1], x2 = x[q + 2];
      y0 += blk[o] * x0 + blk[o + 1] * x1 + blk[o + 2] * x2;
      y1 += blk[o + 3] * x0 + blk[o + 4] * x1 + blk[o + 5] * x2;
      y2 += blk[o + 6] * x0 + blk[o + 7] * x1 + blk[o + 8] * x2;
    }
    y[3 * i] = y0; y[3 * i + 1] = y1; y[3 * i + 2] = y2;
  }
}

/** One level's shape: its nodes, their neighbours, and how it hands down to the next coarser level. */
export interface Shape {
  accumulate?: () => void;
  /** Fine-level assembly scratch space reserved before instantiating the solver. */
  workspace?: number;
  arena?: { memory: WebAssembly.Memory; offset: number };
  /** Maps occupied neighbour slots to packed block numbers. */
  index?: Int32Array;
  /** A GPU upload can use dirty rows only on consecutive builds. */
  version?: number;
  product?: Product;
  nN: number;
  nbr: Int32Array;
  /** grid coordinates (3 per node) */
  ijk: Int32Array;
  /** to the next coarser level: the coarse parents of each node (CSR) and their weights */
  pPtr?: Int32Array;
  pIdx?: Int32Array;
  pW?: Float64Array;
  /** the slots that hold a block, node by node (CSR): the neighbour and the slot */
  ptr: Int32Array;
  col: Int32Array;
  slot: Int32Array;
  /** per node, the end of its neighbours numbered below it (they come first: slots run in grid order, as the nodes do) */
  low: Int32Array | null;
  /** Rows per cache block, at least the largest distance between coupled nodes. */
  span: number;
  /** Rows to refill on this build, propagated through the interpolation stencils. */
  dirty: Uint8Array;
  /** For direct assembly blk aliases val. Other levels pack from 27 slots per node. */
  blk: Float64Array | null;
  val: Float64Array;
  v32: Float32Array<ArrayBuffer>;
  dinv: Float64Array;
  x: Float64Array; b: Float64Array; r: Float64Array;
}

/** coarsest level: solved directly */
const COARSEST_DOF = 450;

const shapes = new WeakMap<Int32Array, Shape[]>();

export function hierarchyShape(nbr0: Int32Array, nodeIJK: Int32Array, dims: number[], h: number[], workspace = 0): Shape[] {
  const cached = !workspace && shapes.get(nodeIJK);
  if (cached) return cached;
  const levels: Shape[] = [];
  let nbr = nbr0, ijk = nodeIJK, D = dims.slice(), H = h.slice();
  for (let lev = 0; lev < 12; lev++) {
    const nN = ijk.length / 3;
    const L: Shape = { nN, nbr, ijk, ...packShape(nbr, nN), blk: null, dinv: new Float64Array(9 * nN), x: new Float64Array(3 * nN), b: new Float64Array(3 * nN), r: new Float64Array(3 * nN) };
    levels.push(L);
    if (3 * nN <= COARSEST_DOF) break;
    const minH = Math.min(...H.map((v, d) => (D[d] > 2 ? v : Infinity)));
    if (!Number.isFinite(minH)) break;
    let coarsen = H.map((v, d) => D[d] > 2 && v < 1.9 * minH && (D[d] > 4 || d < 2));
    // a thin direction with few nodes barely shrinks the problem; coarsen the others instead
    if (!coarsen.some(Boolean)) coarsen = H.map((_, d) => D[d] > 2);
    const CD = D.map((N, d) => (coarsen[d] ? Math.ceil((N - 1) / 2) + 1 : N));
    // parents of each node, as coarse grid indices
    const pPtr = new Int32Array(nN + 1);
    const gList: number[] = [], wList: number[] = [];
    const per: number[][] = [[], [], []];
    for (let f = 0; f < nN; f++) {
      for (let d = 0; d < 3; d++) {
        const i = ijk[3 * f + d];
        per[d] = !coarsen[d] ? [i, 1] : i % 2 === 0 ? [i / 2, 1] : [(i - 1) / 2, 0.5, (i + 1) / 2, 0.5];
      }
      for (let a = 0; a < per[0].length; a += 2) for (let b = 0; b < per[1].length; b += 2) for (let c = 0; c < per[2].length; c += 2) {
        gList.push(per[0][a] + CD[0] * (per[1][b] + CD[1] * per[2][c]));
        wList.push(per[0][a + 1] * per[1][b + 1] * per[2][c + 1]);
      }
      pPtr[f + 1] = gList.length;
    }
    const keys = Array.from(new Set(gList)).sort((p, q) => p - q);
    const nc = keys.length;
    if (nc >= nN * 0.85) break; // not coarsening any more
    const id = new Map<number, number>();
    keys.forEach((g, i) => id.set(g, i));
    const pIdx = Int32Array.from(gList, (g) => id.get(g)!);
    const cijk = new Int32Array(3 * nc);
    keys.forEach((g, i) => { cijk[3 * i] = g % CD[0]; cijk[3 * i + 1] = Math.floor(g / CD[0]) % CD[1]; cijk[3 * i + 2] = Math.floor(g / (CD[0] * CD[1])); });
    // the coarse stencil: where Pᵀ A P has a block
    const cnbr = new Int32Array(27 * nc).fill(-1);
    for (let i = 0; i < nN; i++) {
      for (let p = pPtr[i]; p < pPtr[i + 1]; p++) {
        const I = pIdx[p];
        for (let s = 0; s < 27; s++) {
          const j = nbr[27 * i + s];
          if (j < 0) continue;
          for (let q = pPtr[j]; q < pPtr[j + 1]; q++) {
            const J = pIdx[q];
            cnbr[27 * I + slotOf(cijk, I, J)] = J;
          }
        }
      }
    }
    L.pPtr = pPtr; L.pIdx = pIdx; L.pW = Float64Array.from(wList);
    nbr = cnbr; ijk = cijk; D = CD; H = H.map((v, d) => (coarsen[d] ? 2 * v : v));
  }
  if (workspace) {
    const fine = levels[0];
    fine.workspace = workspace;
    const index = fine.index = new Int32Array(27 * fine.nN);
    for (let i = 0; i < fine.nN; i++) for (let p = fine.ptr[i]; p < fine.ptr[i + 1]; p++)
      index[27 * i + fine.slot[p]] = p;
  }
  levels[0].product = prepareSolver(levels);
  if (!levels[0].product) for (const L of levels) L.val = new Float64Array(9 * L.col.length);
  if (!workspace) shapes.set(nodeIJK, levels);
  return levels;
}

/** Where a level's blocks are: the occupied slots of each node, in slot order. */
function packShape(nbr: Int32Array, nN: number) {
  let m = 0, span = 128;
  for (let i = 0; i < 27 * nN; i++) if (nbr[i] >= 0) m++;
  const ptr = new Int32Array(nN + 1), col = new Int32Array(m), slot = new Int32Array(m);
  for (let i = 0, p = 0; i < nN; i++) {
    for (let s = 0; s < 27; s++) {
      const j = nbr[27 * i + s];
      if (j < 0) continue;
      span = Math.max(span, Math.abs(i - j));
      col[p] = j; slot[p] = s; p++;
    }
    ptr[i + 1] = p;
  }
  let low: Int32Array | null = new Int32Array(nN);
  for (let i = 0; i < nN && low; i++) {
    let e = ptr[i];
    while (e < ptr[i + 1] && col[e] < i) e++;
    low[i] = e;
    for (let q = e; q < ptr[i + 1]; q++) if (col[q] < i) { low = null; break; } // not in order: no shortcut
  }
  return { ptr, col, slot, low, span, dirty: new Uint8Array(nN), val: new Float64Array(0), v32: new Float32Array(9 * m) };
}

// Compare against the last packed operator, including the current bed bonds.
// Unprinted layers often stay identical through many successive creep solves.
function changedRows(L: Shape, blk: Float64Array, pending?: Uint8Array) {
  const { ptr, slot, val, dirty } = L;
  dirty.fill(0);
  rows: for (let i = 0; i < L.nN; i++) {
    if (pending && !pending[i]) continue;
    for (let p = ptr[i]; p < ptr[i + 1]; p++) {
      const o = (27 * i + slot[p]) * 9, d = 9 * p;
      for (let k = 0; k < 9; k++) if (!Object.is(blk[o + k], val[d + k])) {
        dirty[i] = 1;
        continue rows;
      }
    }
  }
}

/** Copy a level's blocks (by slot) into its packed buffers. */
function pack(L: Shape) {
  const { nN, ptr, slot, val, v32 } = L, blk = L.blk!;
  for (let i = 0; i < nN; i++) {
    if (!L.dirty[i]) continue;
    for (let p = ptr[i]; p < ptr[i + 1]; p++) {
      const o = (27 * i + slot[p]) * 9, d = 9 * p;
      for (let k = 0; k < 9; k++) v32[d + k] = val[d + k] = blk[o + k];
    }
  }
}

/** y = A x on a packed level: the same sums, in the same order, as blockMul */
function packedMul(L: Shape, x: Float64Array, y: Float64Array) {
  const { nN, ptr, col } = L, val = L.val;
  for (let i = 0; i < nN; i++) {
    let y0 = 0, y1 = 0, y2 = 0;
    for (let p = ptr[i], e = ptr[i + 1]; p < e; p++) {
      const o = 9 * p | 0, q = 3 * col[p] | 0;
      const x0 = x[q], x1 = x[q + 1], x2 = x[q + 2];
      y0 += val[o] * x0 + val[o + 1] * x1 + val[o + 2] * x2;
      y1 += val[o + 3] * x0 + val[o + 4] * x1 + val[o + 5] * x2;
      y2 += val[o + 6] * x0 + val[o + 7] * x1 + val[o + 8] * x2;
    }
    y[3 * i] = y0; y[3 * i + 1] = y1; y[3 * i + 2] = y2;
  }
}

// Keep these loops separate so each hot load always sees the same typed array.
// Sum the 32-bit product before subtracting it, preserving the rounding of b - A x.
function residual(L: Shape, x: Float64Array, y: Float64Array, b: Float64Array, start: number, end: number) {
  const { ptr, col } = L, val = L.v32;
  for (let i = start; i < end; i++) {
    let y0 = y[3 * i], y1 = y[3 * i + 1], y2 = y[3 * i + 2];
    for (let p = L.low ? L.low[i] : ptr[i], e = ptr[i + 1]; p < e; p++) {
      const o = 9 * p | 0, q = 3 * col[p] | 0;
      const x0 = x[q], x1 = x[q + 1], x2 = x[q + 2];
      y0 += val[o] * x0 + val[o + 1] * x1 + val[o + 2] * x2;
      y1 += val[o + 3] * x0 + val[o + 4] * x1 + val[o + 5] * x2;
      y2 += val[o + 6] * x0 + val[o + 7] * x1 + val[o + 8] * x2;
    }
    y[3 * i] = b[3 * i] - y0; y[3 * i + 1] = b[3 * i + 1] - y1; y[3 * i + 2] = b[3 * i + 2] - y2;
  }
}

const slotOf = (ijk: Int32Array, I: number, J: number) =>
  (ijk[3 * J] - ijk[3 * I] + 1) + 3 * (ijk[3 * J + 1] - ijk[3 * I + 1] + 1) + 9 * (ijk[3 * J + 2] - ijk[3 * I + 2] + 1);

export type Accelerator = (levels: Shape[], coarse: Float64Array) => (r: Float64Array, z: Float64Array) => Promise<void>;

export interface Multigrid {
  apply: (r: Float64Array, z: Float64Array) => void | Promise<void>;
  /** y = A x, as blockMul(A, x, y) gives it, from the packed copy of A */
  mul: Product;
}

/**
 * Preconditioner for A. The hierarchy's numbers live in buffers kept with the part's shape, so a
 * multigrid is good until the next one is built for the same part (solves run one after another).
 * @param nodeIJK per-node grid coordinates (3 per node) on the finest grid; also the key the shape is kept under
 * @param dims node-grid dimensions [NX, NY, NZ]
 * @param h spacing [hx, hy, hz]
 */
export function buildMultigrid(A: BlockOp, nodeIJK: Int32Array, dims: number[], h: number[], accelerate?: Accelerator): Multigrid {
  let t = now();
  const levels = A.packed ?? hierarchyShape(A.nbr, nodeIJK, dims, h);
  t = lap('mg.shape.ms', t);
  // Pending rows accumulate across skipped solves and contact edits. The
  // packed values already contain the edits, so comparing them would miss changes.
  const pending = A.pending?.nodes === nodeIJK ? A.pending.rows : undefined;
  if (A.packed) {
    if (pending) levels[0].dirty.set(pending);
    else levels[0].dirty.fill(1);
  } else if (levels[0].blk) changedRows(levels[0], A.blk, levels[0].blk === A.blk ? pending : undefined);
  else levels[0].dirty.fill(1);
  levels[0].blk = A.blk;
  for (let l = 0; l < levels.length; l++) {
    const L = levels[l];
    if (l > 0) galerkin(levels[l - 1], L);
    if (!l && A.packed) {
      for (let i = 0; i < L.nN;) {
        if (!L.dirty[i]) { i++; continue; }
        const start = 9 * L.ptr[i++];
        while (i < L.nN && L.dirty[i]) i++;
        L.v32.set(L.val.subarray(start, 9 * L.ptr[i]), start);
      }
    } else pack(L);
    L.version = (L.version ?? 0) + 1;
    invertDiagonal(L);
  }
  t = lap('mg.galerkin.ms', t);
  pending?.fill(0);
  const last = levels[levels.length - 1];
  const coarseL = denseCholesky(last);
  lap('mg.cholesky.ms', t);
  for (let l = 0; l < levels.length; l++) { maxOf(`mg.L${l}.nN`, levels[l].nN); maxOf(`mg.L${l}.nnzBlocks`, levels[l].col.length); }
  count('mg.builds'); maxOf('mg.levels', levels.length); maxOf('mg.coarseDof', 3 * last.nN); maxOf('mg.fineDof', 3 * levels[0].nN);
  const fine = levels[0];
  return { apply: accelerate?.(levels, coarseL) ?? ((r, z) => vcycle(levels, coarseL, 0, r, z)), mul: fine.product ?? ((x, y) => packedMul(fine, x, y)) };
}

/** C = Pᵀ A P into the coarse level's blocks */
function galerkin(F: Shape, C: Shape) {
  const n = 27 * 9 * C.nN;
  if (!C.blk || C.blk.length !== n) C.blk = new Float64Array(n);
  const cb = C.blk;
  const fv = F.val, fPtr = F.ptr, fCol = F.col, pPtr = F.pPtr!, pIdx = F.pIdx!, pW = F.pW!, cijk = C.ijk;
  // A changed fine row affects exactly its parents' rows in Pᵀ A P.
  // Rebuild those from zero in the original order, including unchanged contributors.
  C.dirty.fill(0);
  for (let i = 0; i < F.nN; i++) if (F.dirty[i]) {
    for (let p = pPtr[i]; p < pPtr[i + 1]; p++) C.dirty[pIdx[p]] = 1;
  }
  for (let i = 0; i < C.nN; i++) if (C.dirty[i]) cb.fill(0, 27 * 9 * i, 27 * 9 * (i + 1));
  if (C.accumulate) return C.accumulate();
  for (let i = 0; i < F.nN; i++) {
    for (let p = pPtr[i]; p < pPtr[i + 1]; p++) {
      const I = pIdx[p], wI = pW[p];
      if (!C.dirty[I]) continue;
      const xI = cijk[3 * I] - 1, yI = cijk[3 * I + 1] - 1, zI = cijk[3 * I + 2] - 1;
      for (let e = fPtr[i]; e < fPtr[i + 1]; e++) {
        const j = fCol[e];
        const bo = 9 * e | 0;
        for (let q = pPtr[j]; q < pPtr[j + 1]; q++) {
          const J = pIdx[q], w = wI * pW[q];
          const cs = (cijk[3 * J] - xI) + 3 * (cijk[3 * J + 1] - yI) + 9 * (cijk[3 * J + 2] - zI);
          const co = (27 * I + cs) * 9 | 0;
          cb[co + 0] += w * fv[bo + 0];
          cb[co + 1] += w * fv[bo + 1];
          cb[co + 2] += w * fv[bo + 2];
          cb[co + 3] += w * fv[bo + 3];
          cb[co + 4] += w * fv[bo + 4];
          cb[co + 5] += w * fv[bo + 5];
          cb[co + 6] += w * fv[bo + 6];
          cb[co + 7] += w * fv[bo + 7];
          cb[co + 8] += w * fv[bo + 8];
        }
      }
    }
  }
}

/** inverse of each node's own 3×3 block, for block Gauss-Seidel */
function invertDiagonal(L: Shape) {
  const b = L.blk!, d = L.dinv;
  for (let i = 0; i < L.nN; i++) {
    if (!L.dirty[i]) continue;
    const o = (L.index?.[27 * i + SELF] ?? 27 * i + SELF) * 9;
    const a = b[o], bb = b[o + 1], c = b[o + 2], e = b[o + 3], f = b[o + 4], g = b[o + 5], hh = b[o + 6], k = b[o + 7], m = b[o + 8];
    const c0 = f * m - g * k, c1 = g * hh - e * m, c2 = e * k - f * hh;
    const det = a * c0 + bb * c1 + c * c2;
    const q = 9 * i;
    if (Math.abs(det) > 1e-30 * Math.abs(a * f * m) && det !== 0) {
      const r = 1 / det;
      d[q] = c0 * r; d[q + 1] = (c * k - bb * m) * r; d[q + 2] = (bb * g - c * f) * r;
      d[q + 3] = c1 * r; d[q + 4] = (a * m - c * hh) * r; d[q + 5] = (c * e - a * g) * r;
      d[q + 6] = c2 * r; d[q + 7] = (bb * hh - a * k) * r; d[q + 8] = (a * f - bb * e) * r;
    } else {
      d.fill(0, q, q + 9);
      d[q] = a ? 1 / a : 0; d[q + 4] = f ? 1 / f : 0; d[q + 8] = m ? 1 / m : 0;
    }
  }
}

/**
 * The first forward sweep from x = 0: a node's neighbours numbered above it (and the node itself) are
 * still 0 when it is updated, so only those below it count. The same sums as sweep() from zero, without
 * the terms that are 0.
 */
function sweepFromZero(L: Shape, b: Float64Array, x: Float64Array, start: number, end: number) {
  const { ptr, col, v32: val, dinv } = L, low = L.low!;
  for (let i = start; i < end; i++) {
    let r0 = b[3 * i], r1 = b[3 * i + 1], r2 = b[3 * i + 2];
    for (let p = ptr[i], e = low[i]; p < e; p++) {
      const o = 9 * p | 0, q = 3 * col[p] | 0;
      const x0 = x[q], x1 = x[q + 1], x2 = x[q + 2];
      r0 -= val[o] * x0 + val[o + 1] * x1 + val[o + 2] * x2;
      r1 -= val[o + 3] * x0 + val[o + 4] * x1 + val[o + 5] * x2;
      r2 -= val[o + 6] * x0 + val[o + 7] * x1 + val[o + 8] * x2;
    }
    const d = 9 * i;
    x[3 * i] = dinv[d] * r0 + dinv[d + 1] * r1 + dinv[d + 2] * r2;
    x[3 * i + 1] = dinv[d + 3] * r0 + dinv[d + 4] * r1 + dinv[d + 5] * r2;
    x[3 * i + 2] = dinv[d + 6] * r0 + dinv[d + 7] * r1 + dinv[d + 8] * r2;
  }
}

// Lower neighbours already have their final forward values. Accumulate their
// products twice (subtract for GS, add from zero for the residual) but compute
// them only once. The residual finishes the row once upper neighbours settle.
function sweepAndStartResidual(L: Shape, b: Float64Array, x: Float64Array, start: number, end: number) {
  const { ptr, col, v32: val, dinv, r, low } = L;
  for (let i = start; i < end; i++) {
    let r0 = b[3 * i], r1 = b[3 * i + 1], r2 = b[3 * i + 2];
    let y0 = 0, y1 = 0, y2 = 0;
    const mid = low ? low[i] : ptr[i];
    for (let p = ptr[i]; p < mid; p++) {
      const o = 9 * p | 0, q = 3 * col[p] | 0;
      const x0 = x[q], x1 = x[q + 1], x2 = x[q + 2];
      const v0 = val[o] * x0 + val[o + 1] * x1 + val[o + 2] * x2;
      const v1 = val[o + 3] * x0 + val[o + 4] * x1 + val[o + 5] * x2;
      const v2 = val[o + 6] * x0 + val[o + 7] * x1 + val[o + 8] * x2;
      r0 -= v0; r1 -= v1; r2 -= v2;
      y0 += v0; y1 += v1; y2 += v2;
    }
    r[3 * i] = y0; r[3 * i + 1] = y1; r[3 * i + 2] = y2;
    for (let p = mid, e = ptr[i + 1]; p < e; p++) {
      const o = 9 * p | 0, q = 3 * col[p] | 0;
      const x0 = x[q], x1 = x[q + 1], x2 = x[q + 2];
      r0 -= val[o] * x0 + val[o + 1] * x1 + val[o + 2] * x2;
      r1 -= val[o + 3] * x0 + val[o + 4] * x1 + val[o + 5] * x2;
      r2 -= val[o + 6] * x0 + val[o + 7] * x1 + val[o + 8] * x2;
    }
    const d = 9 * i;
    x[3 * i] += dinv[d] * r0 + dinv[d + 1] * r1 + dinv[d + 2] * r2;
    x[3 * i + 1] += dinv[d + 3] * r0 + dinv[d + 4] * r1 + dinv[d + 5] * r2;
    x[3 * i + 2] += dinv[d + 6] * r0 + dinv[d + 7] * r1 + dinv[d + 8] * r2;
  }
}

/** one block Gauss-Seidel sweep, forward or backward */
function sweep(L: Shape, b: Float64Array, x: Float64Array, start: number, end: number, step: number) {
  const { ptr, col, v32: val, dinv } = L;
  for (let i = start; i !== end; i += step) {
    let r0 = b[3 * i], r1 = b[3 * i + 1], r2 = b[3 * i + 2];
    for (let p = ptr[i], e = ptr[i + 1]; p < e; p++) {
      const o = 9 * p | 0, q = 3 * col[p] | 0;
      const x0 = x[q], x1 = x[q + 1], x2 = x[q + 2];
      r0 -= val[o] * x0 + val[o + 1] * x1 + val[o + 2] * x2;
      r1 -= val[o + 3] * x0 + val[o + 4] * x1 + val[o + 5] * x2;
      r2 -= val[o + 6] * x0 + val[o + 7] * x1 + val[o + 8] * x2;
    }
    const d = 9 * i;
    x[3 * i] += dinv[d] * r0 + dinv[d + 1] * r1 + dinv[d + 2] * r2;
    x[3 * i + 1] += dinv[d + 3] * r0 + dinv[d + 4] * r1 + dinv[d + 5] * r2;
    x[3 * i + 2] += dinv[d + 6] * r0 + dinv[d + 7] * r1 + dinv[d + 8] * r2;
  }
}

function denseCholesky(L: Shape): Float64Array {
  const n = 3 * L.nN, blk = L.blk!;
  const M = new Float64Array(n * n);
  // Cholesky cannot fill entries before a row's first structural nonzero.
  // On a tall grid even the coarsest matrix can have a narrow band.
  const first = Int32Array.from({ length: n }, (_, i) => i);
  for (let i = 0; i < L.nN; i++) for (let s = 0; s < 27; s++) {
    const j = L.nbr[27 * i + s];
    if (j < 0) continue;
    for (let r = 0; r < 3; r++) first[3 * i + r] = Math.min(first[3 * i + r], 3 * j);
    const o = (L.index?.[27 * i + s] ?? 27 * i + s) * 9;
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) M[(3 * i + r) * n + 3 * j + c] = blk[o + 3 * r + c];
  }
  let maxD = 0;
  for (let i = 0; i < n; i++) maxD = Math.max(maxD, M[i * n + i]);
  for (let j = 0; j < n; j++) {
    let d = M[j * n + j];
    for (let k = first[j]; k < j; k++) d -= M[j * n + k] * M[j * n + k];
    d = d > 1e-12 * maxD ? Math.sqrt(d) : Math.sqrt(1e-12 * maxD + 1e-300);
    M[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      if (first[i] > j) continue;
      let s = M[i * n + j];
      for (let k = Math.max(first[i], first[j]); k < j; k++) s -= M[i * n + k] * M[j * n + k];
      M[i * n + j] = s / d;
    }
    for (let k = j + 1; k < n; k++) M[j * n + k] = 0;
  }
  return M;
}

function choleskySolve(L: Float64Array, n: number, b: Float64Array, x: Float64Array) {
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let k = 0; k < i; k++) s -= L[i * n + k] * x[k];
    x[i] = s / L[i * n + i];
  }
  for (let i = n - 1; i >= 0; i--) {
    let s = x[i];
    for (let k = i + 1; k < n; k++) s -= L[k * n + i] * x[k];
    x[i] = s / L[i * n + i];
  }
}

function vcycle(levels: Shape[], coarseL: Float64Array, l: number, b: Float64Array, x: Float64Array) {
  const L = levels[l];
  if (l === levels.length - 1) { choleskySolve(coarseL, 3 * L.nN, b, x); return; }
  // Pipeline the two forward sweeps and residual while rows are still in cache.
  // A block only reads itself and its immediate neighbours, so the second
  // sweep can follow one block behind the first, and the residual one behind
  // that. Each pass visits rows in its original order, including the short tail.
  const { r, span, nN } = L;
  if (!L.low) x.fill(0);
  for (let i = 0; i < nN + 2 * span; i += span) {
    if (i < nN) {
      if (L.low) sweepFromZero(L, b, x, i, Math.min(i + span, nN));
      else sweep(L, b, x, i, Math.min(i + span, nN), 1);
    }
    if (i >= span && i - span < nN) sweepAndStartResidual(L, b, x, i - span, Math.min(i, nN));
    if (i >= 2 * span) residual(L, x, r, b, i - 2 * span, Math.min(i - span, nN));
  }
  const C = levels[l + 1];
  const bc = C.b, xc = C.x, pPtr = L.pPtr!, pIdx = L.pIdx!, pW = L.pW!;
  bc.fill(0);
  for (let i = 0; i < L.nN; i++) {
    const r0 = r[3 * i], r1 = r[3 * i + 1], r2 = r[3 * i + 2];
    for (let p = pPtr[i]; p < pPtr[i + 1]; p++) {
      const I = 3 * pIdx[p], w = pW[p];
      bc[I] += w * r0; bc[I + 1] += w * r1; bc[I + 2] += w * r2;
    }
  }
  vcycle(levels, coarseL, l + 1, bc, xc);
  for (let i = 0; i < L.nN; i++) {
    let s0 = 0, s1 = 0, s2 = 0;
    for (let p = pPtr[i]; p < pPtr[i + 1]; p++) {
      const I = 3 * pIdx[p], w = pW[p];
      s0 += w * xc[I]; s1 += w * xc[I + 1]; s2 += w * xc[I + 2];
    }
    x[3 * i] += s0; x[3 * i + 1] += s1; x[3 * i + 2] += s2;
  }
  // The same one-block lag for the two backward sweeps.
  for (let i = nN; i > -span; i -= span) {
    if (i > 0) sweep(L, b, x, i - 1, Math.max(0, i - span) - 1, -1);
    if (i < nN) sweep(L, b, x, i + span - 1, Math.max(0, i) - 1, -1);
  }
}
