import assert from 'node:assert/strict';
import { it } from 'vitest';
import { block } from '../../src/io/samples';
import { assemble } from '../../src/sim/mechanics';
import { addDiag, blockMul, buildMultigrid, type Shape } from '../../src/sim/multigrid';
import { WarpSession } from '../../src/sim/warp';
import { abs } from './helpers';

it('matches whole-level sweeps exactly across cache boundaries on a tall post', () => {
  const session = new WarpSession(block(8, 9, 43));
  const settings = abs();
  settings.resolution = 'fast';
  const vm = session.voxels(settings);
  const fe = session.feModel(vm, settings);
  const { nodeIJK, dims, spacing } = fe;
  const n = vm.voxels.length;
  const stiffness = Float64Array.from(vm.vk, k => k < 10 ? 1.123456789 : 0.001);
  const { A } = assemble(fe, vm.grid.dx, vm.grid.dz, 0.35, stiffness, new Float64Array(n));
  for (const i of fe.bottom) for (let j = 0; j < 3; j++) addDiag(A, 3 * i + j, 1);

  // Inspect the shared hierarchy through the accelerator hook, then use the CPU.
  let levels: Shape[] = [];
  buildMultigrid(A, nodeIJK, dims, spacing, shapes => {
    levels = shapes;
    return async () => { throw Error('unexpected GPU call'); };
  });
  const mg = buildMultigrid(A, nodeIJK, dims, spacing);
  const b = Float64Array.from({ length: A.n }, (_, i) => Math.sin(i));
  const expected = new Float64Array(A.n), actual = new Float64Array(A.n);
  blockMul(A, b, expected);
  mg.mul(b, actual);
  assert.deepEqual(actual, expected);

  const spans = levels.map(l => l.span);
  assert.ok(levels.some(l => l.nN > 2 * l.span && l.nN % l.span !== 0));
  for (const l of levels) l.span = l.nN;
  mg.apply(b, expected);
  levels.forEach((l, i) => { l.span = spans[i]; });
  actual.fill(NaN);
  mg.apply(b, actual);
  assert.ok(actual.every(Number.isFinite));
  assert.deepEqual(actual, expected);
});
