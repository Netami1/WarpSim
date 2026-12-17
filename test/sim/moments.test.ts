import { expect, it } from 'vitest';
import { plate } from '../../src/io/samples';
import { assemble, buildFEModel } from '../../src/sim/mechanics';
import { geometrySection, layerPositions, section } from '../../src/sim/moments';
import { blockMul } from '../../src/sim/multigrid';
import { voxelize } from '../../src/sim/voxelize';
import { WarpSession } from '../../src/sim/warp';
import { petg } from './helpers';

const dx = 2, dz = 0.6, nu = 0.35;
const vm = voxelize(plate(dx, dx, dz), dx, dz);
const fe = buildFEModel(vm, () => 0);
const pos = layerPositions(vm, 3);
const E = Float64Array.of(1);
const bendX = Float64Array.from({ length: 24 }, (_, i) => {
  const n = Math.floor(i / 3);
  return i % 3 === 0 ? (fe.nodeIJK[3 * n] - 0.5) * dx * (2 * fe.nodeIJK[3 * n + 2] - 1) : 0;
});
const dot = (a: Float64Array, b: Float64Array) => a.reduce((s, x, i) => s + x * b[i], 0);

it('preserves the original brick for a solid, homogeneous section', () => {
  const sec = section(pos, Float64Array.of(1, 1, 1));
  const base = assemble(fe, dx, dz, nu, E, E);
  const layered = assemble(fe, dx, dz, nu, E, E, undefined, sec);
  expect(sec.first[0]).toBeCloseTo(0, 12);
  expect(sec.secondDelta[0]).toBeCloseTo(0, 12);
  expect(layered.A.blk.every((x, i) => Math.abs(x - base.A.blk[i]) < 1e-12)).toBe(true);
  expect(layered.load.every((x, i) => Math.abs(x - base.load[i]) < 1e-12)).toBe(true);
});

it('turns equal and opposite free strains into a pure moment of the right sign and magnitude', () => {
  for (const sign of [-1, 1]) {
    const visc = new Float64Array(9);
    visc[0] = -sign; visc[6] = sign;
    const sec = section(pos, Float64Array.of(1, 1, 1), new Float64Array(3), visc);
    const { load } = assemble(fe, dx, dz, nu, E, Float64Array.of(0), undefined, sec);
    // Integral of z times the opposing unit strains, normalized by height.
    expect(dot(load, bendX)).toBeCloseTo(sign * dx * dx * dz * (4 / 9) / (1 - nu ** 2), 11);
    for (let n = 0; n < 12; n++) expect(load[n] + load[n + 12]).toBeCloseTo(0, 12);
  }
});

it('integrates partial skins including their own thickness and balances uniform contraction', () => {
  const partial = voxelize(plate(dx, dx, 0.2), dx, dz);
  const sec = geometrySection(partial, petg().process);
  expect(sec.first[0]).toBeCloseTo(-2 / 3, 6);
  expect(sec.secondDelta[0] + 1 / 3).toBeCloseTo(13 / 27, 6);
  const { A, load } = assemble(fe, dx, dz, nu, E, Float64Array.of(-1), undefined, sec);
  const u = Float64Array.from(fe.nodeIJK, (p, i) => -p * (i % 3 === 2 ? dz : dx));
  const forces = new Float64Array(24);
  blockMul(A, u, forces);
  expect(forces.every((x, i) => Math.abs(x - load[i]) < 1e-10)).toBe(true);
  blockMul(A, bendX, forces);
  expect(dot(bendX, forces)).toBeCloseTo(dx * dx * dz * (13 / 27) / (1 - nu ** 2), 6);
  expect(dot(u, forces)).toBeCloseTo(dot(bendX, load), 10);
});

it('uses moments during the full build and release without changing the mechanical mesh or clock', () => {
  const s = petg();
  s.resolution = 'fast';
  s.calib.removeBedC = 0; s.calib.removeMin = 1;
  s.calib.creepSubsteps = 2;
  const session = new WarpSession(plate(24, 24, 3.4));
  const run = (mode: 'slabs' | 'moments') => session.run(s, undefined, true, undefined, undefined, undefined, { mode, dt: 1 });
  const control = run('slabs'), bending = run('moments');
  expect(control.grid.dz).toBeGreaterThan(s.process.layerHeight);
  expect(bending.nodes).toEqual(control.nodes);
  expect(bending.voxels).toEqual(control.voxels);
  expect(bending.metrics.printTime).toBe(control.metrics.printTime);
  expect(bending.dispOnBed.every(Number.isFinite)).toBe(true);
  expect(bending.dispAfter.every(Number.isFinite)).toBe(true);
  expect(bending.dispAfter.some((x, i) => Math.abs(x - control.dispAfter[i]) > 1e-7)).toBe(true);
});
