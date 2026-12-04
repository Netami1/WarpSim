// Draws the brim the slicer would print around a part: its first-layer outline grown outward by the brim
// width, outer edge only (Bambu's auto and outer brims), as a flat sheet on the plate. Which width a part
// gets (auto brim per part, a set width, or none) is decided in sim/autobrim.ts, the same as the simulation.

import * as THREE from 'three';
import { brimWidthFor, firstLayer } from '../sim/autobrim';
import type { MeshData, SimSettings } from '../sim/types';

/** The brim as a mesh in the part's own coordinates, or null when the part gets none. */
export function brimMesh(mesh: MeshData, s: SimSettings, color: THREE.ColorRepresentation): THREE.Mesh | null {
  const fl0 = s.process.firstLayerHeight > 0 ? s.process.firstLayerHeight : 0.2;
  const width = brimWidthFor(s.process.brimType === 'auto' ? firstLayer(mesh, fl0, 0, 600) : null, s);
  if (!(width > 0)) return null;
  const fl = firstLayer(mesh, fl0, width + 1, 1400);
  if (!fl) return null;
  const { inside, W, H, cell } = fl;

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
      const o = ((H - 1 - r) * W + c) * 4; // canvas row 0 is the top (the plane's v = 1)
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
  m.position.set(fl.x0 + (W * cell) / 2, fl.y0 + (H * cell) / 2, fl.zmin + fl0);
  m.name = 'brim';
  m.userData.width = width;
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
