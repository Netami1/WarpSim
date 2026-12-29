import type { Shape } from './multigrid';
import { bytes } from './solver.generated';

type Kernel = Record<'galerkin' | 'mul' | 'dot' | 'update' | 'direction', (...args: number[]) => number>;
let compiled: WebAssembly.Module | undefined;

// Fixed offsets for the lifetime of the hierarchy. Never grow memory (that
// would detach the typed arrays used by the CPU and GPU preconditioners).
function allocate(size: number) {
  if (typeof WebAssembly === 'undefined' || new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) return;
  try {
    compiled ??= new WebAssembly.Module(bytes);
    const memory = new WebAssembly.Memory({ initial: Math.ceil(size / 65536) });
    const instance = new WebAssembly.Instance(compiled, { env: { memory } });
    return { memory, buffer: memory.buffer, kernel: instance.exports as Kernel };
  } catch {
    return; // unsupported SIMD, browser policy or allocation failure
  }
}

export function prepareSolver(levels: Shape[]) {
  const fine = levels[0], n = 3 * fine.nN;
  if (!n) return;
  // Count the layout before allocating, including alignment padding.
  let size = 0;
  function reserve(length: number) {
    const offset = size;
    size += Math.ceil(length / 8) * 8;
    return offset;
  }
  const vectors = reserve(5 * n * 8);
  const layout = levels.map((L, l) => ({
    ptr: reserve(L.ptr.byteLength), col: reserve(L.col.byteLength),
    val: reserve(72 * L.col.length),
    coarse: l ? {
      blk: reserve(27 * 72 * L.nN), dirty: reserve(L.nN),
      rows: reserve(4 * (L.nN + 1)), bias: reserve(4 * L.nN),
      sources: reserve(4 * levels[l - 1].pIdx!.length),
      targets: reserve(4 * levels[l - 1].pIdx!.length),
      nodes: reserve(16 * levels[l - 1].nN),
    } : undefined,
  }));
  const workspace = reserve(fine.workspace ?? 0);
  const wasm = allocate(size);
  if (!wasm) return;
  const { buffer, kernel } = wasm;
  if (fine.workspace) fine.arena = { memory: wasm.memory, offset: workspace };
  const ints = (offset: number, length: number) => new Int32Array(buffer, offset, length);
  const floats = (offset: number, length: number) => new Float64Array(buffer, offset, length);
  levels.forEach((L, l) => {
    const { ptr, col, val, coarse } = layout[l];
    ints(ptr, L.ptr.length).set(L.ptr);
    ints(col, L.col.length).set(L.col);
    L.ptr = ints(ptr, L.ptr.length);
    L.col = ints(col, L.col.length);
    L.val = floats(val, 9 * L.col.length);
    if (!coarse) return;
    const F = levels[l - 1], idx = F.pIdx!, start = F.pPtr!;
    L.blk = floats(coarse.blk, 27 * 9 * L.nN);
    L.dirty = new Uint8Array(buffer, coarse.dirty, L.nN);

    // Transpose the parent relation once. Fill backwards so every coarse
    // row still sees the original fine row, block and parent order.
    const rows = ints(coarse.rows, L.nN + 1), sources = ints(coarse.sources, idx.length);
    for (const i of idx) rows[i]++;
    for (let i = 1; i <= L.nN; i++) rows[i] += rows[i - 1];
    for (let i = F.nN - 1; i >= 0; i--) {
      for (let p = start[i]; p < start[i + 1]; p++) sources[--rows[idx[p]]] = i;
    }
    for (let i = 0; i <= L.nN; i++) rows[i] = coarse.sources + 4 * rows[i];

    // Split each destination into a row bias and a parent offset. This
    // avoids a table entry for every (row parent, block, column parent).
    const pos = (i: number) => L.ijk[3 * i] + 3 * L.ijk[3 * i + 1] + 9 * L.ijk[3 * i + 2];
    const bias = ints(coarse.bias, L.nN), targets = ints(coarse.targets, idx.length);
    for (let i = 0; i < L.nN; i++) bias[i] = coarse.blk + 72 * (27 * i + 13 - pos(i));
    for (let p = 0; p < idx.length; p++) targets[p] = 72 * pos(idx[p]);
    const nodes = ints(coarse.nodes, 4 * F.nN), weights = floats(coarse.nodes, 2 * F.nN);
    for (let i = 0; i < F.nN; i++) {
      nodes[4 * i] = coarse.targets + 4 * start[i];
      nodes[4 * i + 1] = coarse.targets + 4 * start[i + 1];
      // Midpoint interpolation gives every parent of i the same weight.
      weights[2 * i + 1] = F.pW![start[i]];
    }
    L.accumulate = () => kernel.galerkin(L.nN, coarse.dirty, coarse.rows, coarse.bias,
      coarse.nodes, F.ptr.byteOffset, F.col.byteOffset, F.val.byteOffset);
  });

  const [x, r, z, p, Ap] = Array.from({ length: 5 }, (_, i) => floats(vectors + 8 * n * i, n));
  const mul = (input: Float64Array, output: Float64Array) => {
    const src = input === p ? p : x;
    if (src !== input) src.set(input);
    kernel.mul(fine.nN, fine.ptr.byteOffset, fine.col.byteOffset, fine.val.byteOffset, src.byteOffset, Ap.byteOffset);
    if (output !== Ap) output.set(Ap);
  };
  return Object.assign(mul, { vectors: {
    x, r, z, p, Ap,
    dot: (a: Float64Array, b: Float64Array) => kernel.dot(n * 8, a.byteOffset, b.byteOffset),
    update: (alpha: number) => kernel.update(n * 8, x.byteOffset, r.byteOffset, p.byteOffset, Ap.byteOffset, alpha),
    direction: (beta: number) => kernel.direction(n * 8, p.byteOffset, z.byteOffset, beta),
  } });
}

export type Product = ((x: Float64Array, y: Float64Array) => void) & {
  vectors?: NonNullable<ReturnType<typeof prepareSolver>>['vectors'];
};
