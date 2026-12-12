// Turning parts: 90° steps and free angles about the bed axes, laying a face down on the bed,
// and auto-orient, which, like Bambu Studio's, tries the directions the part can rest on (the
// faces of its convex hull) and keeps the one that prints best: a large flat bottom, little
// overhang to support, low, and standing steadily (its centre of mass over what it rests on).

import { Vector3 } from 'three';
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import type { MeshData } from '../sim/types';

/** A rotation, row-major 3×3: p' = R p. */
export type Mat3 = number[];
export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];
type V3 = [number, number, number];

export function mul3(a: Mat3, b: Mat3): Mat3 {
  const r = new Array<number>(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) r[3 * i + j] = a[3 * i] * b[j] + a[3 * i + 1] * b[3 + j] + a[3 * i + 2] * b[6 + j];
  return r;
}

/** Rotation by `deg` about a bed axis (right-handed: +90° about Z turns +X to +Y). */
export function axisRotation(axis: 'x' | 'y' | 'z', deg: number): Mat3 {
  const t = (deg * Math.PI) / 180;
  // exact for the quarter turns, so 90° steps never drift
  const q = Math.round(deg / 90);
  const exact = Math.abs(deg - q * 90) < 1e-9;
  const c = exact ? [1, 0, -1, 0][((q % 4) + 4) % 4] : Math.cos(t);
  const s = exact ? [0, 1, 0, -1][((q % 4) + 4) % 4] : Math.sin(t);
  if (axis === 'x') return [1, 0, 0, 0, c, -s, 0, s, c];
  if (axis === 'y') return [c, 0, s, 0, 1, 0, -s, 0, c];
  return [c, -s, 0, s, c, 0, 0, 0, 1];
}

/** The smallest rotation that turns the unit direction n to point straight down (−Z). */
export function downRotation(n: V3): Mat3 {
  const len = Math.hypot(n[0], n[1], n[2]) || 1;
  const a: V3 = [n[0] / len, n[1] / len, n[2] / len];
  const c = -a[2]; // cos of the angle between n and −Z
  if (c > 1 - 1e-12) return IDENTITY.slice();
  if (c < -1 + 1e-12) return axisRotation('x', 180); // facing straight up: turn it over
  // axis k = n × (−Z), Rodrigues
  const k: V3 = [-a[1], a[0], 0];
  const s = Math.hypot(k[0], k[1]);
  k[0] /= s; k[1] /= s;
  const v = 1 - c;
  return [
    c + k[0] * k[0] * v, k[0] * k[1] * v, k[1] * s,
    k[0] * k[1] * v, c + k[1] * k[1] * v, -k[0] * s,
    -k[1] * s, k[0] * s, c,
  ];
}

/** Snaps entries within a hair of 0 or ±1, and re-orthonormalises, so many turns never drift. */
export function cleanRotation(R: Mat3): Mat3 {
  const r = R.slice();
  // Gram–Schmidt on the rows
  const row = (i: number) => [r[3 * i], r[3 * i + 1], r[3 * i + 2]];
  const x = row(0), y = row(1);
  const nx = Math.hypot(...x);
  for (let c = 0; c < 3; c++) x[c] /= nx;
  const d = x[0] * y[0] + x[1] * y[1] + x[2] * y[2];
  for (let c = 0; c < 3; c++) y[c] -= d * x[c];
  const ny = Math.hypot(...y);
  for (let c = 0; c < 3; c++) y[c] /= ny;
  const z = [x[1] * y[2] - x[2] * y[1], x[2] * y[0] - x[0] * y[2], x[0] * y[1] - x[1] * y[0]];
  const out = [...x, ...y, ...z];
  for (let i = 0; i < 9; i++) {
    const v = out[i];
    if (Math.abs(v) < 1e-9) out[i] = 0;
    else if (Math.abs(Math.abs(v) - 1) < 1e-9) out[i] = Math.sign(v);
  }
  return out;
}

export function isIdentity(R: Mat3) {
  return R.every((v, i) => Math.abs(v - IDENTITY[i]) < 1e-9);
}

/** The mesh turned by R (about the origin); the triangles are shared. */
export function rotateMesh(m: MeshData, R: Mat3): MeshData {
  if (isIdentity(R)) return { positions: m.positions.slice(), indices: m.indices };
  const p = m.positions, out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2];
    out[i] = R[0] * x + R[1] * y + R[2] * z;
    out[i + 1] = R[3] * x + R[4] * y + R[5] * z;
    out[i + 2] = R[6] * x + R[7] * y + R[8] * z;
  }
  return { positions: out, indices: m.indices };
}

// ------------------------------------------------------------------ lay on face

const adjacency = new WeakMap<MeshData, { start: Uint32Array; tris: Uint32Array }>();
/** Triangles around each vertex (CSR). */
export function vertexTriangles(m: MeshData) {
  let a = adjacency.get(m);
  if (a) return a;
  const nv = m.positions.length / 3, idx = m.indices;
  const start = new Uint32Array(nv + 1);
  for (let i = 0; i < idx.length; i++) start[idx[i] + 1]++;
  for (let v = 0; v < nv; v++) start[v + 1] += start[v];
  const fill = start.slice(0, nv), tris = new Uint32Array(idx.length);
  for (let i = 0; i < idx.length; i++) tris[fill[idx[i]]++] = (i / 3) | 0;
  a = { start, tris };
  adjacency.set(m, a);
  return a;
}

function triNormal(m: MeshData, t: number, out: V3): number {
  const p = m.positions, i = m.indices;
  const a = 3 * i[3 * t], b = 3 * i[3 * t + 1], c = 3 * i[3 * t + 2];
  const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
  const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const l = Math.hypot(nx, ny, nz);
  if (l > 0) { out[0] = nx / l; out[1] = ny / l; out[2] = nz / l; } else { out[0] = 0; out[1] = 0; out[2] = 0; }
  return l / 2;
}

/**
 * The flat face around triangle `tri`: the connected triangles facing the same way (within
 * `maxDeg`) and lying in the same plane. Returns those triangles and their mean outward normal.
 */
export function flatRegion(m: MeshData, tri: number, maxDeg = 3, maxTris = 200000): { tris: number[]; normal: V3; area: number } {
  const { start, tris: vt } = vertexTriangles(m);
  const n0: V3 = [0, 0, 0], n: V3 = [0, 0, 0];
  triNormal(m, tri, n0);
  const p = m.positions, idx = m.indices;
  const a0 = 3 * idx[3 * tri];
  const d0 = n0[0] * p[a0] + n0[1] * p[a0 + 1] + n0[2] * p[a0 + 2];
  // plane tolerance: a little of the part's size, so a faceted flat face holds together
  let ext = 0;
  for (let c = 0; c < 3; c++) { let lo = Infinity, hi = -Infinity; for (let i = c; i < p.length; i += 3) { if (p[i] < lo) lo = p[i]; if (p[i] > hi) hi = p[i]; } ext = Math.max(ext, hi - lo); }
  const tol = Math.max(0.02, ext * 2e-4);
  const cosMax = Math.cos((maxDeg * Math.PI) / 180);
  const seen = new Uint8Array(idx.length / 3);
  const out: number[] = [];
  const acc: V3 = [0, 0, 0];
  let area = 0;
  const stack = [tri];
  seen[tri] = 1;
  while (stack.length && out.length < maxTris) {
    const t = stack.pop()!;
    const ar = triNormal(m, t, n);
    if (t !== tri) {
      if (n[0] * n0[0] + n[1] * n0[1] + n[2] * n0[2] < cosMax) continue;
      let off = 0;
      for (let k = 0; k < 3; k++) { const v = 3 * idx[3 * t + k]; off = Math.max(off, Math.abs(n0[0] * p[v] + n0[1] * p[v + 1] + n0[2] * p[v + 2] - d0)); }
      if (off > tol) continue;
    }
    out.push(t);
    area += ar;
    for (let c = 0; c < 3; c++) acc[c] += n[c] * ar;
    for (let k = 0; k < 3; k++) {
      const v = idx[3 * t + k];
      for (let j = start[v]; j < start[v + 1]; j++) { const q = vt[j]; if (!seen[q]) { seen[q] = 1; stack.push(q); } }
    }
  }
  const l = Math.hypot(acc[0], acc[1], acc[2]);
  return { tris: out, normal: l > 0 ? [acc[0] / l, acc[1] / l, acc[2] / l] : n0, area };
}

// ------------------------------------------------------------------ auto-orient

export interface OrientCandidate {
  /** the part's direction (in its current coordinates) that goes down onto the bed */
  down: V3;
  /** mm² of the part's surface flat on the bed */
  contact: number;
  /** mm² (projected onto the bed) of downward faces steeper than 45° that need support */
  overhang: number;
  /** mm³: the support those overhangs need, down to the bed */
  support: number;
  /** mm */
  height: number;
  /** the centre of mass is over what it rests on */
  stable: boolean;
  /** mm²: of the faces marked to face the plate, those that do not (neither on the bed nor overhanging) */
  face: number;
  /** lower is better */
  score: number;
}

export interface OrientResult {
  /** turns the part (as it is now) into the chosen orientation */
  rot: Mat3;
  best: OrientCandidate;
  /** the part as it is now, scored the same way */
  current: OrientCandidate;
  candidates: OrientCandidate[];
}

/** Overhangs steeper than this from vertical need support (Bambu's default threshold). */
const OVERHANG_DEG = 45;
/** How much a pose that turns the faces marked to face the plate away from it costs (times how far they miss, 0–1). */
const FACE_PULL = 1.5;

/**
 * Picks the orientation to print in. Candidates are the directions the part can rest on (the
 * convex hull's faces, merged where coplanar, largest first) plus the six axis directions.
 */
export function autoOrient(m: MeshData, maxCandidates = 80, toPlate?: ArrayLike<number> | null): OrientResult {
  const P = m.positions, I = m.indices, nt = I.length / 3, nv = P.length / 3;
  // per triangle: area and unit normal
  const area = new Float64Array(nt), N = new Float64Array(3 * nt);
  let A = 0;
  const n: V3 = [0, 0, 0];
  for (let t = 0; t < nt; t++) { area[t] = triNormal(m, t, n); N[3 * t] = n[0]; N[3 * t + 1] = n[1]; N[3 * t + 2] = n[2]; A += area[t]; }
  const L = size(P);
  const com = centreOfMass(m, area);

  // hull of (at most ~40k of) the vertices
  const stride = Math.max(1, Math.ceil(nv / 40000));
  const pts: Vector3[] = [];
  for (let v = 0; v < nv; v += stride) pts.push(new Vector3(P[3 * v], P[3 * v + 1], P[3 * v + 2]));
  const dirs: { d: V3; a: number }[] = [];
  try {
    const hull = new ConvexHull().setFromPoints(pts);
    const faces = hull.faces.map((f) => ({ d: [f.normal.x, f.normal.y, f.normal.z] as V3, a: f.area })).sort((x, y) => y.a - x.a);
    const cos = Math.cos((2 * Math.PI) / 180);
    for (const f of faces) {
      const g = dirs.find((q) => q.d[0] * f.d[0] + q.d[1] * f.d[1] + q.d[2] * f.d[2] > cos);
      if (g) g.a += f.a; else dirs.push({ d: f.d.slice() as V3, a: f.a });
    }
    dirs.sort((x, y) => y.a - x.a);
  } catch { /* flat or degenerate: the axis directions still apply */ }
  const cand: V3[] = dirs.slice(0, maxCandidates).map((q) => q.d);
  const near = (d: V3) => cand.some((q) => q[0] * d[0] + q[1] * d[1] + q[2] * d[2] > 0.9994);
  for (const d of [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]] as V3[]) if (!near(d)) cand.push(d);
  // the faces marked to face the plate: their mean direction down too
  const face = toPlate ? Array.from(toPlate).filter((t) => t < nt) : [];
  if (face.length) {
    const fd: V3 = [0, 0, 0];
    for (const t of face) for (let c = 0; c < 3; c++) fd[c] += N[3 * t + c] * area[t];
    const l = Math.hypot(...fd);
    if (l > 1e-9) { const d: V3 = [fd[0] / l, fd[1] / l, fd[2] / l]; if (!near(d)) cand.push(d); }
  }

  const scored = cand.map((d) => scoreDown(m, d, area, N, A, L, com, face));
  const current = scoreDown(m, [0, 0, -1], area, N, A, L, com, face);
  let best = current;
  for (const c of scored) if (c.score < best.score - 1e-9) best = c;
  scored.sort((x, y) => x.score - y.score);
  // only tip the part (the smallest turn that puts that side down): which way it faces on the bed stays
  return { rot: cleanRotation(downRotation(best.down)), best, current, candidates: scored };
}

function size(P: Float32Array) {
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let c = 0; c < 3; c++) { if (P[i + c] < mn[c]) mn[c] = P[i + c]; if (P[i + c] > mx[c]) mx[c] = P[i + c]; }
  return Math.hypot(mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]) || 1;
}

/** Centre of the solid (signed tetrahedra); for an open or inside-out mesh, of its surface. */
function centreOfMass(m: MeshData, area: Float64Array): V3 {
  const P = m.positions, I = m.indices;
  let V = 0;
  const c: V3 = [0, 0, 0], s: V3 = [0, 0, 0];
  let As = 0;
  for (let t = 0; t < I.length / 3; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], d = 3 * I[3 * t + 2];
    const v = (P[a] * (P[b + 1] * P[d + 2] - P[b + 2] * P[d + 1]) - P[a + 1] * (P[b] * P[d + 2] - P[b + 2] * P[d]) + P[a + 2] * (P[b] * P[d + 1] - P[b + 1] * P[d])) / 6;
    V += v;
    for (let k = 0; k < 3; k++) {
      c[k] += (v * (P[a + k] + P[b + k] + P[d + k])) / 4;
      s[k] += (area[t] * (P[a + k] + P[b + k] + P[d + k])) / 3;
    }
    As += area[t];
  }
  if (V > 1e-6 * As * Math.sqrt(As)) return [c[0] / V, c[1] / V, c[2] / V];
  return As > 0 ? [s[0] / As, s[1] / As, s[2] / As] : [0, 0, 0];
}

function scoreDown(m: MeshData, down: V3, area: Float64Array, N: Float64Array, A: number, L: number, com: V3, faceTris: number[] = []): OrientCandidate {
  const P = m.positions, I = m.indices, nv = P.length / 3, nt = I.length / 3;
  const u: V3 = [-down[0], -down[1], -down[2]];
  const h = new Float64Array(nv);
  let lo = Infinity, hi = -Infinity;
  for (let v = 0; v < nv; v++) {
    const z = P[3 * v] * u[0] + P[3 * v + 1] * u[1] + P[3 * v + 2] * u[2];
    h[v] = z;
    if (z < lo) lo = z;
    if (z > hi) hi = z;
  }
  const tol = Math.max(0.05, L * 5e-4);
  const cosFlat = Math.cos((8 * Math.PI) / 180), cosOver = Math.cos((OVERHANG_DEG * Math.PI) / 180);
  let contact = 0, overhang = 0, support = 0;
  for (let t = 0; t < nt; t++) {
    const nz = N[3 * t] * u[0] + N[3 * t + 1] * u[1] + N[3 * t + 2] * u[2];
    if (nz > -cosOver) continue;
    const ha = h[I[3 * t]], hb = h[I[3 * t + 1]], hc = h[I[3 * t + 2]];
    const top = Math.max(ha, hb, hc) - lo;
    if (top <= tol && nz < -cosFlat) { contact += area[t]; continue; }
    const proj = area[t] * -nz;
    overhang += proj;
    support += proj * ((ha + hb + hc) / 3 - lo);
  }
  // stable: the centre of mass is over the outline of what touches the bed
  const e1: V3 = Math.abs(u[2]) < 0.9 ? cross(u, [0, 0, 1]) : cross(u, [1, 0, 0]);
  const e2 = cross(u, e1);
  const foot: [number, number][] = [];
  const footTol = Math.max(tol, 0.3); // about a first layer: what it rests on once squashed down
  for (let v = 0; v < nv; v++) if (h[v] - lo <= footTol) foot.push([dot(P, v, e1), dot(P, v, e2)]);
  const ring = hull2(foot);
  const cx = com[0] * e1[0] + com[1] * e1[1] + com[2] * e1[2], cy = com[0] * e2[0] + com[1] * e2[1] + com[2] * e2[2];
  const margin = ring.length >= 3 ? insideMargin(ring, cx, cy) : -1;
  const stable = margin > L * 0.002;
  const height = hi - lo;
  // the faces marked to face the plate: met on the bed or as an overhang (the supports' side); missed, a step and
  // then more the farther they turn up
  let face = 0, miss = 0, faceA = 0;
  for (const t of faceTris) {
    const nz = N[3 * t] * u[0] + N[3 * t + 1] * u[1] + N[3 * t + 2] * u[2];
    faceA += area[t];
    if (nz <= -cosOver) continue;
    face += area[t];
    miss += area[t] * (0.4 + (0.6 * (cosOver + nz)) / (1 + cosOver));
  }
  // what counts (all made dimensionless by the part's size): support to build and remove matters
  // most, then a flat bottom to hold on with (diminishing: past a good footprint more adds little),
  // then height; a part that would topple is the last resort
  const score = 1.0 * (overhang / Math.max(A, 1e-9)) * 2
    + 0.6 * (support / (Math.max(A, 1e-9) * L))
    - 0.6 * Math.min(1, Math.sqrt(contact) / (0.35 * L))
    + 0.25 * (height / L)
    + (stable ? 0 : 2)
    + (faceA > 0 ? FACE_PULL * (miss / faceA) : 0);
  return { down: [down[0], down[1], down[2]], contact, overhang, support, height, stable, face, score };
}

const cross = (a: V3, b: V3): V3 => { const c: V3 = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; const l = Math.hypot(...c) || 1; return [c[0] / l, c[1] / l, c[2] / l]; };
const dot = (P: Float32Array, v: number, e: V3) => P[3 * v] * e[0] + P[3 * v + 1] * e[1] + P[3 * v + 2] * e[2];

/** 2-D convex hull (monotone chain), counter-clockwise. */
function hull2(pts: [number, number][]): [number, number][] {
  if (pts.length < 3) return pts;
  const p = pts.slice().sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lower: [number, number][] = [], upper: [number, number][] = [];
  for (const q of p) { while (lower.length >= 2 && cr(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cr(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return lower.slice(0, -1).concat(upper.slice(0, -1));
}

/** Distance of (x, y) inside a counter-clockwise convex polygon; negative outside. */
function insideMargin(ring: [number, number][], x: number, y: number) {
  let m = Infinity;
  for (let i = 0; i < ring.length; i++) {
    const [ax, ay] = ring[i], [bx, by] = ring[(i + 1) % ring.length];
    const l = Math.hypot(bx - ax, by - ay);
    if (l === 0) continue;
    m = Math.min(m, ((bx - ax) * (y - ay) - (by - ay) * (x - ax)) / l);
  }
  return m;
}
