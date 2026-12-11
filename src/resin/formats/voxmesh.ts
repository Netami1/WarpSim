// A surface over a filled voxel volume, for showing a sliced file in 3D (and for curl, which takes a mesh).
// Surface nets: one vertex in every cube of eight neighbouring cell centres that has both filled and empty
// corners, at the mean of the crossings on its edges; one quad across every pair of neighbouring cells that
// differ. Closed and consistently wound, a little rounder than the staircase of the voxels themselves.
import type { MeshData } from '../../sim/types';

/** mm = o + s × (padded cell coordinate), per axis; a cell's centre is at its padded index + 0.5 − 0.5 = index. */
export interface AxisMap { o: [number, number, number]; s: [number, number, number] }

class Grow<T extends Float32Array | Uint32Array> {
  n = 0;
  constructor(public a: T, private make: (n: number) => T) {}
  push(x: number) {
    if (this.n === this.a.length) { const b = this.make(this.a.length * 2); b.set(this.a); this.a = b; }
    this.a[this.n++] = x;
  }
  done() { return this.a.slice(0, this.n) as T; }
}

/**
 * The surface of the filled cells of `vol` (X fastest, then Y, then Z; 1 = filled), mapped to mm by `map`. With
 * `field` (same layout, positive where filled, negative where not) each edge crossing sits where the field, taken
 * as linear between the two cell centres, is zero, rather than halfway.
 */
export function surfaceNets(vol: Uint8Array, X: number, Y: number, Z: number, map: AxisMap, field?: Float32Array): MeshData {
  const PX = X + 2, PY = Y + 2, PZ = Z + 2, CX = PX - 1, CY = PY - 1;
  const at = (x: number, y: number, z: number) => (x < 1 || y < 1 || z < 1 || x > X || y > Y || z > Z ? 0 : vol[((z - 1) * Y + (y - 1)) * X + (x - 1)]);
  const fAt = (x: number, y: number, z: number) => (x < 1 || y < 1 || z < 1 || x > X || y > Y || z > Z ? -1 : field![((z - 1) * Y + (y - 1)) * X + (x - 1)]);
  // where along an edge from corner value a to b the crossing lies (0 … 1)
  const cross = (x0: number, y0: number, z0: number, x1: number, y1: number, z1: number) => {
    if (!field) return 0.5;
    const a = fAt(x0, y0, z0), b = fAt(x1, y1, z1);
    return a === b ? 0.5 : Math.min(1, Math.max(0, a / (a - b)));
  };
  const pos = new Grow(new Float32Array(1 << 16), (n) => new Float32Array(n));
  const idx = new Grow(new Uint32Array(1 << 16), (n) => new Uint32Array(n));
  let prev = new Int32Array(CX * CY).fill(-1), cur = new Int32Array(CX * CY).fill(-1);
  let nv = 0;
  const flip = (map.s[0] < 0 ? 1 : 0) ^ (map.s[1] < 0 ? 1 : 0) ^ (map.s[2] < 0 ? 1 : 0);
  const quad = (a: number, b: number, c: number, d: number, out: boolean) => {
    if (a < 0 || b < 0 || c < 0 || d < 0) return;
    if (out !== !!flip) { idx.push(a); idx.push(b); idx.push(c); idx.push(a); idx.push(c); idx.push(d); }
    else { idx.push(a); idx.push(c); idx.push(b); idx.push(a); idx.push(d); idx.push(c); }
  };
  const c = new Uint8Array(8);
  for (let z = 0; z < PZ - 1; z++) {
    // the vertices of cube layer z (cell centres z … z+1)
    cur.fill(-1);
    for (let y = 0; y < CY; y++)
      for (let x = 0; x < CX; x++) {
        let mask = 0;
        for (let k = 0; k < 8; k++) { c[k] = at(x + (k & 1), y + ((k >> 1) & 1), z + (k >> 2)); mask |= c[k] << k; }
        if (mask === 0 || mask === 255) continue;
        let sx = 0, sy = 0, sz = 0, n = 0;
        // the 12 edges: along x (corners k, k+1), y (k, k+2), z (k, k+4)
        for (let k = 0; k < 8; k++) {
          const kx = k & 1, ky = (k >> 1) & 1, kz = k >> 2;
          if (!kx && c[k] !== c[k + 1]) { sx += x + cross(x, y + ky, z + kz, x + 1, y + ky, z + kz); sy += y + ky; sz += z + kz; n++; }
          if (!ky && c[k] !== c[k + 2]) { sx += x + kx; sy += y + cross(x + kx, y, z + kz, x + kx, y + 1, z + kz); sz += z + kz; n++; }
          if (!kz && c[k] !== c[k + 4]) { sx += x + kx; sy += y + ky; sz += z + cross(x + kx, y + ky, z, x + kx, y + ky, z + 1); n++; }
        }
        pos.push(map.o[0] + map.s[0] * (sx / n)); pos.push(map.o[1] + map.s[1] * (sy / n)); pos.push(map.o[2] + map.s[2] * (sz / n));
        cur[y * CX + x] = nv++;
      }
    // quads across x and y neighbours in cell layer z (cube layers z−1 and z), and z neighbours z / z+1 (cube layer z)
    if (z >= 1)
      for (let y = 0; y < PY - 1; y++)
        for (let x = 0; x < PX - 1; x++) {
          const a = at(x, y, z);
          if (y >= 1 && a !== at(x + 1, y, z)) quad(prev[(y - 1) * CX + x], prev[y * CX + x], cur[y * CX + x], cur[(y - 1) * CX + x], a === 1);
          if (x >= 1 && a !== at(x, y + 1, z)) quad(prev[y * CX + x - 1], cur[y * CX + x - 1], cur[y * CX + x], prev[y * CX + x], a === 1);
        }
    for (let y = 1; y < PY - 1; y++)
      for (let x = 1; x < PX - 1; x++) {
        const a = at(x, y, z);
        if (a !== at(x, y, z + 1)) quad(cur[(y - 1) * CX + x - 1], cur[(y - 1) * CX + x], cur[y * CX + x], cur[y * CX + x - 1], a === 1);
      }
    const t = prev; prev = cur; cur = t;
  }
  return { positions: pos.done(), indices: idx.done() };
}

/** Halves (thirds, …) a volume: a coarse cell is filled when at least half its fine cells are. */
export function downsample(vol: Uint8Array, X: number, Y: number, Z: number, f: number) {
  const x2 = Math.ceil(X / f), y2 = Math.ceil(Y / f), z2 = Math.ceil(Z / f);
  const count = new Uint16Array(x2 * y2 * z2), out = new Uint8Array(x2 * y2 * z2);
  for (let z = 0; z < Z; z++)
    for (let y = 0; y < Y; y++) {
      const row = (z * Y + y) * X, o = (Math.floor(z / f) * y2 + Math.floor(y / f)) * x2;
      for (let x = 0; x < X; x++) if (vol[row + x]) count[o + Math.floor(x / f)]++;
    }
  const half = (f * f * f) / 2;
  for (let i = 0; i < out.length; i++) out[i] = count[i] >= half ? 1 : 0;
  return { vol: out, X: x2, Y: y2, Z: z2 };
}
