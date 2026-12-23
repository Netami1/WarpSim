import { expect, it } from 'vitest';
import { parseBambuConfig } from '../../src/io/bambu';
import { plate } from '../../src/io/samples';
import { runThermal } from '../../src/sim/thermal';
import { computeFill, voxelize } from '../../src/sim/voxelize';
import { petg, pla, run } from './helpers';

it('updates exposed faces during a raster and switches to passive cooling after printing', () => {
  const s = pla();
  Object.assign(s.cooling, { auxFan: 65, fanMin: 50, fanMax: 90, closeFanFirstLayers: 1 });
  Object.assign(s.calib, { removeMin: 2, removeBedC: 0 });
  const vm = voxelize(plate(12, 8, 2.4), 4, 0.6);
  const th = runThermal(vm, computeFill(vm, s.process), s);
  // Reference temperatures from evaluating all six boundary conditions at every time step.
  expect(th.snapshots.map(snap => +snap.temp[0].toFixed(3))).toEqual([53.800, 52.862, 57.197, 56.837]);
  expect(th.tempEnd.at(-1)).toBeCloseTo(132.00655, 4);
  expect(th.tempRemoval.at(-1)).toBeCloseTo(49.45522, 4);
  expect(th.relaxedRemoval.at(-1)).toBeCloseTo(-5.97923e-6, 10);
  for (const snap of th.cool) expect(snap.temp).toHaveLength(vm.voxels.length);
});

it('keeps exposed sparse infill between ambient and nozzle temperatures during forced cooling', () => {
  const s = pla();
  s.process.infill = 0.08;
  Object.assign(s.cooling, { fanMin: 80, fanMax: 80, auxFan: 75 });
  const vm = voxelize(plate(50, 50, 6), 10, 1.2);
  const th = runThermal(vm, computeFill(vm, s.process), s);
  for (const { temp, slab } of th.snapshots) {
    const printed = temp.filter((_, v) => vm.vk[v] <= slab);
    expect(Math.min(...printed)).toBeGreaterThanOrEqual(s.temps.room);
    expect(Math.max(...printed)).toBeLessThanOrEqual(Math.max(s.temps.nozzle, s.temps.nozzleFirst));
  }
});

it('holds the first layer fan setting until its scheduled end and snapshots after cooling', () => {
  const s = petg();
  Object.assign(s.calib, { hBedContact: 0, hVent: 0, hNatural: 0, removeBedC: 0, removeMin: 0.1 });
  Object.assign(s.cooling, { auxFan: 0, closeFanFirstLayers: 1, fullFanSpeedLayer: 0,
    fanMin: 100, fanMax: 100, slowDownEnabled: true, slowDownLayerTime: 12.123 });
  const vm = voxelize(plate(2, 2, 0.4), 2, 0.2);
  const th = runThermal(vm, computeFill(vm, s.process), s);
  expect(th.layers.map(l => l.fan)).toEqual([0, 100]);
  expect(th.snapshots[0].t).toBeCloseTo(12.123);
  expect(th.snapshots[0].temp[0]).toBeCloseTo(s.temps.nozzleFirst);
  expect(th.tempEnd[1]).toBeLessThan(s.temps.nozzle);
  expect(th.snapshots[1].temp).toEqual(th.tempEnd);
  expect(th.snapshots[1].relaxed).toEqual(th.relaxedStrain);
});

it.each([
  { off: 2, full: 6, fans: [0, 0, 25, 50, 75, 100, 100] },
  { off: 2, full: 3, fans: [0, 0, 100, 100, 100, 100, 100] },
  { off: 2, full: 0, fans: [0, 0, 100, 100, 100, 100, 100] },
  { off: 2, full: 1, fans: [0, 0, 100, 100, 100, 100, 100] },
  { off: 0, full: 4, fans: [25, 50, 75, 100, 100, 100, 100] },
])('reports the imported fan ramp with $off initial layers off and full speed at layer $full', ({ off, full, fans }) => {
  const s = pla();
  parseBambuConfig({
    fan_min_speed: ['100'],
    fan_max_speed: ['100'],
    close_fan_the_first_x_layers: [String(off)],
    full_fan_speed_layer: [String(full)],
  }).apply(s);
  Object.assign(s.calib, { removeBedC: 0, removeMin: 0.1 });
  const result = run(s, plate(4, 4, 1.4));
  expect(result.layers.map(l => l.fan)).toEqual(fans);
});
