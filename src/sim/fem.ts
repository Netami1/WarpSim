// Linear-elastic voxel FEM: 8-node bricks with Wilson incompatible modes (statically condensed),
// which removes shear locking so a plate only one or two elements thick still bends correctly.

/**
 * Element stiffness (24x24, row-major) for E = 1, the load vector (24) of a unit isotropic eigenstrain,
 * and those of unit in-plane eigenstrains εxx, εyy and γxy (for layers laid onto a strained surface).
 */
export function brickMatrices(a: number, b: number, c: number, nu: number) {
  const lam = nu / ((1 + nu) * (1 - 2 * nu));
  const mu = 1 / (2 * (1 + nu));
  const D = [
    [lam + 2 * mu, lam, lam, 0, 0, 0],
    [lam, lam + 2 * mu, lam, 0, 0, 0],
    [lam, lam, lam + 2 * mu, 0, 0, 0],
    [0, 0, 0, mu, 0, 0],
    [0, 0, 0, 0, mu, 0],
    [0, 0, 0, 0, 0, mu],
  ];
  const corners = [
    [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
    [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
  ];
  const jx = 2 / a, jy = 2 / b, jz = 2 / c;
  const detJ = (a * b * c) / 8;
  const g = 1 / Math.sqrt(3);
  const Kuu = new Float64Array(24 * 24);
  const Kua = new Float64Array(24 * 9);
  const Kaa = new Float64Array(9 * 9);
  const f = new Float64Array(24);
  const eps0 = [1, 1, 1, 0, 0, 0];
  const De0 = D.map((row) => row.reduce((s, v, i) => s + v * eps0[i], 0));
  // unit εxx, εyy, γxy (B row 3 is γxy)
  const planeUnit = [[1, 0, 0, 0, 0, 0], [0, 1, 0, 0, 0, 0], [0, 0, 0, 1, 0, 0]];
  const DeP = planeUnit.map((e) => D.map((row) => row.reduce((s, v, i) => s + v * e[i], 0)));
  const fPlane = [new Float64Array(24), new Float64Array(24), new Float64Array(24)];

  for (const xi of [-g, g]) for (const et of [-g, g]) for (const ze of [-g, g]) {
    // B (6x24) and Ba (6x9)
    const B = Array.from({ length: 6 }, () => new Float64Array(24));
    const Ba = Array.from({ length: 6 }, () => new Float64Array(9));
    for (let nI = 0; nI < 8; nI++) {
      const [x0, y0, z0] = corners[nI];
      const dNx = 0.125 * x0 * (1 + y0 * et) * (1 + z0 * ze) * jx;
      const dNy = 0.125 * y0 * (1 + x0 * xi) * (1 + z0 * ze) * jy;
      const dNz = 0.125 * z0 * (1 + x0 * xi) * (1 + y0 * et) * jz;
      const o = 3 * nI;
      B[0][o] = dNx; B[1][o + 1] = dNy; B[2][o + 2] = dNz;
      B[3][o] = dNy; B[3][o + 1] = dNx;
      B[4][o + 1] = dNz; B[4][o + 2] = dNy;
      B[5][o] = dNz; B[5][o + 2] = dNx;
    }
    // incompatible modes P1=1-xi², P2=1-eta², P3=1-zeta² for each of u,v,w
    const dP = [[-2 * xi * jx, 0, 0], [0, -2 * et * jy, 0], [0, 0, -2 * ze * jz]];
    for (let m = 0; m < 3; m++) {
      const [px, py, pz] = dP[m];
      const o = 3 * m;
      Ba[0][o] = px; Ba[1][o + 1] = py; Ba[2][o + 2] = pz;
      Ba[3][o] = py; Ba[3][o + 1] = px;
      Ba[4][o + 1] = pz; Ba[4][o + 2] = py;
      Ba[5][o] = pz; Ba[5][o + 2] = px;
    }
    const DB = B.map((_, r) => { const row = new Float64Array(24); for (let k = 0; k < 6; k++) { const d = D[r][k]; if (d) for (let j = 0; j < 24; j++) row[j] += d * B[k][j]; } return row; });
    const DBa = B.map((_, r) => { const row = new Float64Array(9); for (let k = 0; k < 6; k++) { const d = D[r][k]; if (d) for (let j = 0; j < 9; j++) row[j] += d * Ba[k][j]; } return row; });
    for (let r = 0; r < 6; r++) {
      for (let i = 0; i < 24; i++) {
        const bi = B[r][i];
        if (bi) {
          for (let j = 0; j < 24; j++) Kuu[i * 24 + j] += bi * DB[r][j] * detJ;
          for (let j = 0; j < 9; j++) Kua[i * 9 + j] += bi * DBa[r][j] * detJ;
        }
        f[i] += B[r][i] * De0[r] * detJ;
        for (let q = 0; q < 3; q++) fPlane[q][i] += B[r][i] * DeP[q][r] * detJ;
      }
      for (let i = 0; i < 9; i++) {
        const bi = Ba[r][i];
        if (bi) for (let j = 0; j < 9; j++) Kaa[i * 9 + j] += bi * DBa[r][j] * detJ;
      }
    }
  }
  // condense: K = Kuu - Kua Kaa^-1 Kau
  const inv = invert(Kaa, 9);
  const KuaInv = new Float64Array(24 * 9);
  for (let i = 0; i < 24; i++) for (let j = 0; j < 9; j++) {
    let s = 0;
    for (let k = 0; k < 9; k++) s += Kua[i * 9 + k] * inv[k * 9 + j];
    KuaInv[i * 9 + j] = s;
  }
  const K = new Float64Array(24 * 24);
  for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) {
    let s = 0;
    for (let k = 0; k < 9; k++) s += KuaInv[i * 9 + k] * Kua[j * 9 + k];
    K[i * 24 + j] = Kuu[i * 24 + j] - s;
  }
  // the incompatible-mode part of a constant-strain load integrates to zero for box elements
  return { K, f, fPlane };
}

function invert(A: Float64Array, n: number): Float64Array {
  const M = new Float64Array(n * 2 * n);
  for (let i = 0; i < n; i++) { for (let j = 0; j < n; j++) M[i * 2 * n + j] = A[i * n + j]; M[i * 2 * n + n + i] = 1; }
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r * 2 * n + c]) > Math.abs(M[p * 2 * n + c])) p = r;
    if (p !== c) for (let j = 0; j < 2 * n; j++) { const t = M[c * 2 * n + j]; M[c * 2 * n + j] = M[p * 2 * n + j]; M[p * 2 * n + j] = t; }
    const d = M[c * 2 * n + c];
    for (let j = 0; j < 2 * n; j++) M[c * 2 * n + j] /= d;
    for (let r = 0; r < n; r++) {
      if (r === c) continue;
      const fct = M[r * 2 * n + c];
      if (fct) for (let j = 0; j < 2 * n; j++) M[r * 2 * n + j] -= fct * M[c * 2 * n + j];
    }
  }
  const out = new Float64Array(n * n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) out[i * n + j] = M[i * 2 * n + n + j];
  return out;
}

export interface CSR {
  n: number;
  rowPtr: Int32Array;
  col: Int32Array;
  val: Float64Array;
  diag: Int32Array; // index of the diagonal entry per row
}

export function matvec(A: CSR, x: Float64Array, y: Float64Array) {
  const { n, rowPtr, col, val } = A;
  for (let i = 0; i < n; i++) {
    let s = 0;
    for (let p = rowPtr[i], e = rowPtr[i + 1]; p < e; p++) s += val[p] * x[col[p]];
    y[i] = s;
  }
}

export interface IC0 { lp: Int32Array; lc: Int32Array; lv: Float64Array; n: number }

/** Incomplete Cholesky with zero fill, with an increasing diagonal shift if a pivot breaks down. */
export function ic0(A: CSR): IC0 | null {
  const { n, rowPtr, col, val } = A;
  const lp = new Int32Array(n + 1);
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let p = rowPtr[i]; p < rowPtr[i + 1]; p++) if (col[p] <= i) c++;
    lp[i + 1] = lp[i] + c;
  }
  const lc = new Int32Array(lp[n]);
  const base = new Float64Array(lp[n]);
  for (let i = 0; i < n; i++) {
    let q = lp[i];
    for (let p = rowPtr[i]; p < rowPtr[i + 1]; p++) if (col[p] <= i) { lc[q] = col[p]; base[q] = val[p]; q++; }
  }
  for (const shift of [0, 1e-3, 1e-2, 5e-2, 0.2, 1]) {
    const lv = base.slice();
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      const rs = lp[i], re = lp[i + 1] - 1; // re = diagonal slot
      for (let p = rs; p < re; p++) {
        const k = lc[p];
        let s = lv[p];
        let a = rs, b = lp[k];
        const be = lp[k + 1] - 1;
        while (a < p && b < be) {
          const ca = lc[a], cb = lc[b];
          if (ca === cb) { s -= lv[a] * lv[b]; a++; b++; } else if (ca < cb) a++; else b++;
        }
        lv[p] = s / lv[lp[k + 1] - 1];
      }
      let d = lv[re] * (1 + shift);
      for (let p = rs; p < re; p++) d -= lv[p] * lv[p];
      if (!(d > 0)) { ok = false; break; }
      lv[re] = Math.sqrt(d);
    }
    if (ok) return { lp, lc, lv, n };
  }
  return null;
}

function applyIC0(M: IC0, r: Float64Array, z: Float64Array) {
  const { lp, lc, lv, n } = M;
  for (let i = 0; i < n; i++) {
    let s = r[i];
    const re = lp[i + 1] - 1;
    for (let p = lp[i]; p < re; p++) s -= lv[p] * z[lc[p]];
    z[i] = s / lv[re];
  }
  for (let i = n - 1; i >= 0; i--) {
    const re = lp[i + 1] - 1;
    const zi = z[i] / lv[re];
    z[i] = zi;
    for (let p = lp[i]; p < re; p++) z[lc[p]] -= lv[p] * zi;
  }
}

/** Preconditioned conjugate gradients; x is used as the initial guess and overwritten. */
export type Preconditioner = IC0 | ((r: Float64Array, z: Float64Array) => void) | null;

export function pcg(A: CSR, b: Float64Array, x: Float64Array, M: Preconditioner, tol = 1e-7, maxIt = 4000) {
  const n = A.n;
  const r = new Float64Array(n), z = new Float64Array(n), p = new Float64Array(n), Ap = new Float64Array(n);
  matvec(A, x, Ap);
  let bn = 0;
  for (let i = 0; i < n; i++) { r[i] = b[i] - Ap[i]; bn += b[i] * b[i]; }
  bn = Math.sqrt(bn) || 1;
  const prec = (src: Float64Array, dst: Float64Array) => {
    if (typeof M === 'function') M(src, dst);
    else if (M) applyIC0(M, src, dst);
    else for (let i = 0; i < n; i++) dst[i] = src[i] / A.val[A.diag[i]];
  };
  prec(r, z);
  let rz = 0;
  for (let i = 0; i < n; i++) { p[i] = z[i]; rz += r[i] * z[i]; }
  let it = 0, rn = 0;
  for (; it < maxIt; it++) {
    matvec(A, p, Ap);
    let pAp = 0;
    for (let i = 0; i < n; i++) pAp += p[i] * Ap[i];
    if (!(pAp > 0)) break;
    const alpha = rz / pAp;
    rn = 0;
    for (let i = 0; i < n; i++) { x[i] += alpha * p[i]; r[i] -= alpha * Ap[i]; rn += r[i] * r[i]; }
    if (Math.sqrt(rn) < tol * bn) { it++; break; }
    prec(r, z);
    let rz2 = 0;
    for (let i = 0; i < n; i++) rz2 += r[i] * z[i];
    const beta = rz2 / rz;
    rz = rz2;
    for (let i = 0; i < n; i++) p[i] = z[i] + beta * p[i];
  }
  return { iterations: it, residual: Math.sqrt(rn) / bn };
}
