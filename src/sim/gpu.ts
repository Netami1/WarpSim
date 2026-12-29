/// <reference types="@webgpu/types" />
import type { Accelerator, Shape } from './multigrid';
import { count } from './perf';

// For A = LL^T, L^T A^-1 = L^-1 has zero upper triangle.
// Recover the off-diagonal entries from the already computed trailing block,
// then the diagonal. Traverse contiguous rows and skip structural zeros.
export function inverse(L: Float64Array, n: number, out: Float64Array) {
  const row = new Float64Array(n);
  for (let i = n - 1; i >= 0; i--) {
    row.fill(0, i + 1);
    for (let k = i + 1; k < n; k++) {
      const a = L[k * n + i];
      if (!a) continue;
      for (let j = i + 1; j < n; j++) row[j] += a * out[k * n + j];
    }
    const d = 1 / L[i * n + i];
    let diag = d;
    for (let j = i + 1; j < n; j++) {
      const v = -row[j] * d;
      out[i * n + j] = out[j * n + i] = v;
      diag -= L[j * n + i] * v;
    }
    out[i * n + i] = diag * d;
  }
}

// Compare the actual float32 coefficients. Never assume that only bed bonds
// changed: temperature also changes stiffness. Merge nearby dirty blocks.
export function update(src: Float32Array | Float64Array, dst: Float32Array, fresh: boolean) {
  count('gpu.possibleBytes', dst.byteLength);
  const spans: [number, number][] = [];
  if (fresh) spans.push([0, src.length]);
  else {
    const stride = 4096;
    for (let i = 0; i < src.length; i += stride) {
      const end = Math.min(src.length, i + stride);
      for (let j = i; j < end; j++) {
        if (Math.fround(src[j]) === dst[j]) continue;
        const prev = spans.at(-1);
        if (prev && i - prev[1] <= stride) prev[1] = end;
        else spans.push([i, end]);
        break;
      }
    }
  }
  for (const [start, end] of spans) {
    dst.set(src.subarray(start, end), start);
    count('gpu.uploadBytes', 4 * (end - start));
  }
  return spans;
}

const rows = `
@group(0) @binding(0) var<storage,read> rowPtr:array<u32>;
@group(0) @binding(1) var<storage,read> col:array<u32>;
@group(0) @binding(2) var<storage,read> a:array<f32>;
@group(0) @binding(3) var<storage,read> b:array<f32>;
@group(0) @binding(4) var<storage,read_write> x:array<f32>;
@group(0) @binding(5) var<storage,read> d:array<f32>;
@group(0) @binding(6) var<storage,read> order:array<u32>;
@group(0) @binding(7) var<storage,read_write> residual:array<f32>;
fn defect(i:u32)->vec3f{
  let k=3*i;
  var r=vec3f(b[k],b[k+1],b[k+2]);
  for(var p=rowPtr[i];p<rowPtr[i+1];p++){
    let j=3*col[p];let o=9*p;
    r-=vec3f(a[o],a[o+3],a[o+6])*x[j]+vec3f(a[o+1],a[o+4],a[o+7])*x[j+1]+vec3f(a[o+2],a[o+5],a[o+8])*x[j+2];
  }
  return r;
}
`;
const smoother =
  rows +
  `
fn relaxNode(i:u32){
  let r=defect(i);let o=9*i;
  for(var j=0u;j<3;j++){
    let k=o+3*j;
    x[3*i+j]+=dot(vec3f(d[k],d[k+1],d[k+2]),r);
  }
}`;
const relax = smoother + `
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
  if(id.x<arrayLength(&order)){relaxNode(order[id.x]);}
}`;
// One workgroup owns the whole level. Even idle lanes must reach every
// storage barrier, including the transition between the two sweeps.
const pair = (width: number) => smoother + `
@compute @workgroup_size(${width}) fn main(@builtin(local_invocation_index) lane:u32){
  for(var step=0u;step<16u;step++){
    let c=step%8u;
    let p=order[c]+lane;
    if(p<order[c+1]){relaxNode(order[p]);}
    storageBarrier();
  }
}`;
const residual =
  rows +
  `
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;if(i+1>=arrayLength(&rowPtr)){return;}
  let r=defect(i);
  for(var j=0u;j<3;j++){residual[3*i+j]=r[j];}
}`;
const transfer = (add: boolean) => `
@group(0) @binding(0) var<storage,read> rowPtr:array<u32>;
@group(0) @binding(1) var<storage,read> col:array<u32>;
@group(0) @binding(2) var<storage,read> w:array<f32>;
@group(0) @binding(3) var<storage,read> src:array<f32>;
@group(0) @binding(4) var<storage,read_write> dst:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
  let i=id.x;if(i+1>=arrayLength(&rowPtr)){return;}
  var s=vec3f(0);
  for(var p=rowPtr[i];p<rowPtr[i+1];p++){
    let j=3*col[p];s+=w[p]*vec3f(src[j],src[j+1],src[j+2]);
  }
  for(var j=0u;j<3;j++){dst[3*i+j]${add ? '+=' : '='}s[j];}
}`;
const coarse = `
@group(0) @binding(0) var<storage,read> inv:array<f32>;
@group(0) @binding(1) var<storage,read> b:array<f32>;
@group(0) @binding(2) var<storage,read_write> x:array<f32>;
@compute @workgroup_size(64) fn main(@builtin(global_invocation_id) id:vec3u){
  let n=arrayLength(&b);if(id.x>=n){return;}
  var s=0.0;
  for(var j=0u;j<n;j++){s+=inv[id.x*n+j]*b[j];}
  x[id.x]=s;
}`;

type Dispatch = { pipeline: GPUComputePipeline; group: GPUBindGroup; groups: number };

// Each simulation worker owns one device. Nothing here requires cross-origin isolation.
export async function withTimeout<T>(op: Promise<T>): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      op,
      new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(Error('WebGPU timeout')), 15000);
      }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}

export async function openGPU(): Promise<{ accelerate: Accelerator; close: () => void } | null> {
  const adapter = await globalThis.navigator?.gpu?.requestAdapter({ powerPreference: 'high-performance' });
  if (!adapter || adapter.info?.isFallbackAdapter || ('isFallbackAdapter' in adapter && adapter.isFallbackAdapter))
    return null;
  const device = await adapter.requestDevice();
  let failed = false;
  device.lost.then(() => {
    failed = true;
  });
  device.onuncapturederror = () => {
    failed = true;
    device.destroy();
  };
  const U = GPUBufferUsage;
  const pipelines = new Map<string, GPUComputePipeline>();
  function pipeline(src: string) {
    if (!pipelines.has(src))
      pipelines.set(
        src,
        device.createComputePipeline({
          layout: 'auto',
          compute: { module: device.createShaderModule({ code: src }), entryPoint: 'main' },
        }),
      );
    return pipelines.get(src)!;
  }
  let buffers: GPUBuffer[] = [];
  function buf(
    data: number | Float32Array | Uint32Array | Int32Array,
    usage: number = U.STORAGE | U.COPY_SRC | U.COPY_DST,
  ) {
    const size = typeof data === 'number' ? data : data.byteLength;
    const b = device.createBuffer({ size, usage });
    buffers.push(b);
    if (typeof data !== 'number') device.queue.writeBuffer(b, 0, data.slice());
    return b;
  }
  function kernel(src: string, n: number, args: (GPUBuffer | null)[], width = 64): Dispatch {
    const p = pipeline(src);
    const entries = args.flatMap((buffer, binding) => (buffer ? [{ binding, resource: { buffer } }] : []));
    const group = device.createBindGroup({ layout: p.getBindGroupLayout(0), entries });
    return { pipeline: p, group, groups: Math.ceil(n / width) };
  }
  // Transpose interpolation so restriction gathers without floating-point atomics.
  function transpose(L: Shape, n: number) {
    const ptr = new Uint32Array(n + 1),
      idx = new Uint32Array(L.pIdx!.length),
      w = new Float32Array(idx.length);
    for (const j of L.pIdx!) ptr[j + 1]++;
    for (let i = 1; i <= n; i++) ptr[i] += ptr[i - 1];
    const cursor = ptr.slice();
    for (let i = 0; i < L.nN; i++)
      for (let p = L.pPtr![i]; p < L.pPtr![i + 1]; p++) {
        const q = cursor[L.pIdx![p]]++;
        idx[q] = i;
        w[q] = L.pW![p];
      }
    return [buf(ptr), buf(idx), buf(w)];
  }

  function setup(init: Shape[]) {
    for (const b of buffers) b.destroy();
    buffers = [];
    const n = init[init.length - 1].nN * 3;
    if (
      n > 450 ||
      init.some(
        (l) =>
          l.nN > 64 * device.limits.maxComputeWorkgroupsPerDimension ||
          l.v32.byteLength > device.limits.maxStorageBufferBindingSize,
      )
    )
      throw Error('GPU mesh too large');
    const vec = new Float32Array(init[0].nN * 3);
    const work = new Float64Array(n * n),
      inv = new Float32Array(n * n);
    const xs = init.map((l) => buf(12 * l.nN)),
      bs = init.map((l) => buf(12 * l.nN));
    const seq: Dispatch[] = [],
      coarseMatrix = buf(inv.byteLength);
    const matrices: { buffer: GPUBuffer; level: Shape; version?: number }[] = [];
    const updates: { buffer: GPUBuffer; src: Float32Array | Float64Array; prev: Float32Array<ArrayBuffer> }[] = [];
    function coefficients(src: Float32Array | Float64Array) {
      const prev = new Float32Array(src.length),
        buffer = buf(prev.byteLength);
      updates.push({ buffer, src, prev });
      return buffer;
    }
    function level(k: number) {
      const L = init[k],
        n = L.nN,
        x = xs[k],
        b = bs[k];
      if (k === init.length - 1) {
        seq.push(kernel(coarse, 3 * n, [coarseMatrix, b, x]));
        return;
      }
      const matrix = buf(L.v32.byteLength);
      matrices.push({ buffer: matrix, level: L });
      const A = [buf(L.ptr), buf(L.col), matrix, b, x],
        d = coefficients(L.dinv),
        r = buf(n * 12);

      // A brick connects only different parity triples. Each colour can
      // update in parallel but must finish before the next colour starts.
      const colors: number[][] = Array.from({ length: 8 }, () => []);
      for (let i = 0; i < n; i++) {
        const [a, b, c] = L.ijk.subarray(3 * i, 3 * i + 3);
        colors[(a & 1) + 2 * (b & 1) + 4 * (c & 1)].push(i);
      }
      const largest = Math.max(...colors.map(a => a.length));
      const width = [64, 128, 256].find(w => w >= largest &&
        w <= device.limits.maxComputeWorkgroupSizeX && w <= device.limits.maxComputeInvocationsPerWorkgroup);
      let forward: Dispatch[], backward: Dispatch[];
      if (width) {
        // Nine absolute offsets followed by the node indices in sweep order.
        const packed = (groups: number[][]) => {
          const order = new Uint32Array(9 + n);
          order[0] = 9;
          groups.forEach((nodes, c) => {
            order.set(nodes, order[c]);
            order[c + 1] = order[c] + nodes.length;
          });
          return kernel(pair(width), largest, [...A, d, buf(order)], width);
        };
        forward = [packed(colors)];
        backward = [packed(colors.reverse())];
      } else {
        // Barriers cannot synchronize multiple workgroups. Keep dispatch
        // boundaries between colours on larger grids.
        const gs = colors.filter(a => a.length)
          .map(a => kernel(relax, a.length, [...A, d, buf(Uint32Array.from(a))]));
        forward = [...gs, ...gs];
        backward = forward.slice().reverse();
      }
      seq.push(...forward, kernel(residual, n, [...A, null, null, r]));
      const nc = init[k + 1].nN;
      seq.push(kernel(transfer(false), nc, [...transpose(L, nc), r, bs[k + 1]]));
      level(k + 1);
      seq.push(kernel(transfer(true), n, [buf(L.pPtr!), buf(L.pIdx!), buf(Float32Array.from(L.pW!)), xs[k + 1], x]));
      seq.push(...backward);
    }
    level(0);
    const read = buf(vec.byteLength, U.COPY_DST | U.MAP_READ);
    let fresh = true;
    function prepare(L: Float64Array) {
      inverse(L, n, work);
      inv.set(work);
      device.queue.writeBuffer(coarseMatrix, 0, inv);
      for (const m of matrices) {
        const { ptr, dirty, v32, nN, version } = m.level;
        // A CPU solve or a failed prepare can consume a set of dirty rows.
        // Resynchronise from the whole matrix if we missed a build.
        const full = m.version === undefined || version !== m.version + 1;
        count('gpu.possibleBytes', v32.byteLength);
        for (let i = 0; i < nN;) {
          if (!full && !dirty[i]) { i++; continue; }
          const start = ptr[i++] * 9;
          let end = i;
          // Bridge gaps up to about 16 KiB to avoid many small queue writes.
          while (i < nN && (full || ptr[i] - ptr[end] <= 450)) {
            if (full || dirty[i]) end = i + 1;
            i++;
          }
          const length = ptr[end] * 9 - start;
          count('gpu.uploadBytes', 4 * length);
          device.queue.writeBuffer(m.buffer, 4 * start, v32, start, length);
        }
        m.version = version;
      }
      for (const { buffer, src, prev } of updates) {
        for (const [start, end] of update(src, prev, fresh))
          device.queue.writeBuffer(buffer, start * 4, prev, start, end - start);
      }
      fresh = false;
    }
    async function cycle(r: Float64Array, z: Float64Array) {
      vec.set(r);
      device.queue.writeBuffer(bs[0], 0, vec);
      const enc = device.createCommandEncoder();
      // The dense solve overwrites every coarsest component.
      for (let i = 0; i < xs.length - 1; i++) enc.clearBuffer(xs[i]);
      const pass = enc.beginComputePass();
      let active: GPUComputePipeline | undefined;
      for (const { pipeline, group, groups } of seq) {
        if (active !== pipeline) pass.setPipeline(pipeline);
        active = pipeline;
        pass.setBindGroup(0, group);
        pass.dispatchWorkgroups(groups);
      }
      pass.end();
      enc.copyBufferToBuffer(xs[0], 0, read, 0, vec.byteLength);
      device.queue.submit([enc.finish()]);
      await withTimeout(read.mapAsync(GPUMapMode.READ));
      vec.set(new Float32Array(read.getMappedRange()));
      read.unmap();
      if (failed) throw Error('WebGPU device lost');
      z.set(vec);
    }
    return { init, prepare, cycle };
  }

  let current: ReturnType<typeof setup> | undefined;
  const accelerate: Accelerator = (levels, L) => {
    if (failed) throw Error('WebGPU unavailable');
    if (current?.init !== levels) current = setup(levels);
    current.prepare(L);
    count('gpu.solves');
    return current.cycle;
  };
  return { accelerate, close: () => device.destroy() };
}
