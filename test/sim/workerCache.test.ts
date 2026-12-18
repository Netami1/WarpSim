import { expect, it, vi } from 'vitest';
import { plate } from '../../src/io/samples';
import type { MeshData } from '../../src/sim/types';

vi.mock('../../src/sim/warp', () => ({
  WarpSession: class {
    constructor(public mesh: MeshData) {}
    run() { return this.mesh; }
  },
}));

it('reuses identical clones but invalidates a worker session on any mesh change', async () => {
  let result: MeshData | undefined;
  const worker = { postMessage: (m: { result: MeshData }) => { result = m.result; } };
  vi.stubGlobal('self', worker);
  try {
    await import('../../src/sim/worker');
    const simulate = (mesh: MeshData) => {
      self.onmessage!({ data: { type: 'simulate', mesh: structuredClone(mesh) } } as MessageEvent);
      return result;
    };
    const first = simulate(plate(24, 12, 2));
    expect(first).toBeDefined();
    expect(simulate(plate(24, 12, 2))).toBe(first);
    const mesh = plate(24, 24, 2);
    const second = simulate(mesh);
    expect(second).toEqual(mesh);
    mesh.indices.reverse();
    expect(simulate(mesh)).toEqual(mesh);
    mesh.parts = new Uint32Array([0, 4]);
    expect(simulate(mesh)).toEqual(mesh);
  } finally { vi.unstubAllGlobals(); }
});
