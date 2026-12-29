import { afterEach, expect, it, vi } from 'vitest';
import { plateMesh, toObject } from '../../src/io/plates';
import { block, plate, tray } from '../../src/io/samples';
import { runThermal } from '../../src/sim/thermal';
import * as step from '../../src/sim/thermalStep';
import { computeFill, voxelizePlate } from '../../src/sim/voxelize';
import { abs, pla } from './helpers';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function pair() {
  const a = toObject(block(12, 8, 3), 0, 'short'), b = toObject(block(7, 7, 6), 1, 'tall');
  a.x = 20; b.x = 42; a.y = b.y = 20;
  return plateMesh([a, b], 0, { n: 1, w: 100, d: 100 })!;
}

// Include the raw bits of every array, even unprinted cells containing NaNs.
function bits(value: unknown): unknown {
  if (ArrayBuffer.isView(value)) return new Uint8Array(value.buffer, value.byteOffset, value.byteLength);
  if (Array.isArray(value)) return value.map(bits);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, bits(v)]));
  return value;
}

it('falls back when WebAssembly memory creation fails', () => {
  const s = pla(), vm = voxelizePlate(block(6, 6, 2), 2, 0.6);
  const fill = computeFill(vm, s.process);
  // Hold any idle kernel so this run must allocate.
  const held = step.thermalBuffers(2, 1, 2);
  const memory = vi.spyOn(WebAssembly, 'Memory').mockImplementation(function () { throw new RangeError(); });
  const result = runThermal(vm, fill, s);
  expect(memory).toHaveBeenCalledOnce();
  memory.mockRestore();
  held.release();
  expect(bits(result)).toStrictEqual(bits(runThermal(vm, fill, s)));
});

it('reuses worker memory without keeping deposition or strain', () => {
  const first = step.thermalBuffers(11, 2, 10);
  first.dep.fill(1);
  first.eps.fill(1);
  first.release();
  const second = step.thermalBuffers(11, 2, 10);
  expect(second.dep.buffer).toBe(first.dep.buffer);
  expect(second.dep.some(Boolean)).toBe(false);
  expect(second.eps.some(Boolean)).toBe(false);
  second.release();
});

for (const [name, mesh, settings, infill, sweep] of [
  ['thin walls and partial outline', tray(18, 13, 5, 1.2, 1), pla, 0.15, false],
  ['sparse infill and removal sweep', block(17, 15, 6), abs, 0.08, true],
  ['empty infill and changing fans', plate(19, 11, 4), pla, 0, false],
  ['part and auxiliary fans starting inside one slab', block(14, 10, 0.6), abs, 1, false],
  ['several objects', pair(), pla, 0.2, false],
] as const) {
  it(`matches the scalar TypeScript history byte for byte for ${name}`, () => {
    const s = settings();
    Object.assign(s.process, { wallLoops: 1, topLayers: 2, bottomLayers: 2, infill });
    Object.assign(s.cooling, { auxFan: 65, fanMin: 50, fanMax: 90, closeFanFirstLayers: 1 });
    Object.assign(s.calib, { removeMin: 2, removeBedC: 0 });
    const vm = voxelizePlate(mesh, 2, 0.6);
    if (name.startsWith('thin')) expect(vm.occ.some(x => x > 0 && x < 1)).toBe(true);
    const fill = computeFill(vm, s.process);
    const run = () => runThermal(vm, fill, s, undefined, sweep ? [60, 110, 70] : undefined);
    const allocate = step.thermalBuffers;
    let dt = 0;
    vi.spyOn(step, 'thermalBuffers').mockImplementation((...args) => {
      const buffers = allocate(...args);
      const advance = buffers.advanceFull;
      if (advance) buffers.advanceFull = (...params) => { dt = params[0]; advance(...params); };
      return buffers;
    });
    const fast = run();
    if (name.startsWith('part and auxiliary')) {
      expect(vm.slabs).toHaveLength(1);
      expect(fast.layers[0]).toMatchObject({ fan: 0, aux: 0 });
      expect(fast.layers[1].fan).toBeGreaterThan(0);
      expect(fast.layers[1].aux).toBe(65);
    }
    expect(dt).toBeGreaterThan(0);
    expect(fast.layers.some(layer => layer.layerTime % dt !== 0)).toBe(true);
    if (sweep) expect(fast.removals).toHaveLength(3);
    vi.stubGlobal('WebAssembly', undefined);
    dt = 0;
    const reference = run();
    expect(dt).toBe(0);
    expect(bits(fast)).toStrictEqual(bits(reference));
  });
}
