import { expect, it } from 'vitest';
import { cooldownTrial, lostFraction, ranks, type Release } from '../../calibration/cooldown';
import { plate } from '../../src/io/samples';
import { assemble, buildFEModel, elemPlaneStrain, solveFree } from '../../src/sim/mechanics';
import { coolDownBed } from '../../src/sim/thermal';
import { computeFill, voxelize } from '../../src/sim/voxelize';
import { WarpSession } from '../../src/sim/warp';
import { petg } from './helpers';

const opt: Release = { mode: 'center', start: 48, end: 34 };
const mesh = plate(10, 10, 1.2);
const vm = voxelize(mesh, 2, 0.6);
const fe = buildFEModel(vm, () => 0);
const rect = [[-5, 5, -5, 5]];

it('prescribes irreversible loss on cooling and reverses the spatial order for an edge front', () => {
  expect([60, 48, 41, 34, 25].map(t => lostFraction(opt, t))).toEqual([0, 0, 0.5, 1, 1]);
  expect([48, 41, 34, 28].map(t => lostFraction({ ...opt, maxLoss: 0.5 }, t))).toEqual([0, 0.25, 0.5, 0.5]);
  const center = ranks(fe, false), edge = ranks(fe, true);
  expect(center[0]).toBeGreaterThan(0.5);
  expect(center.some(x => x < 0.1)).toBe(true);
  for (let i = 0; i < center.length; i++) expect(center[i] + edge[i]).toBeCloseTo(1);
});

it('after complete release, recovers the pinned free solver strains without artificial bed reactions', () => {
  const s = petg(), n = vm.voxels.length;
  const fill = computeFill(vm, s.process);
  const { trial } = cooldownTrial(s, { ...opt, tol: 1e-9 }, rect);
  trial.observe(0, vm, fill, new Float64Array(n * 3));
  const system = () => assemble(fe, 2, 0.6, 0.35, new Float64Array(n).fill(2000),
    Float64Array.from(vm.vk, k => k ? -0.002 : -0.001));
  const u = trial.solve(4 * 3600, fe, new Float64Array(fe.bottom.length).fill(10000), system)!;
  const { A, load } = system();
  const ref = solveFree(fe, A, load);
  const a = new Float64Array(3), b = a.slice();
  for (let i = 0; i < n; i++) {
    elemPlaneStrain(fe, u, i, 2, a, 0);
    elemPlaneStrain(fe, ref, i, 2, b, 0);
    expect(a.every((x, j) => Math.abs(x - b[j]) < 1e-7)).toBe(true);
  }
});

it('retains compression without tensile reactions on a detached patch', () => {
  const s = petg(), fill = computeFill(vm, s.process);
  const temp = coolDownBed(s, 120);
  const { trial, traces } = cooldownTrial(s, { ...opt, start: temp + 5, end: temp - 5 }, rect);
  trial.observe(0, vm, fill, new Float64Array(fill.length * 3));
  const patch = ranks(fe, false);
  const k = new Float64Array(fe.bottom.length).fill(10000);
  const press = (f: number) => trial.solve(120, fe, k, () => {
    const st = assemble(fe, 2, 0.6, 0.35, new Float64Array(fill.length).fill(2000), new Float64Array(fill.length));
    for (let b = 0; b < k.length; b++) if (patch[b] < 0.5) st.load[3 * fe.bottom[b] + 2] = f;
    return st;
  });
  press(-1);
  trial.observe(120, vm, fill, new Float64Array(fill.length * 3));
  press(1);
  trial.observe(120, vm, fill, new Float64Array(fill.length * 3));
  const [, down, up] = traces[0];
  expect(down.contact).toBeGreaterThan(0);
  expect(up.released).toBe(down.released);
  expect(up.contact).toBe(0);
});

it('held control preserves both removal checkpoints and leaves ordinary runs unchanged', () => {
  const s = petg();
  s.resolution = 'fast'; s.calib.creepSubsteps = 2;
  const sess = new WarpSession(mesh);
  const sweep = [coolDownBed(s, 120), coolDownBed(s, 300)];
  const ref = sess.run(s, undefined, false, sweep);
  const { trial, shapes } = cooldownTrial(s, { ...opt, mode: 'held' }, rect);
  const r = sess.run(s, undefined, false, sweep, undefined, undefined, undefined, trial);
  expect(shapes).toHaveLength(2);
  expect(r.removal).toEqual(ref.removal);
  expect(shapes[1]).toEqual(ref.dispAfter);
  expect(r.dispAfter).toEqual(ref.dispAfter);
});
