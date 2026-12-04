// The brim the slicer would print around a part: its first-layer outline grown outward by the brim width,
// outer edge only (the default "outer brim"), drawn as a flat sheet on the plate.
//
// The outline comes from slicing the mesh in the middle of the first layer; it is filled on a fine grid,
// holes closed, and a distance transform gives every cell its distance from the part.

import * as THREE from 'three';
import type { MeshData } from '../sim/types';

const MAX_CELLS = 1400; // per side: keeps the texture small on big plates

/** The brim as a mesh in the part's own coordinates, or null when there is none. */
export function brimMesh(mesh: MeshData, width: number, firstLayer: number, color: THREE.ColorRepresentation): THREE.Mesh | null {
  if (!(width > 0)) return null;
  const p = mesh.positions, idx = mesh.indices;
  let zmin = Infinity;
  for (let i = 2; i < p.length; i += 3) zmin = Math.min(zmin, p[i]);
  const z = zmin + Math.max(0.05, firstLayer / 2) + 1e-4;

  // segments where the triangles cross the slicing plane
  const seg: number[] = [];
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const pt = (a: number, b: number) => {
    const za = p[3 * a + 2], zb = p[3 * b + 2];
    const t = (z - za) / (zb - za);
    return [p[3 * a] + t * (p[3 * b] - p[3 * a]), p[3 * a + 1] + t * (p[3 * b + 1] - p[3 * a + 1])];
  };
  for (let t = 0; t < idx.length; t += 3) {
    const v = [idx[t], idx[t + 1], idx[t + 2]];
    const cross: number[][] = [];
    for (let k = 0; k < 3; k++) {
      const a = v[k], b = v[(k + 1) % 3];
      if ((p[3 * a + 2] < z) !== (p[3 * b + 2] < z)) cross.push(pt(a, b));
    }
    if (cross.length !== 2) continue;
    seg.push(cross[0][0], cross[0][1], cross[1][0], cross[1][1]);
    for (const [x, y] of cross) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); y0 = Math.min(y0, y); y1 = Math.max(y1, y); }
  }
  if (!seg.length) return null;

  // grid over the outline plus the brim
  const pad = width + 1;
  const cell = Math.max(0.15, (Math.max(x1 - x0, y1 - y0) + 2 * pad) / MAX_CELLS);
  const gx0 = x0 - pad, gy0 = y0 - pad;
  const W = Math.ceil((x1 - x0 + 2 * pad) / cell), H = Math.ceil((y1 - y0 + 2 * pad) / cell);

  // scanline fill (even-odd) of the outline, one row at a time through cell centres
  const rows: number[][] = Array.from({ length: H }, () => []);
  for (let s = 0; s < seg.length; s += 4) {
    const [ax, ay, bx, by] = [seg[s], seg[s + 1], seg[s + 2], seg[s + 3]];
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

  // close holes: anything empty that the outside can't reach belongs to the part (outer brim only)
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

  // distance from the part, in cells (exact Euclidean, Felzenszwalb & Huttenlocher)
  const d2 = edt(outside, W, H);
  const img = new ImageData(W, H);
  for (let r = 0; r < H; r++) {
    for (let c = 0; c < W; c++) {
      const i = r * W + c;
      const d = outside[i] ? Math.sqrt(d2[i]) * cell : 0;
      // flipped rows: canvas row 0 is the top, the plane's v = 1
      const o = ((H - 1 - r) * W + c) * 4;
      img.data[o] = img.data[o + 1] = img.data[o + 2] = 255;
      img.data[o + 3] = d > 0 && d <= width + cell / 2 ? 255 : 0;
    }
  }
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  canvas.getContext('2d')!.putImageData(img, 0, 0);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(W * cell, H * cell),
    new THREE.MeshStandardMaterial({ color, map: tex, alphaTest: 0.5, roughness: 0.75, metalness: 0.05, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -1 }),
  );
  m.position.set(gx0 + (W * cell) / 2, gy0 + (H * cell) / 2, zmin + firstLayer);
  m.name = 'brim';
  return m;
}

/** Squared distance (in cells) of each cell marked in `far` to the nearest cell not marked; 0 elsewhere. */
function edt(far: Uint8Array, W: number, H: number): Float64Array {
  const INF = 1e20;
  const f = new Float64Array(W * H);
  for (let i = 0; i < f.length; i++) f[i] = far[i] ? INF : 0;
  const n = Math.max(W, H);
  const line = new Float64Array(n), out = new Float64Array(n), v = new Int32Array(n), zz = new Float64Array(n + 1);
  const pass = (len: number, get: (k: number) => number, set: (k: number, x: number) => void) => {
    for (let k = 0; k < len; k++) line[k] = get(k);
    let k = 0;
    v[0] = 0; zz[0] = -INF; zz[1] = INF;
    for (let q = 1; q < len; q++) {
      let s = ((line[q] + q * q) - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= zz[k]) { k--; s = ((line[q] + q * q) - (line[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; zz[k] = s; zz[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < len; q++) {
      while (zz[k + 1] < q) k++;
      out[q] = (q - v[k]) * (q - v[k]) + line[v[k]];
    }
    for (let q = 0; q < len; q++) set(q, out[q]);
  };
  for (let c = 0; c < W; c++) pass(H, (r) => f[r * W + c], (r, x) => { f[r * W + c] = x; });
  for (let r = 0; r < H; r++) pass(W, (c) => f[r * W + c], (c, x) => { f[r * W + c] = x; });
  return f;
}
