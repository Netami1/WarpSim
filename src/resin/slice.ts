// Slices a mesh into layer images (a LayerStack): each layer is the part's cross-section at the middle of
// that layer, filled by the even-odd rule along pixel rows, so closed and nested shells (hollows) come out
// right. Pixels are cured when their centre is inside.
import { meshBounds } from '../sim/voxelize';
import type { MeshData } from '../sim/types';
import type { LayerStack } from './types';

/** Bits a whole stack may use by default (about 50 MB). */
export const STACK_BUDGET_BITS = 4e8;

/**
 * The pixel size for a part: the printer's own pixel, made coarser (never finer) when the part's box would
 * need more than `budget` bits at that size.
 */
export function choosePitch(size: [number, number, number], layerHeight: number, printerPitch: number, budget = STACK_BUDGET_BITS) {
  const layers = Math.max(1, Math.ceil(size[2] / layerHeight));
  const perLayer = budget / layers;
  const fit = Math.sqrt((Math.max(size[0], 1e-3) * Math.max(size[1], 1e-3)) / perLayer);
  return Math.max(printerPitch, fit);
}

/** The empty stack that covers a mesh's box at `pitch` × `layerHeight` (one pixel of margin all round). */
export function stackFor(m: MeshData, pitch: number, layerHeight: number): LayerStack {
  const b = meshBounds(m);
  const nx = Math.max(1, Math.ceil((b.max[0] - b.min[0]) / pitch) + 2);
  const ny = Math.max(1, Math.ceil((b.max[1] - b.min[1]) / pitch) + 2);
  const z0 = Math.max(0, b.min[2]);
  const nLayers = Math.max(1, Math.ceil((b.max[2] - z0) / layerHeight - 1e-6));
  return {
    pitch, layerHeight, nx, ny, stride: Math.ceil(nx / 32), origin: [b.min[0] - pitch, b.min[1] - pitch], z0,
    layers: new Array(nLayers), source: 'model',
  };
}

/**
 * Fills layers [k0, k1) of `stack` from the mesh. Each layer is independent, so callers can split the
 * range across workers and put the pieces together.
 */
export function sliceLayers(m: MeshData, stack: LayerStack, k0 = 0, k1 = stack.layers.length) {
  const P = m.positions, I = m.indices, nT = I.length / 3;
  const { pitch, nx, ny, stride, origin, z0, layerHeight } = stack;
  // triangles in order of their lowest z, swept upward with an active list
  const zlo = new Float32Array(nT), zhi = new Float32Array(nT);
  for (let t = 0; t < nT; t++) {
    const a = P[I[3 * t] * 3 + 2], b = P[I[3 * t + 1] * 3 + 2], c = P[I[3 * t + 2] * 3 + 2];
    zlo[t] = Math.min(a, b, c); zhi[t] = Math.max(a, b, c);
  }
  const order = Array.from({ length: nT }, (_, t) => t).sort((p, q) => zlo[p] - zlo[q]);
  let next = 0;
  let active: number[] = [];
  const rows: number[][] = Array.from({ length: ny }, () => []);
  for (let k = k0; k < k1; k++) {
    // the plane through the layer's middle, nudged off round values so it never runs exactly through a vertex
    const z = z0 + (k + 0.5) * layerHeight + 1.37e-7;
    while (next < nT && zlo[order[next]] <= z) active.push(order[next++]);
    active = active.filter((t) => zhi[t] >= z);
    for (const r of rows) r.length = 0;
    for (const t of active) {
      const ia = I[3 * t] * 3, ib = I[3 * t + 1] * 3, ic = I[3 * t + 2] * 3;
      const pts: number[] = [];
      const edge = (u: number, v: number) => {
        const zu = P[u + 2], zv = P[v + 2];
        if ((zu < z) === (zv < z)) return;
        const f = (z - zu) / (zv - zu);
        pts.push(P[u] + f * (P[v] - P[u]), P[u + 1] + f * (P[v + 1] - P[u + 1]));
      };
      edge(ia, ib); edge(ib, ic); edge(ic, ia);
      if (pts.length !== 4) continue;
      // the segment's crossings with pixel-row centres (half-open in y, so a shared end counts once)
      const [xa, ya, xb, yb] = pts;
      const ylo = Math.min(ya, yb), yhi = Math.max(ya, yb);
      const j0 = Math.max(0, Math.ceil((ylo - origin[1]) / pitch - 0.5));
      const j1 = Math.min(ny - 1, Math.ceil((yhi - origin[1]) / pitch - 0.5) - 1);
      for (let j = j0; j <= j1; j++) {
        const yc = origin[1] + (j + 0.5) * pitch;
        rows[j].push(xa + ((yc - ya) / (yb - ya)) * (xb - xa));
      }
    }
    const bits = new Uint32Array(stride * ny);
    for (let j = 0; j < ny; j++) {
      const xs = rows[j];
      if (xs.length < 2) continue;
      xs.sort((p, q) => p - q);
      for (let s = 0; s + 1 < xs.length; s += 2) {
        const i0 = Math.max(0, Math.ceil((xs[s] - origin[0]) / pitch - 0.5));
        const i1 = Math.min(nx - 1, Math.ceil((xs[s + 1] - origin[0]) / pitch - 0.5) - 1);
        if (i1 >= i0) setRun(bits, j * stride, i0, i1);
      }
    }
    stack.layers[k] = bits;
  }
  return stack;
}

/** Sets bits i0..i1 (inclusive) of the row starting at word `row`. */
function setRun(bits: Uint32Array, row: number, i0: number, i1: number) {
  let w = i0 >>> 5;
  const wEnd = i1 >>> 5;
  if (w === wEnd) { bits[row + w] |= maskBetween(i0 & 31, i1 & 31); return; }
  bits[row + w] |= maskBetween(i0 & 31, 31);
  for (w++; w < wEnd; w++) bits[row + w] = 0xffffffff;
  bits[row + wEnd] |= maskBetween(0, i1 & 31);
}
/** Bits 0..n-1 set. */
const lowMask = (n: number) => (n >= 32 ? 0xffffffff : ((1 << n) >>> 0) - 1);
/** Bits a..b (inclusive) set. */
const maskBetween = (a: number, b: number) => (lowMask(b + 1) & ~lowMask(a)) >>> 0;

/** Slices the whole mesh in this thread. */
export function sliceMesh(m: MeshData, layerHeight: number, pitch: number): LayerStack {
  return sliceLayers(m, stackFor(m, pitch, layerHeight));
}

export function isCured(s: LayerStack, k: number, i: number, j: number) {
  if (i < 0 || j < 0 || i >= s.nx || j >= s.ny) return false;
  return ((s.layers[k][j * s.stride + (i >>> 5)] >>> (i & 31)) & 1) === 1;
}

/** Cured pixels in a layer. */
export function curedCount(bits: Uint32Array) {
  let n = 0;
  for (let w = 0; w < bits.length; w++) {
    let v = bits[w] - ((bits[w] >>> 1) & 0x55555555);
    v = (v & 0x33333333) + ((v >>> 2) & 0x33333333);
    n += (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24;
  }
  return n;
}

/** A layer's cured area, mm². */
export function layerArea(s: LayerStack, k: number) {
  return curedCount(s.layers[k]) * s.pitch * s.pitch;
}
