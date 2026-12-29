import { bytes } from './assembly.generated';
import type { Shape } from './multigrid';

let compiled: WebAssembly.Module | undefined;

// One double modulus per eight node indices, followed by the brick, offsets,
// incident corners, dirty flags and the slot-to-packed-position map.
export function workspaceSize(rows: number, nodes: Int32Array, K: Float64Array, slots: Int32Array) {
  return nodes.length + K.byteLength + slots.byteLength + (rows + 1) * 4 + nodes.byteLength + rows + 27 * rows * 4;
}

// Group corners by node in element order to preserve the order of additions.
export function stiffnessKernel(rows: number, nodes: Int32Array, K: Float64Array, slots: Int32Array, fine?: Shape) {
  if (!rows || typeof WebAssembly === 'undefined' || new Uint8Array(new Uint16Array([1]).buffer)[0] !== 1) return;
  if (fine && !fine.arena) return;
  const entries = rows * 27 * 9;
  const elements = nodes.length / 8;
  const size = entries * 8 + elements * 8 + K.byteLength + slots.byteLength
    + (rows + 1) * 4 + nodes.byteLength + rows;
  let buffer: ArrayBuffer, assemble: (...args: number[]) => void;
  try {
    compiled ??= new WebAssembly.Module(bytes);
    const memory = fine?.arena?.memory ?? new WebAssembly.Memory({ initial: Math.ceil(size / 65536) });
    const instance = new WebAssembly.Instance(compiled, { env: { memory } });
    buffer = memory.buffer;
    assemble = instance.exports.assemble as typeof assemble;
  } catch {
    return; // Unsupported SIMD, browser policy or allocation failure.
  }

  const blocks = fine?.val ?? new Float64Array(buffer, 0, entries);
  const modulus = new Float64Array(buffer, fine?.arena?.offset ?? blocks.byteLength, elements);
  const brick = new Float64Array(buffer, modulus.byteOffset + modulus.byteLength, K.length);
  const offsets = new Int32Array(buffer, brick.byteOffset + brick.byteLength, slots.length);
  const starts = new Int32Array(buffer, offsets.byteOffset + offsets.byteLength, rows + 1);
  const corners = new Int32Array(buffer, starts.byteOffset + starts.byteLength, nodes.length);
  const map = new Int32Array(buffer, corners.byteOffset + corners.byteLength, fine ? 27 * rows : 0);
  if (fine) map.set(fine.index!);
  const dirty = new Uint8Array(buffer, map.byteOffset + map.byteLength, rows);
  for (const node of nodes) starts[node]++;
  for (let i = 1; i <= rows; i++) starts[i] += starts[i - 1];
  for (let i = nodes.length - 1; i >= 0; i--) corners[--starts[nodes[i]]] = i;

  // Pack the 24-column brick into contiguous 3 x 3 blocks.
  for (let a = 0; a < 8; a++) for (let b = 0; b < 8; b++) {
    const p = 8 * a + b;
    offsets[p] = slots[p] * (fine ? 4 : 72);
    for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++)
      brick[9 * p + 3 * r + c] = K[(3 * a + r) * 24 + 3 * b + c];
  }
  function rebuild(E: Float64Array) {
    modulus.set(E);
    assemble(rows, blocks.byteOffset, dirty.byteOffset, starts.byteOffset, corners.byteOffset,
      modulus.byteOffset, brick.byteOffset, offsets.byteOffset, fine?.ptr.byteOffset ?? 0, fine ? map.byteOffset : 0);
  }
  return { blocks, dirty, rebuild };
}
