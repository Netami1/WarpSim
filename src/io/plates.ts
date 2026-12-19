// Several build plates and freely placed parts, laid out the way Bambu Studio does it:
// plates sit in a grid of ceil(√n) columns, one plate size plus a 20% gap apart, rows going
// towards −Y. Bambu project files store each part at its position in that layout.
// Only the selected plate is simulated; parts belong to the plate their centre is over.

import type { MeshData, ObjectProcess, SimSettings } from '../sim/types';
import type { DrainHole, PartHollow } from '../resin/partcut';
import { cleanRotation, IDENTITY, rotateMesh, type Mat3 } from './orient';

export const PLATE_GAP = 0.2; // Bambu Studio LOGICAL_PART_PLATE_GAP

/** A placed part: its mesh is centred on x/y = 0 and stands on z = 0; (x, y) is where that centre is. */
export interface SceneObject {
  process?: ObjectProcess;
  /** Original 3MF fields, kept separate from session edits. */
  importedProcess?: Readonly<ObjectProcess>;
  id: number;
  name: string;
  mesh: MeshData;
  /** footprint half-sizes and height */
  half: [number, number];
  height: number;
  x: number;
  y: number;
  /** the part as loaded (file or project coordinates): what turning it starts from */
  base: MeshData;
  /** how the part is turned from `base` */
  rot: Mat3;
  /** uniform scale from `base` (1 or absent: as loaded); mesh = scale·rot·base, centred and on the bed */
  scale?: number;
  /** resin mode: how far the part is raised off the plate on its supports, mm (0 or absent: on the plate) */
  lift?: number;
  /** resin mode: triangles of `mesh` (the same in every turn of it) on the side to keep free of support marks */
  clean?: number[];
  /** triangles of `mesh` (the same in every turn of it) marked to face the plate: where supports are welcome */
  toPlate?: number[];
  /** resin mode: hollowed, with walls this thick (the cavity's surface in `base`'s frame once made) */
  hollow?: PartHollow;
  /** resin mode: drain holes placed by hand, in `base`'s frame */
  holes?: DrainHole[];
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
export function toObject(m: MeshData, id: number, name: string, process?: ObjectProcess): SceneObject {
  const p = m.positions.slice();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], p[i + c]); max[c] = Math.max(max[c], p[i + c]); }
  const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2;
  for (let i = 0; i < p.length; i += 3) { p[i] -= cx; p[i + 1] -= cy; p[i + 2] -= min[2]; }
  return { id, name, process: process && { ...process }, importedProcess: process, mesh: { positions: p, indices: m.indices }, half: [(max[0] - min[0]) / 2, (max[1] - min[1]) / 2], height: max[2] - min[2], x: cx, y: cy, base: m, rot: IDENTITY.slice() };
}

export function resetObjectProcess(o: SceneObject, source: 'defaults' | 'file') {
  o.process = source === 'file' && o.importedProcess ? { ...o.importedProcess } : undefined;
}

/** Resolve overrides in plateMesh order, leaving the project's defaults intact. */
export function plateSettings(s: SimSettings, objs: SceneObject[], plate: number, L: PlateLayout): SimSettings {
  const on = objs.filter(o => placement(o, L).plate === plate);
  if (!on.some(o => o.process)) return s;
  const process = { ...s.process };
  if (on.length === 1) Object.assign(process, on[0].process);
  else process.byPart = on.map(o => ({ ...o.process }));
  return { ...s, process };
}

export const SCALE_MIN = 0.1, SCALE_MAX = 10;

/** A mesh scaled by s about the origin (a copy; the same mesh when s is 1). */
export function scaleMesh(m: MeshData, s: number): MeshData {
  if (s === 1) return m;
  const p = m.positions, out = new Float32Array(p.length);
  for (let i = 0; i < p.length; i++) out[i] = p[i] * s;
  return { positions: out, indices: m.indices };
}

/** The part as loaded, at its scale (not turned): what hollowing and an unturned export start from. */
export function scaledBase(o: SceneObject): MeshData {
  return scaleMesh(o.base, o.scale ?? 1);
}

/**
 * Turns a part to `rot` (from how it was loaded), at its scale. It turns about its own centre, drops
 * onto the bed (lowest point at z = 0) and stays on its plate: moved back inside the plate when it
 * now sticks out, if it fits.
 */
export function orientObject(o: SceneObject, rot: Mat3, L: PlateLayout) {
  const before = placement(o, L).plate;
  const t = toObject(scaleMesh(rotateMesh(o.base, cleanRotation(rot)), o.scale ?? 1), o.id, o.name);
  o.rot = cleanRotation(rot);
  o.mesh = t.mesh; o.half = t.half; o.height = t.height;
  if (before >= 0) keepOnPlate(o, before, L);
}

/** Scales a part to s (1 = as loaded) about its own centre, keeping its turn; it stays on the bed and on its plate. */
export function scaleObject(o: SceneObject, s: number, L: PlateLayout) {
  o.scale = Math.min(SCALE_MAX, Math.max(SCALE_MIN, s));
  if (o.scale === 1) delete o.scale;
  orientObject(o, o.rot, L);
}

/** The part's size (footprint and height, on its supports when raised) against a build volume w × d × h. */
export function buildFit(o: Pick<SceneObject, 'half' | 'height' | 'lift'>, w: number, d: number, h: number, lifted = false) {
  const size: [number, number, number] = [2 * o.half[0], 2 * o.half[1], o.height + (lifted ? (o.lift ?? 0) : 0)];
  const e = 1e-3;
  return { size, fits: size[0] <= w + e && size[1] <= d + e && size[2] <= h + e };
}

/** Moves a part just far enough to lie inside plate `plate`; one wider than the plate is centred on it. */
export function keepOnPlate(o: SceneObject, plate: number, L: PlateLayout) {
  const [ox, oy] = plateOrigin(plate, L);
  const fit = (c: number, h: number, lo: number, w: number) => (2 * h >= w ? lo + w / 2 : Math.min(Math.max(c, lo + h), lo + w - h));
  o.x = fit(o.x, o.half[0], ox, L.w);
  o.y = fit(o.y, o.half[1], oy, L.d);
}

/**
 * The parts on one plate as one mesh, in that plate's own coordinates (what gets simulated). `inner` gives a part's
 * extra shells in its mesh frame (a hollow's cavity, facing in), added after the part's own triangles.
 */
export function plateMesh(objs: SceneObject[], plate: number, L: PlateLayout, lifted = false, inner?: (o: SceneObject) => MeshData | null): MeshData | null {
  const on = objs.filter((o) => placement(o, L).plate === plate);
  if (!on.length) return null;
  const [ox, oy] = plateOrigin(plate, L);
  const shells = on.map((o) => [o.mesh, ...(inner ? [inner(o)].filter((m): m is MeshData => !!m) : [])]);
  let nv = 0, ni = 0;
  for (const s of shells) for (const m of s) { nv += m.positions.length; ni += m.indices.length; }
  const pos = new Float32Array(nv), idx = new Uint32Array(ni);
  let pv = 0, pi = 0;
  const parts = new Uint32Array(on.length);
  on.forEach((o, k) => {
    parts[k] = pi / 3;
    const dx = o.x - ox, dy = o.y - oy, dz = lifted ? (o.lift ?? 0) : 0;
    for (const m of shells[k]) {
      const base = pv / 3, p = m.positions;
      for (let i = 0; i < p.length; i += 3) { pos[pv++] = p[i] + dx; pos[pv++] = p[i + 1] + dy; pos[pv++] = p[i + 2] + dz; }
      for (const q of m.indices) idx[pi++] = q + base;
    }
  });
  return { positions: pos, indices: idx, parts };
}

/**
 * Triangles of a plate's mesh (made by plateMesh from the same parts and layout, `parts` its first triangle of
 * each part) that `pick` marks on its part: a part's own triangle t is the plate's parts[k] + t.
 */
export function plateMarks(objs: SceneObject[], plate: number, L: PlateLayout, parts: ArrayLike<number> | undefined, pick: (o: SceneObject) => number[] | undefined): number[] {
  const on = objs.filter((o) => placement(o, L).plate === plate), out: number[] = [];
  on.forEach((o, k) => {
    const m = pick(o), nt = o.mesh.indices.length / 3, b = parts ? parts[k] : 0;
    if (m && (parts || k === 0)) for (const t of m) if (t < nt) out.push(b + t);
  });
  return out;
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
