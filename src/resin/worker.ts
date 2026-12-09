// Resin worker: slices a range of layers of a mesh into bitmaps.
import type { MeshData } from '../sim/types';
import { sliceLayers } from './slice';
import type { LayerStack } from './types';

export interface SliceRequest { id: number; mesh: MeshData; stack: Omit<LayerStack, 'layers'>; nLayers: number; k0: number; k1: number }
export interface SliceReply { id: number; k0: number; layers: Uint32Array[] }

self.onmessage = (ev: MessageEvent<SliceRequest>) => {
  const { id, mesh, stack, nLayers, k0, k1 } = ev.data;
  const s: LayerStack = { ...stack, layers: new Array(nLayers) };
  sliceLayers(mesh, s, k0, k1);
  const layers = s.layers.slice(k0, k1);
  (self as unknown as Worker).postMessage({ id, k0, layers } satisfies SliceReply, layers.map((l) => l.buffer));
};
