import { expect, it } from 'vitest';
import { block } from '../../src/io/samples';
import { diskView, exchangeRadiation, radiationLinks } from '../../src/sim/radiation';
import { runThermal } from '../../src/sim/thermal';
import { computeFill, layerFill, voxelize } from '../../src/sim/voxelize';
import { petg } from './helpers';

function plate(height: number, dz = 0.6, infill = 0.1, topLayers = 5) {
  const s = petg();
  Object.assign(s.process, { lineWidth: 0.42, layerHeight: 0.2, bottomLayers: 5, topLayers, infill });
  const vm = voxelize(block(20, 20, height), 2, dz);
  const { per, f } = layerFill(vm, s.process);
  const links = radiationLinks(vm, s.process, per, f, 0.9);
  const open = radiationLinks(vm, s.process, per, f, 0.9, 0);
  return { s, vm, links, open };
}

it('does not radiate through a solid plate, exterior air or an open top', () => {
  expect(plate(2).links).toHaveLength(0);
  expect(plate(5, 0.6, 1).links).toHaveLength(0);
  expect(plate(5, 0.6, 0.1, 0).links).toHaveLength(0);
});

it('uses the whole sparse gap even when several sublayers share a voxel', () => {
  expect(diskView(0, 2)).toBe(1);
  expect(diskView(1, 2)).toBeCloseTo((3 - Math.sqrt(5)) / 2, 12);
  for (const dz of [0.2, 0.6]) for (const gap of [1, 2, 3]) {
    const { links, open } = plate(gap + 2, dz);
    expect(links.length).toBeGreaterThan(0);
    expect(links[0].factor / open[0].factor).toBeCloseTo(diskView(gap, 3.78), 6);
  }
});

it('waits for the roof, exchanges in either direction and conserves energy for unequal heat capacities', () => {
  const link = [{ a: 0, b: 1, roof: 2, factor: 1e-9 }];
  const c = Float64Array.of(1, 3);
  for (const [a, b] of [[80, 40], [40, 80], [40, 40]]) {
    const t = Float64Array.of(a, b);
    exchangeRadiation(link, t, c, Uint8Array.of(3, 1), 1);
    expect(Array.from(t)).toEqual([a, b]);
    exchangeRadiation(link, t, c, Uint8Array.of(3, 2), 1);
    expect(t[0] + 3 * t[1]).toBeCloseTo(a + 3 * b, 10);
    if (a === b) expect(t[0]).toBe(a);
    else expect((t[0] - t[1]) / (a - b)).toBeGreaterThan(0);
    if (a !== b) expect(Math.abs(t[0] - t[1])).toBeLessThan(Math.abs(a - b));
  }
});

it('changes the thermal trajectory only where a cavity exists', () => {
  for (const height of [2, 4]) {
    const { vm, s } = plate(height);
    const fill = computeFill(vm, s.process);
    s.calib.removeBedC = 0;
    s.calib.removeMin = 1;
    const ref = runThermal(vm, fill, s);
    s.calib.infillEmissivity = 0.9;
    const trial = runThermal(vm, fill, s);
    for (const key of ['tempEnd', 'tempRemoval'] as const) {
      expect(trial[key].every(Number.isFinite)).toBe(true);
      expect(trial[key].some((t, i) => t !== ref[key][i])).toBe(height === 4);
    }
  }
});
