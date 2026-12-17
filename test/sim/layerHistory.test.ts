import { expect, it } from 'vitest';
import { plate } from '../../src/io/samples';
import { layerThermal, splitThermalGrid } from '../../src/sim/layerHistory';
import { runThermal } from '../../src/sim/thermal';
import { computeFill, voxelize } from '../../src/sim/voxelize';
import { WarpSession } from '../../src/sim/warp';
import { petg } from './helpers';

function fixture() {
  const s = petg();
  s.calib.removeBedC = 0;
  s.calib.removeMin = 0.5;
  s.process.layerHeight = 0.2;
  s.resolution = 'fast';
  return { s, vm: voxelize(plate(12, 12, 3.2), 2, 0.6) };
}

it('conserves layer mass, with reciprocal vertical contacts and no material above the top skin', () => {
  const { s, vm } = fixture();
  const { fine, f, per, weights } = splitThermalGrid(vm, s);
  const fill = computeFill(vm, s.process);
  expect(per).toBe(3);
  for (let v = 0; v < fill.length; v++) {
    expect(f.slice(3 * v, 3 * v + 3).reduce((a, b) => a + b) / 3).toBeCloseTo(fill[v], 6);
    expect(weights.slice(3 * v, 3 * v + 3).reduce((a, b) => a + b)).toBeCloseTo(1);
  }
  expect(fine.slabs[15].length).toBeGreaterThan(0);
  expect(fine.slabs[16].length).toBe(0);
  for (const slab of fine.slabs) for (const i of slab) {
    const below = fine.nbr[6 * i + 4];
    if (below >= 0) expect(fine.nbr[6 * below + 5]).toBe(i);
  }
});

it('begins exposure at deposition and resolves heating inside one element without changing the print clock', () => {
  const { s, vm } = fixture();
  const { th, heat } = layerThermal(vm, s, { mode: 'layers', dt: 0.25 });
  const baseline = runThermal(vm, computeFill(vm, s.process), s);
  expect(th.printTime).toBeCloseTo(baseline.printTime, 4);
  expect(th.snapshots.map(x => x.slab)).toEqual(baseline.snapshots.map(x => x.slab));
  const [a, b] = heat.snapshots;
  const i = 3 * vm.slabs[0][0];
  expect(a.dose![i]).toBeGreaterThan(0);
  expect(a.temp[i + 1]).toBeNaN();
  expect(a.dose![i + 1]).toBe(0);
  expect(b.dose![i + 1]).toBeGreaterThan(0);
  expect(Math.abs(b.temp[i + 1] - b.temp[i])).toBeGreaterThan(0.01);
  expect(th.tempRemoval.every(t => t >= s.temps.room && t <= Math.max(s.temps.nozzle, s.temps.nozzleFirst))).toBe(true);
});

it('matches the single-column implicit heat balance for two stacked layers', () => {
  const { s } = fixture();
  s.cooling.slowDownEnabled = false;
  s.calib.hNatural = s.calib.hFanMax = s.calib.hAuxMax = s.calib.hVent = s.calib.hBedContact = 0;
  s.temps.nozzleFirst = 240;
  s.temps.nozzle = 200;
  const vm = voxelize(plate(2, 2, 0.4), 2, 0.4);
  expect(vm.voxels.length).toBe(1);
  const dt = 0.25;
  const { heat } = layerThermal(vm, s, { mode: 'layers', dt });
  const [a, b] = heat.snapshots;
  const steps = Math.ceil(b.t / dt) - Math.ceil(a.t / dt);
  const alpha = s.material.conductivity * 1e3 / (s.material.density * s.material.specificHeat);
  const difference = 40 / (1 + 2 * dt * alpha / 0.2 ** 2) ** steps;
  expect(b.temp[0] + b.temp[1]).toBeCloseTo(440, 4);
  expect(b.temp[0] - b.temp[1]).toBeCloseTo(difference, 4);
});

it('leaves the FE grid and default run unchanged and converges to the same per-layer update at one layer per voxel', () => {
  const { s } = fixture();
  const session = new WarpSession(plate(6, 6, 1));
  const base = session.run(s, undefined, false);
  expect(base.grid.dz).toBeCloseTo(s.process.layerHeight);
  const trial = (mode: 'layers' | 'slabs') => session.run(s, undefined, false, undefined, undefined, undefined, { mode, dt: 0.25 });
  const layers = trial('layers');
  expect(layers.nodes).toEqual(base.nodes);
  expect(layers.voxels).toEqual(base.voxels);
  expect(layers.dispAfter.every(Number.isFinite)).toBe(true);
  expect(layers.dispAfter).toEqual(trial('slabs').dispAfter);
  expect(session.run(s, undefined, false).dispAfter).toEqual(base.dispAfter);
});
