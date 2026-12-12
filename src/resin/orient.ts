// Orientation for bottom-up resin printing. Unlike a filament part, a resin part is usually not printed flat on
// the plate: it is raised on supports (the first layers are over-exposed to grip the plate, so they spread and are
// not true to size, and a part bonded flat is hard to get off) and turned so that:
//  - no large flat face lies parallel to the film (it peels all at once, needs a dense bed of supports, and
//    sags between them);
//  - few downward faces are flatter than the resin can build on its own (each needs supports, which leave marks);
//  - few spots start in mid-air (each local lowest point of the surface is an island that needs a support);
//  - each layer is small and grows gradually (the peel pull follows the cured area);
//  - no cavity opens toward the film as it builds (a suction cup) or closes off resin (a trap);
//  - supports, which leave marks to sand, land on plain surfaces rather than fine detail, and never on the side
//    the user marked to keep clean;
//  - the faces the user marked to face the plate do: they point down, flatter than the resin builds alone, so
//    they take the supports (their marks are welcome there), but tilted off flat like any other face.
// The checks are designed from those effects (as orientation guides from resin printer makers describe them), not
// from any slicer's code. Scoring
// happens in two steps: every candidate on the mesh alone, then the best few by slicing them at a coarse pitch
// and running the resin checks (islands, cups, traps, area per layer).
import { ConvexHull } from 'three/examples/jsm/math/ConvexHull.js';
import { Vector3 } from 'three';
import type { MeshData } from '../sim/types';
import { axisRotation, cleanRotation, downRotation, mul3, rotateMesh, vertexTriangles, type Mat3 } from '../io/orient';
import { LayerSweep, scanLayers, type Grid } from './layerscan';
import { findIssues } from './issues';

type V3 = [number, number, number];

/** Downward faces flatter than this (degrees from horizontal) need supports; steeper ones build on their own. */
export const SELF_SUPPORT_DEG = 40;
/** Faces within this of horizontal count as parallel to the film. */
const FLAT_DEG = 5;
/** Default height the part is raised off the plate on its supports, mm. */
export const DEFAULT_LIFT = 5;
/** Candidates scored by slicing. */
export const SLICED_CANDIDATES = 12;

export interface MeshScore {
  /** the part's direction (in its current coordinates) that faces the plate */
  down: V3;
  /** mm², projected: downward faces flatter than SELF_SUPPORT_DEG */
  support: number;
  /** the same, weighted by surfaceWeights (fine detail and the side to keep clean count more) */
  supportW: number;
  /**
   * mm², projected: fine detail, and the side marked to keep clean, facing the plate at any angle (where the
   * supports that hold the part go, even under faces steep enough to build alone), and all of it weighted by how
   * much more than plain surface a mark there costs
   */
  detail: number;
  clean: number;
  /** mm²: of the faces marked to face the plate, those that do not (not flatter than SELF_SUPPORT_DEG facing down) */
  face: number;
  /** how far the faces marked to face the plate miss it, 0 (all face it) to 1 (all face up), area-weighted */
  faceMiss: number;
  downW: number;
  /** mm²: downward faces parallel to the film, and that weighted as supportW */
  flatDown: number;
  flatW: number;
  /** local lowest points of the surface: where islands start */
  minima: number;
  /** mm */
  height: number;
  /** the turn about the vertical (degrees) that fits the part best on the plate, and its footprint then, mm */
  spin: number;
  size: [number, number];
}
export interface SliceScore {
  /** largest and mean cured area of a layer, mm² */
  peak: number;
  mean: number;
  /** largest growth of the cured area from one layer to the next, mm² */
  jump: number;
  /** islands (each needs a support) */
  islands: number;
  /** largest suction cup pull on the part, mm² (minor cups left out), and resin traps */
  cup: number;
  traps: number;
}
export interface ResinOrientCandidate extends MeshScore, Partial<SliceScore> {
  /** degrees the part's down direction is tilted from straight down in its current pose */
  tilt: number;
  score: number;
}
export interface ResinOrientResult {
  rot: Mat3;
  best: ResinOrientCandidate;
  current: ResinOrientCandidate;
  candidates: ResinOrientCandidate[];
}

// ------------------------------------------------------------------ candidates

const norm = (v: V3): V3 => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const crossV = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dotV = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/**
 * Directions to try as "down": an even spread over the sphere, the part's large hull faces, and each of those
 * tilted 30° and 45° four ways (the tilts resin parts are usually printed at), plus the axes.
 */
export function orientCandidates(m: MeshData, spread = 160, faces = 16, toPlate?: ArrayLike<number> | null): V3[] {
  const out: V3[] = [];
  const cos = Math.cos((3 * Math.PI) / 180);
  const add = (d: V3) => { d = norm(d); if (!out.some((q) => dotV(q, d) > cos)) out.push(d); };
  for (const d of [[0, 0, -1], [0, 0, 1], [1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0]] as V3[]) add(d);
  const P = m.positions, nv = P.length / 3, stride = Math.max(1, Math.ceil(nv / 30000)), pts: Vector3[] = [];
  for (let v = 0; v < nv; v += stride) pts.push(new Vector3(P[3 * v], P[3 * v + 1], P[3 * v + 2]));
  const big: { d: V3; a: number }[] = [];
  try {
    const hull = new ConvexHull().setFromPoints(pts);
    for (const f of hull.faces) {
      const d: V3 = [f.normal.x, f.normal.y, f.normal.z], g = big.find((q) => dotV(q.d, d) > cos);
      if (g) g.a += f.area; else big.push({ d, a: f.area });
    }
    big.sort((x, y) => y.a - x.a);
  } catch { /* flat or degenerate */ }
  for (const { d } of big.slice(0, faces)) {
    add(d);
    const e1 = norm(Math.abs(d[2]) < 0.9 ? crossV(d, [0, 0, 1]) : crossV(d, [1, 0, 0])), e2 = crossV(d, e1);
    for (const deg of [30, 45]) {
      const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
      for (const e of [e1, e2]) for (const sg of [1, -1]) add([c * d[0] + sg * s * e[0], c * d[1] + sg * s * e[1], c * d[2] + sg * s * e[2]]);
    }
  }
  // the faces marked to face the plate: their mean direction down, and tipped from it as above
  const fd = toPlate?.length ? meanNormal(m, toPlate) : null;
  if (fd) {
    add(fd);
    const e1 = norm(Math.abs(fd[2]) < 0.9 ? crossV(fd, [0, 0, 1]) : crossV(fd, [1, 0, 0])), e2 = crossV(fd, e1);
    for (const deg of [20, 30]) {
      const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
      for (const e of [e1, e2]) for (const sg of [1, -1]) add([c * fd[0] + sg * s * e[0], c * fd[1] + sg * s * e[1], c * fd[2] + sg * s * e[2]]);
    }
  }
  // an even spread (Fibonacci sphere)
  const ga = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < spread; i++) {
    const z = 1 - (2 * (i + 0.5)) / spread, r = Math.sqrt(1 - z * z);
    add([r * Math.cos(ga * i), r * Math.sin(ga * i), z]);
  }
  return out;
}

/** The area-weighted mean outward normal of triangles `tris`, or null when they cancel out. */
export function meanNormal(m: MeshData, tris: ArrayLike<number>): V3 | null {
  const P = m.positions, I = m.indices, nt = I.length / 3, acc: V3 = [0, 0, 0];
  for (let q = 0; q < tris.length; q++) {
    const t = tris[q];
    if (t >= nt) continue;
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const n = crossV([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]);
    acc[0] += n[0]; acc[1] += n[1]; acc[2] += n[2];
  }
  return Math.hypot(...acc) > 1e-9 ? norm(acc) : null;
}

// ------------------------------------------------------------------ on the mesh

/** Unique edges of a mesh, as vertex pairs. */
function edges(m: MeshData): Uint32Array {
  const I = m.indices, seen = new Set<number>(), out: number[] = [], nv = m.positions.length / 3;
  for (let t = 0; t < I.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = I[t + e], b = I[t + ((e + 1) % 3)], lo = Math.min(a, b), hi = Math.max(a, b), key = lo * nv + hi;
      if (!seen.has(key)) { seen.add(key); out.push(lo, hi); }
    }
  return Uint32Array.from(out);
}

/** Points of the part's convex hull (enough for its extents in any pose). */
function hullPoints(m: MeshData): number[] {
  const P = m.positions, nv = P.length / 3, stride = Math.max(1, Math.ceil(nv / 30000)), pts: Vector3[] = [];
  for (let v = 0; v < nv; v += stride) pts.push(new Vector3(P[3 * v], P[3 * v + 1], P[3 * v + 2]));
  try {
    const out: number[] = [];
    for (const v of new ConvexHull().setFromPoints(pts).vertices) out.push(v.point.x, v.point.y, v.point.z);
    if (out.length >= 12) return out;
  } catch { /* flat */ }
  return pts.flatMap((p) => [p.x, p.y, p.z]);
}

/** The spin about the vertical (5° steps) that best fits footprint points (x, y pairs) on a W × D plate. */
function bestSpin(XY: number[], W: number, D: number): { spin: number; size: [number, number] } {
  let best = { spin: 0, size: [Infinity, Infinity] as [number, number] }, bestOver = Infinity;
  for (let deg = 0; deg < 180; deg += 5) {
    const c = Math.cos((deg * Math.PI) / 180), s = Math.sin((deg * Math.PI) / 180);
    let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
    for (let i = 0; i < XY.length; i += 2) {
      const x = c * XY[i] - s * XY[i + 1], y = s * XY[i] + c * XY[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
    const w = x1 - x0, d = y1 - y0, over = Math.max(0, w - W) + Math.max(0, d - D);
    // fitting first, then the least area (the plate holds more parts)
    if (over < bestOver - 1e-6 || (Math.abs(over - bestOver) <= 1e-6 && w * d < best.size[0] * best.size[1])) { bestOver = over; best = { spin: deg, size: [w, d] }; }
  }
  return best;
}

/** Support on fine detail counts up to this many times plain surface; on the side marked clean, CLEAN_WEIGHT times. */
export const DETAIL_WEIGHT = 4;
export const CLEAN_WEIGHT = 25;
/**
 * Support on a face marked to face the plate counts this much of plain surface: the marks are welcome there. Lying
 * flat against the film still costs in full (flatW), so a marked face is turned down but tilted off flat.
 */
export const FACE_WEIGHT = 0.5;
/**
 * How much a pose that turns the faces marked to face the plate away from it costs (times faceMiss): about as much
 * as half the part's surface needing supports, so the mark wins over the other criteria unless no pose can meet it.
 */
export const FACE_PULL = 1.5;
/** Curvature (1/mm) at which a surface counts as fully fine detail: features of about 1 mm radius. */
const DETAIL_CURVATURE = 1;

/**
 * How much a support mark costs on each triangle: 1 on plain surface, up to DETAIL_WEIGHT on fine detail (text,
 * small features, sharp small edges), CLEAN_WEIGHT on the triangles in `clean`. Detail is the bend of the surface
 * per area: the angle between neighbouring faces times their shared edge's length, summed round each triangle and
 * divided by its area (about 6 × the curvature, whatever the tessellation), then averaged with its neighbours.
 * `isDetail` marks the triangles counted as detail (over half the full weight).
 */
export function surfaceWeights(m: MeshData, clean?: ArrayLike<number> | null, toPlate?: ArrayLike<number> | null): { w: Float32Array; isDetail: Uint8Array } {
  const P = m.positions, I = m.indices, nt = I.length / 3;
  const N = new Float64Array(3 * nt), area = new Float64Array(nt), bend = new Float64Array(nt);
  for (let t = 0; t < nt; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const n = crossV([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]), l = Math.hypot(n[0], n[1], n[2]);
    area[t] = l / 2;
    if (l > 0) { N[3 * t] = n[0] / l; N[3 * t + 1] = n[1] / l; N[3 * t + 2] = n[2] / l; }
  }
  // each edge's two triangles
  const nv = P.length / 3, first = new Map<number, number>(), pairs: number[] = [];
  for (let t = 0; t < nt; t++)
    for (let e = 0; e < 3; e++) {
      const u = I[3 * t + e], v = I[3 * t + ((e + 1) % 3)], key = Math.min(u, v) * nv + Math.max(u, v);
      const o = first.get(key);
      if (o === undefined) first.set(key, t);
      else {
        const d = Math.max(-1, Math.min(1, N[3 * t] * N[3 * o] + N[3 * t + 1] * N[3 * o + 1] + N[3 * t + 2] * N[3 * o + 2]));
        const len = Math.hypot(P[3 * u] - P[3 * v], P[3 * u + 1] - P[3 * v + 1], P[3 * u + 2] - P[3 * v + 2]), b = Math.acos(d) * len;
        bend[t] += b; bend[o] += b;
        pairs.push(t, o);
      }
    }
  const k = new Float64Array(nt);
  for (let t = 0; t < nt; t++) k[t] = area[t] > 1e-12 ? bend[t] / area[t] / 6 : 0;
  // one pass of area-weighted smoothing over neighbours, so a small feature's flat bits count with its edges
  const sum = new Float64Array(nt), wt = new Float64Array(nt);
  for (let t = 0; t < nt; t++) { sum[t] = k[t] * area[t]; wt[t] = area[t]; }
  for (let q = 0; q < pairs.length; q += 2) {
    const a = pairs[q], b = pairs[q + 1];
    sum[a] += k[b] * area[b]; wt[a] += area[b];
    sum[b] += k[a] * area[a]; wt[b] += area[a];
  }
  const w = new Float32Array(nt), isDetail = new Uint8Array(nt);
  for (let t = 0; t < nt; t++) {
    const f = Math.min(1, (wt[t] > 0 ? sum[t] / wt[t] : 0) / DETAIL_CURVATURE);
    w[t] = 1 + (DETAIL_WEIGHT - 1) * f;
    isDetail[t] = f > 0.5 ? 1 : 0;
  }
  if (toPlate) for (let i = 0; i < toPlate.length; i++) if (toPlate[i] < nt) w[toPlate[i]] = FACE_WEIGHT;
  if (clean) for (let i = 0; i < clean.length; i++) if (clean[i] < nt) w[clean[i]] = CLEAN_WEIGHT;
  return { w, isDetail };
}

/**
 * The side of a part round triangle `tri` to keep clean: the flat face it is on, and the triangles joined to it
 * whose faces turn less than 50° from it within a radius of a quarter of the part's size (5–40 mm).
 */
export function cleanRegion(m: MeshData, tri: number): number[] {
  const P = m.positions, I = m.indices, { start, tris } = vertexTriangles(m);
  const nrm = (t: number): V3 => {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    return norm(crossV([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]));
  };
  const cen = (t: number): V3 => { const o: V3 = [0, 0, 0]; for (let k = 0; k < 3; k++) for (let c = 0; c < 3; c++) o[c] += P[3 * I[3 * t + k] + c] / 3; return o; };
  const { L } = partScale(m), R = Math.max(5, Math.min(40, L / 4)), n0 = nrm(tri), c0 = cen(tri), cos = Math.cos((50 * Math.PI) / 180), cosFlatFace = Math.cos((3 * Math.PI) / 180);
  const seen = new Uint8Array(I.length / 3), out: number[] = [], stack = [tri];
  seen[tri] = 1;
  while (stack.length) {
    const t = stack.pop()!;
    if (t !== tri) {
      // a flat face is taken whole; a curved side as far as the radius
      const d = dotV(nrm(t), n0), c = cen(t);
      if (d < cosFlatFace && (d < cos || Math.hypot(c[0] - c0[0], c[1] - c0[1], c[2] - c0[2]) > R)) continue;
    }
    out.push(t);
    for (let k = 0; k < 3; k++) {
      const v = I[3 * t + k];
      for (let j = start[v]; j < start[v + 1]; j++) { const q = tris[j]; if (!seen[q]) { seen[q] = 1; stack.push(q); } }
    }
  }
  return out.sort((a, b) => a - b);
}

/** How many separate pieces (joined through shared vertices) the triangles `tris` make: the marked faces, counted. */
export function regionCount(m: MeshData, tris: ArrayLike<number>): number {
  const I = m.indices, { start, tris: vt } = vertexTriangles(m), on = new Uint8Array(I.length / 3), seen = new Uint8Array(I.length / 3);
  for (let i = 0; i < tris.length; i++) if (tris[i] < on.length) on[tris[i]] = 1;
  let n = 0;
  for (let i = 0; i < tris.length; i++) {
    const t0 = tris[i];
    if (!on[t0] || seen[t0]) continue;
    n++;
    const stack = [t0];
    seen[t0] = 1;
    while (stack.length) {
      const t = stack.pop()!;
      for (let k = 0; k < 3; k++) {
        const v = I[3 * t + k];
        for (let j = start[v]; j < start[v + 1]; j++) { const q = vt[j]; if (on[q] && !seen[q]) { seen[q] = 1; stack.push(q); } }
      }
    }
  }
  return n;
}

/**
 * Mesh-only scores for each `down` direction; `plate` (W, D, mm) picks each pose's spin to fit it; `clean`, triangles
 * to keep free of supports; `toPlate`, triangles marked to face the plate.
 */
export function meshScores(m: MeshData, downs: V3[], plate: [number, number] = [Infinity, Infinity], clean?: ArrayLike<number> | null, toPlate?: ArrayLike<number> | null): MeshScore[] {
  const H = hullPoints(m), { w: W, isDetail } = surfaceWeights(m, clean, toPlate), isClean = new Uint8Array(m.indices.length / 3);
  if (clean) for (let i = 0; i < clean.length; i++) isClean[clean[i]] = 1;
  const faceTris = toPlate ? Array.from(toPlate).filter((t) => t < isClean.length && !isClean[t]) : [];
  const P = m.positions, I = m.indices, nv = P.length / 3, nt = I.length / 3;
  const area = new Float64Array(nt), N = new Float64Array(3 * nt);
  for (let t = 0; t < nt; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const u: V3 = [P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], w: V3 = [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]];
    const n = crossV(u, w), l = Math.hypot(n[0], n[1], n[2]);
    area[t] = l / 2;
    if (l > 0) { N[3 * t] = n[0] / l; N[3 * t + 1] = n[1] / l; N[3 * t + 2] = n[2] / l; }
  }
  const E = edges(m), ne = E.length / 2;
  let lo3 = Infinity, hi3 = -Infinity;
  for (let i = 0; i < P.length; i++) { if (P[i] < lo3) lo3 = P[i]; if (P[i] > hi3) hi3 = P[i]; }
  const eps = Math.max(1e-4, (hi3 - lo3) * 1e-5);
  const cosSelf = Math.cos((SELF_SUPPORT_DEG * Math.PI) / 180), cosFlat = Math.cos((FLAT_DEG * Math.PI) / 180);
  const h = new Float64Array(nv), par = new Int32Array(nv), lower = new Uint8Array(nv);
  const find = (a: number) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  return downs.map((down) => {
    const up: V3 = [-down[0], -down[1], -down[2]];
    let lo = Infinity, hi = -Infinity;
    for (let v = 0; v < nv; v++) { const z = P[3 * v] * up[0] + P[3 * v + 1] * up[1] + P[3 * v + 2] * up[2]; h[v] = z; if (z < lo) lo = z; if (z > hi) hi = z; }
    let support = 0, supportW = 0, detail = 0, cleanA = 0, downW = 0, flatDown = 0, flatW = 0;
    for (let t = 0; t < nt; t++) {
      const nz = N[3 * t] * up[0] + N[3 * t + 1] * up[1] + N[3 * t + 2] * up[2];
      if (nz < -0.05) {
        const a = area[t] * -nz;
        if (isDetail[t]) detail += a;
        if (isClean[t]) cleanA += a;
        downW += a * (W[t] - 1);
      }
      if (-nz > cosSelf) { const a = area[t] * -nz; support += a; supportW += a * W[t]; }
      // a face flat against the film costs in full even where supports are welcome: the layer there jumps from next
      // to nothing to the whole face at once, and a sudden large layer is what pulls off the part
      if (-nz > cosFlat) { flatDown += area[t]; flatW += area[t] * Math.max(1, W[t]); }
    }
    // local lowest points: groups of vertices joined by level edges, none with a lower neighbour
    for (let v = 0; v < nv; v++) { par[v] = v; lower[v] = 0; }
    for (let e = 0; e < ne; e++) {
      const a = E[2 * e], b = E[2 * e + 1], d = h[a] - h[b];
      if (Math.abs(d) <= eps) { const ra = find(a), rb = find(b); if (ra !== rb) par[Math.max(ra, rb)] = Math.min(ra, rb); }
    }
    for (let e = 0; e < ne; e++) {
      const a = E[2 * e], b = E[2 * e + 1], d = h[a] - h[b];
      if (d > eps) lower[find(a)] = 1; else if (d < -eps) lower[find(b)] = 1;
    }
    let minima = 0;
    for (let v = 0; v < nv; v++) if (par[v] === v && !lower[v]) minima++;
    // the faces marked to face the plate: within the supports' cone they are met; outside it, a step and then more
    // the farther they turn up, so a pose that puts them sideways beats one that puts them on top
    let face = 0, miss = 0, faceA = 0;
    for (const t of faceTris) {
      const nz = N[3 * t] * up[0] + N[3 * t + 1] * up[1] + N[3 * t + 2] * up[2];
      faceA += area[t];
      if (-nz > cosSelf) continue;
      face += area[t];
      miss += area[t] * (0.4 + (0.6 * (cosSelf + nz)) / (1 + cosSelf));
    }
    const R = cleanRotation(downRotation(down)), XY: number[] = [];
    for (let i = 0; i < H.length; i += 3) XY.push(R[0] * H[i] + R[1] * H[i + 1] + R[2] * H[i + 2], R[3] * H[i] + R[4] * H[i + 1] + R[5] * H[i + 2]);
    const { spin, size } = bestSpin(XY, plate[0], plate[1]);
    return { down: [down[0], down[1], down[2]], support, supportW, detail, clean: cleanA, face, faceMiss: faceA > 0 ? miss / faceA : 0, downW, flatDown, flatW, minima, height: hi - lo, spin, size };
  });
}

// ------------------------------------------------------------------ sliced

/** The part turned so `down` faces the plate, lowest point one layer up (so nothing rests on the plate). */
function turned(m: MeshData, down: V3, layer: number): MeshData {
  const r = rotateMesh(m, cleanRotation(downRotation(down))), P = r.positions;
  let lo = Infinity;
  for (let i = 2; i < P.length; i += 3) if (P[i] < lo) lo = P[i];
  const out = P.slice();
  for (let i = 2; i < out.length; i += 3) out[i] += layer - lo;
  return { positions: out, indices: r.indices };
}

/** Slices the part at a coarse pitch with `down` facing the plate and runs the resin checks. */
export function sliceScore(m: MeshData, down: V3, maxPx = 220, maxLayers = 220): SliceScore {
  // a coarse grid: about maxPx pixels across and maxLayers layers up (fine enough for cups and islands)
  const r0 = rotateMesh(m, cleanRotation(downRotation(down))).positions;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < r0.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], r0[i + c]); hi[c] = Math.max(hi[c], r0[i + c]); }
  const pitch = Math.max(0.05, Math.max(hi[0] - lo[0], hi[1] - lo[1]) / maxPx), lh = Math.max(0.05, (hi[2] - lo[2]) / maxLayers);
  const t = turned(m, down, lh), tris = { P: t.positions, I: t.indices };
  const g: Grid = {
    pitch, layerHeight: lh, z0: 0, nLayers: Math.ceil((hi[2] - lo[2]) / lh) + 2,
    nx: Math.ceil((hi[0] - lo[0]) / pitch) + 4, ny: Math.ceil((hi[1] - lo[1]) / pitch) + 4,
    origin: [lo[0] - 2 * pitch, lo[1] - 2 * pitch],
  };
  const sweep = new LayerSweep(tris, g);
  // overhangs are judged on the mesh (SELF_SUPPORT_DEG): a reach of one pixel keeps the scan quick
  const facts = scanLayers((k) => sweep.at(k), g, 1, 0, g.nLayers, undefined, false);
  const iss = findIssues(facts, g), A = iss.perLayer.area;
  let peak = 0, sum = 0, n = 0, jump = 0;
  for (let k = 0; k < A.length; k++) {
    if (A[k] > peak) peak = A[k];
    if (A[k] > 0) { sum += A[k]; n++; }
    if (k > 0) jump = Math.max(jump, A[k] - A[k - 1]);
  }
  return {
    peak, mean: n ? sum / n : 0, jump,
    islands: iss.islands.length,
    cup: iss.cups.reduce((a, c) => (c.minor ? a : Math.max(a, c.pull)), 0),
    traps: iss.traps.length,
  };
}

// ------------------------------------------------------------------ choosing

/** What scores are measured against: the part's surface area A and size L (mm², mm), and the build volume and lift. */
export interface OrientScale { A: number; L: number; build?: [number, number, number]; lift?: number }
/** Does a pose fit the build volume (raised by the lift)? */
export const fitsBuild = (c: MeshScore, sc: OrientScale) => !sc.build
  || (c.size[0] <= sc.build[0] && c.size[1] <= sc.build[1] && c.height + (sc.lift ?? 0) <= sc.build[2]);

/** Surface area and size of the part: what the scores are measured against. */
export function partScale(m: MeshData): OrientScale {
  const P = m.positions, I = m.indices;
  let A = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const n = crossV([P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]], [P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2]]);
    A += Math.hypot(n[0], n[1], n[2]) / 2;
  }
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], P[i + c]); hi[c] = Math.max(hi[c], P[i + c]); }
  return { A: Math.max(A, 1e-9), L: Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1 };
}

/**
 * The score of a candidate (lower is better), dimensionless. Supports to add and remove count most, then faces
 * parallel to the film, then the peel load (the largest layer and the largest jump, against the best candidate's),
 * suction cups and traps, islands, and last the height (print time).
 * A pose that does not fit the build volume comes last.
 */
export function resinScore(c: MeshScore & Partial<SliceScore>, scale: OrientScale, bestPeak: number): number {
  const ref = scale.A / 2; // about the area facing down in a typical pose
  let s = (fitsBuild(c, scale) ? 0 : 100) + FACE_PULL * (c.faceMiss ?? 0) + 1.0 * (c.supportW / ref) + 0.6 * (c.flatW / ref) + 0.3 * (c.downW / ref) + 0.15 * (c.height / scale.L) + 0.004 * Math.min(c.minima, 100);
  if (c.peak !== undefined && bestPeak > 0) {
    s += 0.5 * (c.peak / bestPeak - 1) + 0.3 * (c.jump! / Math.max(c.peak, 1e-9));
    s += 1.0 * Math.min(1, c.cup! / bestPeak) + 0.4 * Math.min(3, c.traps!) + 0.01 * Math.min(c.islands!, 50);
  }
  return s;
}

const tiltOf = (d: V3) => (Math.acos(Math.max(-1, Math.min(1, -d[2]))) * 180) / Math.PI;

/** Picks from scored candidates: the mesh scores rank all, the sliced ones decide among the best. */
export function pickResinOrient(scale: OrientScale, mesh: MeshScore[], sliced: Map<number, SliceScore>, current: number): ResinOrientResult {
  const bestPeak = Math.min(...[...sliced.values()].map((v) => v.peak).filter((p) => p > 0), Infinity);
  const all: ResinOrientCandidate[] = mesh.map((c, i) => {
    const sc = sliced.get(i), cand = { ...c, ...(sc ?? {}), tilt: tiltOf(c.down), score: 0 };
    cand.score = resinScore(cand, scale, Number.isFinite(bestPeak) ? bestPeak : 0);
    return cand;
  });
  const ranked = [...sliced.keys()].map((i) => all[i]).sort((a, b) => a.score - b.score);
  const cur = all[current];
  let best = ranked[0] ?? cur;
  // keep the part as it is unless the best is clearly better
  if (sliced.has(current) && cur.score <= best.score + 0.01) best = cur;
  return { rot: poseRotation(best), best, current: cur, candidates: ranked };
}

/** The indices of the `n` best candidates on the mesh scores alone, and the current pose (index 0). */
export function shortlist(scale: OrientScale, mesh: MeshScore[], n = SLICED_CANDIDATES): number[] {
  const order = mesh.map((c, i) => ({ i, s: resinScore(c, scale, 0) })).sort((a, b) => a.s - b.s).map((x) => x.i);
  const out = order.slice(0, n);
  if (!out.includes(0)) out.push(0);
  return out;
}

/** The whole choice in this thread (the app splits the same steps over its workers). */
export function resinOrient(m: MeshData, build?: [number, number, number], lift = 0, clean?: number[], toPlate?: number[]): ResinOrientResult {
  const downs = orientCandidates(m, undefined, undefined, toPlate), scale = { ...partScale(m), build, lift }, ms = meshScores(m, downs, build ? [build[0], build[1]] : undefined, clean, toPlate);
  const sliced = new Map<number, SliceScore>();
  for (const i of shortlist(scale, ms)) sliced.set(i, sliceScore(m, ms[i].down));
  return pickResinOrient(scale, ms, sliced, 0);
}

/** The turn that puts a pose's down direction down, spun about the vertical to fit the plate. */
export const poseRotation = (c: MeshScore): Mat3 => cleanRotation(c.spin ? mul3(axisRotation('z', c.spin), downRotation(c.down)) : downRotation(c.down));

export const isUpright = (d: V3) => dotV(d, [0, 0, -1]) > 0.9999;
