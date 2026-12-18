import { expect, it } from 'vitest';
import { plate } from '../../src/io/samples';
import { runThermal } from '../../src/sim/thermal';
import { computeFill, voxelize } from '../../src/sim/voxelize';
import { petg } from './helpers';

it('only mixes nozzle heat for the physical layers present in a voxel', () => {
  const s = petg();
  // Insulate a single voxel so only the number of real deposits affects its temperature.
  s.temps.nozzleFirst = 200;
  s.temps.nozzle = 260;
  s.calib.hNatural = s.calib.hFanMax = s.calib.hAuxMax = s.calib.hVent = s.calib.hBedContact = 0;
  s.calib.removeBedC = 0; s.calib.removeMin = 0.1;
  for (const count of [1, 2, 3]) {
    const vm = voxelize(plate(2, 2, count * 0.2), 2, 0.6);
    const th = runThermal(vm, computeFill(vm, s.process), s);
    expect(th.layers).toHaveLength(count);
    expect(th.tempEnd[0]).toBeCloseTo((200 + (count - 1) * 260) / count, 4);
  }
});

it('charges no time for trailing slots, with or without minimum layer time', () => {
  const s = petg();
  Object.assign(s.calib, { removeBedC: 0, removeMin: 0.1 });
  for (const slowDownEnabled of [true, false]) {
    Object.assign(s.cooling, { slowDownEnabled, slowDownLayerTime: 12 });
    const results = [0.2, 0.6].map(dz => {
      const vm = voxelize(plate(12, 12, 3.2), 2, dz);
      return runThermal(vm, computeFill(vm, s.process), s);
    });
    expect(results[1].layers).toHaveLength(16);
    expect(results[1].printTime).toBeCloseTo(results[0].printTime, 4);
    expect(results[1].snapshots.at(-1)!.t).toBe(results[1].printTime);
  }
});

it('waits for the first real deposit and keeps zero-infill temperatures finite', () => {
  const s = petg();
  s.calib.removeBedC = 0; s.calib.removeMin = 0.1;
  const vm = voxelize(plate(12, 12, 3), 2, 0.6);
  vm.zLo[0] = 2 / 3;
  Object.assign(s.process, { infill: 0, bottomLayers: 1, topLayers: 1, wallLoops: 1 });
  const fill = computeFill(vm, s.process);
  expect(fill.some(x => x === 0)).toBe(true);
  const th = runThermal(vm, fill, s);
  expect(th.depositTime[0]).toBeGreaterThanOrEqual(th.layers[0].layerTime + th.layers[1].layerTime - 1e-4);
  for (const snap of th.snapshots) {
    expect(snap.temp.every((t, v) => vm.vk[v] > snap.slab || Number.isFinite(t))).toBe(true);
  }
  expect(th.tempEnd.every(Number.isFinite)).toBe(true);
  expect(th.tempRemoval.every(Number.isFinite)).toBe(true);
});
