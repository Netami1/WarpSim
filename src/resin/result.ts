// What a resin run gives the UI: the layer stack and per-layer numbers drawn from it.
import { layerArea } from './slice';
import type { LayerStack, ResinSettings } from './types';

export interface ResinRun {
  stack: LayerStack;
  /** cured area of each layer, mm² */
  areas: Float64Array;
  /** the layer with the largest area */
  peakLayer: number;
  printTime: number;
}

/** Seconds per layer: settle, expose, lift and come back down. */
export function layerTime(s: ResinSettings, bottom: boolean) {
  const travel = s.liftDistance > 0 ? (s.liftDistance / Math.max(1, s.liftSpeed) + s.liftDistance / Math.max(1, s.retractSpeed)) * 60 : 2;
  return s.waitBefore + (bottom ? s.bottomExposure : s.exposure) + travel;
}

export function resinRun(stack: LayerStack, s: ResinSettings): ResinRun {
  const n = stack.layers.length;
  const areas = new Float64Array(n);
  let peakLayer = 0, printTime = 0;
  for (let k = 0; k < n; k++) {
    areas[k] = layerArea(stack, k);
    if (areas[k] > areas[peakLayer]) peakLayer = k;
    printTime += layerTime(s, k < s.bottomLayers);
  }
  return { stack, areas, peakLayer, printTime };
}

/** RGBA pixels of layer `k` for drawing: cured pixels in `rgb`, the rest clear. Row 0 is the lowest y. */
export function layerRGBA(stack: LayerStack, k: number, rgb: [number, number, number] = [79, 195, 247]) {
  const { nx, ny, stride } = stack, bits = stack.layers[k];
  const out = new Uint8Array(nx * ny * 4);
  for (let j = 0; j < ny; j++)
    for (let i = 0; i < nx; i++) {
      if (!((bits[j * stride + (i >>> 5)] >>> (i & 31)) & 1)) continue;
      const o = 4 * (j * nx + i);
      out[o] = rgb[0]; out[o + 1] = rgb[1]; out[o + 2] = rgb[2]; out[o + 3] = 235;
    }
  return out;
}
