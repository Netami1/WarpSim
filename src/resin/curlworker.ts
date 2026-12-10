// Resin curl worker: voxelizes the part and follows its cure shrinkage through the print (curl.ts).
import { solveCurl, type CurlResult } from './curl';
import type { ResinSettings } from './types';

export interface CurlRequest { positions: Float32Array; indices: Uint32Array; settings: ResinSettings }
export type CurlReply = { type: 'progress'; f: number } | { type: 'done'; result: CurlResult | null } | { type: 'error'; message: string };

self.onmessage = (ev: MessageEvent<CurlRequest>) => {
  const post = (m: CurlReply, tr: Transferable[] = []) => (self as unknown as Worker).postMessage(m, tr);
  try {
    const { positions, indices, settings } = ev.data;
    const result = solveCurl({ P: positions, I: indices }, settings, (f) => post({ type: 'progress', f }));
    post({ type: 'done', result }, result ? [result.dispPlate.buffer, result.dispFree.buffer, result.dispPost.buffer, result.voxels.buffer, result.nodes.buffer] : []);
  } catch (e) {
    post({ type: 'error', message: (e as Error).message });
  }
};
