import { PEEL_LENGTH } from './mechanics';
import type { GridInfo, MeshData, ProcessSettings, Resolution } from './types';

export interface VoxelModel {
  grid: GridInfo;
  /** active voxel -> grid index */
  voxels: Int32Array;
  /** grid index -> active voxel or -1 */
  map: Int32Array;
  vi: Int32Array; vj: Int32Array; vk: Int32Array;
  /** 6 face neighbours per voxel (-x,+x,-y,+y,-z,+z), -1 = none */
  nbr: Int32Array;
  /** connected component id per voxel */
  comp: Int32Array;
  nComp: number;
  /** voxel ids per slab (k) */
  slabs: Int32Array[];
  warnings: string[];
}

const TARGET: Record<Resolution, number> = { fast: 4000, normal: 12000, fine: 32000 };

export function meshBounds(m: MeshData) {
  const p = m.positions;
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) {
    for (let c = 0; c < 3; c++) {
      const v = p[i + c];
      if (v < min[c]) min[c] = v;
      if (v > max[c]) max[c] = v;
    }
  }
  return { min, max };
}

export function meshVolume(m: MeshData): number {
  const p = m.positions, idx = m.indices;
  let v = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const a = idx[t] * 3, b = idx[t + 1] * 3, c = idx[t + 2] * 3;
    v += p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1])
      - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c])
      + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c]);
  }
  return Math.abs(v / 6);
}

/**
 * The widest a voxel may be (mm). The peel check averages the bed's pull over PEEL_LENGTH, and a voxel
 * wider than that smears an edge's pull over the whole voxel: on goose plate 2 (a 260 × 226 mm PETG
 * footprint) 17.5 mm voxels put the peel risk at 70%, against 116-135% for any width from 10 mm down to
 * 6 mm. So a large part gets more voxels than its resolution's budget, as many as keep them this narrow.
 */
export const MAX_DX = PEEL_LENGTH / 1.01;

/** Pick voxel size: dz a multiple of the layer height, dx ≈ aspect·dz, aiming at the element budget (but no wider than MAX_DX). */
export function chooseResolution(m: MeshData, layerHeight: number, res: Resolution) {
  const { min, max } = meshBounds(m);
  const H = max[2] - min[2];
  const bboxVol = (max[0] - min[0]) * (max[1] - min[1]) * H;
  let V = meshVolume(m);
  if (!(V > 0.02 * bboxVol)) V = 0.5 * bboxVol;
  const N = TARGET[res];
  const aspect = 4;
  let dz = Math.cbrt(V / (aspect * aspect * N));
  dz = Math.min(dz, H / 3);
  dz = Math.max(layerHeight, Math.round(dz / layerHeight) * layerHeight);
  let dx = Math.sqrt(V / (N * dz));
  dx = Math.max(dx, dz, 0.4);
  // keep the element aspect ratio sane for the bending response
  if (dx / dz > 8) {
    dz = Math.max(layerHeight, Math.round(dx / 8 / layerHeight) * layerHeight);
    dx = Math.max(Math.sqrt(V / (N * dz)), dz);
  }
  if (dx > MAX_DX) {
    dx = MAX_DX;
    dz = Math.min(dz, Math.max(layerHeight, Math.round(dx / aspect / layerHeight) * layerHeight));
  }
  return { dx, dz };
}

export function voxelize(m: MeshData, dx: number, dz: number): VoxelModel {
  const warnings: string[] = [];
  const { min, max } = meshBounds(m);
  const nx = Math.max(1, Math.ceil((max[0] - min[0]) / dx - 1e-6));
  const ny = Math.max(1, Math.ceil((max[1] - min[1]) / dx - 1e-6));
  const nz = Math.max(1, Math.round((max[2] - min[2]) / dz));
  // centre the grid on the part in xy; z starts at the bed
  const ox = (min[0] + max[0]) / 2 - (nx * dx) / 2;
  const oy = (min[1] + max[1]) / 2 - (ny * dx) / 2;
  const oz = min[2];
  const grid: GridInfo = { nx, ny, nz, dx, dz, origin: [ox, oy, oz] };

  const p = m.positions, idx = m.indices;
  const nT = idx.length / 3;
  // bin triangles by xy footprint
  const bins: number[][] = Array.from({ length: nx * ny }, () => []);
  for (let t = 0; t < nT; t++) {
    const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
    const x0 = Math.min(p[a], p[b], p[c]), x1 = Math.max(p[a], p[b], p[c]);
    const y0 = Math.min(p[a + 1], p[b + 1], p[c + 1]), y1 = Math.max(p[a + 1], p[b + 1], p[c + 1]);
    const i0 = Math.max(0, Math.floor((x0 - ox) / dx - 0.5)), i1 = Math.min(nx - 1, Math.ceil((x1 - ox) / dx - 0.5));
    const j0 = Math.max(0, Math.floor((y0 - oy) / dx - 0.5)), j1 = Math.min(ny - 1, Math.ceil((y1 - oy) / dx - 0.5));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) bins[i + nx * j].push(t);
  }

  const solid = new Uint8Array(nx * ny * nz);
  const hits: number[] = [];
  // tiny irrational offsets so rays avoid passing exactly through shared edges/vertices
  const ex = dx * 1.37e-4, ey = dx * 0.91e-4;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const tris = bins[i + nx * j];
      if (!tris.length) continue;
      const px = ox + (i + 0.5) * dx + ex, py = oy + (j + 0.5) * dx + ey;
      hits.length = 0;
      for (const t of tris) {
        const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
        const ax = p[a], ay = p[a + 1], bx = p[b], by = p[b + 1], cx = p[c], cy = p[c + 1];
        const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
        if (Math.abs(d) < 1e-14) continue;
        const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
        const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
        const l3 = 1 - l1 - l2;
        if (l1 < 0 || l2 < 0 || l3 < 0) continue;
        hits.push(l1 * p[a + 2] + l2 * p[b + 2] + l3 * p[c + 2]);
      }
      if (hits.length < 2) continue;
      hits.sort((u, v) => u - v);
      // parity fill between pairs
      for (let h = 0; h + 1 < hits.length; h += 2) {
        const z0 = hits[h], z1 = hits[h + 1];
        const k0 = Math.max(0, Math.ceil((z0 - oz) / dz - 0.5));
        const k1 = Math.min(nz - 1, Math.floor((z1 - oz) / dz - 0.5));
        for (let k = k0; k <= k1; k++) solid[i + nx * (j + ny * k)] = 1;
      }
      if (hits.length % 2 === 1 && warnings.length < 1) warnings.push('Mesh does not look watertight; voxel fill may have gaps.');
    }
  }

  // keep only voxels face-connected to something touching the bed (floating islands would print on supports)
  return voxelModel(solid, grid, warnings, true);
}

/**
 * The voxel model of a filled grid (`solid`, indexed i + nx·(j + ny·k)). With `bedOnly`, voxels not
 * face-connected to the bottom slab are dropped with a warning.
 */
export function voxelModel(solid: Uint8Array, grid: GridInfo, warnings: string[], bedOnly: boolean): VoxelModel {
  const { nx, ny, nz } = grid;
  const total = nx * ny * nz;
  const keep = bedOnly ? new Uint8Array(total) : solid;
  const stack: number[] = [];
  if (bedOnly) for (let g = 0; g < nx * ny; g++) if (solid[g]) { keep[g] = 1; stack.push(g); }
  const nxy = nx * ny;
  while (stack.length) {
    const g = stack.pop()!;
    const i = g % nx, j = Math.floor(g / nx) % ny, k = Math.floor(g / nxy);
    const cand = [i > 0 ? g - 1 : -1, i < nx - 1 ? g + 1 : -1, j > 0 ? g - nx : -1, j < ny - 1 ? g + nx : -1, k > 0 ? g - nxy : -1, k < nz - 1 ? g + nxy : -1];
    for (const q of cand) if (q >= 0 && solid[q] && !keep[q]) { keep[q] = 1; stack.push(q); }
  }
  let dropped = 0;
  for (let g = 0; g < total; g++) if (solid[g] && !keep[g]) dropped++;
  if (dropped) warnings.push(`${dropped} voxels not connected to the bed were ignored (would need supports).`);

  let n = 0;
  for (let g = 0; g < total; g++) if (keep[g]) n++;
  const voxels = new Int32Array(n), map = new Int32Array(total).fill(-1);
  const vi = new Int32Array(n), vj = new Int32Array(n), vk = new Int32Array(n);
  n = 0;
  for (let g = 0; g < total; g++) {
    if (!keep[g]) continue;
    voxels[n] = g; map[g] = n;
    vi[n] = g % nx; vj[n] = Math.floor(g / nx) % ny; vk[n] = Math.floor(g / nxy);
    n++;
  }
  const nbr = new Int32Array(6 * n).fill(-1);
  for (let v = 0; v < n; v++) {
    const g = voxels[v], i = vi[v], j = vj[v], k = vk[v];
    if (i > 0) nbr[6 * v] = map[g - 1];
    if (i < nx - 1) nbr[6 * v + 1] = map[g + 1];
    if (j > 0) nbr[6 * v + 2] = map[g - nx];
    if (j < ny - 1) nbr[6 * v + 3] = map[g + nx];
    if (k > 0) nbr[6 * v + 4] = map[g - nxy];
    if (k < nz - 1) nbr[6 * v + 5] = map[g + nxy];
  }
  // components
  const comp = new Int32Array(n).fill(-1);
  let nComp = 0;
  for (let s = 0; s < n; s++) {
    if (comp[s] >= 0) continue;
    comp[s] = nComp;
    const st = [s];
    while (st.length) {
      const v = st.pop()!;
      for (let d = 0; d < 6; d++) {
        const q = nbr[6 * v + d];
        if (q >= 0 && comp[q] < 0) { comp[q] = nComp; st.push(q); }
      }
    }
    nComp++;
  }
  const slabLists: number[][] = Array.from({ length: nz }, () => []);
  for (let v = 0; v < n; v++) slabLists[vk[v]].push(v);
  const slabs = slabLists.map((l) => Int32Array.from(l));
  if (n === 0) warnings.push('No voxels produced: is the mesh closed and in millimetres?');
  return { grid, voxels, map, vi, vj, vk, nbr, comp, nComp, slabs, warnings };
}

/**
 * Fraction of each voxel that is solid plastic: perimeters and top/bottom shells are solid,
 * the rest is sparse infill.
 */
export function computeFill(vm: VoxelModel, proc: ProcessSettings): Float32Array {
  const { grid, nbr, slabs } = vm;
  const n = vm.voxels.length;
  const { dx, dz } = grid;
  const wall = proc.wallLoops * proc.lineWidth;
  const top = proc.topLayers * proc.layerHeight;
  const bottom = proc.bottomLayers * proc.layerHeight;
  // horizontal depth from the slab boundary (4-neighbour BFS, in voxels)
  const depth = new Int32Array(n).fill(-1);
  for (const slab of slabs) {
    let frontier: number[] = [];
    for (const v of slab) {
      for (let d = 0; d < 4; d++) if (nbr[6 * v + d] < 0) { depth[v] = 0; frontier.push(v); break; }
    }
    let lvl = 0;
    while (frontier.length) {
      const next: number[] = [];
      lvl++;
      for (const v of frontier) {
        for (let d = 0; d < 4; d++) {
          const q = nbr[6 * v + d];
          if (q >= 0 && depth[q] < 0) { depth[q] = lvl; next.push(q); }
        }
      }
      frontier = next;
    }
  }
  // vertical distance (in voxels) to the nearest empty cell above / below; the bed counts as "below"
  const up = new Int32Array(n), down = new Int32Array(n);
  for (let k = slabs.length - 1; k >= 0; k--) {
    for (const v of slabs[k]) { const a = nbr[6 * v + 5]; up[v] = a < 0 ? 0 : up[a] + 1; }
  }
  for (let k = 0; k < slabs.length; k++) {
    for (const v of slabs[k]) { const b = nbr[6 * v + 4]; down[v] = b < 0 ? 0 : down[b] + 1; }
  }
  const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const fill = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    const sh = clamp01((wall - Math.max(0, depth[v]) * dx) / dx);
    const sv = Math.max(clamp01((top - up[v] * dz) / dz), clamp01((bottom - down[v] * dz) / dz));
    fill[v] = 1 - (1 - sh) * (1 - sv) * (1 - proc.infill);
  }
  return fill;
}
