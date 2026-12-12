// Where Auto-fix would rather put supports: the faces the user marked to face the plate (support marks are welcome
// there). The planner works on layers, not triangles, so the marked triangles are sampled into a coarse set of
// cells in plate coordinates, and a point counts as on them when it is within about a cell of one.
import type { MeshData } from '../../sim/types';

/** A point (plate coordinates, mm) on or next to the marked faces. */
export type Prefer = (x: number, y: number, z: number) => boolean;

/** Cell size of the set, mm: about a layer pixel's worth of slack and a support tip's radius. */
const CELL = 0.6;
/** Most sample points taken (a whole large part marked still answers, a little coarser). */
const MAX_POINTS = 2_000_000;

/** The cells the triangles `tris` of `m` pass through, as a test for points near them; null when none are marked. */
export function markedSpots(m: MeshData, tris: ArrayLike<number>): Prefer | null {
  const P = m.positions, I = m.indices, nt = I.length / 3;
  const list = Array.from(tris).filter((t) => t >= 0 && t < nt);
  if (!list.length) return null;
  // spacing: half a cell, wider if the marked area would take too many points
  let A = 0;
  for (const t of list) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
    A += Math.hypot(uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx) / 2;
  }
  const step = Math.max(CELL / 2, Math.sqrt((2 * A) / MAX_POINTS));
  const cells = new Set<number>();
  const K = 1 << 20, key = (x: number, y: number, z: number) => (Math.floor(x / CELL) + K / 2) * K * 4096 + (Math.floor(y / CELL) + K / 2) * 4096 + Math.max(0, Math.min(4095, Math.floor(z / CELL) + 64));
  for (const t of list) {
    const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
    const e = Math.max(
      Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]),
      Math.hypot(P[c] - P[b], P[c + 1] - P[b + 1], P[c + 2] - P[b + 2]),
      Math.hypot(P[a] - P[c], P[a + 1] - P[c + 1], P[a + 2] - P[c + 2]));
    const n = Math.max(1, Math.ceil(e / step));
    for (let i = 0; i <= n; i++)
      for (let j = 0; i + j <= n; j++) {
        const u = i / n, v = j / n, w = 1 - u - v;
        cells.add(key(w * P[a] + u * P[b] + v * P[c], w * P[a + 1] + u * P[b + 1] + v * P[c + 1], w * P[a + 2] + u * P[b + 2] + v * P[c + 2]));
      }
  }
  return (x, y, z) => {
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++)
      if (cells.has(key(x + dx * CELL, y + dy * CELL, z + dz * CELL))) return true;
    return false;
  };
}
