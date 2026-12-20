import assert from 'node:assert/strict';
import { describe, expect, it, vi } from 'vitest';
import { inverse, update } from '../../src/sim/gpu';
import { createCompute } from '../../src/sim/compute';
import { WarpSession } from '../../src/sim/warp';
import { block } from '../../src/io/samples';
import { abs } from './helpers';

it('inverts the coarse matrix and uploads only changed float32 ranges', () => {
  // Check the full product (L L^T) inverse, including structural zeros and
  // nonzero scratch data left behind by a previous solve.
  for (const n of [1, 3, 16, 37]) {
    const L = Float64Array.from({ length: n * n }, (_, k) => {
      const i = Math.floor(k / n),
        j = k % n;
      return i === j ? 2 + i / n : j < i && (i + j) % 3 ? Math.cos(k) * 0.15 : 0;
    });
    const out = new Float64Array(n * n).fill(NaN);
    inverse(L, n, out);
    const a = new Float64Array(n * n);
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) for (let k = 0; k < n; k++) a[i * n + j] += L[i * n + k] * L[j * n + k];
    for (let i = 0; i < n; i++)
      for (let j = 0; j < n; j++) {
        let v = 0;
        for (let k = 0; k < n; k++) v += a[i * n + k] * out[k * n + j];
        assert.ok(Math.abs(v - Number(i === j)) < 1e-12);
      }
  }
  for (const Type of [Float32Array, Float64Array]) {
    const src = new Type(4096 * 8 + 7),
      dst = new Float32Array(src.length),
      device = dst.slice();
    function upload(fresh = false) {
      const spans = update(src, dst, fresh);
      for (const [start, end] of spans) device.set(dst.subarray(start, end), start);
      assert.deepEqual(device, Float32Array.from(src));
      return spans.length;
    }
    assert.equal(upload(true), 1);
    assert.equal(upload(), 0);
    src[0] = 1 / 3;
    src[4095] = 1;
    src[4096] = 2;
    src[src.length - 1] = 7;
    assert.equal(upload(), 2);
    assert.equal(upload(), 0);
    src.fill(0);
    assert.equal(upload(), 2);
  }
});

describe('mechanics fallback', () => {
  function fixture() {
    const session = new WarpSession(block(20, 20, 20));
    const settings = abs();
    const voxels = session.voxels(settings);
    vi.spyOn(session, 'voxels').mockReturnValue({ ...voxels, voxels: new Int32Array(6000) });
    const cpu = vi.spyOn(session, 'run').mockReturnValue({} as ReturnType<WarpSession['run']>);
    return { session, settings, cpu };
  }

  it('skips device acquisition on CPU only and small meshes', async () => {
    const { session, settings, cpu } = fixture();
    const open = vi.fn(async () => null);
    const run = createCompute(open);
    await run(session, { ...settings, compute: 'cpu' });
    vi.mocked(session.voxels).mockRestore();
    await run(session, { ...settings, resolution: 'fast' });
    expect(open).not.toHaveBeenCalled();
    expect(cpu).toHaveBeenCalledTimes(2);
  });

  it('caches unavailable adapters', async () => {
    const { session, settings, cpu } = fixture();
    const open = vi.fn(async () => null);
    const run = createCompute(open);
    await run(session, settings);
    await run(session, settings);
    expect(open).toHaveBeenCalledOnce();
    expect(cpu).toHaveBeenCalledTimes(2);
  });

  it('restarts the entire sweep on CPU after a failed GPU solve', async () => {
    const { session, settings, cpu } = fixture();
    const close = vi.fn();
    const run = createCompute(async () => ({ close, accelerate: vi.fn() }));
    const failed = vi.spyOn(session, 'runAccelerated').mockRejectedValue(Error('device lost'));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const result = await run(session, settings, undefined, false, [60, 45]);
      expect(result.backend).toBe('CPU');
      expect(cpu).toHaveBeenCalledWith(settings, undefined, false, [60, 45]);
      await run(session, settings);
      expect(close).toHaveBeenCalledOnce();
      expect(failed).toHaveBeenCalledOnce();
    } finally {
      warn.mockRestore();
    }
  });
});

it('rejects a corrupt preconditioner even if PCG reports an early exit', async () => {
  const session = new WarpSession(block(60, 60, 2));
  const settings = abs();
  settings.resolution = 'fast';
  settings.calib.creepSubsteps = 1;
  const broken = vi.fn(async (_r: Float64Array, z: Float64Array) => { z.fill(NaN); });
  await expect(session.runAccelerated(() => broken, settings, undefined, false)).rejects.toThrow('missed tolerance');
  expect(broken).toHaveBeenCalled();
});
