import assert from 'node:assert/strict';
import { it, vi } from 'vitest';
import { block, tray } from '../../src/io/samples';
import { pcg } from '../../src/sim/fem';
import { assemble, createAssembler } from '../../src/sim/mechanics';
import { addDiag, buildMultigrid, type Shape } from '../../src/sim/multigrid';
import { WarpSession } from '../../src/sim/warp';
import { abs } from './helpers';

function pair() {
  const a = block(9, 8, 14), b = block(7, 9, 11);
  const positions = Float32Array.of(...a.positions, ...b.positions.map((v, i) => i % 3 ? v : v + 20));
  const indices = Uint32Array.of(...a.indices, ...b.indices.map(v => v + a.positions.length / 3));
  const parts = Uint32Array.of(0, a.indices.length / 3);
  return { positions, indices, parts };
}

function fixture(mesh: ReturnType<typeof block>, packed: boolean) {
  const session = new WarpSession(mesh), settings = abs();
  settings.resolution = 'fast';
  const vm = session.voxels(settings), fe = session.feModel(vm, settings);
  const E = Float64Array.from(vm.vk, k => k < 3 ? 1.123456789 : 0.05);
  const { A } = createAssembler(fe, vm.grid.dx, vm.grid.dz, 0.35, packed)(E, new Float64Array(E.length));
  const { A: sparse } = assemble(fe, vm.grid.dx, vm.grid.dz, 0.35, E, new Float64Array(E.length));
  for (const i of fe.bottom) for (let j = 0; j < 3; j++) for (const matrix of [A, sparse]) addDiag(matrix, 3 * i + j, 1);
  const b = Float64Array.from({ length: A.n }, (_, i) => (i % 37 - 18) / 16);
  const reference = fe.nodeIJK.slice();
  let buffer: ArrayBufferLike | undefined;
  return (contact: number) => {
    for (const matrix of [A, sparse]) addDiag(matrix, 3 * fe.bottom[0], contact);
    function build(nodes: Int32Array, matrix = A) {
      let levels: Shape[] = [];
      buildMultigrid(matrix, nodes, fe.dims, fe.spacing, shapes => {
        levels = shapes;
        return async () => { throw Error('unexpected GPU call'); };
      });
      return { levels, mg: buildMultigrid(matrix, nodes, fe.dims, fe.spacing) };
    }
    const fast = build(fe.nodeIJK);
    assert.ok(fast.mg.mul.vectors);
    buffer ??= fast.mg.mul.vectors.x.buffer;
    assert.equal(fast.mg.mul.vectors.x.buffer, buffer);
    const failure = vi.spyOn(WebAssembly, 'Memory').mockImplementation(() => { throw new RangeError(); });
    let slow;
    try {
      slow = build(reference, sparse);
      if (!contact) assert.equal(failure.mock.calls.length, 1);
    } finally {
      failure.mockRestore();
    }
    assert.equal(slow.mg.mul.vectors, undefined);
    assert.ok(fast.levels.length > 1);
    assert.equal(fast.levels.length, slow.levels.length);
    const same = (a: ArrayBufferView, b: ArrayBufferView) =>
      assert.ok(Buffer.from(a.buffer, a.byteOffset, a.byteLength).equals(Buffer.from(b.buffer, b.byteOffset, b.byteLength)));
    fast.levels.forEach((l, i) => {
      const other = slow.levels[i];
      if (i || !packed) same(l.blk!, other.blk!);
      else assert.equal(l.blk, l.val);
      same(l.val, other.val);
      same(l.v32, other.v32);
      same(l.dinv, other.dinv);
    });
    const x = new Float64Array(A.n), y = x.slice();
    fast.mg.mul(b, x);
    slow.mg.mul(b, y);
    same(x, y);
    const actual = pcg(A.n, fast.mg.mul, b, x, fast.mg.apply);
    const expected = pcg(A.n, slow.mg.mul, b, y, slow.mg.apply);
    assert.ok(actual.iterations > 0);
    assert.deepEqual(actual, expected);
    same(x, y);
    return buffer;
  };
}

it.each([false, true])('matches TypeScript across contact changes, allocation failure and switching parts (packed %s)', packed => {
  const shell = fixture(tray(32, 24, 10, 1.2, 1.2), packed), objects = fixture(pair(), packed);
  const memory = shell(0);
  assert.ok(objects(0) !== memory);
  shell(-1);
  objects(-0.25);
  shell(1);
});
