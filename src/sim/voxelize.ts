import { PEEL_LENGTH } from './mechanics';
import type { GridInfo, MeshData, ProcessSettings, Resolution } from './types';

export interface VoxelModel {
  /** Source build item of each active voxel on a multi-object plate. */
  part?: Uint32Array;
  /** At least one retained voxel contains samples from multiple items. */
  mixed?: boolean;
  grid: GridInfo;
  /** active voxel -> grid index */
  voxels: Int32Array;
  /** grid index -> active voxel or -1 */
  map: Int32Array;
  vi: Int32Array; vj: Int32Array; vk: Int32Array;
  /**
   * How much of each voxel the part fills: the share of its columns the part passes through (occ), and
   * where in its height, on average over those (zLo..zHi, fractions of dz from its bottom). 1, 0, 1 for a full voxel.
   */
  occ: Float32Array; zLo: Float32Array; zHi: Float32Array;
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

/**
 * The most printed layers a voxel holds where the element budget allows. A voxel has one temperature and
 * one stress-free state, set as its last layer is laid; the layers in it really set one by one, each as it
 * was laid, so the more layers a voxel holds, the later and hotter its skin's state is taken to be set. A
 * 3 mm PETG plate curled 0.77 mm modelled a layer a voxel, 0.75 at 3, 0.69 at 4, 0.59 at 6 (fast's 1.2 mm).
 */
export const MAX_LAYERS_PER_VOXEL = 3;
/** The flattest element allowed (dx / dz): bricks with incompatible modes still bend right this flat. */
export const MAX_ASPECT = 12;

/**
 * Pick voxel size: dz a multiple of the layer height, dx ≈ 4·dz, aiming at the element budget; dx no wider
 * than MAX_DX. With `layered` (an FDM print, whose layers each set as they are laid), flatter elements (up to
 * MAX_ASPECT) where that keeps dz to MAX_LAYERS_PER_VOXEL layers.
 */
export function chooseResolution(m: MeshData, layerHeight: number, res: Resolution, layered = false) {
  const { min, max } = meshBounds(m);
  const H = max[2] - min[2];
  const bboxVol = (max[0] - min[0]) * (max[1] - min[1]) * H;
  let V = meshVolume(m);
  if (!(V > 0.02 * bboxVol)) V = 0.5 * bboxVol;
  const N = TARGET[res];
  const aspect = 4, maxAspect = layered ? MAX_ASPECT : 8;
  let dz = Math.cbrt(V / (aspect * aspect * N));
  // thinner, down to MAX_LAYERS_PER_VOXEL layers, as far as flatter elements (and MAX_DX) let the budget go
  if (layered) dz = Math.min(dz, Math.max(MAX_LAYERS_PER_VOXEL * layerHeight, Math.cbrt(V / (maxAspect * maxAspect * N)), V / (N * MAX_DX * MAX_DX)));
  dz = Math.min(dz, H / 3);
  dz = Math.max(layerHeight, Math.round(dz / layerHeight) * layerHeight);
  let dx = Math.sqrt(V / (N * dz));
  dx = Math.max(dx, dz, 0.4);
  // keep the element aspect ratio sane for the bending response
  if (dx / dz > maxAspect) {
    dz = Math.max(layerHeight, Math.round(dx / maxAspect / layerHeight) * layerHeight);
    dx = Math.max(Math.sqrt(V / (N * dz)), dz);
  }
  if (dx > MAX_DX) {
    dx = MAX_DX;
    dz = Math.min(dz, Math.max(layerHeight, Math.round(dx / aspect / layerHeight) * layerHeight));
  }
  return { dx, dz };
}

/** Minimum volume fraction for a solid voxel, except for narrow contacts and unresolved parts. */
export const MIN_OCCUPANCY = 0.2;

/** Even a corner contact shares a displacement node in buildFEModel. */
function sharedVertex(vm: VoxelModel) {
  if (!vm.part) return false;
  const { nx, ny, nz } = vm.grid;
  const row = nx + 1, plane = row * (ny + 1);
  const owner = new Int32Array(plane * (nz + 1)).fill(-1);
  const offsets = [0, 1, row, row + 1, plane, plane + 1, plane + row, plane + row + 1];
  for (let v = 0; v < vm.voxels.length; v++) {
    const base = vm.vi[v] + row * vm.vj[v] + plane * vm.vk[v];
    for (const offset of offsets) {
      const g = base + offset;
      if (owner[g] !== -1 && owner[g] !== vm.part[v]) return true;
      owner[g] = vm.part[v];
    }
  }
  return false;
}

/** Keep the thermal layer grouping and bound the XY cell budget to about 2x.
 * Adding just one row can centre an empty row on the gap between two items. */
export function voxelizePlate(m: MeshData, dx: number, dz: number): VoxelModel {
  const base = voxelize(m, dx, dz);
  if (!m.parts || m.parts.length < 2) return base;
  const count = m.parts.length;
  const separated = (vm: VoxelModel) => !vm.mixed && new Set(vm.part).size === count && !sharedVertex(vm);
  if (separated(base)) return base;
  const n = Math.max(base.grid.nx, base.grid.ny);
  const limit = Math.floor(n * (Math.SQRT2 - 1));
  for (const extra of new Set([1, 2, Math.round(n * 0.1), Math.round(n * 0.2), limit])) {
    if (extra <= 0 || extra > limit) continue;
    const width = dx * n / (n + extra);
    if (width < Math.max(dz, 0.4)) continue;
    const vm = voxelize(m, width, dz);
    if (separated(vm)) return vm;
  }
  // A warning under a green "Holds" would still let a false connection
  // drive the optimizer. Withhold the verdict when the gap is unresolved.
  throw new Error('The simulation grid cannot separate these items. Try a finer resolution, space them farther apart, or simulate them separately.');
}

/**
 * The part on a dx × dx × dz grid. Each voxel records how much of it the part fills (several rays per
 * column, the covered length of each): a feature narrower than a voxel, or a face part way up one, is kept
 * at its share rather than rounded to all or nothing by whether it covers the voxel's centre, which made a
 * 4 mm rib 0, 1 or 3 voxels wide depending on where the grid fell.
 */
export function voxelize(m: MeshData, dx: number, dz: number): VoxelModel {
  const warnings: string[] = [];
  const { min, max } = meshBounds(m);
  const nx = Math.max(1, Math.ceil((max[0] - min[0]) / dx - 1e-6));
  const ny = Math.max(1, Math.ceil((max[1] - min[1]) / dx - 1e-6));
  const nz = Math.max(1, Math.ceil((max[2] - min[2]) / dz - 1e-6));
  // centre the grid on the part in xy; z starts at the bed
  const ox = (min[0] + max[0]) / 2 - (nx * dx) / 2;
  const oy = (min[1] + max[1]) / 2 - (ny * dx) / 2;
  const oz = min[2];
  const grid: GridInfo = { nx, ny, nz, dx, dz, origin: [ox, oy, oz] };

  const p = m.positions, idx = m.indices;
  const nT = idx.length / 3;
  // bin triangles by the columns their xy footprint touches
  const bins: number[][] = Array.from({ length: nx * ny }, () => []);
  for (let t = 0; t < nT; t++) {
    const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
    const x0 = Math.min(p[a], p[b], p[c]), x1 = Math.max(p[a], p[b], p[c]);
    const y0 = Math.min(p[a + 1], p[b + 1], p[c + 1]), y1 = Math.max(p[a + 1], p[b + 1], p[c + 1]);
    const i0 = Math.max(0, Math.floor((x0 - ox) / dx)), i1 = Math.min(nx - 1, Math.floor((x1 - ox) / dx));
    const j0 = Math.max(0, Math.floor((y0 - oy) / dx)), j1 = Math.min(ny - 1, Math.floor((y1 - oy) / dx));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) bins[i + nx * j].push(t);
  }

  // rays per column side: about every half millimetre, 2 to 8
  const S = Math.min(8, Math.max(2, Math.ceil(dx / 0.5)));
  const rays = S * S;
  const nxy = nx * ny, total = nxy * nz;
  const vol = new Float32Array(total); // filled fraction
  const cnt = new Uint16Array(total); // rays through some of the part in the voxel
  const lo = new Float32Array(total), hi = new Float32Array(total); // summed covered span (fractions of dz)
  const hits: number[] = [];
  // Keep the source triangle of the entering intersection through the Z sort.
  // A coarse cell shared by two parts takes the one covering most samples.
  const starts = m.parts;
  const owner = starts && starts.length > 1 ? new Uint32Array(total) : undefined;
  const votes = owner && new Int16Array(total);
  const mixed = owner && new Uint8Array(total);
  const source = owner && new Map<number, number>();
  // tiny irrational offsets so rays avoid passing exactly through shared edges/vertices
  const ex = dx * 1.37e-4, ey = dx * 0.91e-4;
  let leaky = false;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) {
      const tris = bins[i + nx * j];
      if (!tris.length) continue;
      for (let r = 0; r < rays; r++) {
        const px = ox + (i + ((r % S) + 0.5) / S) * dx + ex, py = oy + (j + (Math.floor(r / S) + 0.5) / S) * dx + ey;
        hits.length = 0;
        source?.clear();
        for (const t of tris) {
          const a = idx[3 * t] * 3, b = idx[3 * t + 1] * 3, c = idx[3 * t + 2] * 3;
          const ax = p[a], ay = p[a + 1], bx = p[b], by = p[b + 1], cx = p[c], cy = p[c + 1];
          const d = (by - cy) * (ax - cx) + (cx - bx) * (ay - cy);
          if (Math.abs(d) < 1e-14) continue;
          const l1 = ((by - cy) * (px - cx) + (cx - bx) * (py - cy)) / d;
          const l2 = ((cy - ay) * (px - cx) + (ax - cx) * (py - cy)) / d;
          const l3 = 1 - l1 - l2;
          if (l1 < 0 || l2 < 0 || l3 < 0) continue;
          const z = l1 * p[a + 2] + l2 * p[b + 2] + l3 * p[c + 2];
          hits.push(z);
          source?.set(z, t);
        }
        if (hits.length < 2) continue;
        hits.sort((u, v) => u - v);
        if (hits.length % 2 === 1) leaky = true;
        // parity fill between pairs: each voxel the span passes through gets the length of it covered
        for (let h = 0; h + 1 < hits.length; h += 2) {
          let part = 0;
          if (source && starts) {
            const t = source.get(hits[h])!;
            let end = starts.length;
            while (part + 1 < end) {
              const mid = (part + end) >>> 1;
              if (starts[mid] <= t) part = mid;
              else end = mid;
            }
          }
          const z0 = (hits[h] - oz) / dz, z1 = (hits[h + 1] - oz) / dz;
          const k0 = Math.max(0, Math.floor(z0)), k1 = Math.min(nz - 1, Math.ceil(z1) - 1);
          for (let k = k0; k <= k1; k++) {
            const a0 = Math.max(z0, k) - k, a1 = Math.min(z1, k + 1) - k;
            if (a1 <= a0) continue;
            const g = i + nx * (j + ny * k);
            if (owner && votes && mixed) {
              if (cnt[g] && owner[g] !== part) mixed[g] = 1;
              if (!votes[g]) owner[g] = part;
              votes[g] += owner[g] === part ? 1 : -1;
            }
            vol[g] += (a1 - a0) / rays; cnt[g]++; lo[g] += a0; hi[g] += a1;
          }
        }
      }
    }
  }
  if (leaky) warnings.push('Mesh does not look watertight; voxel fill may have gaps.');
  const solid = new Uint8Array(total);
  const cover = { occ: new Float32Array(total), lo: new Float32Array(total), hi: new Float32Array(total) };
  const keepCell = (g: number) => {
    solid[g] = 1;
    cover.occ[g] = cnt[g] / rays; cover.lo[g] = lo[g] / cnt[g]; cover.hi[g] = hi[g] / cnt[g];
  };
  // A hair under the threshold still counts, so a face exactly on it can't flip voxels column by column.
  for (let g = 0; g < total; g++) if (vol[g] >= MIN_OCCUPANCY - 1e-4) keepCell(g);

  // A curved foot can fall below the cutoff in every bed cell. Only if the
  // entire base vanished, restore continuous columns of measured partial
  // fill from the bed to the first solid slab. Never bridge an empty cell.
  const base = Math.floor(solid.indexOf(1) / nxy) * nxy;
  if (base > 0) {
    for (let i = 0; i < nxy; i++) {
      if (!solid[base + i]) continue;
      let g = base + i;
      while (g >= nxy && vol[g - nxy] > 0) g -= nxy;
      if (g === i) for (; g < base; g += nxy) keepCell(g);
    }
    if (solid.subarray(0, nxy).includes(1)) warnings.push('Small bed contacts are approximated. Try Fine resolution to check adhesion.');
  }

  // keep only voxels face-connected to something touching the bed (floating islands would print on supports)
  if (!owner || !starts) return voxelModel(solid, grid, warnings, true, cover);

  // A shared grid can lose a bolt entirely, or leave just the base of a
  // thin flap. Compare each item's bed-connected volume with its ray samples
  // before thresholding. Retry only items that lost most of their volume.
  let vm = voxelModel(solid, grid, warnings.slice(), true, cover);
  const sampled = new Float64Array(starts.length), retained = new Float64Array(starts.length);
  for (let g = 0; g < total; g++) sampled[owner[g]] += vol[g];
  for (const g of vm.voxels) retained[owner[g]] += vol[g];
  const retry = Uint8Array.from(sampled, (v, i) => Number(retained[i] < v / 2));
  if (retry.includes(1)) {
    // Keep measured partial fill down to one full ray on an 8x8 grid.
    // Empty cells stay empty and the same bed connectivity check still applies.
    const cutoff = 1 / 64;
    for (let g = 0; g < total; g++) {
      if (retry[owner[g]] && vol[g] >= cutoff) keepCell(g);
    }
    warnings.push('Thin or small parts use partial voxels. Check their shape and adhesion at Fine resolution.');
    vm = voxelModel(solid, grid, warnings, true, cover);
  }
  vm.part = Uint32Array.from(vm.voxels, g => owner[g]);
  vm.mixed = vm.voxels.some(g => mixed![g] !== 0);
  const present = new Uint8Array(starts.length);
  for (const part of vm.part) present[part] = 1;
  const missing = Array.from(present.keys()).filter(i => !present[i]).map(i => i + 1);
  if (missing.length) vm.warnings.push(`Plate items omitted from simulation: ${missing.join(', ')}. Try a finer resolution or simulate them separately.`);
  return vm;
}

/**
 * The voxel model of a filled grid (`solid`, indexed i + nx·(j + ny·k)). With `bedOnly`, voxels not
 * face-connected to the bottom slab are dropped with a warning.
 */
export function voxelModel(solid: Uint8Array, grid: GridInfo, warnings: string[], bedOnly: boolean, cover?: { occ: Float32Array; lo: Float32Array; hi: Float32Array }): VoxelModel {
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
  const occ = new Float32Array(n).fill(1), zLo = new Float32Array(n), zHi = new Float32Array(n).fill(1);
  n = 0;
  for (let g = 0; g < total; g++) {
    if (!keep[g]) continue;
    voxels[n] = g; map[g] = n;
    if (cover) { occ[n] = cover.occ[g]; zLo[n] = cover.lo[g]; zHi[n] = cover.hi[g]; }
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
  return { grid, voxels, map, vi, vj, vk, occ, zLo, zHi, nbr, comp, nComp, slabs, warnings };
}

/**
 * Fraction of each voxel that is solid plastic: perimeters and top/bottom shells are solid,
 * the rest is sparse infill. The mean of layerFill over each voxel's layers.
 */
export function computeFill(vm: VoxelModel, proc: ProcessSettings): Float32Array {
  const { per, f } = layerFill(vm, proc);
  const n = vm.voxels.length;
  const fill = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    let s = 0;
    for (let m = 0; m < per; m++) s += f[per * v + m];
    fill[v] = s / per;
  }
  return fill;
}

/**
 * The solid fraction of each printed layer in each voxel (`per` layers a voxel, bottom first: f[per·v + m]).
 * A voxel several layers tall can hold both shell and infill, one above the other: its mean (computeFill)
 * is right for what lies side by side (mass, in-plane stiffness), but heat going up through it crosses
 * those layers in turn, so the thermal solve takes them in series (runThermal).
 */
export function layerFill(vm: VoxelModel, proc: ProcessSettings): { per: number; f: Float32Array } {
  const { grid, nbr, slabs } = vm;
  const n = vm.voxels.length;
  const { dx, dz } = grid;
  const per = Math.max(1, Math.round(dz / proc.layerHeight));
  const processes = proc.byPart?.map(p => ({ ...proc, ...p }));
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
  // the layers of the part in each voxel: its zLo..zHi (a face part way up a voxel leaves the rest empty)
  const { occ, zLo, zHi } = vm;
  const lays = (v: number) => (zHi[v] - zLo[v]) * per;
  // layers of the part above / below each voxel in its column, to the nearest empty cell; the bed counts as "below"
  const up = new Float64Array(n), down = new Float64Array(n);
  for (let k = slabs.length - 1; k >= 0; k--) {
    for (const v of slabs[k]) { const a = nbr[6 * v + 5]; up[v] = a < 0 ? 0 : up[a] + lays(a); }
  }
  for (let k = 0; k < slabs.length; k++) {
    for (const v of slabs[k]) { const b = nbr[6 * v + 4]; down[v] = b < 0 ? 0 : down[b] + lays(b); }
  }
  const clamp01 = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
  const f = new Float32Array(per * n);
  for (let v = 0; v < n; v++) {
    const local = processes?.[vm.part?.[v] ?? 0] ?? proc;
    const wall = local.wallLoops * proc.lineWidth;
    const topL = (local.topLayers * proc.layerHeight * per) / dz;
    const bottomL = (local.bottomLayers * proc.layerHeight * per) / dz;
    // a voxel at the outline holds the walls in as much of its width as the part fills
    const sh = depth[v] <= 0 ? clamp01(wall / (Math.max(occ[v], 1e-3) * dx)) : clamp01((wall - depth[v] * dx) / dx);
    const l0 = zLo[v] * per, l1 = zHi[v] * per;
    for (let m = 0; m < per; m++) {
      const there = Math.min(m + 1, l1) - Math.max(m, l0); // how much of this layer the part fills in the voxel's height
      if (there <= 0) continue;
      // layers of the part below this one in the column and above it: shell within the shell count (partly, for a fractional count)
      const below = down[v] + Math.max(0, m + 0.5 - l0) - 0.5, above = up[v] + Math.max(0, l1 - m - 0.5) - 0.5;
      const sv = Math.max(clamp01(bottomL - below), clamp01(topL - above));
      f[per * v + m] = occ[v] * Math.min(1, there) * (1 - (1 - sh) * (1 - sv) * (1 - local.infill));
    }
  }
  return { per, f };
}
