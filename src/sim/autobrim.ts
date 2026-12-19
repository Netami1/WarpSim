// Which brim each part gets: Bambu Studio's rules, so WarpSim simulates and draws what the slicer would print.
//
// Auto brim (Bambu Studio, src/libslic3r/Brim.cpp, configBrimWidthByVolumeGroups): the width comes from how
// tall the part is against how stiff its first layer is (second moment of area), times the fastest print
// speed. Tall, narrow parts get a brim; low or wide ones get none. Material only enters as an adhesion
// factor (PETG / PCTG 2, TPU 0.5, else 1). Widths under 5 mm are dropped, over 18 mm capped, no wider than
// the part's own footprint, and rounded down to whole brim loops.

import type { MeshData, SimSettings } from './types';

export type BrimType = SimSettings['process']['brimType'];

/** Empty cells reachable from the edge of the layer, excluding enclosed holes. */
export function exterior(inside: Uint8Array, W: number, H: number) {
  const outside = new Uint8Array(W * H);
  const stack: number[] = [];
  const seed = (i: number) => { if (!inside[i] && !outside[i]) { outside[i] = 1; stack.push(i); } };
  for (let c = 0; c < W; c++) { seed(c); seed((H - 1) * W + c); }
  for (let r = 0; r < H; r++) { seed(r * W); seed(r * W + W - 1); }
  while (stack.length) {
    const i = stack.pop()!, c = i % W, r = (i - c) / W;
    if (c > 0) seed(i - 1);
    if (c < W - 1) seed(i + 1);
    if (r > 0) seed(i - W);
    if (r < H - 1) seed(i + W);
  }
  return outside;
}

/** The first layer of a mesh, filled on a grid: a slice through the middle of the first layer. */
export interface FirstLayer {
  inside: Uint8Array;
  W: number; H: number;
  cell: number;
  /** grid corner (mm) */
  x0: number; y0: number;
  zmin: number;
  /** height of the part (mm) */
  height: number;
}

/** Fills the first-layer cross-section of the triangles [t0, t1) (all when omitted) on a grid of at most `maxCells` per side. */
export function firstLayer(mesh: MeshData, layerHeight: number, pad: number, maxCells: number, t0 = 0, t1 = mesh.indices.length / 3): FirstLayer | null {
  const p = mesh.positions, idx = mesh.indices;
  let zmin = Infinity, zmax = -Infinity;
  for (let t = 3 * t0; t < 3 * t1; t++) { const z = p[3 * idx[t] + 2]; if (z < zmin) zmin = z; if (z > zmax) zmax = z; }
  if (!Number.isFinite(zmin)) return null;
  const z = zmin + Math.max(0.05, layerHeight / 2) + 1e-4;

  const seg: number[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let t = t0; t < t1; t++) {
    const v = [idx[3 * t], idx[3 * t + 1], idx[3 * t + 2]];
    const cross: number[] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3];
      const za = p[3 * a + 2], zb = p[3 * b + 2];
      if ((za < z) === (zb < z)) continue;
      const f = (z - za) / (zb - za);
      cross.push(p[3 * a] + f * (p[3 * b] - p[3 * a]), p[3 * a + 1] + f * (p[3 * b + 1] - p[3 * a + 1]));
    }
    if (cross.length !== 4) continue;
    seg.push(...cross);
    x0 = Math.min(x0, cross[0], cross[2]); x1 = Math.max(x1, cross[0], cross[2]);
    y0 = Math.min(y0, cross[1], cross[3]); y1 = Math.max(y1, cross[1], cross[3]);
  }
  if (!seg.length) return null;

  const cell = Math.max(0.15, (Math.max(x1 - x0, y1 - y0) + 2 * pad) / maxCells);
  const gx0 = x0 - pad - cell, gy0 = y0 - pad - cell;
  const W = Math.ceil((x1 - x0 + 2 * pad) / cell) + 2, H = Math.ceil((y1 - y0 + 2 * pad) / cell) + 2;
  // scanline fill (even-odd) through the cell centres
  const rows: number[][] = Array.from({ length: H }, () => []);
  for (let s = 0; s < seg.length; s += 4) {
    const ax = seg[s], ay = seg[s + 1], bx = seg[s + 2], by = seg[s + 3];
    if (ay === by) continue;
    const lo = Math.min(ay, by), hi = Math.max(ay, by);
    const r0 = Math.max(0, Math.ceil((lo - gy0) / cell - 0.5)), r1 = Math.min(H - 1, Math.floor((hi - gy0) / cell - 0.5));
    for (let r = r0; r <= r1; r++) {
      const y = gy0 + (r + 0.5) * cell;
      if (y < lo || y >= hi) continue;
      rows[r].push(ax + ((y - ay) / (by - ay)) * (bx - ax));
    }
  }
  const inside = new Uint8Array(W * H);
  rows.forEach((xs, r) => {
    xs.sort((a, b) => a - b);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      const c0 = Math.max(0, Math.ceil((xs[k] - gx0) / cell - 0.5)), c1 = Math.min(W - 1, Math.floor((xs[k + 1] - gx0) / cell - 0.5));
      for (let c = c0; c <= c1; c++) inside[r * W + c] = 1;
    }
  });
  return { inside, W, H, cell, x0: gx0, y0: gy0, zmin, height: zmax - zmin };
}

/** Area, bounding box and second moments (about the centroid) of a filled first layer. */
export function sectionProps(fl: FirstLayer) {
  const { inside, W, H, cell } = fl;
  let n = 0, sx = 0, sy = 0, sxx = 0, syy = 0;
  let c0 = W, c1 = -1, r0 = H, r1 = -1;
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      if (!inside[r * W + c]) continue;
      n++; sx += c; sy += r; sxx += c * c; syy += r * r;
      if (c < c0) c0 = c; if (c > c1) c1 = c; if (r < r0) r0 = r; if (r > r1) r1 = r;
    }
  }
  if (!n) return null;
  const a = cell * cell, cx = sx / n, cy = sy / n;
  // Ixx = ∫ y² dA, Iyy = ∫ x² dA about the centroid; each cell adds its own cell⁴/12
  const Ixx = (syy - n * cy * cy) * a * a + (n * a * a) / 12;
  const Iyy = (sxx - n * cx * cx) * a * a + (n * a * a) / 12;
  return {
    area: n * a, Ixx, Iyy,
    bboxX: (c1 - c0 + 1) * cell, bboxY: (r1 - r0 + 1) * cell,
    x0: fl.x0 + c0 * cell, y0: fl.y0 + r0 * cell, x1: fl.x0 + (c1 + 1) * cell, y1: fl.y0 + (r1 + 1) * cell,
  };
}

export function adhesionCoeff(filamentType: string) {
  if (/^(PETG|PCTG)/i.test(filamentType)) return 2;
  if (/^TPU/i.test(filamentType)) return 0.5;
  return 1;
}

/** Bambu Studio's auto brim width (mm) for a part, from its first layer and height. */
export function autoBrimWidth(props: { Ixx: number; Iyy: number; bboxX: number; bboxY: number }, height: number, maxSpeed: number, adhesion: number, lineWidth: number) {
  const { Ixx, Iyy, bboxX, bboxY } = props;
  const thermalLength = Math.hypot(bboxX, bboxY);
  const heightToArea = Math.max((height / Ixx) * bboxY, (height / Iyy) * bboxX) * (height / 1920);
  let w = adhesion * Math.min(Math.min(Math.max(heightToArea * maxSpeed, 0), 18), 1.5 * thermalLength);
  if (w < 5 && w < 1.5 * thermalLength) w = 0; // small brims are left out
  if (w > 18) w = 18;
  w = Math.min(w, Math.max(bboxX, bboxY)); // no wider than the part
  return Math.floor(w / lineWidth / 2) * lineWidth * 2; // whole brim loops
}

/** The brim width a part gets from the settings: auto (Bambu's rule), the set width, or none. */
export function brimWidthFor(fl: FirstLayer | null, s: SimSettings): number {
  const t = s.process.brimType;
  if (t === 'none') return 0;
  if (t !== 'auto') return s.process.brimWidth;
  if (!fl) return 0;
  const props = sectionProps(fl);
  if (!props) return 0;
  return autoBrimWidth(props, fl.height, s.process.maxSpeed, adhesionCoeff(s.filamentType), s.process.lineWidth);
}

export interface PartBrim { part: number; type: BrimType; width: number; x0: number; y0: number; x1: number; y1: number }

/** Each part of a (plate) mesh with the brim it gets and its first-layer bounding box. */
export function partBrims(mesh: MeshData, s: SimSettings): PartBrim[] {
  const nT = mesh.indices.length / 3;
  const starts = mesh.parts && mesh.parts.length ? Array.from(mesh.parts) : [0];
  const out: PartBrim[] = [];
  starts.forEach((t0, i) => {
    const t1 = i + 1 < starts.length ? starts[i + 1] : nT;
    const fl = firstLayer(mesh, s.process.firstLayerHeight, 0, 600, t0, t1);
    const props = fl && sectionProps(fl);
    if (!fl || !props) return;
    const local = s.process.byPart?.[i];
    const width = brimWidthFor(fl, local ? { ...s, process: { ...s.process, ...local } } : s);
    if (width > 0) out.push({ part: i, type: local?.brimType ?? s.process.brimType, width, x0: props.x0, y0: props.y0, x1: props.x1, y1: props.y1 });
  });
  return out;
}

/** Fastest print speed of a process, the way Bambu Studio picks it for the auto brim (250 mm/s when unknown). */
export function maxPrintSpeed(...speeds: (number | undefined)[]) {
  const m = Math.max(0, ...speeds.filter((v): v is number => typeof v === 'number' && Number.isFinite(v)));
  return m > 0 ? m : 250;
}
