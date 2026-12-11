// Issues painted on the part's own surface, the way a slicer shades overhangs: each triangle near an issue takes
// the class of the layer pixels at its surface (as the Layers view colours them). Only the layers holding a listed
// issue are sliced again, so a large part stays quick.
import type { MeshData } from '../sim/types';
import type { Runs } from './layerscan';
import { issueList } from './panel';
import { LAYER_COLORS, layerClassSpans, PX, type PxClass, type ResinRun } from './result';

/** Painted classes, worst last; 0 is the plain part. */
export const PAINT = { none: 0, gap: 1, overhang: 2, cup: 3, trap: 4, island: 5 } as const;
/** Each class's colour (RGB 0–255); a gap's is teal, as the Layers view's white would not show on the part. */
export const PAINT_COLORS: Record<number, readonly number[]> = {
  [PAINT.gap]: [38, 186, 170], [PAINT.overhang]: LAYER_COLORS.overhang, [PAINT.cup]: LAYER_COLORS.cup, [PAINT.trap]: LAYER_COLORS.trap, [PAINT.island]: LAYER_COLORS.island,
};
const hex = (c: readonly number[]) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
export const PAINT_LEGEND = {
  title: 'Issues on the part', kind: 'status' as const,
  items: [
    { color: hex(PAINT_COLORS[PAINT.island]), label: 'Island: starts in mid-resin, nothing under it' },
    { color: hex(PAINT_COLORS[PAINT.overhang]), label: 'Overhang: hangs too far, or a face too flat, unsupported' },
    { color: hex(PAINT_COLORS[PAINT.cup]), label: 'Suction cup: the opening of a hollow sealed toward the plate' },
    { color: hex(PAINT_COLORS[PAINT.trap]), label: 'Resin trap: a void that stays sealed' },
    { color: hex(PAINT_COLORS[PAINT.gap]), label: 'Gap fills in: the face over a short gap cures shut' },
  ],
};
const FROM_PX: Record<PxClass, number> = { [PX.solid]: PAINT.none, [PX.gap]: PAINT.gap, [PX.overhang]: PAINT.overhang, [PX.cup]: PAINT.cup, [PX.trap]: PAINT.trap, [PX.island]: PAINT.island };

/**
 * The layers holding a listed issue that shows on the surface (overhangs, islands, cups, traps, gaps), and which of
 * them hold an overhang or a gap.
 */
export function paintLayers(run: ResinRun, all: boolean) {
  const ks = new Set<number>(), ov = new Set<number>(), gp = new Set<number>(), n = run.grid.nLayers;
  const span = (a: number, b: number, to: Set<number>[]) => { for (let k = Math.max(0, a); k <= Math.min(n - 1, b); k++) for (const s of to) s.add(k); };
  for (const i of issueList(run, all)) {
    if (i.kind === 'overhang') for (let m = 0; m < i.members.length; m += 2) { ks.add(i.members[m]); ov.add(i.members[m]); }
    else if (i.kind === 'gap') span(i.start, i.end, [ks, gp]);
    else if (i.kind === 'island' || i.kind === 'cup' || i.kind === 'trap') span(i.start, i.end, [ks]);
  }
  return { layers: [...ks].sort((a, b) => a - b), overhang: ov, gap: gp };
}

/**
 * Each triangle's class (PAINT) on `mesh` (plate mm, as run's grid) for run's issues. `at` gives layer k as the
 * run saw it. Samples each triangle at its centre and towards each corner: a downward face in the layer just above
 * it (whose pixels hang there), an upward one in the layer just below, a wall in the layer it crosses; each sample
 * takes the worst class within a pixel of it, since a surface lies on the edge of its pixels. Yields to the page
 * every so often (onProgress gets the fraction done).
 */
export async function paintMesh(mesh: MeshData, run: ResinRun, at: (k: number) => Runs, all: boolean,
  onProgress: (f: number) => void = () => {}, signal?: { cancelled: boolean }): Promise<Uint8Array> {
  const g = run.grid, h = g.layerHeight, P = mesh.positions, I = mesh.indices, nt = I.length / 3;
  const triCls = new Uint8Array(nt);
  const { layers, overhang, gap } = paintLayers(run, all);
  if (!layers.length) return triCls;
  const want = new Set(layers);
  // samples of the triangles, by layer: (triangle, x, y)
  const byK = new Map<number, number[]>();
  const add = (k: number, t: number, x: number, y: number) => {
    if (!want.has(k)) return;
    let b = byK.get(k);
    if (!b) byK.set(k, (b = []));
    b.push(t, x, y);
  };
  for (let t = 0; t < nt; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz);
    if (!len) continue;
    const cz = nz / len, shift = cz < -0.3 ? 0.5 : cz > 0.3 ? -0.5 : 0;
    const mx = (P[a] + P[b] + P[c]) / 3, my = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, mz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    const zlo = Math.min(P[a + 2], P[b + 2], P[c + 2]), zhi = Math.max(P[a + 2], P[b + 2], P[c + 2]);
    if ((zhi - g.z0) / h + 1 < 0) continue;
    for (const v of [-1, a, b, c]) {
      const x = v < 0 ? mx : (2 * mx + P[v]) / 3, y = v < 0 ? my : (2 * my + P[v + 1]) / 3, z = v < 0 ? mz : (2 * mz + P[v + 2]) / 3;
      const f = (z - g.z0) / h;
      add(shift > 0 ? Math.ceil(f - shift) : shift < 0 ? Math.floor(f + shift) : Math.floor(f), t, x, y);
    }
    // a tall wall crosses many layers: one more sample in its first layer and one in its last
    if ((zhi - zlo) / h > 4) { add(Math.floor((zlo - g.z0) / h + 0.5), t, mx, my); add(Math.floor((zhi - g.z0) / h - 0.5), t, mx, my); }
  }
  const grid = new Uint8Array(g.nx * g.ny);
  // layers sliced once each, a few kept for the next layer's look below
  const cache = new Map<number, Runs>();
  const cached = (k: number) => {
    let R = cache.get(k);
    if (!R) { R = at(k); cache.set(k, R); if (cache.size > 48) cache.delete(cache.keys().next().value!); }
    return R;
  };
  let last = performance.now(), done = 0;
  for (const k of layers) {
    if (signal?.cancelled) return triCls;
    const S = byK.get(k);
    done++;
    if (!S) continue;
    grid.fill(0);
    layerClassSpans(cached, cached(k), run, k, all, (cls, j, x0, x1) => {
      const v = FROM_PX[cls], row = j * g.nx;
      if (v) for (let i = x0; i <= x1; i++) if (v > grid[row + i]) grid[row + i] = v;
    }, { overhang: overhang.has(k), gap: gap.has(k) });
    for (let s = 0; s < S.length; s += 3) {
      const i0 = Math.floor((S[s + 1] - g.origin[0]) / g.pitch), j0 = Math.floor((S[s + 2] - g.origin[1]) / g.pitch);
      let best = 0;
      for (let j = Math.max(0, j0 - 1); j <= Math.min(g.ny - 1, j0 + 1); j++)
        for (let i = Math.max(0, i0 - 1); i <= Math.min(g.nx - 1, i0 + 1); i++) if (grid[j * g.nx + i] > best) best = grid[j * g.nx + i];
      if (best > triCls[S[s]]) triCls[S[s]] = best;
    }
    if (performance.now() - last > 40) { onProgress(done / layers.length); await new Promise((r) => setTimeout(r, 0)); last = performance.now(); }
  }
  return triCls;
}
