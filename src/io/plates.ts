// Several build plates and freely placed parts, laid out the way Bambu Studio does it:
// plates sit in a grid of ceil(√n) columns, one plate size plus a 20% gap apart, rows going
// towards −Y. Bambu project files store each part at its position in that layout.
// Only the selected plate is simulated; parts belong to the plate their centre is over.

import type { MeshData } from '../sim/types';

export const PLATE_GAP = 0.2; // Bambu Studio LOGICAL_PART_PLATE_GAP

/** A placed part: its mesh is centred on x/y = 0 and stands on z = 0; (x, y) is where that centre is. */
export interface SceneObject {
  id: number;
  name: string;
  mesh: MeshData;
  /** footprint half-sizes and height */
  half: [number, number];
  height: number;
  x: number;
  y: number;
}

export interface PlateLayout { n: number; w: number; d: number }

/** Bambu Studio's PartPlateList::compute_colum_count. */
export function plateColumns(n: number) {
  const v = Math.sqrt(n), r = Math.round(v);
  return v > r ? r + 1 : r;
}
export function plateOrigin(i: number, L: PlateLayout): [number, number] {
  const cols = plateColumns(Math.max(1, L.n));
  return [(i % cols) * L.w * (1 + PLATE_GAP), -Math.floor(i / cols) * L.d * (1 + PLATE_GAP)];
}
/** The plate under a point, or -1. */
export function plateAt(x: number, y: number, L: PlateLayout): number {
  for (let i = 0; i < L.n; i++) {
    const [ox, oy] = plateOrigin(i, L);
    if (x >= ox && x <= ox + L.w && y >= oy && y <= oy + L.d) return i;
  }
  return -1;
}
/** Which plate a part is on, and whether it fits inside it. */
export function placement(o: Pick<SceneObject, 'x' | 'y' | 'half'>, L: PlateLayout): { plate: number; inside: boolean } {
  const plate = plateAt(o.x, o.y, L);
  if (plate < 0) return { plate, inside: false };
  const [ox, oy] = plateOrigin(plate, L);
  const e = 1e-3;
  const inside = o.x - o.half[0] >= ox - e && o.x + o.half[0] <= ox + L.w + e && o.y - o.half[1] >= oy - e && o.y + o.half[1] <= oy + L.d + e;
  return { plate, inside };
}

/** Turns a mesh in world coordinates into a part (centred, dropped onto the bed) at its current position. */
export function toObject(m: MeshData, id: number, name: string): SceneObject {
  const p = m.positions.slice();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], p[i + c]); max[c] = Math.max(max[c], p[i + c]); }
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2;
  for (let i = 0; i < p.length; i += 3) { p[i] -= cx; p[i + 1] -= cy; p[i + 2] -= min[2]; }
  return { id, name, mesh: { positions: p, indices: m.indices }, half: [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2], height: max[2] - min[2], x: cx, y: cy };
}

/** The parts on one plate as one mesh, in that plate's own coordinates (what gets simulated). */
export function plateMesh(objs: SceneObject[], plate: number, L: PlateLayout): MeshData | null {
  const on = objs.filter((o) => placement(o, L).plate === plate);
  if (!on.length) return null;
  const [ox, oy] = plateOrigin(plate, L);
  let nv = 0, ni = 0;
  for (const o of on) { nv += o.mesh.positions.length; ni += o.mesh.indices.length; }
  const pos = new Float32Array(nv), idx = new Uint32Array(ni);
  let pv = 0, pi = 0;
  const parts = new Uint32Array(on.length);
  on.forEach((o, k) => {
    parts[k] = pi / 3;
    const base = pv / 3, p = o.mesh.positions, dx = o.x - ox, dy = o.y - oy;
    for (let i = 0; i < p.length; i += 3) { pos[pv++] = p[i] + dx; pos[pv++] = p[i + 1] + dy; pos[pv++] = p[i + 2]; }
    for (const k of o.mesh.indices) idx[pi++] = k + base;
  });
  return { positions: pos, indices: idx, parts };
}

/**
 * Moves parts from one layout to another (another printer, or a project made for another bed):
 * each part keeps its plate and its relative spot on it.
 */
export function relayout(objs: SceneObject[], from: PlateLayout, to: PlateLayout) {
  for (const o of objs) {
    const pl = plateAt(o.x, o.y, from);
    if (pl < 0 || pl >= to.n) continue;
    const [fx, fy] = plateOrigin(pl, from), [tx, ty] = plateOrigin(pl, to);
    o.x = tx + ((o.x - fx) / from.w) * to.w;
    o.y = ty + ((o.y - fy) / from.d) * to.d;
  }
}

/** Puts a group of parts in the middle of a plate, keeping their arrangement. */
export function centreOnPlate(objs: SceneObject[], plate: number, L: PlateLayout) {
  if (!objs.length) return;
  let x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (const o of objs) { x0 = Math.min(x0, o.x - o.half[0]); x1 = Math.max(x1, o.x + o.half[0]); y0 = Math.min(y0, o.y - o.half[1]); y1 = Math.max(y1, o.y + o.half[1]); }
  const [ox, oy] = plateOrigin(plate, L);
  const sx = ox + L.w / 2 - (x0 + x1) / 2, sy = oy + L.d / 2 - (y0 + y1) / 2;
  for (const o of objs) { o.x += sx; o.y += sy; }
}
