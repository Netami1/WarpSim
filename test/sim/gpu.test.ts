import assert from 'node:assert/strict';
import { describe, expect, it, vi } from 'vitest';
import { inverse, openGPU, update } from '../../src/sim/gpu';
import { assemble, createAssembler } from '../../src/sim/mechanics';
import { addDiag, buildMultigrid, type Shape } from '../../src/sim/multigrid';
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

it.each([false, true])('encodes both sweep directions and reuses buffers until device loss (packed %s)', async packed => {
  const session = new WarpSession(block(8, 9, 43));
  const settings = abs();
  settings.resolution = 'fast';
  const vm = session.voxels(settings), fe = session.feModel(vm, settings);
  const E = new Float64Array(vm.voxels.length).fill(1);
  const { A } = createAssembler(fe, vm.grid.dx, vm.grid.dz, 0.35, packed)(E, new Float64Array(E.length));
  for (const i of fe.bottom) for (let j = 0; j < 3; j++) addDiag(A, 3 * i + j, 1);

  // Record actual bind groups and dispatches without requiring a GPU in CI.
  type Entry = { binding: number; resource: { buffer: ArrayBuffer } };
  const commands: { code: string; groups: number; order?: Uint32Array }[] = [];
  let code = '', entries: Entry[] = [];
  const pass = {
    setPipeline: (p: { code: string }) => { code = p.code; },
    setBindGroup: (_: number, group: Entry[]) => { entries = group; },
    dispatchWorkgroups(groups: number) {
      const buffer = entries.find(e => e.binding === 6)?.resource.buffer;
      commands.push({ code, groups, order: buffer && new Uint32Array(buffer) });
    },
    end() {},
  };
  let lose!: () => void;
  const writeBuffer = vi.fn((dst: ArrayBuffer, offset: number, src: Float32Array, start = 0, size = src.length) =>
    new Uint8Array(dst, offset).set(new Uint8Array(src.buffer, src.byteOffset + start * 4, size * 4)));
  const device = {
    limits: { maxComputeWorkgroupSizeX: 256, maxComputeInvocationsPerWorkgroup: 128,
      maxComputeWorkgroupsPerDimension: 65535, maxStorageBufferBindingSize: 1 << 27 },
    lost: new Promise<void>(resolve => { lose = resolve; }),
    queue: { writeBuffer, submit() {} },
    createBuffer: vi.fn(({ size }) => Object.assign(new ArrayBuffer(size), {
      async mapAsync() {}, getMappedRange() { return this; }, unmap() {}, destroy() {},
    })),
    createShaderModule: (module: unknown) => module,
    createComputePipeline: ({ compute }: GPUComputePipelineDescriptor) => ({
      ...compute.module, getBindGroupLayout() {},
    }),
    createBindGroup: ({ entries }: { entries: Entry[] }) => entries,
    createCommandEncoder: () => ({
      clearBuffer() {}, beginComputePass: () => pass, copyBufferToBuffer() {}, finish() {},
    }),
    destroy() {},
  };
  vi.stubGlobal('navigator', { gpu: { requestAdapter: async () => ({ requestDevice: async () => device }) } });
  vi.stubGlobal('GPUBufferUsage', {});
  vi.stubGlobal('GPUMapMode', {});
  try {
    const gpu = (await openGPU())!;
    let levels: Shape[] = [];
    const build = () => buildMultigrid(A, fe.nodeIJK, fe.dims, fe.spacing, (shapes, L) => {
      levels = shapes;
      return gpu.accelerate(shapes, L);
    });
    const r = new Float64Array(A.n), z = r.slice();
    await build().apply(r, z);
    const matrices = levels.slice(0, -1).map(level => {
      const call = writeBuffer.mock.calls.find(([, , src]) => src === level.v32);
      assert.ok(call);
      return new Float32Array(call[0]);
    });
    const checkUploads = () => matrices.forEach((data, i) => assert.deepEqual(data, levels[i].v32));
    checkUploads();
    const sweeps = commands.filter(cmd => cmd.order);
    let fused = 0, separate = 0;
    for (const level of levels.slice(0, -1)) {
      const colors: number[][] = Array.from({ length: 8 }, () => []);
      for (let i = 0; i < level.nN; i++) {
        const [x, y, z] = level.ijk.subarray(3 * i, 3 * i + 3);
        colors[x % 2 + 2 * (y % 2) + 4 * (z % 2)].push(i);
      }
      const largest = Math.max(...colors.map(c => c.length));
      if (largest <= 128) {
        fused++;
        for (const cmd of [sweeps.shift()!, sweeps.pop()!]) {
          assert.equal(cmd.groups, 1);
          assert.ok(cmd.code.includes('storageBarrier()'));
          assert.ok(cmd.code.includes(`@workgroup_size(${largest <= 64 ? 64 : 128})`));
          const o = cmd.order!;
          colors.forEach((nodes, i) => assert.deepEqual([...o.subarray(o[i], o[i + 1])], nodes));
          colors.reverse();
        }
      } else {
        separate++;
        for (const nodes of [...colors, ...colors].filter(c => c.length)) {
          for (const cmd of [sweeps.shift()!, sweeps.pop()!]) {
            assert.equal(cmd.groups, Math.ceil(nodes.length / 64));
            assert.deepEqual([...cmd.order!], nodes);
          }
        }
      }
    }
    assert.ok(fused && separate);
    assert.equal(sweeps.length, 0);
    assert.equal(commands.length, 76);
    const allocated = device.createBuffer.mock.calls.length;
    writeBuffer.mockClear();
    build();
    expect(writeBuffer).toHaveBeenCalledOnce(); // coarse inverse only
    addDiag(A, 3 * fe.bottom[0], 2);
    build();
    assert.ok(writeBuffer.mock.calls.length > 2);
    checkUploads();
    // CPU builds consume changes too. The next GPU prepare must catch up.
    addDiag(A, 3 * fe.bottom[1], 3);
    buildMultigrid(A, fe.nodeIJK, fe.dims, fe.spacing);
    build();
    checkUploads();
    // Adjacent and distant changed rows must all reach the GPU.
    for (const i of [...fe.bottom, A.nN - 1]) addDiag(A, 3 * i, 4);
    build();
    checkUploads();
    assert.equal(device.createBuffer.mock.calls.length, allocated);
    // A fresh hierarchy with a 64-lane limit must split even the 84-node colour.
    device.limits.maxComputeInvocationsPerWorkgroup = 64;
    commands.length = 0;
    const other = assemble(fe, vm.grid.dx, vm.grid.dz, 0.35, E, new Float64Array(E.length));
    const next = buildMultigrid(other.A, fe.nodeIJK.slice(), fe.dims, fe.spacing, gpu.accelerate);
    await next.apply(r, z);
    assert.equal(commands.length, 106);
    assert.ok(commands.every(cmd => !cmd.code.includes('storageBarrier()')));
    lose();
    await expect(next.apply(r, z)).rejects.toThrow('device lost');
    expect(build).toThrow('WebGPU unavailable');
  } finally {
    vi.unstubAllGlobals();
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
