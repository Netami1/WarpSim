import assert from 'node:assert/strict';
import { it, vi } from 'vitest';
import { block } from '../../src/io/samples';
import * as assembly from '../../src/sim/assembly';
import { assemble, createAssembler, solveFree } from '../../src/sim/mechanics';
import { addDiag, blockMul, buildMultigrid, type Shape } from '../../src/sim/multigrid';
import { WarpSession } from '../../src/sim/warp';
import { abs } from './helpers';

it('matches scalar assembly with shared nodes, changing loads and sparse stiffness edits', () => {
  const session = new WarpSession(block(6, 5, 8)), settings = abs();
  settings.resolution = 'fast';
  const vm = session.voxels(settings), fe = session.feModel(vm, settings);
  const { dx, dz } = vm.grid;
  const E = Float64Array.from(vm.voxels, (_, i) => 1 + i / 17);
  const eig = E.map((_, i) => Math.sin(i));
  const plane = Float64Array.from({ length: 3 * E.length }, (_, i) => Math.cos(i));
  const kernel = vi.spyOn(assembly, 'stiffnessKernel');
  try {
    const fast = createAssembler(fe, dx, dz, 0.35, true);
    assert.ok(kernel.mock.results[0].value);
    vi.stubGlobal('WebAssembly', undefined);
    const scalar = createAssembler(fe, dx, dz, 0.35, true);
    assert.equal(kernel.mock.results[1].value, undefined);
    for (const step of [0, 1, 2]) {
      if (step === 2) E[Math.floor(E.length / 2)] += 1e-10;
      const actual = fast(E, eig, step ? plane : undefined);
      const expected = scalar(E, eig, step ? plane : undefined);
      assert.deepEqual(actual.load, expected.load);
      assert.deepEqual(actual.A.blk, expected.A.blk);
      assert.deepEqual(actual.A.pending!.rows, expected.A.pending!.rows);
      for (const { A } of [actual, expected]) {
        A.pending!.rows.fill(0);
        addDiag(A, 3 * fe.bottom[0], 42);
      }
    }
  } finally {
    vi.unstubAllGlobals();
    kernel.mockRestore();
  }
});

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

it.each([
  { grid: 'multilevel', part: block(6, 6, 16) },
  { grid: 'single-level', part: block(1.2, 0.9, 0.6) },
])('matches fresh assembly and coarse operators as loads, stiffness and supports change ($grid)', ({ grid, part }) => {
  const session = new WarpSession(part), settings = abs();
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
    assert.equal(A.packed!.length === 1, grid === 'single-level');
    const fine = A.packed![0];
    const expanded = new Float64Array(fresh.A.blk.length);
    for (let i = 0; i < A.nN; i++) for (let p = fine.ptr[i]; p < fine.ptr[i + 1]; p++)
      expanded.set(A.blk.subarray(9 * p, 9 * p + 9), 9 * (27 * i + fine.slot[p]));
    assert.deepEqual(expanded, fresh.A.blk);
    const actual = new Float64Array(A.n), expected = actual.slice();
    blockMul(A, load, actual);
    blockMul(fresh.A, load, expected);
    assert.deepEqual(actual, expected);
    for (const op of [A, fresh.A]) addDiag(op, 3 * fe.bottom[0], stiffness);
    const cycle = (op: typeof A, nodes: Int32Array) => {
      const mg = buildMultigrid(op, nodes, fe.dims, fe.spacing);
      const z = new Float64Array(A.n);
      mg.apply(load, z);
      return z;
    };
    const checkCycle = () => {
      const x = cycle(A, fe.nodeIJK), y = cycle(fresh.A, fe.nodeIJK.slice());
      assert.ok(Buffer.from(x.buffer).equals(Buffer.from(y.buffer)), 'preconditioned vectors differ');
    };
    checkCycle();
    // A contact change between rounds edits the matrix without assembling it again.
    for (const op of [A, fresh.A]) addDiag(op, 3 * fe.bottom[0] + 2, 5);
    checkCycle();
    // An independent matrix on the same part must leave this one intact.
    const other = assemble(fe, dx, dz, 0.35, E.map(v => 2 * v), eig).A;
    addDiag(other, 3 * fe.bottom[0], 1);
    cycle(other, fe.nodeIJK);
    checkCycle();
  }
});

it('rebuilds removal supports after a failed GPU solve and a CPU retry', () => {
  const session = new WarpSession(block(6, 6, 16)), settings = abs();
  settings.resolution = 'fast';
  const vm = session.voxels(settings), fe = session.feModel(vm, settings);
  const { dx, dz } = vm.grid;
  const next = createAssembler(fe, dx, dz, 0.35, true);
  const E = new Float64Array(vm.voxels.length).fill(1), eig = E.map((_, i) => Math.sin(i));
  const first = next(E, eig);
  assert.throws(() => solveFree(fe, first.A, first.load, () => { throw Error('device lost'); }).next(), /device lost/);
  const retry = next(E, eig), fresh = assemble(fe, dx, dz, 0.35, E, eig);
  const cpu = solveFree(fe, retry.A, retry.load).next();
  const expected = solveFree(fe, fresh.A, fresh.load).next();
  assert.ok(cpu.done && expected.done);
  assert.ok(Buffer.from(cpu.value.buffer).equals(Buffer.from(expected.value.buffer)));
});
