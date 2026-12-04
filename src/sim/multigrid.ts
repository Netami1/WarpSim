import type { CSR } from './fem';

// Geometric multigrid V-cycle preconditioner for the voxel FE system.
// Trilinear prolongation on the structured node grid (exact for rigid-body modes), Galerkin coarse
// operators (Pᵀ A P, so irregular part outlines are handled automatically), semi-coarsening along
// the finest spacing first (voxels are usually flatter than they are wide), symmetric Gauss-Seidel
// smoothing and a dense Cholesky solve on the coarsest level.

interface Level {
  A: CSR;
  P?: CSR; // fine (this level) -> coarse (next level)
  Pt?: CSR;
  x: Float64Array; b: Float64Array; r: Float64Array;
}

export interface Multigrid {
  levels: Level[];
  coarseL: Float64Array; // dense Cholesky factor of the coarsest operator
  apply: (r: Float64Array, z: Float64Array) => void;
}

/**
 * @param nodeIJK per-node grid coordinates (3 per node) on the finest grid
 * @param dims node-grid dimensions [NX, NY, NZ]
 * @param h spacing [hx, hy, hz]
 */
export function buildMultigrid(A: CSR, nodeIJK: Int32Array, dims: number[], h: number[]): Multigrid {
  const levels: Level[] = [];
  let curA = A;
  let ijk = nodeIJK;
  let D = dims.slice();
  let H = h.slice();
  for (let lev = 0; lev < 12; lev++) {
    const L: Level = { A: curA, x: new Float64Array(curA.n), b: new Float64Array(curA.n), r: new Float64Array(curA.n) };
    levels.push(L);
    if (curA.n <= 900) break;
    const minH = Math.min(...H.map((v, d) => (D[d] > 2 ? v : Infinity)));
    if (!Number.isFinite(minH)) break;
    let coarsen = H.map((v, d) => D[d] > 2 && v < 1.9 * minH && (D[d] > 4 || d < 2));
    // a thin direction with few nodes barely shrinks the problem; coarsen the others instead
    if (!coarsen.some(Boolean)) coarsen = H.map((_, d) => D[d] > 2);
    const nNodes = curA.n / 3;
    // coarse grid sizes
    const CD = D.map((N, d) => (coarsen[d] ? Math.ceil((N - 1) / 2) + 1 : N));
    const map = new Map<number, number>();
    const contrib: number[][] = []; // per fine node: list of [coarseGridIndex, weight]
    const keys: number[] = [];
    for (let f = 0; f < nNodes; f++) {
      const per: [number, number][][] = [0, 1, 2].map((d) => {
        const i = ijk[3 * f + d];
        if (!coarsen[d]) return [[i, 1]];
        return i % 2 === 0 ? [[i / 2, 1]] : [[(i - 1) / 2, 0.5], [(i + 1) / 2, 0.5]];
      });
      const list: number[] = [];
      for (const [a, wa] of per[0]) for (const [b, wb] of per[1]) for (const [c, wc] of per[2]) {
        const g = a + CD[0] * (b + CD[1] * c);
        list.push(g, wa * wb * wc);
        if (!map.has(g)) { map.set(g, -1); keys.push(g); }
      }
      contrib.push(list);
    }
    keys.sort((p, q) => p - q);
    keys.forEach((g, i) => map.set(g, i));
    const nc = keys.length;
    if (nc * 3 >= curA.n * 0.85) break; // not coarsening any more
    const cijk = new Int32Array(3 * nc);
    keys.forEach((g, i) => { cijk[3 * i] = g % CD[0]; cijk[3 * i + 1] = Math.floor(g / CD[0]) % CD[1]; cijk[3 * i + 2] = Math.floor(g / (CD[0] * CD[1])); });
    // P (3 nNodes x 3 nc)
    const rowPtr = new Int32Array(3 * nNodes + 1);
    for (let f = 0; f < nNodes; f++) for (let c = 0; c < 3; c++) rowPtr[3 * f + c + 1] = rowPtr[3 * f + c] + contrib[f].length / 2;
    const col = new Int32Array(rowPtr[3 * nNodes]);
    const val = new Float64Array(rowPtr[3 * nNodes]);
    for (let f = 0; f < nNodes; f++) {
      const list = contrib[f];
      const pairs: [number, number][] = [];
      for (let q = 0; q < list.length; q += 2) pairs.push([map.get(list[q])!, list[q + 1]]);
      pairs.sort((p, q) => p[0] - q[0]);
      for (let c = 0; c < 3; c++) {
        let p = rowPtr[3 * f + c];
        for (const [C, w] of pairs) { col[p] = 3 * C + c; val[p] = w; p++; }
      }
    }
    const P: CSR = { n: 3 * nNodes, rowPtr, col, val, diag: new Int32Array(0) };
    const Pt = transpose(P, 3 * nc);
    L.P = P; L.Pt = Pt;
    curA = galerkin(curA, P, Pt);
    ijk = cijk; D = CD; H = H.map((v, d) => (coarsen[d] ? 2 * v : v));
  }
  const last = levels[levels.length - 1];
  const coarseL = denseCholesky(last.A);
  const mg: Multigrid = { levels, coarseL, apply: (r, z) => vcycle(mg, 0, r, z) };
  return mg;
}

function transpose(P: CSR, ncols: number): CSR {
  const cnt = new Int32Array(ncols + 1);
  for (let p = 0; p < P.col.length; p++) cnt[P.col[p] + 1]++;
  for (let i = 0; i < ncols; i++) cnt[i + 1] += cnt[i];
  const rowPtr = cnt.slice();
  const pos = cnt.slice(0, ncols);
  const col = new Int32Array(P.col.length), val = new Float64Array(P.col.length);
  for (let i = 0; i < P.n; i++) {
    for (let p = P.rowPtr[i]; p < P.rowPtr[i + 1]; p++) {
      const j = P.col[p];
      col[pos[j]] = i; val[pos[j]] = P.val[p]; pos[j]++;
    }
  }
  return { n: ncols, rowPtr, col, val, diag: new Int32Array(0) };
}

/** C = A·B for CSR matrices (B has `ncolsB` columns). */
function spgemm(A: CSR, B: CSR, ncolsB: number): CSR {
  const marker = new Int32Array(ncolsB).fill(-1);
  const acc = new Float64Array(ncolsB);
  const rowPtr = new Int32Array(A.n + 1);
  let cols: Int32Array = new Int32Array(Math.max(16, A.col.length * 2));
  let vals: Float64Array = new Float64Array(cols.length);
  let nnz = 0;
  const rowCols: number[] = [];
  for (let i = 0; i < A.n; i++) {
    rowCols.length = 0;
    for (let p = A.rowPtr[i]; p < A.rowPtr[i + 1]; p++) {
      const k = A.col[p], a = A.val[p];
      for (let q = B.rowPtr[k]; q < B.rowPtr[k + 1]; q++) {
        const j = B.col[q];
        if (marker[j] !== i) { marker[j] = i; acc[j] = 0; rowCols.push(j); }
        acc[j] += a * B.val[q];
      }
    }
    rowCols.sort((x, y) => x - y);
    if (nnz + rowCols.length > cols.length) {
      const nl = Math.max(cols.length * 2, nnz + rowCols.length);
      const c2 = new Int32Array(nl); c2.set(cols.subarray(0, nnz)); cols = c2;
      const v2 = new Float64Array(nl); v2.set(vals.subarray(0, nnz)); vals = v2;
    }
    for (const j of rowCols) { cols[nnz] = j; vals[nnz] = acc[j]; nnz++; }
    rowPtr[i + 1] = nnz;
  }
  return { n: A.n, rowPtr, col: cols.slice(0, nnz), val: vals.slice(0, nnz), diag: new Int32Array(0) };
}

function galerkin(A: CSR, P: CSR, Pt: CSR): CSR {
  const nc = Pt.n;
  const AP = spgemm(A, P, nc);
  const C = spgemm(Pt, AP, nc);
  const diag = new Int32Array(nc);
  for (let i = 0; i < nc; i++) {
    for (let p = C.rowPtr[i]; p < C.rowPtr[i + 1]; p++) if (C.col[p] === i) { diag[i] = p; break; }
  }
  C.diag = diag;
  return C;
}

function denseCholesky(A: CSR): Float64Array {
  const n = A.n;
  const L = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let p = A.rowPtr[i]; p < A.rowPtr[i + 1]; p++) L[i * n + A.col[p]] = A.val[p];
  let maxD = 0;
  for (let i = 0; i < n; i++) maxD = Math.max(maxD, L[i * n + i]);
  for (let j = 0; j < n; j++) {
    let d = L[j * n + j];
    for (let k = 0; k < j; k++) d -= L[j * n + k] * L[j * n + k];
    d = d > 1e-12 * maxD ? Math.sqrt(d) : Math.sqrt(1e-12 * maxD + 1e-300);
    L[j * n + j] = d;
    for (let i = j + 1; i < n; i++) {
      let s = L[i * n + j];
      for (let k = 0; k < j; k++) s -= L[i * n + k] * L[j * n + k];
      L[i * n + j] = s / d;
    }
    for (let k = j + 1; k < n; k++) L[j * n + k] = 0;
  }
  return L;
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

function gsForward(A: CSR, b: Float64Array, x: Float64Array) {
  const { n, rowPtr, col, val, diag } = A;
  for (let i = 0; i < n; i++) {
    let s = b[i];
    for (let p = rowPtr[i], e = rowPtr[i + 1]; p < e; p++) s -= val[p] * x[col[p]];
    x[i] += s / val[diag[i]];
  }
}
function gsBackward(A: CSR, b: Float64Array, x: Float64Array) {
  const { rowPtr, col, val, diag } = A;
  for (let i = A.n - 1; i >= 0; i--) {
    let s = b[i];
    for (let p = rowPtr[i], e = rowPtr[i + 1]; p < e; p++) s -= val[p] * x[col[p]];
    x[i] += s / val[diag[i]];
  }
}

function vcycle(mg: Multigrid, l: number, b: Float64Array, x: Float64Array) {
  const L = mg.levels[l];
  const A = L.A;
  if (l === mg.levels.length - 1) { choleskySolve(mg.coarseL, A.n, b, x); return; }
  x.fill(0);
  gsForward(A, b, x);
  gsForward(A, b, x);
  // residual
  const r = L.r;
  for (let i = 0; i < A.n; i++) {
    let s = b[i];
    for (let p = A.rowPtr[i], e = A.rowPtr[i + 1]; p < e; p++) s -= A.val[p] * x[A.col[p]];
    r[i] = s;
  }
  const next = mg.levels[l + 1];
  const Pt = L.Pt!, P = L.P!;
  const bc = next.b, xc = next.x;
  for (let i = 0; i < Pt.n; i++) {
    let s = 0;
    for (let p = Pt.rowPtr[i], e = Pt.rowPtr[i + 1]; p < e; p++) s += Pt.val[p] * r[Pt.col[p]];
    bc[i] = s;
  }
  vcycle(mg, l + 1, bc, xc);
  for (let i = 0; i < P.n; i++) {
    let s = 0;
    for (let p = P.rowPtr[i], e = P.rowPtr[i + 1]; p < e; p++) s += P.val[p] * xc[P.col[p]];
    x[i] += s;
  }
  gsBackward(A, b, x);
  gsBackward(A, b, x);
}
