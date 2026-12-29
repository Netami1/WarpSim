import assert from 'node:assert/strict';
import { it } from 'vitest';
import { block } from '../../src/io/samples';
import { assemble, createAssembler } from '../../src/sim/mechanics';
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
  const b = Float64Array.from({ length: A.n }, (_, i) => (i % 37 - 18) / 16);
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
  // Frozen V-cycle from 7ab6c99, before cache blocking and residual reuse.
  assert.deepEqual([0, 1, 2, 383, 384, 385, 768, 769, 770, A.n - 1].map(i => actual[i]), [
    -0.7746322625244226, -0.7626931817071164, -0.07014301874322755,
    0.9378954353066945, 0.25803742435632987, 0.2257620549367033,
    0.6736478935946917, 1.2698615908317243, -0.25889030985504957, -14799.806093576148,
  ]);
});

it('matches fresh assembly and coarse operators as loads, stiffness and supports change', () => {
  const session = new WarpSession(block(6, 6, 16)), settings = abs();
  settings.resolution = 'fast';
  const vm = session.voxels(settings), fe = session.feModel(vm, settings);
  const { dx, dz } = vm.grid;
  const next = createAssembler(fe, dx, dz, 0.35, true);
  const E = new Float64Array(vm.voxels.length).fill(1), eig = new Float64Array(E.length);
  const mid = Math.floor(E.length / 2);
  for (const stiffness of [1, 1, 1 + 1e-10, 0.5, 1]) {
    E[mid] = stiffness;
    next(E, eig); // a skipped solve must not lose the stiffness change
    eig[mid] += 0.01;
    const { A, load } = next(E, eig);
    const fresh = assemble(fe, dx, dz, 0.35, E, eig);
    assert.deepEqual(load, fresh.load);
    assert.deepEqual(A.blk, fresh.A.blk);
    for (const op of [A, fresh.A]) addDiag(op, 3 * fe.bottom[0], stiffness);
    const cycle = (op: typeof A, nodes: Int32Array) => {
      const mg = buildMultigrid(op, nodes, fe.dims, fe.spacing);
      const z = new Float64Array(A.n);
      mg.apply(load, z);
      return z;
    };
    assert.deepEqual(cycle(A, fe.nodeIJK), cycle(fresh.A, fe.nodeIJK.slice()));
    // A contact change between rounds edits the matrix without assembling it again.
    for (const op of [A, fresh.A]) addDiag(op, 3 * fe.bottom[0] + 2, 5);
    assert.deepEqual(cycle(A, fe.nodeIJK), cycle(fresh.A, fe.nodeIJK.slice()));
    // Another matrix used this part's cache in between.
    const other = assemble(fe, dx, dz, 0.35, E.map(v => 2 * v), eig).A;
    addDiag(other, 3 * fe.bottom[0], 1);
    cycle(other, fe.nodeIJK);
    assert.deepEqual(cycle(A, fe.nodeIJK), cycle(fresh.A, fe.nodeIJK.slice()));
  }
});
