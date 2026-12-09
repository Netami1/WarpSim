import type { MeshData, SimResult } from '../sim/types';

/**
 * The part's own mesh, ready to carry the simulated displacement field: triangles split until no
 * edge is longer than about half a voxel (so the field's variation shows even on a box made of a
 * few big triangles), with normals smoothed across edges flatter than 30° and split at sharper ones,
 * and for each vertex the FE nodes and weights to interpolate its displacement from.
 */
export interface WarpMesh {
  /** undeformed positions, xyz per vertex */
  pos: Float32Array;
  /** outward normal of the original surface at each vertex (split at creases) */
  nrm: Float32Array;
  index: Uint32Array;
  /** 8 FE node indices (-1 = none) and trilinear weights per vertex */
  nodes: Int32Array;
  weights: Float32Array;
  /** active voxel under each triangle's centre, for the hover read-out (-1 = none) */
  triVoxel: Int32Array;
}

const CREASE = Math.cos((30 * Math.PI) / 180);
const MAX_TRIS = 400_000;

export function buildWarpMesh(mesh: MeshData, r: SimResult, nodeMap: Int32Array, voxMap: Int32Array): WarpMesh {
  const P = mesh.positions, I = mesh.indices;
  const nf = I.length / 3, nvIn = P.length / 3;
  const { dx, dz } = r.grid;

  // --- face normals (area-weighted) and vertex -> faces
  const fn = new Float64Array(3 * nf), fArea = new Float64Array(nf), fMaxEdge = new Float64Array(nf);
  const count = new Int32Array(nvIn + 1);
  for (let f = 0; f < nf; f++) {
    const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    fArea[f] = l / 2;
    if (l > 0) { fn[3 * f] = nx / l; fn[3 * f + 1] = ny / l; fn[3 * f + 2] = nz / l; }
    const wx = P[3 * c] - P[3 * b], wy = P[3 * c + 1] - P[3 * b + 1], wz = P[3 * c + 2] - P[3 * b + 2];
    fMaxEdge[f] = Math.max(Math.hypot(ux, uy, uz), Math.hypot(vx, vy, vz), Math.hypot(wx, wy, wz));
    count[a + 1]++; count[b + 1]++; count[c + 1]++;
  }
  for (let v = 0; v < nvIn; v++) count[v + 1] += count[v];
  const vf = new Int32Array(count[nvIn]), fill = count.slice(0, nvIn);
  for (let f = 0; f < nf; f++) for (let q = 0; q < 3; q++) vf[fill[I[3 * f + q]]++] = f;

  // normal of face f at its corner vertex v: neighbours within the crease angle, area-weighted
  const cornerNormal = (f: number, v: number, out: number[]) => {
    let x = 0, y = 0, z = 0;
    for (let s = count[v]; s < count[v + 1]; s++) {
      const g = vf[s];
      if (fn[3 * f] * fn[3 * g] + fn[3 * f + 1] * fn[3 * g + 1] + fn[3 * f + 2] * fn[3 * g + 2] < CREASE) continue;
      x += fArea[g] * fn[3 * g]; y += fArea[g] * fn[3 * g + 1]; z += fArea[g] * fn[3 * g + 2];
    }
    const l = Math.hypot(x, y, z) || 1;
    out[0] = x / l; out[1] = y / l; out[2] = z / l;
  };

  // --- how finely to split: half a voxel, coarser if that would make too many triangles
  let L = 0.5 * Math.min(dx, Math.max(dz, 0.5 * dx));
  const est = (len: number) => { let s = 0; for (let f = 0; f < nf; f++) { const n = Math.ceil(fMaxEdge[f] / len); s += n * n; } return s; };
  const e0 = est(L);
  if (e0 > MAX_TRIS) L *= Math.sqrt(e0 / MAX_TRIS) * 1.05;

  // --- split, welding equal points with equal normals (so creases stay sharp)
  const pos: number[] = [], nrm: number[] = [], idx: number[] = [];
  const weld = new Map<string, number>();
  const q = (x: number) => Math.round(x * 1e4);
  const na = [0, 0, 0], nb = [0, 0, 0], nc = [0, 0, 0];
  const vertex = (px: number, py: number, pz: number, mx: number, my: number, mz: number) => {
    const l = Math.hypot(mx, my, mz) || 1;
    mx /= l; my /= l; mz /= l;
    const key = `${q(px)},${q(py)},${q(pz)},${Math.round(mx * 100)},${Math.round(my * 100)},${Math.round(mz * 100)}`;
    let id = weld.get(key);
    if (id === undefined) {
      id = pos.length / 3;
      weld.set(key, id);
      pos.push(px, py, pz); nrm.push(mx, my, mz);
    }
    return id;
  };
  for (let f = 0; f < nf; f++) {
    if (fArea[f] === 0) continue;
    const a = I[3 * f], b = I[3 * f + 1], c = I[3 * f + 2];
    cornerNormal(f, a, na); cornerNormal(f, b, nb); cornerNormal(f, c, nc);
    const n = Math.max(1, Math.min(128, Math.ceil(fMaxEdge[f] / L)));
    // grid point (s, t): A + s/n (B - A) + t/n (C - A), s + t <= n
    const ids = new Int32Array(((n + 1) * (n + 2)) / 2);
    const at = (s: number, t: number) => (t * (2 * n + 3 - t)) / 2 + s;
    for (let t = 0; t <= n; t++) for (let s = 0; s + t <= n; s++) {
      const wb = s / n, wc = t / n, wa = 1 - wb - wc;
      ids[at(s, t)] = vertex(
        wa * P[3 * a] + wb * P[3 * b] + wc * P[3 * c],
        wa * P[3 * a + 1] + wb * P[3 * b + 1] + wc * P[3 * c + 1],
        wa * P[3 * a + 2] + wb * P[3 * b + 2] + wc * P[3 * c + 2],
        wa * na[0] + wb * nb[0] + wc * nc[0],
        wa * na[1] + wb * nb[1] + wc * nc[1],
        wa * na[2] + wb * nb[2] + wc * nc[2],
      );
    }
    for (let t = 0; t < n; t++) for (let s = 0; s + t < n; s++) {
      idx.push(ids[at(s, t)], ids[at(s + 1, t)], ids[at(s, t + 1)]);
      if (s + t + 1 < n) idx.push(ids[at(s + 1, t)], ids[at(s + 1, t + 1)], ids[at(s, t + 1)]);
    }
  }

  const out: WarpMesh = {
    pos: Float32Array.from(pos), nrm: Float32Array.from(nrm), index: Uint32Array.from(idx),
    nodes: new Int32Array(8 * (pos.length / 3)), weights: new Float32Array(8 * (pos.length / 3)),
    triVoxel: new Int32Array(idx.length / 3),
  };
  for (let v = 0; v < pos.length / 3; v++) interpWeights(r, nodeMap, pos[3 * v], pos[3 * v + 1], pos[3 * v + 2], out.nodes, out.weights, 8 * v);
  followNearestNode(r, pos, out);
  for (let t = 0; t < idx.length / 3; t++) {
    let x = 0, y = 0, z = 0;
    for (let k = 0; k < 3; k++) { const v = idx[3 * t + k]; x += pos[3 * v] / 3; y += pos[3 * v + 1] / 3; z += pos[3 * v + 2] / 3; }
    out.triVoxel[t] = nearestVoxel(r, voxMap, x, y, z);
  }
  return out;
}

/**
 * Trilinear weights of the 8 nodes of the grid cell holding point p. The surface can pass through
 * cells that were not voxelised (a voxel is in when its centre is inside), so missing nodes drop out
 * and the rest are renormalised; with none at all, the nearest cell that has nodes is used instead.
 */
function interpWeights(r: SimResult, nodeMap: Int32Array, x: number, y: number, z: number, nodes: Int32Array, w: Float32Array, o: number) {
  const { nx, ny, nz, dx, dz, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const gx = (x - origin[0]) / dx, gy = (y - origin[1]) / dx, gz = (z - origin[2]) / dz;
  const ci = Math.min(nx - 1, Math.max(0, Math.floor(gx))), cj = Math.min(ny - 1, Math.max(0, Math.floor(gy))), ck = Math.min(nz - 1, Math.max(0, Math.floor(gz)));
  let best = -1, bestD = Infinity;
  for (let rad = 0; rad <= 3 && best < 0; rad++) {
    for (let k = ck - rad; k <= ck + rad; k++) for (let j = cj - rad; j <= cj + rad; j++) for (let i = ci - rad; i <= ci + rad; i++) {
      if (Math.max(Math.abs(i - ci), Math.abs(j - cj), Math.abs(k - ck)) !== rad) continue;
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
      const fx = Math.min(1, Math.max(0, gx - i)), fy = Math.min(1, Math.max(0, gy - j)), fz = Math.min(1, Math.max(0, gz - k));
      let sum = 0;
      for (let c = 0; c < 8; c++) {
        const a = c & 1, b = (c >> 1) & 1, e = c >> 2;
        const node = nodeMap[i + a + NX * (j + b + NY * (k + e))];
        if (node >= 0) sum += (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (e ? fz : 1 - fz) + 1e-6;
      }
      if (sum <= 0) continue;
      // prefer the cell the point is in, then the closest one by centre distance
      const d = (i + 0.5 - gx) ** 2 + (j + 0.5 - gy) ** 2 + ((k + 0.5 - gz) * dz / dx) ** 2;
      if (d < bestD) { bestD = d; best = i + nx * (j + ny * k); }
    }
  }
  if (best < 0) { for (let c = 0; c < 8; c++) { nodes[o + c] = -1; w[o + c] = 0; } return; }
  const i = best % nx, j = Math.floor(best / nx) % ny, k = Math.floor(best / (nx * ny));
  const fx = Math.min(1, Math.max(0, gx - i)), fy = Math.min(1, Math.max(0, gy - j)), fz = Math.min(1, Math.max(0, gz - k));
  let sum = 0;
  for (let c = 0; c < 8; c++) {
    const a = c & 1, b = (c >> 1) & 1, e = c >> 2;
    const node = nodeMap[i + a + NX * (j + b + NY * (k + e))];
    const wt = node >= 0 ? (a ? fx : 1 - fx) * (b ? fy : 1 - fy) * (e ? fz : 1 - fz) + 1e-6 : 0;
    nodes[o + c] = node; w[o + c] = wt; sum += wt;
  }
  for (let c = 0; c < 8; c++) w[o + c] /= sum;
}

/**
 * Vertices with no simulated node near them (bits of the part that were not simulated, such as a
 * thin edge that voxelised into pieces cut off from the rest) move with the nearest node, so they
 * stay with the part instead of being left where they were printed.
 */
function followNearestNode(r: SimResult, pos: number[], out: WarpMesh) {
  const { nx, ny, dx, dz, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const nn = r.nodes.length;
  const np = new Float64Array(3 * nn);
  for (let i = 0; i < nn; i++) {
    const g = r.nodes[i];
    np[3 * i] = origin[0] + (g % NX) * dx;
    np[3 * i + 1] = origin[1] + (Math.floor(g / NX) % NY) * dx;
    np[3 * i + 2] = origin[2] + Math.floor(g / (NX * NY)) * dz;
  }
  // vertices this far out are few and cluster, so the answer is kept per grid cell
  const byCell = new Map<string, number>();
  for (let v = 0; v < pos.length / 3; v++) {
    const o = 8 * v;
    let any = false;
    for (let c = 0; c < 8; c++) if (out.nodes[o + c] >= 0) { any = true; break; }
    if (any || !nn) continue;
    const x = pos[3 * v], y = pos[3 * v + 1], z = pos[3 * v + 2];
    const key = `${Math.floor((x - origin[0]) / dx)},${Math.floor((y - origin[1]) / dx)},${Math.floor((z - origin[2]) / dz)}`;
    let best = byCell.get(key);
    if (best === undefined) {
      let bestD = Infinity;
      for (let i = 0; i < nn; i++) {
        const d = (np[3 * i] - x) ** 2 + (np[3 * i + 1] - y) ** 2 + (np[3 * i + 2] - z) ** 2;
        if (d < bestD) { bestD = d; best = i; }
      }
      byCell.set(key, best!);
    }
    out.nodes[o] = best!; out.weights[o] = 1;
    for (let c = 1; c < 8; c++) { out.nodes[o + c] = -1; out.weights[o + c] = 0; }
  }
}

function nearestVoxel(r: SimResult, voxMap: Int32Array, x: number, y: number, z: number) {
  const { nx, ny, nz, dx, dz, origin } = r.grid;
  const ci = Math.floor((x - origin[0]) / dx), cj = Math.floor((y - origin[1]) / dx), ck = Math.floor((z - origin[2]) / dz);
  for (let rad = 0; rad <= 2; rad++) {
    for (let k = ck - rad; k <= ck + rad; k++) for (let j = cj - rad; j <= cj + rad; j++) for (let i = ci - rad; i <= ci + rad; i++) {
      if (i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz) continue;
      const v = voxMap[i + nx * (j + ny * k)];
      if (v >= 0) return v;
    }
  }
  return -1;
}

/**
 * A per-voxel field carried to the FE nodes: each node takes the mean of the voxels around it that
 * have a value (NaN voxels, such as ones not printed yet, are left out; a node with none is NaN).
 */
export function nodalFromVoxels(r: SimResult, nodeMap: Int32Array, vox: ArrayLike<number>): Float32Array {
  const { nx, ny } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const n = r.nodes.length;
  const sum = new Float64Array(n), cnt = new Uint8Array(n);
  for (let v = 0; v < r.voxels.length; v++) {
    const t = vox[v];
    if (Number.isNaN(t)) continue;
    const g = r.voxels[v];
    const i = g % nx, j = Math.floor(g / nx) % ny, k = Math.floor(g / (nx * ny));
    for (let c = 0; c < 8; c++) {
      const node = nodeMap[i + (c & 1) + NX * (j + ((c >> 1) & 1) + NY * (k + (c >> 2)))];
      if (node >= 0) { sum[node] += t; cnt[node]++; }
    }
  }
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) out[i] = cnt[i] ? sum[i] / cnt[i] : NaN;
  return out;
}

/**
 * A nodal field spread over the whole node grid ((nx+1)·(ny+1)·(nz+1), x fastest). Each node layer
 * is filled outward from the nodes that have a value, over up to `reach` cells, from the nearest
 * nodes of the same layer, which were printed at the same time. A thin or sloping wall that
 * voxelised into scattered pieces then still reads its own layer's value, not a layer above or below.
 */
export function denseNodalField(r: SimResult, nodeMap: Int32Array, nodeVal: ArrayLike<number>, reach = 8): Float32Array {
  const { nx, ny, nz } = r.grid;
  const NX = nx + 1, NY = ny + 1, L = NX * NY, N = L * (nz + 1);
  const out = new Float32Array(N).fill(NaN);
  const dist = new Uint8Array(N).fill(255);
  let front: number[] = [];
  for (let g = 0; g < N; g++) {
    const n = nodeMap[g];
    if (n < 0) continue;
    const x = nodeVal[n];
    if (Number.isNaN(x)) continue;
    out[g] = x; dist[g] = 0; front.push(g);
  }
  for (let d = 1; d <= reach && front.length; d++) {
    const next: number[] = [];
    for (const g of front) {
      const i = g % NX, j = Math.floor(g / NX) % NY;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= NX || b >= NY) continue;
        const q = g + di + NX * dj;
        if (dist[q] === 255) { dist[q] = d; next.push(q); }
      }
    }
    for (const q of next) {
      const i = q % NX, j = Math.floor(q / NX) % NY;
      let s = 0, n = 0;
      for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
        const a = i + di, b = j + dj;
        if (a < 0 || b < 0 || a >= NX || b >= NY) continue;
        const p = q + di + NX * dj;
        if (dist[p] < d) { s += out[p]; n++; }
      }
      out[q] = s / n;
    }
    front = next;
  }
  return out;
}

/** Where each vertex lies in the node grid: the lower corner node of its cell and its place in that cell (0…1 per axis). */
export interface GridPlace { base: Int32Array; frac: Float32Array }
export function gridPlaces(m: WarpMesh, r: SimResult): GridPlace {
  const { nx, ny, nz, dx, dz, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const nv = m.pos.length / 3;
  const base = new Int32Array(nv), frac = new Float32Array(3 * nv);
  for (let v = 0; v < nv; v++) {
    const gx = (m.pos[3 * v] - origin[0]) / dx, gy = (m.pos[3 * v + 1] - origin[1]) / dx, gz = (m.pos[3 * v + 2] - origin[2]) / dz;
    const i = Math.min(nx - 1, Math.max(0, Math.floor(gx))), j = Math.min(ny - 1, Math.max(0, Math.floor(gy))), k = Math.min(nz - 1, Math.max(0, Math.floor(gz)));
    base[v] = i + NX * (j + NY * k);
    frac[3 * v] = Math.min(1, Math.max(0, gx - i)); frac[3 * v + 1] = Math.min(1, Math.max(0, gy - j)); frac[3 * v + 2] = Math.min(1, Math.max(0, gz - k));
  }
  return { base, frac };
}
/** A dense node-grid field (denseNodalField) at vertex v: trilinear over the corners that have a value, NaN if none. */
export function sampleDense(p: GridPlace, dense: Float32Array, NX: number, NY: number, v: number) {
  const b = p.base[v], fx = p.frac[3 * v], fy = p.frac[3 * v + 1], fz = p.frac[3 * v + 2], L = NX * NY;
  let s = 0, w = 0;
  for (let c = 0; c < 8; c++) {
    const a = c & 1, e = (c >> 1) & 1, f = c >> 2;
    const x = dense[b + a + NX * e + L * f];
    if (Number.isNaN(x)) continue;
    const wt = (a ? fx : 1 - fx) * (e ? fy : 1 - fy) * (f ? fz : 1 - fz) + 1e-6;
    s += wt * x; w += wt;
  }
  return w > 0 ? s / w : NaN;
}

/** A nodal scalar field at vertex v, interpolated from the nodes that have a value (NaN if none do). */
export function fieldAt(m: WarpMesh, nodeVal: ArrayLike<number>, v: number) {
  let s = 0, w = 0;
  for (let c = 0; c < 8; c++) {
    const node = m.nodes[8 * v + c];
    if (node < 0) continue;
    const x = nodeVal[node];
    if (Number.isNaN(x)) continue;
    const wt = m.weights[8 * v + c];
    s += wt * x; w += wt;
  }
  return w > 0 ? s / w : NaN;
}

/** Displacement of vertex v from a nodal field (xyz per node), written to out[0..2]. */
export function warpAt(m: WarpMesh, disp: ArrayLike<number>, v: number, out: number[]) {
  out[0] = out[1] = out[2] = 0;
  for (let c = 0; c < 8; c++) {
    const node = m.nodes[8 * v + c];
    if (node < 0) continue;
    const w = m.weights[8 * v + c];
    out[0] += w * disp[3 * node]; out[1] += w * disp[3 * node + 1]; out[2] += w * disp[3 * node + 2];
  }
}
