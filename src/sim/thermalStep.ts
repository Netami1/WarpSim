import { bytes } from './thermalStep.generated';

let compiled: WebAssembly.Module | undefined;

function tryKernel(size: number) {
  // A browser policy may also disallow compilation. Keep the same typed
  // array layout for the TypeScript loop in either case.
  if (typeof WebAssembly === 'undefined' || new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) return;
  try {
    compiled ??= new WebAssembly.Module(bytes);
    const memory = new WebAssembly.Memory({ initial: Math.ceil(size / 65536) });
    const instance = new WebAssembly.Instance(compiled, { env: { memory } });
    return { buffer: memory.buffer, advance: instance.exports.advance as (...args: number[]) => void };
  } catch {
    return;
  }
}

// The Wasm code receives byte offsets into one fixed memory. Nothing in the
// returned thermal history references this scratch space.
export function thermalBuffers(n: number, nz: number, tableSize: number) {
  const slots = n + nz + 1;
  const floats = 9 * n + 2 * slots + tableSize; // C, total, eps, six faces, two temperatures, relaxation
  const size = floats * 8 + 6 * n * 4 + 2 * n;
  const kernel = tryKernel(size);
  const buffer = kernel?.buffer ?? new ArrayBuffer(size);
  let offset = 0;
  const take = (length: number) => {
    const a = new Float64Array(buffer, offset, length);
    offset += a.byteLength;
    return a;
  };
  const C = take(n), total = take(n), eps = take(n), conductance = take(6 * n);
  const temperature = take(slots), next = take(slots), relaxTab = take(tableSize);
  const source = new Int32Array(buffer, offset, 6 * n);
  offset += source.byteLength;
  const dep = new Uint8Array(buffer, offset, n), implicit = new Uint8Array(buffer, offset + n, n);
  const advanceFull = kernel && ((
    dt: number, prev: Float64Array, dest: Float64Array, limit: number,
    cutoff: number, solid: number, cte: number, hot: number, spacing: number,
  ) => kernel.advance(limit * 8, prev.byteOffset, dest.byteOffset, source.byteOffset, conductance.byteOffset,
    C.byteOffset, total.byteOffset, dep.byteOffset, eps.byteOffset, relaxTab.byteOffset, implicit.byteOffset,
    dt, cutoff, solid, cte, hot, spacing));
  return { C, total, eps, conductance, temperature, next, relaxTab, source, dep, implicit, advanceFull };
}
