import { expect, it } from 'vitest';
import { plate } from '../../src/io/samples';
import { runThermal } from '../../src/sim/thermal';
import { computeFill, voxelize } from '../../src/sim/voxelize';
import { petg } from './helpers';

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
