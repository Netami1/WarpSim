import { expect, it } from 'vitest';
import { plate } from '../../src/io/samples';
import { runThermal } from '../../src/sim/thermal';
import { computeFill, voxelize } from '../../src/sim/voxelize';
import { petg } from './helpers';

it('keeps the layer schedule but injects heat only for the one or two real passes', () => {
  const s = petg();
  s.temps.nozzleFirst = 200;
  s.temps.nozzle = 260;
  s.calib.hNatural = s.calib.hFanMax = s.calib.hAuxMax = s.calib.hVent = s.calib.hBedContact = 0;
  s.calib.removeBedC = 0; s.calib.removeMin = 0.1;
  for (const count of [1, 2, 3]) {
    const vm = voxelize(plate(2, 2, count * 0.2), 2, 0.6);
    const fill = computeFill(vm, s.process);
    let deposits = 0;
    const th = runThermal(vm, fill, s, undefined, undefined, {
      layers: new Map(), mix: new Map(), capacityFill: fill, stiffnessFill: fill,
      birth: new Float64Array(3), durations: [10, 10, 10],
      observe: (_, __, dep) => { deposits = dep[0]; },
    });
    expect(deposits).toBe(count);
    expect(th.printTime).toBe(30);
    expect(th.tempEnd[0]).toBeCloseTo((200 + (count - 1) * 260) / count, 4);
  }
});

it('starts a partial voxel at its first real layer and leaves voids at finite temperature', () => {
  const s = petg();
  s.calib.removeBedC = 0; s.calib.removeMin = 0.1;
  const vm = voxelize(plate(12, 12, 3), 2, 0.6);
  vm.zLo[0] = 2 / 3;
  Object.assign(s.process, { infill: 0, bottomLayers: 1, topLayers: 1, wallLoops: 1 });
  const fill = computeFill(vm, s.process);
  expect(fill.some(x => x === 0)).toBe(true);
  const th = runThermal(vm, fill, s);
  expect(th.depositTime[0]).toBeGreaterThanOrEqual(th.layers[0].layerTime + th.layers[1].layerTime - 1e-4);
  expect(th.tempEnd.every(Number.isFinite)).toBe(true);
  expect(th.tempRemoval.every(Number.isFinite)).toBe(true);
});
