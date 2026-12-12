// Small dense linear algebra for the study (a few dozen settings): symmetric eigen-decomposition (Jacobi), inverse
// through it, and a seeded random number generator, so a refit started again replays the same points.
export type Mat = number[][];

export const zeros = (n: number, m = n): Mat => Array.from({ length: n }, () => new Array(m).fill(0));
export const eye = (n: number): Mat => zeros(n).map((r, i) => (r[i] = 1, r));
export const transpose = (A: Mat): Mat => A[0].map((_, j) => A.map((r) => r[j]));
export function mul(A: Mat, B: Mat): Mat {
  const n = A.length, m = B[0].length, k = B.length, C = zeros(n, m);
  for (let i = 0; i < n; i++) for (let l = 0; l < k; l++) { const a = A[i][l]; if (a) for (let j = 0; j < m; j++) C[i][j] += a * B[l][j]; }
  return C;
}

/** Eigenvalues (descending) and eigenvectors (columns of V) of a symmetric matrix, by cyclic Jacobi rotations. */
export function eigSym(S: Mat): { values: number[]; V: Mat } {
  const n = S.length, A = S.map((r) => r.slice()), V = eye(n);
  for (let sweep = 0; sweep < 100; sweep++) {
    let off = 0;
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) off += A[i][j] ** 2;
    if (off < 1e-22) break;
    for (let p = 0; p < n; p++) for (let q = p + 1; q < n; q++) {
      if (Math.abs(A[p][q]) < 1e-300) continue;
      const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1)), c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < n; k++) {
        const akp = A[k][p], akq = A[k][q];
        A[k][p] = c * akp - s * akq; A[k][q] = s * akp + c * akq;
      }
      for (let k = 0; k < n; k++) {
        const apk = A[p][k], aqk = A[q][k];
        A[p][k] = c * apk - s * aqk; A[q][k] = s * apk + c * aqk;
      }
      for (let k = 0; k < n; k++) {
        const vkp = V[k][p], vkq = V[k][q];
        V[k][p] = c * vkp - s * vkq; V[k][q] = s * vkp + c * vkq;
      }
    }
  }
  const order = A.map((r, i) => [r[i], i]).sort((a, b) => b[0] - a[0]);
  return { values: order.map((o) => o[0]), V: V.map((r) => order.map((o) => r[o[1]])) };
}

/** Inverse of a symmetric positive-definite matrix. */
export function invSym(S: Mat): Mat {
  const { values, V } = eigSym(S), n = S.length, R = zeros(n);
  for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) { let s = 0; for (let k = 0; k < n; k++) s += (V[i][k] * V[j][k]) / values[k]; R[i][j] = s; }
  return R;
}

/** Seeded uniform [0, 1) (mulberry32) and standard normal draws. */
export function rng(seed: number) {
  let a = seed >>> 0;
  const u = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  let spare: number | null = null;
  const normal = () => {
    if (spare !== null) { const s = spare; spare = null; return s; }
    let x = 0, y = 0, r = 0;
    do { x = 2 * u() - 1; y = 2 * u() - 1; r = x * x + y * y; } while (r === 0 || r >= 1);
    const f = Math.sqrt((-2 * Math.log(r)) / r);
    spare = y * f;
    return x * f;
  };
  return { u, normal };
}
