// A part's own hollow and the drain holes placed by hand: kept in the part's frame as loaded (`base`), so they go
// with it when it is turned and moved, and turned into what the checks and the saved file need.
import type { SceneObject } from '../io/plates';
import type { MeshData } from '../sim/types';
import type { Rod, Vec3 } from './fix/shapes';
import { MAX_DRILL } from './fix/plan';

/** A drain hole: on the surface at p, its axis along the outward normal n (unit), diameter d, reaching len mm in. */
export interface DrainHole { p: Vec3; n: Vec3; d: number; len: number }
/** A part hollowed to walls `wall` mm thick; the cavity's surface (base frame) once made, or why it could not be. */
export interface PartHollow { wall: number; inner?: MeshData; volume?: number; cavities?: number; voxel?: number; why?: string }

export const HOLE_SIZES = [1, 1.5, 2, 2.5, 3, 4, 5];
export const HOLE_DEFAULT = 2;
/** how far a hole starts outside the surface and runs past the far side of the wall, mm */
export const HOLE_OVER = 0.5;

/** The turn, the scale and the shift from the part's base frame to its mesh: mesh = s·R·base − off. */
function frame(o: SceneObject) {
  const R = o.rot, s = o.scale ?? 1, b = o.base.positions, m = o.mesh.positions;
  const off: Vec3 = [
    s * (R[0] * b[0] + R[1] * b[1] + R[2] * b[2]) - m[0],
    s * (R[3] * b[0] + R[4] * b[1] + R[5] * b[2]) - m[1],
    s * (R[6] * b[0] + R[7] * b[1] + R[8] * b[2]) - m[2],
  ];
  return { R, s, off };
}
const turn = (R: number[], v: Vec3): Vec3 => [R[0] * v[0] + R[1] * v[1] + R[2] * v[2], R[3] * v[0] + R[4] * v[1] + R[5] * v[2], R[6] * v[0] + R[7] * v[1] + R[8] * v[2]];
const unturn = (R: number[], v: Vec3): Vec3 => [R[0] * v[0] + R[3] * v[1] + R[6] * v[2], R[1] * v[0] + R[4] * v[1] + R[7] * v[2], R[2] * v[0] + R[5] * v[1] + R[8] * v[2]];

/** A point of the part's base frame in its mesh's frame, and back. */
export function toMesh(o: SceneObject, p: Vec3): Vec3 { const { R, s, off } = frame(o), q = turn(R, p); return [s * q[0] - off[0], s * q[1] - off[1], s * q[2] - off[2]]; }
export function toBase(o: SceneObject, q: Vec3): Vec3 { const { R, s, off } = frame(o); return unturn(R, [(q[0] + off[0]) / s, (q[1] + off[1]) / s, (q[2] + off[2]) / s]); }

const cavityCache = new WeakMap<MeshData, { mesh: MeshData; rot: number[]; at: MeshData }>();
/** The cavity's surface in the part's mesh frame, facing into the cavity (as it is added to the part), or null. */
export function cavityMesh(o: SceneObject): MeshData | null {
  const inner = o.hollow?.inner;
  if (!inner) return null;
  const c = cavityCache.get(inner);
  if (c && c.rot === o.rot && c.at === o.mesh) return c.mesh;
  const { R, s, off } = frame(o), P = inner.positions, out = new Float32Array(P.length);
  for (let i = 0; i < P.length; i += 3) {
    const x = P[i], y = P[i + 1], z = P[i + 2];
    out[i] = s * (R[0] * x + R[1] * y + R[2] * z) - off[0];
    out[i + 1] = s * (R[3] * x + R[4] * y + R[5] * z) - off[1];
    out[i + 2] = s * (R[6] * x + R[7] * y + R[8] * z) - off[2];
  }
  const I = inner.indices, J = new Uint32Array(I.length);
  for (let t = 0; t < I.length; t += 3) { J[t] = I[t]; J[t + 1] = I[t + 2]; J[t + 2] = I[t + 1]; }
  const mesh = { positions: out, indices: J };
  cavityCache.set(inner, { mesh, rot: o.rot, at: o.mesh });
  return mesh;
}

/** The part's drain holes as cut rods, in the coordinates of a plate the part's mesh sits at (dx, dy, dz) on. */
export function holeRods(o: SceneObject, dx = 0, dy = 0, dz = 0): Rod[] {
  if (!o.holes?.length) return [];
  const { R } = frame(o);
  return o.holes.map((h) => {
    const p = toMesh(o, h.p), n = turn(R, h.n);
    return {
      t: 'rod',
      a: [p[0] + n[0] * HOLE_OVER + dx, p[1] + n[1] * HOLE_OVER + dy, p[2] + n[2] * HOLE_OVER + dz],
      b: [p[0] - n[0] * h.len + dx, p[1] - n[1] * h.len + dy, p[2] - n[2] * h.len + dz],
      r: h.d / 2,
    };
  });
}

/** Nearest crossing (t > 0) of the ray q + t·v with the triangles, or Infinity. */
function rayHit(m: MeshData, q: Vec3, v: Vec3) {
  const P = m.positions, I = m.indices;
  let best = Infinity;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    const e1x = P[b] - P[a], e1y = P[b + 1] - P[a + 1], e1z = P[b + 2] - P[a + 2];
    const e2x = P[c] - P[a], e2y = P[c + 1] - P[a + 1], e2z = P[c + 2] - P[a + 2];
    const px = v[1] * e2z - v[2] * e2y, py = v[2] * e2x - v[0] * e2z, pz = v[0] * e2y - v[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-12) continue;
    const sx = q[0] - P[a], sy = q[1] - P[a + 1], sz = q[2] - P[a + 2];
    const u = (sx * px + sy * py + sz * pz) / det;
    if (u < 0 || u > 1) continue;
    const qx = sy * e1z - sz * e1y, qy = sz * e1x - sx * e1z, qz = sx * e1y - sy * e1x;
    const w = (v[0] * qx + v[1] * qy + v[2] * qz) / det;
    if (w < 0 || u + w > 1) continue;
    const d = (e2x * qx + e2y * qy + e2z * qz) / det;
    if (d > 0 && d < best) best = d;
  }
  return best;
}

/**
 * A drain hole at the point p on the part's surface (its mesh frame) with outward normal n, diameter d: it runs in
 * to the far side of the wall (into the cavity, or out the other side of a thin part). Null with the reason when
 * the part is solid deeper than a hole can reach.
 */
export function placeHole(o: SceneObject, p: Vec3, n: Vec3, d: number): DrainHole | { why: string } {
  const l = Math.hypot(n[0], n[1], n[2]) || 1, u: Vec3 = [n[0] / l, n[1] / l, n[2] / l];
  const start = 0.02, q: Vec3 = [p[0] - u[0] * start, p[1] - u[1] * start, p[2] - u[2] * start], v: Vec3 = [-u[0], -u[1], -u[2]];
  let t = rayHit(o.mesh, q, v);
  const cav = cavityMesh(o);
  if (cav) t = Math.min(t, rayHit(cav, q, v));
  t += start;
  if (!(t <= MAX_DRILL)) return { why: `The part is solid more than ${MAX_DRILL} mm deep here, so a hole would not reach a hollow. ${o.hollow ? 'Click a wall of the hollow part.' : 'Hollow the part first, or click a thin wall over an inside space.'}` };
  const { R } = frame(o);
  return { p: toBase(o, p), n: unturn(R, u), d, len: t + HOLE_OVER };
}

/**
 * Re-measures how deep each drain hole reaches (after the part was scaled or hollowed again): its spot and
 * direction stay, in the base frame; a hole that no longer reaches anything keeps its depth.
 */
export function refitHoles(o: SceneObject) {
  if (!o.holes?.length) return;
  const { R } = frame(o);
  o.holes = o.holes.map((h) => {
    const r = placeHole(o, toMesh(o, h.p), turn(R, h.n), h.d);
    return 'why' in r ? h : { ...h, len: r.len };
  });
}
