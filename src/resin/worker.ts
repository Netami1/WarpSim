// Resin worker: slices a range of layers at the analysis pixel and returns what each layer says (LayerFacts).
import { factBuffers, scanStack, type Grid, type LayerFacts } from './layerscan';

export interface ScanRequest { id: number; soup: Float32Array; grid: Grid; reach: number; k0: number; k1: number; gaps: Uint8Array }
export interface ScanReply { id: number; k0: number; facts: LayerFacts[] }

self.onmessage = (ev: MessageEvent<ScanRequest>) => {
  const { id, soup, grid, reach, k0, k1, gaps } = ev.data;
  const facts = scanStack({ P: soup, I: null }, grid, reach, k0, k1, gaps);
  (self as unknown as Worker).postMessage({ id, k0, facts } satisfies ScanReply, facts.flatMap(factBuffers));
};
