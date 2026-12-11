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
  // each query's own pixel, and the pixels it tests for solid below: its own, then every pixel centre within r, as
  // row intervals (j, i0, i1), made the first time it looks below k and dropped when it is done (many short
  // queries are live only for a few layers each; above k only the query's own pixel matters)
  const ic = new Int32Array(n), jc = new Int32Array(n);
  for (let i = 0; i < n; i++) { ic[i] = Math.floor((q[QSTRIDE * i] - g.origin[0]) / p); jc[i] = Math.floor((q[QSTRIDE * i + 1] - g.origin[1]) / p); }
  const rows: (Int32Array | null)[] = new Array(n).fill(null);
  const rowsOf = (i: number) => {
    const x = q[QSTRIDE * i], y = q[QSTRIDE * i + 1], r = q[QSTRIDE * i + 2], a: number[] = [];
    if (!(r > 0)) return Int32Array.of(jc[i], ic[i], ic[i]);
    const m = Math.ceil(r / p) + 1;
    for (let dj = -m; dj <= m; dj++) {
      // the pixel centres within r on this row: an interval round x, its ends found from the circle and then
      // settled by the same test pixel by pixel
      const cy = g.origin[1] + (jc[i] + dj + 0.5) * p - y;
      const inside = (di: number) => { const cx = g.origin[0] + (ic[i] + di + 0.5) * p - x; return cx * cx + cy * cy <= r * r; };
      let lo = 1, hi = 0;
      const w2 = r * r - cy * cy;
      if (w2 >= 0) {
        const w = Math.sqrt(w2);
        lo = Math.max(-m, Math.ceil((x - w - g.origin[0]) / p - 0.5) - ic[i]); hi = Math.min(m, Math.floor((x + w - g.origin[0]) / p - 0.5) - ic[i]);
        while (lo > -m && inside(lo - 1)) lo--;
        while (lo <= hi && !inside(lo)) lo++;
        while (hi < m && inside(hi + 1)) hi++;
        while (hi >= lo && !inside(hi)) hi--;
      }
      // the query's own pixel always counts
      if (!dj) {
        if (hi < lo) { lo = 0; hi = 0; } else if (lo - 1 > 0 || hi + 1 < 0) a.push(jc[i], ic[i], ic[i]); else { lo = Math.min(lo, 0); hi = Math.max(hi, 0); }
      }
      if (hi >= lo) a.push(jc[i] + dj, ic[i] + lo, ic[i] + hi);
    }
    return Int32Array.from(a);
  };
  // queries join the live list at their lowest layer (bucketed by it), and leave it once nothing above can change
  // their answer
  const last = Math.min(k1, g.nLayers), nb = Math.max(0, last - k0), bStart = new Int32Array(nb + 1), joinAt = new Int32Array(n);
  for (let i = 0; i < n; i++) { const b = Math.max(0, Math.ceil(q[QSTRIDE * i + 4]) - k0); joinAt[i] = b; if (b < nb) bStart[b + 1]++; }
  for (let b = 0; b < nb; b++) bStart[b + 1] += bStart[b];
  const order = new Int32Array(bStart[nb]), fill = bStart.slice(0, nb);
  for (let i = 0; i < n; i++) if (joinAt[i] < nb) order[fill[joinAt[i]]++] = i;
  let live: number[] = [];
  for (let k = k0; k < last; k++) {
    for (let o = bStart[k - k0]; o < bStart[k - k0 + 1]; o++) live.push(order[o]);
    if (!live.length) { if (bStart[k - k0 + 1] >= order.length) break; continue; }
    const R = at(k), keep: number[] = [];
    for (const i of live) {
      const kq = q[QSTRIDE * i + 3];
      if (k < kq) {
        if (!solidAt(R, ic[i], jc[i])) emptyBelow[i] = k;
        const P = (rows[i] ??= rowsOf(i));
        let hit = false;
        for (let s = 0; s < P.length && !hit; s += 3) hit = solidIn(R, P[s], P[s + 1], P[s + 2]);
        if (hit) solidBelow[i] = k;
      } else if (k > kq && emptyAbove[i] === g.nLayers && !solidAt(R, ic[i], jc[i])) emptyAbove[i] = k;
      if (k > kq && emptyAbove[i] !== g.nLayers) rows[i] = null;
      else keep.push(i);
    }
    live = keep;
  }
  return { solidBelow, emptyBelow, emptyAbove };
}

/** Is any pixel of row j from i0 to i1 cured in R? */
function solidIn(R: Runs, j: number, i0: number, i1: number) {
  if (j < 0 || j >= R.start.length - 1) return false;
  let lo = R.start[j], hi = R.start[j + 1];
  while (lo < hi) { const m = (lo + hi) >> 1; if (R.x1[m] < i0) lo = m + 1; else hi = m; }
  return lo < R.start[j + 1] && R.x0[lo] <= i1;
}

/** Merges the hits of separate layer ranges. */
export function mergeHits(into: ColumnHits, h: ColumnHits) {
  for (let i = 0; i < into.solidBelow.length; i++) {
    into.solidBelow[i] = Math.max(into.solidBelow[i], h.solidBelow[i]);
    into.emptyBelow[i] = Math.max(into.emptyBelow[i], h.emptyBelow[i]);
    into.emptyAbove[i] = Math.min(into.emptyAbove[i], h.emptyAbove[i]);
  }
}
