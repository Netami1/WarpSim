import { bytes } from './thermalStep.generated';

let compiled: WebAssembly.Module | undefined;
// Only completed runs return a kernel. A nested progress callback gets its own.
let idle: { memory: WebAssembly.Memory; advance: (...args: number[]) => void } | undefined;

function tryKernel(size: number) {
  // Missing SIMD, browser policy or allocation failure all use the scalar loop.
  if (typeof WebAssembly === 'undefined' || new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) return;
  try {
    compiled ??= new WebAssembly.Module(bytes);
    const pages = Math.ceil(size / 65536);
    if (idle) {
      const kernel = idle;
      idle = undefined;
      const extra = pages - kernel.memory.buffer.byteLength / 65536;
      if (extra > 0) kernel.memory.grow(extra);
      return kernel;
    }
    const memory = new WebAssembly.Memory({ initial: pages });
    const instance = new WebAssembly.Instance(compiled, { env: { memory } });
    return { memory, advance: instance.exports.advance as (...args: number[]) => void };
  } catch {
    return;
  }
}

// The Wasm code receives byte offsets into one fixed memory. Nothing in the
// returned thermal history references this scratch space.
export function thermalBuffers(n: number, nz: number, tableSize: number) {
  // Pad the last pair. The unused lane stays undeposited.
  const count = n;
  n += n & 1;
  const slots = n + nz + 1;
  const floats = 9 * n + 2 * slots + tableSize; // C, total, eps, six faces, two temperatures, relaxation
  const size = floats * 8 + 6 * n * 4 + 2 * n;
  const kernel = tryKernel(size);
  const buffer = kernel?.memory.buffer ?? new ArrayBuffer(size);
  let offset = 0;
  const take = (length: number) => {
    const a = new Float64Array(buffer, offset, length);
    offset += a.byteLength;
    return a;
  };
  const C = take(n), total = take(n), eps = take(n).subarray(0, count), conductance = take(6 * n);
  const temperature = take(slots), next = take(slots), relaxTab = take(tableSize);
  const source = new Int32Array(buffer, offset, 6 * n);
  offset += source.byteLength;
  const dep = new Uint8Array(buffer, offset, n), implicit = new Uint8Array(buffer, offset + n, n);
  // Gaps must have safe source indices even when their paired voxel is active.
  source.fill(0);
  dep.fill(0);
  implicit.fill(0);
  eps.fill(0);
  const release = () => { if (kernel) idle = kernel; };
  const advanceFull = kernel && ((
    dt: number, prev: Float64Array, dest: Float64Array, limit: number,
    cutoff: number, solid: number, cte: number, hot: number, spacing: number,
  ) => kernel.advance(limit * 8, prev.byteOffset, dest.byteOffset, source.byteOffset, conductance.byteOffset,
    C.byteOffset, total.byteOffset, dep.byteOffset, eps.byteOffset, relaxTab.byteOffset, implicit.byteOffset,
    dt, cutoff, solid, cte, hot, spacing));
  return { C, total, eps, conductance, temperature, next, relaxTab, source, dep, implicit, advanceFull, release };
}
