// The solids an auto-fix adds or cuts away: upright cones (support shafts, foot pads), rods in any direction (a
// support's tilted tip, tapering; drilled holes), balls (a tip's contact and the joint where a tip bends off its
// shaft) and slabs (a raft, or a suction cup filled in). Each is drawn into a layer the way the slicer would: the pixels whose centre lies
// inside it at the layer's slicing plane. The same shapes give triangles for the view and for the saved model.
import { ShapeUtils, Vector2 } from 'three';
import { layerZ, runsOp, type Grid, type Runs } from '../layerscan';

export type Vec3 = [number, number, number];

/** An upright cone frustum: radius r0 at z0, r1 at z1 (z0 < z1). */
export interface Cone { t: 'cone'; x: number; y: number; z0: number; z1: number; r0: number; r1: number }
/** A cylinder of radius r from a to b, flat ends; with r1, a cone frustum narrowing (or widening) to r1 at b. */
export interface Rod { t: 'rod'; a: Vec3; b: Vec3; r: number; r1?: number }
/** A sphere of radius r about c. */
export interface Ball { t: 'ball'; c: Vec3; r: number }
/**
 * A flat slab: a simple polygon pts (x, y pairs, either way round; convex for a raft, any outline for a filled cup)
 * from z0 to z1. A raft's convex outline can grow outward with height, `grow` mm per mm (1: a 45° edge, narrower at
 * the plate, so a scraper gets under it), and have round holes through it, each [x, y, r at z0, r at z1].
 */
export interface Slab { t: 'slab'; pts: number[]; z0: number; z1: number; grow?: number; holes?: [number, number, number, number][] }
export type Shape = Cone | Rod | Slab | Ball;

/** The shapes switched on, split by what they do. */
export interface FixGeom { add: Shape[]; cut: Shape[] }

export const noGeom = (): FixGeom => ({ add: [], cut: [] });
export const geomEmpty = (f: FixGeom | null | undefined) => !f || (f.add.length === 0 && f.cut.length === 0);

/** The shapes moved by (dx, dy, dz). */
export function moveGeom(f: FixGeom, dx: number, dy: number, dz: number): FixGeom {
  const mv = (s: Shape): Shape => s.t === 'cone' ? { ...s, x: s.x + dx, y: s.y + dy, z0: s.z0 + dz, z1: s.z1 + dz }
    : s.t === 'slab' ? { ...s, pts: s.pts.map((v, i) => v + (i % 2 ? dy : dx)), z0: s.z0 + dz, z1: s.z1 + dz, holes: s.holes?.map(([x, y, r0, r1]) => [x + dx, y + dy, r0, r1] as [number, number, number, number]) }
    : s.t === 'ball' ? { ...s, c: [s.c[0] + dx, s.c[1] + dy, s.c[2] + dz] }
    : { ...s, a: [s.a[0] + dx, s.a[1] + dy, s.a[2] + dz], b: [s.b[0] + dx, s.b[1] + dy, s.b[2] + dz] };
  return { add: f.add.map(mv), cut: f.cut.map(mv) };
}

/** z extent of a shape, mm. */
export function zSpan(s: Shape): [number, number] {
  if (s.t === 'cone' || s.t === 'slab') return [s.z0, s.z1];
  if (s.t === 'ball') return [s.c[2] - s.r, s.c[2] + s.r];
  const d = s.b.map((v, i) => v - s.a[i]), L = Math.hypot(d[0], d[1], d[2]) || 1, hz = Math.max(s.r, s.r1 ?? s.r) * Math.sqrt(Math.max(0, 1 - (d[2] / L) ** 2));
  return [Math.min(s.a[2], s.b[2]) - hz, Math.max(s.a[2], s.b[2]) + hz];
}

/** The shapes of `f` that reach any slicing plane from layer k0 to k1 − 1 (what a worker for that range needs). */
export function geomFor(f: FixGeom, g: Grid, k0: number, k1: number): FixGeom {
  const lo = layerZ(g, k0), hi = layerZ(g, k1 - 1);
  const keep = (s: Shape) => { const [a, b] = zSpan(s); return b >= lo && a <= hi; };
  return { add: f.add.filter(keep), cut: f.cut.filter(keep) };
}

/** Row spans collected from many shapes, merged into runs once. */
class Spans {
  rows = new Map<number, number[]>();
  push(j: number, a: number, b: number) {
    if (b < a) return;
    let r = this.rows.get(j);
    if (!r) this.rows.set(j, (r = []));
    r.push(a, b);
  }
  runs(ny: number): Runs {
    const start = new Int32Array(ny + 1), x0: number[] = [], x1: number[] = [];
    for (let j = 0; j < ny; j++) {
      start[j] = x0.length;
      const r = this.rows.get(j);
      if (!r) continue;
      const idx = Array.from({ length: r.length / 2 }, (_, i) => i).sort((p, q) => r[2 * p] - r[2 * q]);
      let a = r[2 * idx[0]], b = r[2 * idx[0] + 1];
      for (let i = 1; i < idx.length; i++) {
        const lo = r[2 * idx[i]], hi = r[2 * idx[i] + 1];
        if (lo <= b + 1) b = Math.max(b, hi); else { x0.push(a); x1.push(b); a = lo; b = hi; }
      }
      x0.push(a); x1.push(b);
    }
    start[ny] = x0.length;
    return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
  }
}

/** A pixel frame: pixel (i, j) has its centre at (ox + (i + ½) px, oy + (j + ½) py). */
export interface Frame { ox: number; oy: number; px: number; py: number; nx: number; ny: number }
export const frameOf = (g: Grid): Frame => ({ ox: g.origin[0], oy: g.origin[1], px: g.pitch, py: g.pitch, nx: g.nx, ny: g.ny });

/**
 * Draws shape `s` at plane z into `out`: pixels whose centre is inside. An added cone always gets at least the
 * pixel under its axis, so a tip finer than a pixel still joins what it holds (as the printer's anti-aliasing
 * would cure it).
 */
function drawShape(s: Shape, z: number, F: Frame, out: Spans, atLeastOne: boolean) {
  const { ox, oy, px, py } = F;
  const iLo = (x: number) => Math.max(0, Math.ceil((x - ox) / px - 0.5));
  const iHi = (x: number) => Math.min(F.nx - 1, Math.floor((x - ox) / px - 0.5));
  const jLo = (y: number) => Math.max(0, Math.ceil((y - oy) / py - 0.5));
  const jHi = (y: number) => Math.min(F.ny - 1, Math.floor((y - oy) / py - 0.5));
  if (s.t === 'cone') {
    if (z < s.z0 || z > s.z1) return;
    const r = s.r0 + ((s.r1 - s.r0) * (z - s.z0)) / Math.max(1e-9, s.z1 - s.z0);
    let any = false;
    for (let j = jLo(s.y - r), j1 = jHi(s.y + r); j <= j1; j++) {
      const dy = oy + (j + 0.5) * py - s.y, w2 = r * r - dy * dy;
      if (w2 < 0) continue;
      const w = Math.sqrt(w2), a = iLo(s.x - w), b = iHi(s.x + w);
      if (b >= a) { out.push(j, a, b); any = true; }
    }
    if (!any && atLeastOne) {
      const i = Math.floor((s.x - ox) / px), j = Math.floor((s.y - oy) / py);
      if (i >= 0 && i < F.nx && j >= 0 && j < F.ny) out.push(j, i, i);
    }
    return;
  }
  if (s.t === 'ball') {
    const dz = z - s.c[2], r2 = s.r * s.r - dz * dz;
    if (r2 < 0) return;
    const r = Math.sqrt(r2);
    for (let j = jLo(s.c[1] - r), j1 = jHi(s.c[1] + r); j <= j1; j++) {
      const dy = oy + (j + 0.5) * py - s.c[1], w2 = r2 - dy * dy;
      if (w2 < 0) continue;
      const w = Math.sqrt(w2);
      out.push(j, iLo(s.c[0] - w), iHi(s.c[0] + w));
    }
    return;
  }
  if (s.t === 'slab') {
    if (z < s.z0 || z > s.z1) return;
    // even-odd crossings of the row's centre line (each edge counted on [lower y, upper y), so a vertex on the line counts once)
    const P = slabOutline(s, z), n = P.length / 2, xs: number[] = [];
    const f = (z - s.z0) / Math.max(1e-9, s.z1 - s.z0), holes = s.holes?.map(([x, y, r0, r1]) => [x, y, r0 + (r1 - r0) * f]);
    let ylo = Infinity, yhi = -Infinity;
    for (let i = 1; i < P.length; i += 2) { ylo = Math.min(ylo, P[i]); yhi = Math.max(yhi, P[i]); }
    for (let j = jLo(ylo), j1 = jHi(yhi); j <= j1; j++) {
      const y = oy + (j + 0.5) * py;
      xs.length = 0;
      for (let e = 0; e < n; e++) {
        const ax = P[2 * e], ay = P[2 * e + 1], bx = P[(2 * e + 2) % P.length], by = P[(2 * e + 3) % P.length];
        if ((ay <= y && y < by) || (by <= y && y < ay)) xs.push(ax + ((y - ay) * (bx - ax)) / (by - ay));
      }
      xs.sort((a, b) => a - b);
      for (let q = 0; q + 1 < xs.length; q += 2) {
        if (!holes?.length) { out.push(j, iLo(xs[q]), iHi(xs[q + 1])); continue; }
        // the holes this row crosses, taken out of the span
        let a = iLo(xs[q]);
        const b = iHi(xs[q + 1]), cuts: [number, number][] = [];
        for (const [hx, hy, r] of holes) { const w2 = r * r - (y - hy) ** 2; if (w2 > 0) { const w = Math.sqrt(w2); cuts.push([Math.ceil((hx - w - ox) / px - 0.5), Math.floor((hx + w - ox) / px - 0.5)]); } }
        cuts.sort((u, v) => u[0] - v[0]);
        for (const [c0, c1] of cuts) { if (c1 < a) continue; if (c0 > b) break; out.push(j, a, Math.min(b, c0 - 1)); a = Math.max(a, c1 + 1); }
        out.push(j, a, b);
      }
    }
    return;
  }
  // rod: per pixel row, the x interval inside the infinite cylinder (or cone), cut by the two end planes
  const d = [s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]], L = Math.hypot(d[0], d[1], d[2]);
  if (L < 1e-9) return;
  d[0] /= L; d[1] /= L; d[2] /= L;
  const [zl, zh] = zSpan(s);
  if (z < zl || z > zh) return;
  // radius along the axis: r + k·t at distance t from a
  const k = ((s.r1 ?? s.r) - s.r) / L, rMax = Math.max(s.r, s.r1 ?? s.r);
  const Z = z - s.a[2], A = 1 - d[0] * d[0] * (1 + k * k);
  for (let j = jLo(Math.min(s.a[1], s.b[1]) - rMax), j1 = jHi(Math.max(s.a[1], s.b[1]) + rMax); j <= j1; j++) {
    const Y = oy + (j + 0.5) * py - s.a[1], c = Y * d[1] + Z * d[2];
    // inside: |P − a|² − t² ≤ (r + k t)², t = d0 X + c, X = x − a.x: A X² + 2 B X + C ≤ 0
    const rc = s.r + k * c, C = Y * Y + Z * Z - c * c - rc * rc;
    let lo = -Infinity, hi = Infinity;
    if (A > 1e-9) {
      const B = -d[0] * (c + k * rc), disc = B * B - A * C;
      if (disc < 0) continue;
      const sq = Math.sqrt(disc);
      lo = (-B - sq) / A; hi = (-B + sq) / A;
    } else if (k !== 0) {
      // a cone lying nearly along x (never a support tip): test the row's pixels one by one
      const x0 = Math.min(s.a[0], s.b[0]) - rMax, x1 = Math.max(s.a[0], s.b[0]) + rMax;
      let a = -1, b = -2;
      for (let i = iLo(x0); i <= iHi(x1); i++) {
        const X = ox + (i + 0.5) * px - s.a[0], t = d[0] * X + c, rr = s.r + k * t;
        const inside = t >= 0 && t <= L && rr > 0 && X * X + Y * Y + Z * Z - t * t <= rr * rr;
        if (inside) { if (b !== i - 1) { if (b >= a) out.push(j, a, b); a = i; } b = i; }
      }
      if (b >= a) out.push(j, a, b);
      continue;
    } else if (C > 0) continue;
    // between the ends: 0 ≤ X d0 + c ≤ L
    if (Math.abs(d[0]) > 1e-12) {
      let e0 = -c / d[0], e1 = (L - c) / d[0];
      if (e0 > e1) [e0, e1] = [e1, e0];
      lo = Math.max(lo, e0); hi = Math.min(hi, e1);
    } else if (c < 0 || c > L) continue;
    if (!(hi >= lo) || !Number.isFinite(lo) || !Number.isFinite(hi)) continue;
    out.push(j, iLo(s.a[0] + lo), iHi(s.a[0] + hi));
  }
}

/** The fix pixels at plane z on any frame (e.g. a printer's screen). */
export function fixPixels(f: FixGeom, F: Frame, z: number): { add: Runs | null; cut: Runs | null } {
  const add = new Spans(), cut = new Spans();
  for (const s of f.add) drawShape(s, z, F, add, true);
  for (const s of f.cut) drawShape(s, z, F, cut, false);
  return { add: add.rows.size ? add.runs(F.ny) : null, cut: cut.rows.size ? cut.runs(F.ny) : null };
}

/** The fix pixels of layer k: what is added and what is cut away (null when nothing). */
export const fixLayer = (f: FixGeom, g: Grid, k: number) => fixPixels(f, frameOf(g), layerZ(g, k));

/** Layer k with the fixes: the part, joined with what is added, less what is cut. */
export function withFixes(base: Runs, f: FixGeom | null | undefined, g: Grid, k: number): Runs {
  if (geomEmpty(f)) return base;
  const { add, cut } = fixLayer(f!, g, k);
  let r = base;
  if (add) r = runsOp(r, add, 'or');
  if (cut) r = runsOp(r, cut, 'sub');
  return r;
}

/** A layer source with the fixes drawn in. */
export const fixedSource = (at: (k: number) => Runs, f: FixGeom | null | undefined, g: Grid) =>
  geomEmpty(f) ? at : (k: number) => withFixes(at(k), f, g, k);

// ------------------------------------------------------------------ triangles

/** Closed triangles of a shape, as plain xyz (9 floats each), faces out. */
export function shapeTris(s: Shape, seg = 24): number[] {
  const out: number[] = [];
  const tri = (a: number[], b: number[], c: number[]) => out.push(...a, ...b, ...c);
  // a frame around the axis: centre points and radii at both ends
  if (s.t === 'ball') {
    // a UV sphere: rings of latitude, poles single points
    const nl = Math.max(4, Math.round(seg / 2)), pt = (i: number, q: number): number[] => {
      const th = (Math.PI * i) / nl, ph = (2 * Math.PI * q) / seg;
      return [s.c[0] + s.r * Math.sin(th) * Math.cos(ph), s.c[1] + s.r * Math.sin(th) * Math.sin(ph), s.c[2] + s.r * Math.cos(th)];
    };
    for (let i = 0; i < nl; i++)
      for (let q = 0; q < seg; q++) {
        const a = pt(i, q), b = pt(i + 1, q), c = pt(i + 1, q + 1), e = pt(i, q + 1);
        if (i > 0) tri(a, b, e);
        if (i < nl - 1) tri(e, b, c);
      }
    return out;
  }
  if (s.t === 'slab' && (s.grow || s.holes?.length)) return raftTris(s);
  if (s.t === 'slab') {
    // anticlockwise from above, the caps by ear clipping (any simple outline), the sides as quads
    let P = s.pts, n = P.length / 2, A = 0;
    for (let i = 0; i < n; i++) { const j = (i + 1) % n; A += P[2 * i] * P[2 * j + 1] - P[2 * j] * P[2 * i + 1]; }
    if (A < 0) { const Q: number[] = []; for (let i = n - 1; i >= 0; i--) Q.push(P[2 * i], P[2 * i + 1]); P = Q; }
    const V = Array.from({ length: n }, (_, i) => new Vector2(P[2 * i], P[2 * i + 1]));
    for (const t of ShapeUtils.triangulateShape(V, [])) {
      // each cap triangle anticlockwise from above, whatever order the ear clipper gives
      const [a, b0, c0] = t, cz = (P[2 * b0] - P[2 * a]) * (P[2 * c0 + 1] - P[2 * a + 1]) - (P[2 * b0 + 1] - P[2 * a + 1]) * (P[2 * c0] - P[2 * a]);
      const [b, c] = cz >= 0 ? [b0, c0] : [c0, b0];
      tri([P[2 * a], P[2 * a + 1], s.z1], [P[2 * b], P[2 * b + 1], s.z1], [P[2 * c], P[2 * c + 1], s.z1]);
      tri([P[2 * a], P[2 * a + 1], s.z0], [P[2 * c], P[2 * c + 1], s.z0], [P[2 * b], P[2 * b + 1], s.z0]);
    }
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, a = [P[2 * i], P[2 * i + 1]], b = [P[2 * j], P[2 * j + 1]];
      tri([a[0], a[1], s.z0], [b[0], b[1], s.z0], [b[0], b[1], s.z1]);
      tri([a[0], a[1], s.z0], [b[0], b[1], s.z1], [a[0], a[1], s.z1]);
    }
    return out;
  }
  let c0: Vec3, c1: Vec3, r0: number, r1: number, u: Vec3, v: Vec3;
  if (s.t === 'cone') {
    c0 = [s.x, s.y, s.z0]; c1 = [s.x, s.y, s.z1]; r0 = s.r0; r1 = s.r1; u = [1, 0, 0]; v = [0, 1, 0];
  } else {
    c0 = s.a; c1 = s.b; r0 = s.r; r1 = s.r1 ?? s.r;
    const d = [s.b[0] - s.a[0], s.b[1] - s.a[1], s.b[2] - s.a[2]], L = Math.hypot(d[0], d[1], d[2]) || 1;
    const w: Vec3 = [d[0] / L, d[1] / L, d[2] / L];
    const h: Vec3 = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
    u = norm(cross(h, w)); v = cross(w, u);
  }
  const ring = (c: Vec3, r: number) => Array.from({ length: seg }, (_, i) => {
    const a = (2 * Math.PI * i) / seg, ca = Math.cos(a) * r, sa = Math.sin(a) * r;
    return [c[0] + ca * u[0] + sa * v[0], c[1] + ca * u[1] + sa * v[1], c[2] + ca * u[2] + sa * v[2]];
  });
  const lo = ring(c0, r0), hi = ring(c1, r1);
  for (let i = 0; i < seg; i++) {
    const j = (i + 1) % seg;
    tri(lo[i], lo[j], hi[j]); tri(lo[i], hi[j], hi[i]);
    tri(c0, lo[j], lo[i]);
    tri(c1, hi[i], hi[j]);
  }
  return out;
}

/** A polygon (x, y pairs) anticlockwise. */
function ccw(P: number[]): number[] {
  let A = 0;
  const n = P.length / 2;
  for (let i = 0; i < n; i++) { const j = (i + 1) % n; A += P[2 * i] * P[2 * j + 1] - P[2 * j] * P[2 * i + 1]; }
  if (A >= 0) return P;
  const Q: number[] = [];
  for (let i = n - 1; i >= 0; i--) Q.push(P[2 * i], P[2 * i + 1]);
  return Q;
}
/** A convex polygon (anticlockwise) moved out by d, each corner along its bisector: the same corners, so the sides join up. */
export function offsetConvex(P: number[], d: number): number[] {
  if (!d) return P;
  const n = P.length / 2, out: number[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i + n - 1) % n, b = (i + 1) % n;
    // outward normals of the edges into and out of corner i
    const e1 = [P[2 * i] - P[2 * a], P[2 * i + 1] - P[2 * a + 1]], e2 = [P[2 * b] - P[2 * i], P[2 * b + 1] - P[2 * i + 1]];
    const l1 = Math.hypot(e1[0], e1[1]) || 1, l2 = Math.hypot(e2[0], e2[1]) || 1;
    const n1 = [e1[1] / l1, -e1[0] / l1], n2 = [e2[1] / l2, -e2[0] / l2], k = d / Math.max(0.2, 1 + n1[0] * n2[0] + n1[1] * n2[1]);
    out.push(P[2 * i] + (n1[0] + n2[0]) * k, P[2 * i + 1] + (n1[1] + n2[1]) * k);
  }
  return out;
}
/** A slab's outline at height z: its own, or grown with height (a raft's flared edge). */
export const slabOutline = (s: Slab, z: number) => (s.grow ? offsetConvex(ccw(s.pts), s.grow * Math.max(0, Math.min(z, s.z1) - s.z0)) : s.pts);

/** A raft's closed triangles: the caps with their holes, the flared sides, and each hole's tapered wall. */
function raftTris(s: Slab, seg = 16): number[] {
  const out: number[] = [], tri = (a: number[], b: number[], c: number[]) => out.push(...a, ...b, ...c);
  const P0 = ccw(s.pts), P1 = slabOutline({ ...s, pts: P0 }, s.z1), n = P0.length / 2, H = s.holes ?? [];
  // hole rings clockwise (as holes in a cap), at the bottom and top radii
  const ring = (h: [number, number, number, number], r: number) => Array.from({ length: seg }, (_, q) => {
    const a = (-2 * Math.PI * q) / seg;
    return [h[0] + r * Math.cos(a), h[1] + r * Math.sin(a)];
  });
  const lo = H.map((h) => ring(h, h[2])), hi = H.map((h) => ring(h, h[3]));
  const cap = (P: number[], rings: number[][][], z: number, up: boolean) => {
    const V = Array.from({ length: P.length / 2 }, (_, i) => new Vector2(P[2 * i], P[2 * i + 1]));
    const HV = rings.map((r) => r.map(([x, y]) => new Vector2(x, y))), all = [...V, ...HV.flat()];
    for (const t of ShapeUtils.triangulateShape(V, HV)) {
      const [a, b0, c0] = t.map((i) => all[i]), cz = (b0.x - a.x) * (c0.y - a.y) - (b0.y - a.y) * (c0.x - a.x);
      const [b, c] = (cz >= 0) === up ? [b0, c0] : [c0, b0];
      tri([a.x, a.y, z], [b.x, b.y, z], [c.x, c.y, z]);
    }
  };
  cap(P0, lo, s.z0, false);
  cap(P1, hi, s.z1, true);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    tri([P0[2 * i], P0[2 * i + 1], s.z0], [P0[2 * j], P0[2 * j + 1], s.z0], [P1[2 * j], P1[2 * j + 1], s.z1]);
    tri([P0[2 * i], P0[2 * i + 1], s.z0], [P1[2 * j], P1[2 * j + 1], s.z1], [P1[2 * i], P1[2 * i + 1], s.z1]);
  }
  // hole walls face the hole's axis: the rings run clockwise, so the same winding as the outer sides faces in
  H.forEach((_, h) => {
    for (let q = 0; q < seg; q++) {
      const p = (q + 1) % seg, a = lo[h][q], b = lo[h][p], c = hi[h][p], d = hi[h][q];
      tri([a[0], a[1], s.z0], [b[0], b[1], s.z0], [c[0], c[1], s.z1]);
      tri([a[0], a[1], s.z0], [c[0], c[1], s.z1], [d[0], d[1], s.z1]);
    }
  });
  return out;
}

const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: Vec3): Vec3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Triangles of many shapes, as one plain xyz array. */
export function shapesTris(list: Shape[], seg = 24): Float32Array {
  const parts = list.map((s) => shapeTris(s, seg));
  const out = new Float32Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** The xy box of the shapes, mm (null when none). */
export function shapesBox(list: Shape[]): [number, number, number, number, number, number] | null {
  if (!list.length) return null;
  const b = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
  const grow = (x: number, y: number, z: number, r: number) => {
    b[0] = Math.min(b[0], x - r); b[1] = Math.min(b[1], y - r); b[2] = Math.min(b[2], z - r);
    b[3] = Math.max(b[3], x + r); b[4] = Math.max(b[4], y + r); b[5] = Math.max(b[5], z + r);
  };
  for (const s of list) {
    if (s.t === 'cone') { const r = Math.max(s.r0, s.r1); grow(s.x, s.y, s.z0, 0); grow(s.x, s.y, s.z1, 0); b[0] = Math.min(b[0], s.x - r); b[1] = Math.min(b[1], s.y - r); b[3] = Math.max(b[3], s.x + r); b[4] = Math.max(b[4], s.y + r); }
    else if (s.t === 'slab') { const T = slabOutline(s, s.z1); for (let i = 0; i < s.pts.length; i += 2) grow(s.pts[i], s.pts[i + 1], s.z0, 0); for (let i = 0; i < T.length; i += 2) grow(T[i], T[i + 1], s.z1, 0); }
    else if (s.t === 'ball') grow(...s.c, s.r);
    else { grow(...s.a, s.r); grow(...s.b, s.r1 ?? s.r); }
  }
  return b as [number, number, number, number, number, number];
}
