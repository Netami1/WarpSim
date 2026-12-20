import { expect, it, vi } from 'vitest';
import { plate } from '../../src/io/samples';
import type { MeshData } from '../../src/sim/types';

vi.mock('../../src/sim/warp', () => ({
  WarpSession: class {
    constructor(public mesh: MeshData) {}
    run() { return { mesh: this.mesh }; }
  },
}));

it('reuses identical clones but invalidates a worker session on any mesh change', async () => {
  const replies = new Map<number, (mesh: MeshData) => void>();
  const worker = { postMessage: (m: { id: number; type: string; result: { mesh: MeshData } }) => {
    if (m.type === 'simulate') replies.get(m.id)!(m.result.mesh);
  } };
  vi.stubGlobal('self', worker);
  try {
    await import('../../src/sim/worker');
    let id = 0;
    const simulate = (mesh: MeshData) => new Promise<MeshData>(resolve => {
      replies.set(++id, resolve);
      self.onmessage!({ data: { id, type: 'simulate', settings: { compute: 'cpu' }, mesh: structuredClone(mesh) } } as MessageEvent);
    });
    // Submit both before either reply to exercise the asynchronous worker queue.
    const [first, clone] = await Promise.all([simulate(plate(24, 12, 2)), simulate(plate(24, 12, 2))]);
    expect(first).toBeDefined();
    expect(clone).toBe(first);
    const mesh = plate(24, 24, 2);
    const second = await simulate(mesh);
    expect(second).toEqual(mesh);
    mesh.indices.reverse();
    expect(await simulate(mesh)).toEqual(mesh);
    mesh.parts = new Uint32Array([0, 4]);
    expect(await simulate(mesh)).toEqual(mesh);
  } finally { vi.unstubAllGlobals(); }
});
