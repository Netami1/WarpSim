// Straight up and down from given points through the layers: where a support standing under a face would land,
// and how far a hole must go to get through a floor or a ceiling. Each worker answers for its range of layers;
// the answers merge by taking the highest (below) or lowest (above) layer found.
import type { Grid, Runs } from '../layerscan';

/** Numbers per packed query: x, y, r, k, and the lowest layer looked at (0: all the way down). */
export const QSTRIDE = 5;
/** Per query (x, y, r, k, kMin): see probeColumns. */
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

/**
 * Packs queries: (x, y) plate mm, r the footprint radius (mm) tested for solid below, k the layer to look from,
 * kMin the lowest layer worth looking at (a short stretch of a tilted path: anything lower is another stretch's).
 */
export function packQueries(list: { x: number; y: number; r: number; k: number; kMin?: number }[]) {
  const q = new Float64Array(QSTRIDE * list.length);
  list.forEach((p, i) => q.set([p.x, p.y, p.r, p.k, p.kMin ?? 0], QSTRIDE * i));
  return q;
}

/**
 * For each query, over layers k0 … k1 − 1 of `at` (called with k going up):
 * - solidBelow: the highest layer under k (and not under kMin) with anything cured at the point or anywhere
 *   within radius r of it (−1 when none: the column reaches the plate, or nothing from kMin up);
 * - emptyBelow: the highest layer under k empty at the point (−1 when none);
 * - emptyAbove: the lowest layer over k empty at the point (g.nLayers when none: the top is open).
 */
export function probeColumns(at: (k: number) => Runs, g: Grid, k0: number, k1: number, q: Float64Array): ColumnHits {
  const n = q.length / QSTRIDE, p = g.pitch;
  const solidBelow = new Int32Array(n).fill(-1), emptyBelow = new Int32Array(n).fill(-1), emptyAbove = new Int32Array(n).fill(g.nLayers);
  // the pixels a query tests: its own first, then every pixel centre within r (made when it starts, dropped when
  // it is done: many short queries are live only for a few layers each)
  const pts: (Int32Array | null)[] = new Array(n).fill(null);
  const pixelsOf = (i: number) => {
    const x = q[QSTRIDE * i], y = q[QSTRIDE * i + 1], r = q[QSTRIDE * i + 2];
    const ic = Math.floor((x - g.origin[0]) / p), jc = Math.floor((y - g.origin[1]) / p), a: number[] = [ic, jc];
    if (r > 0) {
      const m = Math.ceil(r / p) + 1;
      for (let dj = -m; dj <= m; dj++)
        for (let di = -m; di <= m; di++) {
          if (!di && !dj) continue;
          const cx = g.origin[0] + (ic + di + 0.5) * p - x, cy = g.origin[1] + (jc + dj + 0.5) * p - y;
          if (cx * cx + cy * cy <= r * r) a.push(ic + di, jc + dj);
        }
    }
    return Int32Array.from(a);
  };
  // queries join the live list at their lowest layer, and leave it once nothing above can change their answer
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => q[QSTRIDE * a + 4] - q[QSTRIDE * b + 4]);
  let next = 0, live: number[] = [];
  const last = Math.min(k1, g.nLayers);
  for (let k = k0; k < last; k++) {
    while (next < n && q[QSTRIDE * order[next] + 4] <= k) live.push(order[next++]);
    if (!live.length) { if (next >= n) break; continue; }
    const R = at(k), keep: number[] = [];
    for (const i of live) {
      const kq = q[QSTRIDE * i + 3], P = (pts[i] ??= pixelsOf(i));
      if (k < kq) {
        if (!solidAt(R, P[0], P[1])) emptyBelow[i] = k;
        let hit = false;
        for (let s = 0; s < P.length && !hit; s += 2) hit = solidAt(R, P[s], P[s + 1]);
        if (hit) solidBelow[i] = k;
      } else if (k > kq && emptyAbove[i] === g.nLayers && !solidAt(R, P[0], P[1])) emptyAbove[i] = k;
      if (k > kq && emptyAbove[i] !== g.nLayers) pts[i] = null;
      else keep.push(i);
    }
    live = keep;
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
