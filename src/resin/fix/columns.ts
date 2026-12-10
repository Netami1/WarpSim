// Straight up and down from given points through the layers: where a support standing under a face would land,
// and how far a hole must go to get through a floor or a ceiling. Each worker answers for its range of layers;
// the answers merge by taking the highest (below) or lowest (above) layer found.
import type { Grid, Runs } from '../layerscan';

/** Per query (x, y, r, k): see probeColumns. */
export interface ColumnHits { solidBelow: Int32Array; emptyBelow: Int32Array; emptyAbove: Int32Array }

/** Is pixel (i, j) cured in R? */
export function solidAt(R: Runs, i: number, j: number) {
  if (j < 0 || j >= R.start.length - 1) return false;
  let lo = R.start[j], hi = R.start[j + 1] - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (R.x1[m] < i) lo = m + 1; else if (R.x0[m] > i) hi = m - 1; else return true;
  }
  return false;
}

/** Packs queries: (x, y) plate mm, r the footprint radius (mm) tested for solid below, k the layer to look from. */
export function packQueries(list: { x: number; y: number; r: number; k: number }[]) {
  const q = new Float64Array(4 * list.length);
  list.forEach((p, i) => q.set([p.x, p.y, p.r, p.k], 4 * i));
  return q;
}

/**
 * For each query, over layers k0 … k1 − 1 of `at` (called with k going up):
 * - solidBelow: the highest layer under k with anything cured at the point or 8 points around it at radius r
 *   (−1 when none: the column reaches the plate);
 * - emptyBelow: the highest layer under k empty at the point (−1 when none);
 * - emptyAbove: the lowest layer over k empty at the point (g.nLayers when none: the top is open).
 */
export function probeColumns(at: (k: number) => Runs, g: Grid, k0: number, k1: number, q: Float64Array): ColumnHits {
  const n = q.length / 4, p = g.pitch;
  const solidBelow = new Int32Array(n).fill(-1), emptyBelow = new Int32Array(n).fill(-1), emptyAbove = new Int32Array(n).fill(g.nLayers);
  // the pixels each query tests: its own first, then the ring
  const pts: Int32Array[] = [];
  for (let i = 0; i < n; i++) {
    const x = q[4 * i], y = q[4 * i + 1], r = q[4 * i + 2], a: number[] = [];
    const add = (px: number, py: number) => a.push(Math.floor((px - g.origin[0]) / p), Math.floor((py - g.origin[1]) / p));
    add(x, y);
    if (r > 0) for (let s = 0; s < 8; s++) add(x + r * Math.cos((s * Math.PI) / 4), y + r * Math.sin((s * Math.PI) / 4));
    pts.push(Int32Array.from(a));
  }
  const last = Math.min(k1, g.nLayers);
  for (let k = k0; k < last; k++) {
    const R = at(k);
    for (let i = 0; i < n; i++) {
      const kq = q[4 * i + 3], P = pts[i];
      if (k < kq) {
        if (!solidAt(R, P[0], P[1])) emptyBelow[i] = k;
        let hit = false;
        for (let s = 0; s < P.length && !hit; s += 2) hit = solidAt(R, P[s], P[s + 1]);
        if (hit) solidBelow[i] = k;
      } else if (k > kq && emptyAbove[i] === g.nLayers && !solidAt(R, P[0], P[1])) emptyAbove[i] = k;
    }
  }
  return { solidBelow, emptyBelow, emptyAbove };
}

/** Merges the hits of separate layer ranges. */
export function mergeHits(into: ColumnHits, h: ColumnHits) {
  for (let i = 0; i < into.solidBelow.length; i++) {
    into.solidBelow[i] = Math.max(into.solidBelow[i], h.solidBelow[i]);
    into.emptyBelow[i] = Math.max(into.emptyBelow[i], h.emptyBelow[i]);
    into.emptyAbove[i] = Math.min(into.emptyAbove[i], h.emptyAbove[i]);
  }
}
