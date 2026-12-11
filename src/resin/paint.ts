// Issues on the part, the way a slicer shades overhangs: each triangle near an issue takes the class of the layer
// pixels at its surface (as the Layers view colours them), and each issue with a shape of its own is drawn as a
// solid of the pixels it fills, layer by layer: a suction cup's or trap's empty space, the gap that cures shut,
// the overhanging pixels, a weak spot's tip or neck round its narrowest section. Only the layers holding a listed
// issue are sliced again, so a large part stays quick.
import type { MeshData } from '../sim/types';
import { surfaceNets } from './formats/voxmesh';
import { layerParts, type Runs } from './layerscan';
import { issueList } from './panel';
import { LAYER_COLORS, layerClassSpans, PX, type PxClass, type ResinRun } from './result';

/** Painted classes, worst last; 0 is the plain part. */
export const PAINT = { none: 0, gap: 1, overhang: 2, cup: 3, trap: 4, island: 5, weak: 6 } as const;
/** A weak spot's colour: muted, as there are often many and they matter less than an island or a cup. */
export const WEAK_COLOR = [208, 138, 92] as const;
/** Each class's colour (RGB 0–255); a gap's is teal, as the Layers view's white would not show on the part. */
export const PAINT_COLORS: Record<number, readonly number[]> = {
  [PAINT.gap]: [38, 186, 170], [PAINT.overhang]: LAYER_COLORS.overhang, [PAINT.cup]: LAYER_COLORS.cup, [PAINT.trap]: LAYER_COLORS.trap, [PAINT.island]: LAYER_COLORS.island, [PAINT.weak]: WEAK_COLOR,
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
// cups and traps are drawn as solids (issueSolids), not painted on the walls round them
const FROM_PX: Record<PxClass, number> = { [PX.solid]: PAINT.none, [PX.gap]: PAINT.gap, [PX.overhang]: PAINT.overhang, [PX.cup]: PAINT.none, [PX.trap]: PAINT.none, [PX.island]: PAINT.island };

/** An issue's shape as a closed surface (plate mm), with its class (PAINT). */
export interface IssueSolid { mesh: MeshData; cls: number }
/** Painted triangle classes, and the issues' shapes as solids. */
export interface Painted { tri: Uint8Array; voids: IssueSolid[] }

/** Cells an issue solid is meshed on at most; finer cells are merged until it fits. */
const VOID_CELLS = 3e6;
/** Aim for cells this size (mm), no finer than the pixel or a layer. */
const VOID_CELL_MM = 0.1;
/** A weak spot is drawn this far (mm) above and below its narrowest section, and this far round it. */
const WEAK_HALF_MM = 0.3, WEAK_ROUND_MM = 0.25;

/**
 * Surfaces round the pixels of one class, given as (layer, row, x0, x1) spans: split where layers stop following
 * on, each part meshed on its own box of cells about VOID_CELL_MM wide (a cell is filled when a quarter of it is).
 */
function issueSolids(sp: number[], g: ResinRun['grid'], cls: number): IssueSolid[] {
  const out: IssueSolid[] = [];
  const n = sp.length / 4;
  if (!n) return out;
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => sp[4 * a] - sp[4 * b]);
  let s = 0;
  while (s < n) {
    // a run of layers following on (a layer or two missing still follows on)
    let e = s + 1;
    while (e < n && sp[4 * order[e]] - sp[4 * order[e - 1]] <= 2) e++;
    let k0 = Infinity, k1 = -1, i0 = Infinity, i1 = -1, j0 = Infinity, j1 = -1;
    for (let q = s; q < e; q++) {
      const o = 4 * order[q];
      k0 = Math.min(k0, sp[o]); k1 = Math.max(k1, sp[o]); j0 = Math.min(j0, sp[o + 1]); j1 = Math.max(j1, sp[o + 1]);
      i0 = Math.min(i0, sp[o + 2]); i1 = Math.max(i1, sp[o + 3]);
    }
    let fx = Math.max(1, Math.round(VOID_CELL_MM / g.pitch)), fz = Math.max(1, Math.round((fx * g.pitch) / g.layerHeight));
    const cells = () => Math.ceil((i1 - i0 + 1) / fx) * Math.ceil((j1 - j0 + 1) / fx) * Math.ceil((k1 - k0 + 1) / fz);
    if (cells() > VOID_CELLS) { const f = Math.cbrt(cells() / VOID_CELLS); fx = Math.ceil(fx * f); fz = Math.ceil(fz * f); }
    const X = Math.ceil((i1 - i0 + 1) / fx), Y = Math.ceil((j1 - j0 + 1) / fx), Z = Math.ceil((k1 - k0 + 1) / fz);
    const count = new Uint32Array(X * Y * Z);
    for (let q = s; q < e; q++) {
      const o = 4 * order[q], z = Math.floor((sp[o] - k0) / fz), row = (z * Y + Math.floor((sp[o + 1] - j0) / fx)) * X;
      for (let i = sp[o + 2]; i <= sp[o + 3]; i++) count[row + Math.floor((i - i0) / fx)]++;
    }
    const vol = new Uint8Array(X * Y * Z), quarter = (fx * fx * fz) / 4;
    for (let c = 0; c < vol.length; c++) vol[c] = count[c] >= quarter ? 1 : 0;
    // padded cell x is centred at the box's edge + (x − 0.5) cells
    const sx = fx * g.pitch, sz = fz * g.layerHeight;
    const mesh = surfaceNets(vol, X, Y, Z, {
      o: [g.origin[0] + i0 * g.pitch - 0.5 * sx, g.origin[1] + j0 * g.pitch - 0.5 * sx, g.z0 + k0 * g.layerHeight - 0.5 * sz],
      s: [sx, sx, sz],
    });
    if (mesh.indices.length) out.push({ mesh, cls });
    s = e;
  }
  return out;
}

/**
 * The layers holding a listed issue that shows on the surface (overhangs, islands, cups, traps, gaps), and which of
 * them hold an overhang, a gap, or a cup or trap.
 */
export function paintLayers(run: ResinRun, all: boolean) {
  const ks = new Set<number>(), ov = new Set<number>(), gp = new Set<number>(), vd = new Set<number>(), n = run.grid.nLayers;
  const span = (a: number, b: number, to: Set<number>[]) => { for (let k = Math.max(0, a); k <= Math.min(n - 1, b); k++) for (const s of to) s.add(k); };
  for (const i of issueList(run, all)) {
    if (i.kind === 'overhang') for (let m = 0; m < i.members.length; m += 2) { ks.add(i.members[m]); ov.add(i.members[m]); }
    else if (i.kind === 'gap') span(i.start, i.end, [ks, gp]);
    else if (i.kind === 'cup' || i.kind === 'trap') span(i.start, i.end, [ks, vd]);
    else if (i.kind === 'island') span(i.start, i.end, [ks]);
  }
  return { layers: [...ks].sort((a, b) => a - b), overhang: ov, gap: gp, voids: vd };
}

/**
 * Each triangle's class (PAINT) on `mesh` (plate mm, as run's grid) for run's issues, and the issues' shapes as
 * solids (see issueSolids). `at` gives layer k as the run saw it, in any order (not a forward-only sweep). Samples
 * each triangle at its centre and towards each corner: a downward face in the layer just above it (whose pixels hang there), an upward one in the layer just below, a wall in the layer it crosses; each sample
 * takes the worst class within a pixel of it, since a surface lies on the edge of its pixels. Yields to the page
 * every so often (onProgress gets the fraction done).
 */
export async function paintMesh(mesh: MeshData, run: ResinRun, at: (k: number) => Runs, all: boolean,
  onProgress: (f: number) => void = () => {}, signal?: { cancelled: boolean }): Promise<Painted> {
  const g = run.grid, h = g.layerHeight, P = mesh.positions, I = mesh.indices, nt = I.length / 3;
  const triCls = new Uint8Array(nt), cupSp: number[] = [], trapSp: number[] = [], gapSp: number[] = [], ovSp: number[] = [], weakSp: number[] = [];
  const weak = issueList(run, all).flatMap((i) => (i.kind === 'weak' ? [i] : []));
  const { layers, overhang, gap, voids } = paintLayers(run, all);
  if (!layers.length && !weak.length) return { tri: triCls, voids: [] };
  const want = new Uint8Array(g.nLayers);
  for (const k of layers) want[k] = 1;
  // samples of the triangles, by layer: (triangle, x, y)
  const byK: (number[] | undefined)[] = new Array(g.nLayers);
  const wanted = (k: number) => k >= 0 && k < g.nLayers && want[k] === 1;
  const add = (k: number, t: number, x: number, y: number) => { if (wanted(k)) (byK[k] ??= []).push(t, x, y); };
  // wanted layers counted up to each layer: a triangle whose layers (and a couple round them) hold none is passed by
  const upTo = new Int32Array(g.nLayers + 1);
  for (let k = 0; k < g.nLayers; k++) upTo[k + 1] = upTo[k] + want[k];
  for (let t = 0; t < nt; t++) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    {
      const za = P[a + 2], zb = P[b + 2], zc = P[c + 2];
      const k0 = Math.max(0, Math.floor((Math.min(za, zb, zc) - g.z0) / h) - 2), k1 = Math.min(g.nLayers - 1, Math.ceil((Math.max(za, zb, zc) - g.z0) / h) + 2);
      if (!(k1 >= k0) || upTo[k1 + 1] === upTo[k0]) continue;
    }
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, len = Math.hypot(nx, ny, nz);
    if (!len) continue;
    const cz = nz / len, shift = cz < -0.3 ? 0.5 : cz > 0.3 ? -0.5 : 0;
    const mx = (P[a] + P[b] + P[c]) / 3, my = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, mz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    const zlo = Math.min(P[a + 2], P[b + 2], P[c + 2]), zhi = Math.max(P[a + 2], P[b + 2], P[c + 2]);
    if ((zhi - g.z0) / h + 1 < 0) continue;
    for (let s = 0; s < 4; s++) {
      const v = s === 0 ? -1 : s === 1 ? a : s === 2 ? b : c;
      const z = v < 0 ? mz : (2 * mz + P[v + 2]) / 3, f = (z - g.z0) / h;
      const k = shift > 0 ? Math.ceil(f - shift) : shift < 0 ? Math.floor(f + shift) : Math.floor(f);
      if (wanted(k)) add(k, t, v < 0 ? mx : (2 * mx + P[v]) / 3, v < 0 ? my : (2 * my + P[v + 1]) / 3);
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
    if (signal?.cancelled) return { tri: triCls, voids: [] };
    const S = byK[k];
    done++;
    if (!S && !voids.has(k)) continue;
    grid.fill(0);
    layerClassSpans(cached, cached(k), run, k, all, (cls, j, x0, x1) => {
      if (cls === PX.cup || cls === PX.trap) { (cls === PX.cup ? cupSp : trapSp).push(k, j, x0, x1); return; }
      if (cls === PX.overhang) ovSp.push(k, j, x0, x1);
      // the gap under the face, which cures shut
      else if (cls === PX.gap) for (let q = 1; q <= run.gapLayers[k] && k - q >= 0; q++) gapSp.push(k - q, j, x0, x1);
      const v = FROM_PX[cls], row = j * g.nx;
      if (v) for (let i = x0; i <= x1; i++) if (v > grid[row + i]) grid[row + i] = v;
    }, { overhang: overhang.has(k), gap: gap.has(k) });
    if (S) for (let s = 0; s < S.length; s += 3) {
      const i0 = Math.floor((S[s + 1] - g.origin[0]) / g.pitch), j0 = Math.floor((S[s + 2] - g.origin[1]) / g.pitch);
      let best = 0;
      for (let j = Math.max(0, j0 - 1); j <= Math.min(g.ny - 1, j0 + 1); j++)
        for (let i = Math.max(0, i0 - 1); i <= Math.min(g.nx - 1, i0 + 1); i++) if (grid[j * g.nx + i] > best) best = grid[j * g.nx + i];
      if (best > triCls[S[s]]) triCls[S[s]] = best;
    }
    if (performance.now() - last > 40) { onProgress(done / layers.length); await new Promise((r) => setTimeout(r, 0)); last = performance.now(); }
  }
  // each weak spot: the piece at its narrowest section, and the part round it a little above and below
  const half = Math.max(1, Math.round(WEAK_HALF_MM / h)), m = Math.ceil(WEAK_ROUND_MM / g.pitch);
  for (const w of weak) {
    if (signal?.cancelled) return { tri: triCls, voids: [] };
    const C = cached(w.neckLayer), parts = layerParts(C, g.nx);
    const ci = Math.floor((w.neckAt[0] - g.origin[0]) / g.pitch), cj = Math.floor((w.neckAt[1] - g.origin[1]) / g.pitch);
    // the piece holding the centre, else the nearest within a millimetre
    let comp = -1, best = Infinity;
    const r = Math.ceil(1 / g.pitch);
    for (let j = Math.max(0, cj - r); j <= Math.min(g.ny - 1, cj + r); j++)
      for (let q = C.start[j]; q < C.start[j + 1]; q++) {
        const dx = ci < C.x0[q] ? C.x0[q] - ci : ci > C.x1[q] ? ci - C.x1[q] : 0, d = dx * dx + (j - cj) ** 2;
        if (d < best && d <= r * r) { best = d; comp = parts.sl.label[q]; }
      }
    if (comp < 0) continue;
    let i0 = Infinity, i1 = -1, j0 = Infinity, j1 = -1;
    for (let j = 0; j < g.ny; j++) for (let q = C.start[j]; q < C.start[j + 1]; q++) if (parts.sl.label[q] === comp) { i0 = Math.min(i0, C.x0[q]); i1 = Math.max(i1, C.x1[q]); j0 = Math.min(j0, j); j1 = Math.max(j1, j); }
    i0 -= m; i1 += m; j0 = Math.max(0, j0 - m); j1 = Math.min(g.ny - 1, j1 + m);
    for (let kk = Math.max(0, w.neckLayer - half); kk <= Math.min(g.nLayers - 1, w.neckLayer + half); kk++) {
      const R = cached(kk);
      for (let j = j0; j <= j1; j++)
        for (let q = R.start[j]; q < R.start[j + 1]; q++) {
          const a = Math.max(i0, R.x0[q]), b = Math.min(i1, R.x1[q]);
          if (a <= b) weakSp.push(kk, j, a, b);
        }
    }
  }
  return {
    tri: triCls,
    voids: [...issueSolids(cupSp, g, PAINT.cup), ...issueSolids(trapSp, g, PAINT.trap), ...issueSolids(gapSp, g, PAINT.gap),
      ...issueSolids(ovSp, g, PAINT.overhang), ...issueSolids(weakSp, g, PAINT.weak)],
  };
}
