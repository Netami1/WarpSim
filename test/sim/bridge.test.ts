import { expect, it } from 'vitest';
import { RUNS, settings } from '../../calibration/fit-core';
import { bridgeTrial } from '../../calibration/bridge';
import { computeFill } from '../../src/sim/voxelize';

function fixture(id: string) {
  const run = RUNS.find(r => r.id === id)!;
  const s = settings(run, {}, 'normal', {});
  const vm = run.sess({}).voxels(s);
  const fill = computeFill(vm, s.process);
  return { s, vm, fill };
}

it('assigns measured bridge windows only to the three sparse plates', () => {
  for (const id of ['PETG3', 'PLA4']) {
    const { vm, s, fill } = fixture(id);
    const trial = bridgeTrial(id, { clock: true, timing: true, fan: true })(vm, fill, s);
    expect([...trial.layers.keys()]).toEqual([10, 15, 20]);
    expect(trial.durations!.reduce((a, b) => a + b) / 60).toBe(id === 'PLA4' ? 191 : 195);
    const per = Math.round(vm.grid.dz / s.process.layerHeight);
    for (const [L, e] of trial.layers) {
      expect(e.fan).toBe(id === 'PLA4' ? 100 : 50);
      expect(e.seconds).toBe(trial.durations![L]);
      expect(new Set(e.order)).toEqual(new Set(vm.slabs[Math.floor(L / per)]));
      const times = e.order.map(v => e.fraction[v] * e.seconds);
      expect(times.every((t, i) => (i === 0 || t >= times[i - 1]) && t >= 0 && t < e.seconds)).toBe(true);
      expect(times.every((t, i) => (t >= e.start && t < e.start + e.duration) === (vm.comp[e.order[i]] === e.component))).toBe(true);
    }
  }
});

it('separates capacity from stiffness and dilutes axial strain only into the roof slab', () => {
  const { vm, s, fill } = fixture('PETG3');
  const heat = bridgeTrial('PETG3', { mass: 1.4 })(vm, fill, s);
  const mech = bridgeTrial('PETG3', { stiffness: 1.4, strain: -0.001 })(vm, fill, s);
  expect(heat.stiffnessFill).toEqual(fill);
  expect(mech.capacityFill).toEqual(fill);
  expect(mech.stiffnessFill).toEqual(heat.capacityFill);
  const { nx, ny, dx, dz, origin } = vm.grid;
  const per = Math.round(dz / s.process.layerHeight);
  for (const [x, y, L] of [[-65, -65, -1], [65, -65, 10], [-65, 65, 15], [65, 65, 20]]) {
    for (let k = 0; k < vm.grid.nz; k++) {
      const v = vm.map[Math.floor((x - origin[0]) / dx) + nx * Math.floor((y - origin[1]) / dx) + k * nx * ny];
      if (v < 0) continue;
      const roof = k === Math.floor(L / per);
      expect(heat.capacityFill[v] - fill[v]).toBeCloseTo(roof ? 0.4 / per : 0, 6);
      const [xx, yy, xy] = mech.birth.subarray(3 * v, 3 * v + 3);
      // The occupancy and layer fractions feeding this average are Float32.
      expect((xx + yy) * mech.stiffnessFill[v]).toBeCloseTo(roof ? -0.0014 / per : 0, 9);
      expect(xx * yy - xy * xy / 4).toBeCloseTo(0, 14);
    }
  }
});
