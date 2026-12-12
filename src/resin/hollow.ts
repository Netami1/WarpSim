// Hollowing a part: the inner shell of a cavity that leaves walls of a given thickness.
//
// The part is filled on a voxel grid (its layers sliced the way the checks slice them), each filled voxel gets its
// distance to the nearest empty one (an exact Euclidean distance transform: three passes of the lower envelope of
// parabolas, one per axis), and the cavity is what lies farther than the wall from the surface. Its surface is
// drawn with surface nets on that distance, so it sits on the wall-thickness surface between voxel centres rather
// than on their staircase. Appended to the part facing inward, it makes the cavity empty in every layer (the
// slicer fills by winding number), so the checks see the hollow part with no mesh booleans; saving cuts it out
// properly (fix/export.ts). The voxels place the wall to within half a voxel (where the part's surface falls between
// voxel centres), so each vertex of the cavity's surface is then moved to the wall's distance from the nearest
// triangle of the part: the walls come out as thick as asked, to within the mesh's own detail.
import type { MeshData } from '../sim/types';
import { surfaceNets } from './formats/voxmesh';
import { sliceOne, zRanges, type Grid, type Tris } from './layerscan';

/** Voxels the part is filled on at most; past that they get bigger. */
export const HOLLOW_VOXELS = 8e6;
/** The finest voxel, mm. */
export const MIN_VOXEL = 0.08;
/** Voxels at most this share of the wall: the wall surface is interpolated, so a couple across it is enough. */
export const MAX_VOXEL_OF_WALL = 0.5;
/** Cavities smaller than this (mm³) are left solid: too small to drain, and a speck of resin anyway. */
export const MIN_CAVITY = 1;
export const WALL_DEFAULT = 2, WALL_MIN = 0.8, WALL_MAX = 10;

export interface Hollowed {
  /** the cavity's surface, facing out of the cavity (into the walls), in the mesh's own frame */
  inner: MeshData;
  /** the cavity's volume, mm³, and how many separate cavities */
  volume: number;
  cavities: number;
  /** the voxel used, mm */
  voxel: number;
}
export type HollowResult = Hollowed | { why: string };

/** Squared distances to the nearest zero along one line (Felzenszwalb & Huttenlocher's lower envelope). */
function edt1(f: Float32Array, n: number, d: Float32Array, v: Int32Array, z: Float32Array) {
  let k = -1;
  for (let q = 0; q < n; q++) {
    if (f[q] === Infinity) continue; // never part of the envelope
    for (;;) {
      if (k < 0) { k = 0; v[0] = q; z[0] = -Infinity; z[1] = Infinity; break; }
      const p = v[k], s = (f[q] + q * q - (f[p] + p * p)) / (2 * q - 2 * p);
      if (s <= z[k]) { k--; continue; }
      k++; v[k] = q; z[k] = s; z[k + 1] = Infinity; break;
    }
  }
  if (k < 0) { d.fill(Infinity, 0, n); return; }
  k = 0;
  for (let q = 0; q < n; q++) {
    while (z[k + 1] < q) k++;
    const p = v[k];
    d[q] = (q - p) * (q - p) + f[p];
  }
}

/** In place: each cell's squared distance (in cells) to the nearest cell that was 0. Cells start 0 or Infinity. */
export function distance3(D: Float32Array, X: number, Y: number, Z: number) {
  const n = Math.max(X, Y, Z), f = new Float32Array(n), d = new Float32Array(n), v = new Int32Array(n), zz = new Float32Array(n + 1);
  const pass = (len: number, count: number, at: (line: number, i: number) => number) => {
    for (let line = 0; line < count; line++) {
      for (let i = 0; i < len; i++) f[i] = D[at(line, i)];
      edt1(f, len, d, v, zz);
      for (let i = 0; i < len; i++) D[at(line, i)] = d[i];
    }
  };
  pass(X, Y * Z, (l, i) => l * X + i);
  pass(Y, X * Z, (l, i) => (Math.floor(l / X) * Y + i) * X + (l % X));
  pass(Z, X * Y, (l, i) => i * X * Y + l);
}

/** Labels the 6-connected groups of set cells; returns their sizes (label = index + 1). */
function groups(mask: Uint8Array, X: number, Y: number, Z: number, label: Int32Array): number[] {
  const sizes: number[] = [], stack: number[] = [], XY = X * Y;
  for (let s = 0; s < mask.length; s++) {
    if (!mask[s] || label[s]) continue;
    const id = sizes.length + 1;
    let n = 0;
    label[s] = id; stack.push(s);
    while (stack.length) {
      const c = stack.pop()!;
      n++;
      const x = c % X, y = Math.floor(c / X) % Y, z = Math.floor(c / XY);
      const visit = (o: number) => { if (mask[o] && !label[o]) { label[o] = id; stack.push(o); } };
      if (x > 0) visit(c - 1); if (x < X - 1) visit(c + 1);
      if (y > 0) visit(c - X); if (y < Y - 1) visit(c + X);
      if (z > 0) visit(c - XY); if (z < Z - 1) visit(c + XY);
    }
    sizes.push(n);
  }
  return sizes;
}

/** The voxel size hollowing `mesh` would use for `wall` on at most `voxels` voxels, and the grid size. */
export function hollowVoxel(mesh: MeshData, wall: number, voxels = HOLLOW_VOXELS) {
  const P = mesh.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let a = 0; a < 3; a++) { const v = P[i + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
  const span = [0, 1, 2].map((a) => Math.max(0, hi[a] - lo[a]));
  let h = MIN_VOXEL;
  for (;;) {
    const cells = span.reduce((m, s) => m * (Math.ceil(s / h) + 4), 1);
    if (cells <= voxels) break;
    h *= 1.1;
  }
  return { h, lo, hi, ok: h <= wall * MAX_VOXEL_OF_WALL };
}

/** The cavity that leaves walls `wall` mm thick inside the closed mesh, found on at most `voxels` voxels. */
export function hollowMesh(mesh: MeshData, wall: number, voxels = HOLLOW_VOXELS): HollowResult {
  if (!mesh.positions.length) return { why: 'The part is empty.' };
  const { h, lo, hi, ok } = hollowVoxel(mesh, wall, voxels);
  if (!ok) return { why: `The part is too big for walls this thin: at least ${(h / MAX_VOXEL_OF_WALL).toFixed(1)} mm.` };
  const X = Math.ceil((hi[0] - lo[0]) / h) + 4, Y = Math.ceil((hi[1] - lo[1]) / h) + 4, Z = Math.ceil((hi[2] - lo[2]) / h) + 4;
  const g: Grid = { pitch: h, layerHeight: h, nx: X, ny: Y, nLayers: Z, origin: [lo[0] - 2 * h, lo[1] - 2 * h], z0: lo[2] - 2 * h };
  const t: Tris = { P: mesh.positions, I: mesh.indices }, zr = zRanges(t);
  // filled: distance still to find; empty: 0
  const D = new Float32Array(X * Y * Z);
  let filled = 0;
  for (let k = 0; k < Z; k++) {
    const R = sliceOne(t, zr, g, k), base = k * X * Y;
    for (let j = 0; j < Y; j++)
      for (let q = R.start[j]; q < R.start[j + 1]; q++) { D.fill(Infinity, base + j * X + R.x0[q], base + j * X + R.x1[q] + 1); filled += R.x1[q] - R.x0[q] + 1; }
  }
  if (!filled) return { why: 'The part is not a closed solid, so it has no inside to hollow.' };
  distance3(D, X, Y, Z);
  // the wall surface: a filled voxel's centre lies about half a voxel deeper than its distance to the empty one's centre
  const F = new Float32Array(D.length), mask = new Uint8Array(D.length);
  for (let i = 0; i < D.length; i++) { F[i] = Math.sqrt(D[i]) * h - 0.5 * h - wall; if (F[i] > 0) mask[i] = 1; }
  const label = new Int32Array(D.length), sizes = groups(mask, X, Y, Z, label), cell = h * h * h;
  let volume = 0, cavities = 0;
  const drop = sizes.map((n) => n * cell < MIN_CAVITY);
  for (let i = 0; i < mask.length; i++) {
    if (!mask[i]) continue;
    if (drop[label[i] - 1]) { mask[i] = 0; F[i] = -1e-3; } else volume += cell;
  }
  for (const d of drop) if (!d) cavities++;
  if (!cavities) return { why: `Nothing to hollow: the part is nowhere thicker than two walls of ${wall} mm.` };
  const inner = surfaceNets(mask, X, Y, Z, { o: [g.origin[0] - 0.5 * h, g.origin[1] - 0.5 * h, g.z0 - 0.5 * h], s: [h, h, h] }, F);
  snapToWall(inner.positions, mesh, wall, h);
  return { inner, volume, cavities, voxel: h };
}

/** Closest point to p on the triangle abc (Ericson, Real-Time Collision Detection 5.1.5), written into out. */
function closestOnTri(p: number[], P: Float32Array, a: number, b: number, c: number, out: number[]) {
  const abx = P[b] - P[a], aby = P[b + 1] - P[a + 1], abz = P[b + 2] - P[a + 2];
  const acx = P[c] - P[a], acy = P[c + 1] - P[a + 1], acz = P[c + 2] - P[a + 2];
  const apx = p[0] - P[a], apy = p[1] - P[a + 1], apz = p[2] - P[a + 2];
  const set = (x: number, y: number, z: number) => { out[0] = x; out[1] = y; out[2] = z; };
  const d1 = abx * apx + aby * apy + abz * apz, d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) return set(P[a], P[a + 1], P[a + 2]);
  const bpx = p[0] - P[b], bpy = p[1] - P[b + 1], bpz = p[2] - P[b + 2];
  const d3 = abx * bpx + aby * bpy + abz * bpz, d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) return set(P[b], P[b + 1], P[b + 2]);
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) { const v = d1 / (d1 - d3); return set(P[a] + v * abx, P[a + 1] + v * aby, P[a + 2] + v * abz); }
  const cpx = p[0] - P[c], cpy = p[1] - P[c + 1], cpz = p[2] - P[c + 2];
  const d5 = abx * cpx + aby * cpy + abz * cpz, d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) return set(P[c], P[c + 1], P[c + 2]);
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) { const w = d2 / (d2 - d6); return set(P[a] + w * acx, P[a + 1] + w * acy, P[a + 2] + w * acz); }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    return set(P[b] + w * (P[c] - P[b]), P[b + 1] + w * (P[c + 1] - P[b + 1]), P[b + 2] + w * (P[c + 2] - P[b + 2]));
  }
  const den = 1 / (va + vb + vc), v = vb * den, w = vc * den;
  set(P[a] + abx * v + acx * w, P[a + 1] + aby * v + acy * w, P[a + 2] + abz * v + acz * w);
}

/**
 * Moves each point (the cavity's surface, about `wall` inside the mesh, to within a voxel h) to exactly `wall` from
 * the mesh's nearest triangle, along the line to that nearest point. Triangles are found through a grid of cells
 * as big as the farthest a point can be from its nearest triangle, so the 27 cells round a point hold it.
 */
export function snapToWall(V: Float32Array, mesh: MeshData, wall: number, h: number) {
  const P = mesh.positions, I = mesh.indices, cell = wall + 2 * h;
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < P.length; i += 3) for (let a = 0; a < 3; a++) { lo[a] = Math.min(lo[a], P[i + a]); hi[a] = Math.max(hi[a], P[i + a]); }
  const n = [0, 1, 2].map((a) => Math.max(1, Math.ceil((hi[a] - lo[a]) / cell) + 1));
  const ci = (v: number, a: number) => Math.min(n[a] - 1, Math.max(0, Math.floor((v - lo[a]) / cell)));
  // triangles of each cell their box touches: counted, then filled in
  const count = new Int32Array(n[0] * n[1] * n[2] + 1);
  const boxOf = (t: number, f: (c: number) => void) => {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2], q0 = [0, 0, 0], q1 = [0, 0, 0];
    for (let k = 0; k < 3; k++) { q0[k] = ci(Math.min(P[a + k], P[b + k], P[c + k]), k); q1[k] = ci(Math.max(P[a + k], P[b + k], P[c + k]), k); }
    for (let z = q0[2]; z <= q1[2]; z++) for (let y = q0[1]; y <= q1[1]; y++) for (let x = q0[0]; x <= q1[0]; x++) f((z * n[1] + y) * n[0] + x);
  };
  for (let t = 0; t < I.length; t += 3) boxOf(t, (c) => count[c + 1]++);
  for (let c = 0; c < n[0] * n[1] * n[2]; c++) count[c + 1] += count[c];
  const list = new Int32Array(count[n[0] * n[1] * n[2]]), fill = count.slice();
  for (let t = 0; t < I.length; t += 3) boxOf(t, (c) => { list[fill[c]++] = t; });
  const p = [0, 0, 0], q = [0, 0, 0], best = [0, 0, 0];
  // a point near an edge or corner of the cavity is short of more than one face: a few rounds, each to the nearest
  for (let i = 0; i < V.length; i += 3) for (let round = 0; round < 4; round++) {
    p[0] = V[i]; p[1] = V[i + 1]; p[2] = V[i + 2];
    const cx = ci(p[0], 0), cy = ci(p[1], 1), cz = ci(p[2], 2);
    let bd = Infinity;
    for (let z = Math.max(0, cz - 1); z <= Math.min(n[2] - 1, cz + 1); z++)
      for (let y = Math.max(0, cy - 1); y <= Math.min(n[1] - 1, cy + 1); y++)
        for (let x = Math.max(0, cx - 1); x <= Math.min(n[0] - 1, cx + 1); x++) {
          const c = (z * n[1] + y) * n[0] + x;
          for (let o = count[c]; o < count[c + 1]; o++) {
            const t = list[o];
            closestOnTri(p, P, 3 * I[t], 3 * I[t + 1], 3 * I[t + 2], q);
            const d = (q[0] - p[0]) ** 2 + (q[1] - p[1]) ** 2 + (q[2] - p[2]) ** 2;
            if (d < bd) { bd = d; best[0] = q[0]; best[1] = q[1]; best[2] = q[2]; }
          }
        }
    const d = Math.sqrt(bd);
    // only a small correction: a point far off (in a sharp inside corner of the cavity) stays where the voxels put it
    if (!(d > 1e-6) || Math.abs(d - wall) > 1.5 * h || Math.abs(d - wall) < 1e-4) break;
    const s = wall / d;
    V[i] = best[0] + (p[0] - best[0]) * s; V[i + 1] = best[1] + (p[1] - best[1]) * s; V[i + 2] = best[2] + (p[2] - best[2]) * s;
  }
}

/** The mesh with the cavity's surface added facing inward: what the checks slice (the cavity comes out empty). */
export function withCavity(mesh: MeshData, inner: MeshData): MeshData {
  const n = mesh.positions.length / 3, positions = new Float32Array(mesh.positions.length + inner.positions.length);
  positions.set(mesh.positions);
  positions.set(inner.positions, mesh.positions.length);
  const I = mesh.indices, J = inner.indices, indices = new Uint32Array(I.length + J.length);
  indices.set(I);
  for (let i = 0; i < J.length; i += 3) { indices[I.length + i] = J[i] + n; indices[I.length + i + 1] = J[i + 2] + n; indices[I.length + i + 2] = J[i + 1] + n; }
  return { positions, indices };
}
