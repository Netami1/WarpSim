// Layers as run-length rows, and what one layer says about itself and the layer below it.
//
// A layer is stored as runs: for each pixel row, the cured spans [x0, x1] (inclusive pixel indices). Memory
// follows the outline rather than the area, so whole prints can be checked at the printer's own pixel.
// Pixels are cured when their centre is inside the part; the cross-section is taken at the middle of the
// layer and filled by the nonzero winding rule, as slicers do: shells that overlap (supports pushed into the
// model, a raft under them) add up, and an inner shell facing inward (a hollow) takes away. A row whose crossings
// do not pair up (a mesh that is not closed there: a support column ending open inside its tip) counts only the
// way the layer's closed rows face and never below zero, so a stray crossing cannot fill the gap to the next part.
//
// Connectivity: cured pixels connect to their 8 neighbours (light bleeds across a pixel corner), empty pixels
// to their 4 neighbours, the usual pairing that keeps the two from crossing each other.

/** The pixel grid every layer of a print shares. Plate mm: pixel (i, j) covers origin + [i, i+1) × pitch. */
export interface Grid {
  pitch: number;
  nx: number;
  ny: number;
  origin: [number, number];
  /** z of layer 0's bottom, mm */
  z0: number;
  layerHeight: number;
  nLayers: number;
}

/** One layer: row j's runs are x0/x1[start[j] .. start[j+1]), sorted and not touching. */
export interface Runs {
  start: Int32Array;
  x0: Int32Array;
  x1: Int32Array;
}

/** Triangles as plain xyz (9 floats each, `I` null) or as positions with an index buffer. */
export interface Tris {
  P: Float32Array;
  I: Uint32Array | null;
}
export const triCount = (t: Tris) => (t.I ? t.I.length / 3 : t.P.length / 9);
const vtx = (t: Tris, tri: number, c: number) => (t.I ? t.I[3 * tri + c] * 3 : 9 * tri + 3 * c);

/** The grid over the triangles' box at `pitch` × `layerHeight`, two empty pixels of margin all round. */
export function gridFor(t: Tris, pitch: number, layerHeight: number): Grid {
  const n = triCount(t);
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let tri = 0; tri < n; tri++)
    for (let c = 0; c < 3; c++) {
      const o = vtx(t, tri, c);
      for (let a = 0; a < 3; a++) { const v = t.P[o + a]; if (v < lo[a]) lo[a] = v; if (v > hi[a]) hi[a] = v; }
    }
  if (!(hi[0] >= lo[0])) return { pitch, nx: 1, ny: 1, origin: [0, 0], z0: 0, layerHeight, nLayers: 0 };
  // layers count from the plate, also under a part raised off it (its supports start there)
  const z0 = lo[2] >= 0 ? 0 : lo[2];
  return {
    pitch, layerHeight, z0,
    nx: Math.ceil((hi[0] - lo[0]) / pitch) + 4,
    ny: Math.ceil((hi[1] - lo[1]) / pitch) + 4,
    origin: [lo[0] - 2 * pitch, lo[1] - 2 * pitch],
    nLayers: Math.max(0, Math.ceil((hi[2] - z0) / layerHeight - 1e-6)),
  };
}

/** The slicing plane of layer k: its middle, nudged off round values so it never runs exactly through a vertex. */
export const layerZ = (g: Grid, k: number) => g.z0 + (k + 0.5) * g.layerHeight + 1.37e-7;

/**
 * Row crossings of one layer, split by direction: where scanning toward +x enters a shell (`into`) and where it
 * leaves one (`outOf`), by the triangle's facing. Kept flat (row, direction, x) and sorted into rows once the
 * layer's triangles are all in.
 */
class RowCross {
  n = 0;
  x = new Float64Array(1024);
  key = new Int32Array(1024);
  /** per row j: its crossings out of a shell from off[2j], into one from off[2j + 1], up to off[2j + 2] */
  off: Int32Array;
  sorted = new Float64Array(1024);
  constructor(readonly ny: number) { this.off = new Int32Array(2 * ny + 1); }
  push(j: number, into: boolean, x: number) {
    if (this.n === this.x.length) {
      const x2 = new Float64Array(2 * this.n), k2 = new Int32Array(2 * this.n);
      x2.set(this.x); k2.set(this.key); this.x = x2; this.key = k2;
    }
    this.x[this.n] = x; this.key[this.n++] = 2 * j + (into ? 1 : 0);
  }
  /** Sorts the crossings into rows (and each row's two lists by x), then forgets them for the next layer. */
  sort() {
    const n = this.n, off = this.off, key = this.key;
    off.fill(0);
    for (let i = 0; i < n; i++) off[key[i] + 1]++;
    for (let i = 0; i < off.length - 1; i++) off[i + 1] += off[i];
    if (this.sorted.length < n) this.sorted = new Float64Array(this.x.length);
    const S = this.sorted, at = off.slice(0, off.length - 1);
    for (let i = 0; i < n; i++) S[at[key[i]]++] = this.x[i];
    for (let i = 0; i < off.length - 1; i++) if (off[i + 1] - off[i] > 1) S.subarray(off[i], off[i + 1]).sort();
    this.n = 0;
  }
}

/** Pushes the row crossings of triangle `tri` with the plane at `z`. */
function crossRows(t: Tris, tri: number, z: number, g: Grid, rows: RowCross) {
  const P = t.P, a = vtx(t, tri, 0), b = vtx(t, tri, 1), c = vtx(t, tri, 2);
  let n = 0, xa = 0, ya = 0, xb = 0, yb = 0;
  // the two edges crossing the plane (none or two), in the order a-b, b-c, c-a
  for (let e = 0; e < 3; e++) {
    const u = e === 0 ? a : e === 1 ? b : c, v = e === 0 ? b : e === 1 ? c : a;
    const zu = P[u + 2], zv = P[v + 2];
    if ((zu < z) === (zv < z)) continue;
    const f = (z - zu) / (zv - zu), x = P[u] + f * (P[v] - P[u]), y = P[u + 1] + f * (P[v + 1] - P[u + 1]);
    if (n === 0) { xa = x; ya = y; } else { xb = x; yb = y; }
    n++;
  }
  if (n !== 2) return;
  // the outward normal's x part says which way the boundary runs: facing +x the solid is behind (leaving)
  const nx = (P[b + 1] - P[a + 1]) * (P[c + 2] - P[a + 2]) - (P[b + 2] - P[a + 2]) * (P[c + 1] - P[a + 1]);
  if (nx === 0) return;
  const into = !(nx > 0);
  const p = g.pitch, oy = g.origin[1];
  // crossings with pixel-row centres, half-open in y so a shared end counts once
  const j0 = Math.max(0, Math.ceil((Math.min(ya, yb) - oy) / p - 0.5));
  const j1 = Math.min(g.ny - 1, Math.ceil((Math.max(ya, yb) - oy) / p - 0.5) - 1);
  for (let j = j0; j <= j1; j++) rows.push(j, into, xa + ((oy + (j + 0.5) * p - ya) / (yb - ya)) * (xb - xa));
}

/**
 * Turns each row's crossings into runs (pixels whose centre has nonzero winding), merging runs that touch. Rows
 * whose crossings do not pair up are swept one way only (see the top of the file).
 */
function rowsToRuns(rows: RowCross, g: Grid): Runs {
  rows.sort();
  const S = rows.sorted, off = rows.off;
  // which way the layer faces: in its closed rows, whether the first crossing goes into the solid or out of it
  // (out first: a mesh saved inside out)
  let inFirst = 0, outFirst = 0;
  for (let j = 0; j < g.ny; j++) {
    const d0 = off[2 * j], u0 = off[2 * j + 1], u1 = off[2 * j + 2];
    if (u1 === u0 || u1 - u0 !== u0 - d0) continue;
    if (S[u0] <= S[d0]) inFirst++; else outFirst++;
  }
  const sense = inFirst >= outFirst ? 1 : -1;
  const start = new Int32Array(g.ny + 1);
  const x0: number[] = [], x1: number[] = [];
  const p = g.pitch, ox = g.origin[0];
  const push = (j: number, a: number, b: number) => {
    const i0 = Math.max(0, Math.ceil((a - ox) / p - 0.5));
    const i1 = Math.min(g.nx - 1, Math.ceil((b - ox) / p - 0.5) - 1);
    if (i1 < i0) return;
    const last = x0.length - 1;
    if (last >= start[j] && i0 <= x1[last] + 1) { if (i1 > x1[last]) x1[last] = i1; }
    else { x0.push(i0); x1.push(i1); }
  };
  for (let j = 0; j < g.ny; j++) {
    start[j] = x0.length;
    const d0 = off[2 * j], u0 = off[2 * j + 1], u1 = off[2 * j + 2];
    if (u1 - d0 >= 2) {
      // sweep both lists in x; a span is solid while the winding number is not zero
      const open = u1 - u0 !== u0 - d0;
      let a = u0, b = d0, wind = 0, from = 0;
      while (a < u1 || b < u0) {
        const enter = b >= u0 || (a < u1 && S[a] <= S[b]);
        const x = enter ? S[a++] : S[b++];
        const was = wind;
        wind += enter ? 1 : -1;
        if (open && wind * sense < 0) wind = 0;
        if (was === 0 && wind !== 0) from = x;
        else if (was !== 0 && wind === 0) push(j, from, x);
      }
    }
  }
  start[g.ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
}

/** 0, 1, … n − 1 (a plain loop: Int32Array.from with a map function is many times slower). */
export function iota(n: number) {
  const a = new Int32Array(n);
  for (let i = 0; i < n; i++) a[i] = i;
  return a;
}

/** Triangle indices 0 … n − 1 ordered by zlo (a radix sort on the float bits; equal values in any order). */
function orderByZ(zlo: Float32Array): Int32Array {
  const n = zlo.length, bits = new Uint32Array(zlo.buffer, zlo.byteOffset, n), key = new Uint32Array(n);
  // float bits made to sort as unsigned integers: negatives flipped whole, positives with the sign bit set
  for (let i = 0; i < n; i++) { const v = bits[i]; key[i] = v & 0x80000000 ? ~v >>> 0 : (v | 0x80000000) >>> 0; }
  let src = iota(n), dst = new Int32Array(n);
  const cnt = new Int32Array(65537);
  for (const shift of [0, 16]) {
    cnt.fill(0);
    for (let i = 0; i < n; i++) cnt[((key[src[i]] >>> shift) & 0xffff) + 1]++;
    for (let i = 0; i < 65536; i++) cnt[i + 1] += cnt[i];
    for (let i = 0; i < n; i++) { const t = src[i]; dst[cnt[(key[t] >>> shift) & 0xffff]++] = t; }
    [src, dst] = [dst, src];
  }
  return src;
}

/**
 * Slices layers in increasing order with an active-triangle sweep: build once per range of layers, then call
 * `at(k)` with k never going down.
 */
export class LayerSweep {
  private order: Int32Array;
  private zlo: Float32Array;
  private zhi: Float32Array;
  private next = 0;
  private active = new Int32Array(1024);
  private nActive = 0;
  private rows: RowCross;
  constructor(private t: Tris, private g: Grid) {
    const n = triCount(t);
    this.zlo = new Float32Array(n); this.zhi = new Float32Array(n);
    for (let tri = 0; tri < n; tri++) {
      const a = t.P[vtx(t, tri, 0) + 2], b = t.P[vtx(t, tri, 1) + 2], c = t.P[vtx(t, tri, 2) + 2];
      this.zlo[tri] = Math.min(a, b, c); this.zhi[tri] = Math.max(a, b, c);
    }
    this.order = orderByZ(this.zlo);
    this.rows = new RowCross(g.ny);
  }
  at(k: number): Runs {
    const z = layerZ(this.g, k), n = this.order.length, zhi = this.zhi;
    // drop the triangles that end under the plane, take in those starting at or under it
    let m = 0;
    for (let i = 0; i < this.nActive; i++) { const t = this.active[i]; if (zhi[t] >= z) this.active[m++] = t; }
    while (this.next < n && this.zlo[this.order[this.next]] <= z) {
      const t = this.order[this.next++];
      if (!(zhi[t] >= z)) continue;
      if (m === this.active.length) { const a2 = new Int32Array(2 * m); a2.set(this.active); this.active = a2; }
      this.active[m++] = t;
    }
    this.nActive = m;
    for (let i = 0; i < m; i++) crossRows(this.t, this.active[i], z, this.g, this.rows);
    return rowsToRuns(this.rows, this.g);
  }
}

/** Boolean of two layers' runs, row by row: 'and', 'or', or 'sub' (A without B). */
export function runsOp(A: Runs, B: Runs, op: 'and' | 'or' | 'sub'): Runs {
  const ny = A.start.length - 1, start = new Int32Array(ny + 1), x0: number[] = [], x1: number[] = [];
  const keep = op === 'and' ? (a: boolean, b: boolean) => a && b : op === 'or' ? (a: boolean, b: boolean) => a || b : (a: boolean, b: boolean) => a && !b;
  for (let j = 0; j < ny; j++) {
    start[j] = x0.length;
    let a = A.start[j], b = B.start[j];
    const aEnd = A.start[j + 1], bEnd = B.start[j + 1];
    // walk the edges of both (half-open [x0, x1 + 1)) in x
    let inA = false, inB = false, from = 0, on = false;
    while (a < aEnd || b < bEnd || inA || inB) {
      const ea = inA ? A.x1[a] + 1 : a < aEnd ? A.x0[a] : Infinity;
      const eb = inB ? B.x1[b] + 1 : b < bEnd ? B.x0[b] : Infinity;
      const x = Math.min(ea, eb);
      if (ea === x) { if (inA) { inA = false; a++; } else inA = true; }
      if (eb === x) { if (inB) { inB = false; b++; } else inB = true; }
      const now = keep(inA, inB);
      if (now && !on) from = x;
      else if (!now && on) {
        const last = x0.length - 1;
        if (last >= start[j] && x1[last] === from - 1) x1[last] = x - 1; else { x0.push(from); x1.push(x - 1); }
      }
      on = now;
    }
  }
  start[ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
}

/** Runs grown by d pixels in x and y (a square around each pixel). */
export function dilateRuns(R: Runs, d: number): Runs {
  const ny = R.start.length - 1, start = new Int32Array(ny + 1), x0: number[] = [], x1: number[] = [];
  const lo: number[] = [], hi: number[] = [];
  for (let j = 0; j < ny; j++) {
    start[j] = x0.length;
    lo.length = 0; hi.length = 0;
    for (let jj = Math.max(0, j - d); jj <= Math.min(ny - 1, j + d); jj++)
      for (let q = R.start[jj]; q < R.start[jj + 1]; q++) { lo.push(R.x0[q] - d); hi.push(R.x1[q] + d); }
    if (!lo.length) continue;
    const order = Array.from(lo.keys()).sort((a, b) => lo[a] - lo[b]);
    let a = lo[order[0]], b = hi[order[0]];
    for (let i = 1; i < order.length; i++) {
      const o = order[i];
      if (lo[o] <= b + 1) b = Math.max(b, hi[o]); else { x0.push(a); x1.push(b); a = lo[o]; b = hi[o]; }
    }
    x0.push(a); x1.push(b);
  }
  start[ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
}

/** Per-triangle z ranges of a mesh, for slicing single layers out of order (kept per mesh by the caller). */
export function zRanges(t: Tris) {
  const n = triCount(t), zlo = new Float32Array(n), zhi = new Float32Array(n);
  for (let tri = 0; tri < n; tri++) {
    const a = t.P[vtx(t, tri, 0) + 2], b = t.P[vtx(t, tri, 1) + 2], c = t.P[vtx(t, tri, 2) + 2];
    zlo[tri] = Math.min(a, b, c); zhi[tri] = Math.max(a, b, c);
  }
  return { zlo, zhi };
}

type ZRanges = { zlo: Float32Array; zhi: Float32Array };
/**
 * The triangles by height, made once per z ranges: the z range split into even buckets, each listing (in index
 * order) the triangles that reach into it. A plane, or a band of heights, only looks at the triangles of its buckets.
 */
interface ZIndex { zmin: number; dz: number; nb: number; start: Int32Array; tris: Int32Array; first: Uint16Array }
const zIndexes = new WeakMap<ZRanges, ZIndex>();
function zIndexOf(z: ZRanges): ZIndex {
  let ix = zIndexes.get(z);
  if (ix) return ix;
  const n = z.zlo.length;
  let zmin = Infinity, zmax = -Infinity;
  for (let i = 0; i < n; i++) { if (z.zlo[i] < zmin) zmin = z.zlo[i]; if (z.zhi[i] > zmax) zmax = z.zhi[i]; }
  const nb = Math.max(1, Math.min(4096, Math.ceil(n / 256))), dz = zmax > zmin ? (zmax - zmin) / nb : 1;
  const bucket = (v: number) => Math.min(nb - 1, Math.max(0, Math.floor((v - zmin) / dz)));
  const start = new Int32Array(nb + 1);
  for (let i = 0; i < n; i++) if (z.zlo[i] <= z.zhi[i]) for (let b = bucket(z.zlo[i]), b1 = bucket(z.zhi[i]); b <= b1; b++) start[b + 1]++;
  for (let b = 0; b < nb; b++) start[b + 1] += start[b];
  const tris = new Int32Array(start[nb]), at = start.slice(0, nb), first = new Uint16Array(n);
  for (let i = 0; i < n; i++) if (z.zlo[i] <= z.zhi[i]) { first[i] = bucket(z.zlo[i]); for (let b = first[i], b1 = bucket(z.zhi[i]); b <= b1; b++) tris[at[b]++] = i; }
  zIndexes.set(z, (ix = { zmin, dz, nb, start, tris, first }));
  return ix;
}
const zBucket = (ix: ZIndex, v: number) => Math.min(ix.nb - 1, Math.max(0, Math.floor((v - ix.zmin) / ix.dz)));

/**
 * The triangles whose z range meets [lo, hi] (zhi ≥ lo and zlo ≤ hi), bucket by bucket: in index order within each
 * of the band's buckets, not overall (a sweep sorts them by height anyway).
 */
export function trisInZ(z: ZRanges, lo: number, hi: number): Int32Array {
  const ix = zIndexOf(z), b0 = zBucket(ix, lo), b1 = zBucket(ix, hi), out = new Int32Array(ix.start[b1 + 1] - ix.start[b0]);
  let m = 0;
  // each triangle once: from the first of the band's buckets it reaches into
  for (let b = b0; b <= b1; b++)
    for (let o = ix.start[b]; o < ix.start[b + 1]; o++) {
      const t = ix.tris[o];
      if (b > b0 && ix.first[t] < b) continue;
      if (z.zhi[t] >= lo && z.zlo[t] <= hi) out[m++] = t;
    }
  return out.subarray(0, m);
}

/** Slices one layer, testing only the triangles that reach its height: for showing a single layer. */
export function sliceOne(t: Tris, z: ZRanges, g: Grid, k: number): Runs {
  const rows = new RowCross(g.ny);
  const zz = layerZ(g, k), ix = zIndexOf(z), b = zBucket(ix, zz);
  for (let o = ix.start[b]; o < ix.start[b + 1]; o++) { const tri = ix.tris[o]; if (z.zlo[tri] <= zz && z.zhi[tri] >= zz) crossRows(t, tri, zz, g, rows); }
  return rowsToRuns(rows, g);
}

export function runPixels(r: Runs) {
  let n = 0;
  for (let q = 0; q < r.x0.length; q++) n += r.x1[q] - r.x0[q] + 1;
  return n;
}

/** The empty spans of every row: the layer's complement. */
export function complement(r: Runs, nx: number): Runs {
  const ny = r.start.length - 1;
  const start = new Int32Array(ny + 1), x0: number[] = [], x1: number[] = [];
  for (let j = 0; j < ny; j++) {
    start[j] = x0.length;
    let x = 0;
    for (let q = r.start[j]; q < r.start[j + 1]; q++) {
      if (r.x0[q] > x) { x0.push(x); x1.push(r.x0[q] - 1); }
      x = r.x1[q] + 1;
    }
    if (x <= nx - 1) { x0.push(x); x1.push(nx - 1); }
  }
  start[ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
}

function find(par: Int32Array, a: number) {
  while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; }
  return a;
}

/**
 * Connected components of a layer's runs: `label` per run, numbered in the order components first appear
 * (row by row), so the same layer always gets the same numbers. `gap` 1 joins runs touching at a corner
 * (8-connected), 0 needs them to share an edge (4-connected).
 */
export function labelRuns(r: Runs, gap: 0 | 1) {
  const n = r.x0.length, ny = r.start.length - 1;
  const par = iota(n);
  for (let j = 0; j + 1 < ny; j++) {
    let a = r.start[j], b = r.start[j + 1];
    const aEnd = r.start[j + 1], bEnd = r.start[j + 2];
    while (a < aEnd && b < bEnd) {
      if (r.x0[b] <= r.x1[a] + gap && r.x0[a] <= r.x1[b] + gap) {
        const ra = find(par, a), rb = find(par, b);
        if (ra !== rb) par[Math.max(ra, rb)] = Math.min(ra, rb);
      }
      if (r.x1[a] < r.x1[b]) a++; else b++;
    }
  }
  const label = new Int32Array(n), id = new Int32Array(n).fill(-1);
  let count = 0;
  for (let q = 0; q < n; q++) {
    const root = find(par, q);
    if (id[root] < 0) id[root] = count++;
    label[q] = id[root];
  }
  return { label, count };
}

/** Area (pixels), pixel-centre sums and box of each component. */
export interface CompStats {
  n: number;
  area: Float64Array;
  sx: Float64Array;
  sy: Float64Array;
  /** minI, minJ, maxI, maxJ per component */
  box: Int32Array;
}

function compStats(r: Runs, label: Int32Array, n: number, skip?: (c: number) => boolean): CompStats {
  const area = new Float64Array(n), sx = new Float64Array(n), sy = new Float64Array(n), box = new Int32Array(4 * n);
  for (let c = 0; c < n; c++) { box[4 * c] = box[4 * c + 1] = 2 ** 30; box[4 * c + 2] = box[4 * c + 3] = -1; }
  const ny = r.start.length - 1;
  for (let j = 0; j < ny; j++)
    for (let q = r.start[j]; q < r.start[j + 1]; q++) {
      const c = label[q];
      if (c < 0 || skip?.(c)) continue;
      const len = r.x1[q] - r.x0[q] + 1;
      area[c] += len;
      sx[c] += ((r.x0[q] + r.x1[q] + 1) / 2) * len; // pixel centres sit at i + 0.5
      sy[c] += (j + 0.5) * len;
      const b = 4 * c;
      if (r.x0[q] < box[b]) box[b] = r.x0[q];
      if (j < box[b + 1]) box[b + 1] = j;
      if (r.x1[q] > box[b + 2]) box[b + 2] = r.x1[q];
      if (j > box[b + 3]) box[b + 3] = j;
    }
  return { n, area, sx, sy, box };
}

/**
 * Pixels shared by two layers, by pair of components: (a, b, pixels) triples. Labels may be -1 (the empty
 * space outside the part); pairs where both are -1 are left out.
 */
export function overlapPairs(A: Runs, la: Int32Array, B: Runs, lb: Int32Array): Int32Array {
  const acc = new Map<number, number>();
  const ny = A.start.length - 1;
  const W = 2 ** 21;
  for (let j = 0; j < ny; j++) {
    let a = A.start[j], b = B.start[j];
    const aEnd = A.start[j + 1], bEnd = B.start[j + 1];
    while (a < aEnd && b < bEnd) {
      const lo = Math.max(A.x0[a], B.x0[b]), hi = Math.min(A.x1[a], B.x1[b]);
      if (hi >= lo && (la[a] >= 0 || lb[b] >= 0)) {
        const key = (la[a] + 1) * W + (lb[b] + 1);
        acc.set(key, (acc.get(key) ?? 0) + hi - lo + 1);
      }
      if (A.x1[a] < B.x1[b]) a++; else b++;
    }
  }
  const out = new Int32Array(3 * acc.size);
  let o = 0;
  for (const [key, v] of acc) { out[o++] = Math.floor(key / W) - 1; out[o++] = (key % W) - 1; out[o++] = v; }
  return out;
}

/**
 * Solid components of two layers that touch: share a pixel or sit diagonally or side by side one pixel apart.
 * A one-pixel step is bridged by light bleed and over-cure, so it holds like an overlap. (a, b, bond) triples:
 * the bond is the pixels they share or, where they only touch, the pixels of A along the touching edge.
 */
export function touchPairs(A: Runs, la: Int32Array, B: Runs, lb: Int32Array): Int32Array {
  const shared = new Map<number, number>(), edge = new Map<number, number>();
  const ny = A.start.length - 1, W = 2 ** 21;
  for (let j = 0; j < ny; j++)
    for (let jj = Math.max(0, j - 1); jj <= Math.min(ny - 1, j + 1); jj++) {
      let a = A.start[j], b = B.start[jj];
      const aEnd = A.start[j + 1], bEnd = B.start[jj + 1];
      while (a < aEnd && b < bEnd) {
        if (B.x0[b] <= A.x1[a] + 1 && A.x0[a] <= B.x1[b] + 1) {
          const key = la[a] * W + lb[b];
          const over = Math.min(A.x1[a], B.x1[b]) - Math.max(A.x0[a], B.x0[b]) + 1;
          if (jj === j && over > 0) shared.set(key, (shared.get(key) ?? 0) + over);
          // A's pixels within one pixel of this span of B
          const near = Math.min(A.x1[a], B.x1[b] + 1) - Math.max(A.x0[a], B.x0[b] - 1) + 1;
          edge.set(key, (edge.get(key) ?? 0) + Math.max(1, Math.min(near, 2 + Math.max(0, -over))));
        }
        if (A.x1[a] < B.x1[b]) a++; else b++;
      }
    }
  const out = new Int32Array(3 * edge.size);
  let o = 0;
  for (const [key, e] of edge) {
    out[o++] = Math.floor(key / W); out[o++] = key % W;
    out[o++] = shared.get(key) ?? Math.max(1, Math.round(e / 3));
  }
  return out;
}

/**
 * Cured pixels of `C` with no cured pixel of the layer below (`B`) within `reach` pixels: what hangs out
 * past what holds it. Returned as spans (row, x0, x1) with the component (`lc`) each belongs to.
 */
export function unsupportedSpans(C: Runs, lc: Int32Array, B: Runs, reach: number) {
  const ny = C.start.length - 1, r = Math.max(0, Math.floor(reach));
  const row: number[] = [], x0: number[] = [], x1: number[] = [], comp: number[] = [];
  const half = Array.from({ length: r + 1 }, (_, dy) => Math.floor(Math.sqrt(r * r - dy * dy)));
  // the cover (the layer below grown by a disk of radius r) is only worked out near the pixels that the layer below
  // does not cover directly
  for (let j = 0; j < ny; j++) {
    for (let q = C.start[j], b = B.start[j]; q < C.start[j + 1]; q++) {
      // the first pixel of this run that B's own row leaves bare (the run is held where B covers it)
      let x = C.x0[q];
      const end = C.x1[q];
      while (b < B.start[j + 1] && B.x1[b] < x) b++;
      while (x <= end && b < B.start[j + 1] && B.x0[b] <= x) { x = B.x1[b] + 1; while (b < B.start[j + 1] && B.x1[b] < x) b++; }
      if (x > end) continue;
      const c = lc[q];
      coverGaps(B, j, x, end, r, half, (a, z) => { row.push(j); x0.push(a); x1.push(z); comp.push(c); });
    }
  }
  return { row: Int32Array.from(row), x0: Int32Array.from(x0), x1: Int32Array.from(x1), comp: Int32Array.from(comp) };
}

let gLo = new Int32Array(64), gHi = new Int32Array(64), gIdx = new Int32Array(64);
/**
 * The pixels x to end of row j that no run of B within r rows covers once grown by w[|dy|] pixels each way (B grown
 * by a disc, or by a square), passed to `out` as maximal pieces, left to right. Only B's runs that reach the
 * stretch are looked at, nearest rows first (one alone often covers it all).
 */
function coverGaps(B: Runs, j: number, x: number, end: number, r: number, w: ArrayLike<number>, out: (a: number, b: number) => void) {
  const ny = B.start.length - 1;
  let m = 0;
  for (let t = 0; t <= 2 * r; t++) {
    const dy = t & 1 ? (t + 1) >> 1 : -(t >> 1), jj = j + dy;
    if (jj < 0 || jj >= ny) continue;
    const wd = w[dy < 0 ? -dy : dy], e = B.start[jj + 1];
    let a = B.start[jj], z = e;
    while (a < z) { const mid = (a + z) >> 1; if (B.x1[mid] + wd < x) a = mid + 1; else z = mid; }
    for (; a < e && B.x0[a] - wd <= end; a++) {
      const lo = B.x0[a] - wd, hi = B.x1[a] + wd;
      if (lo <= x && hi >= end) return;
      if (m === gLo.length) { const nl = new Int32Array(2 * m), nh = new Int32Array(2 * m); nl.set(gLo); nh.set(gHi); gLo = nl; gHi = nh; gIdx = new Int32Array(2 * m); }
      gLo[m] = lo; gHi[m] = hi; m++;
    }
  }
  for (let i = 0; i < m; i++) gIdx[i] = i;
  if (m > 1) gIdx.subarray(0, m).sort((p, s) => gLo[p] - gLo[s]);
  for (let c = 0; c < m && x <= end; c++) {
    const ci = gIdx[c];
    if (gHi[ci] < x) continue;
    if (gLo[ci] > end) break;
    if (gLo[ci] > x) out(x, gLo[ci] - 1);
    x = gHi[ci] + 1;
  }
  if (x <= end) out(x, end);
}

/** Runs in both A and B (runsOp 'and'), B looked up only on A's rows: quick when A is small. */
export function andSparse(A: Runs, B: Runs): Runs {
  const ny = A.start.length - 1, start = new Int32Array(ny + 1), x0: number[] = [], x1: number[] = [];
  for (let j = 0; j < ny; j++) {
    start[j] = x0.length;
    if (A.start[j] === A.start[j + 1]) continue;
    const e = B.start[j + 1];
    let b = B.start[j];
    for (let q = A.start[j]; q < A.start[j + 1]; q++) {
      const a0 = A.x0[q], a1 = A.x1[q];
      let z = e;
      while (b < z) { const mid = (b + z) >> 1; if (B.x1[mid] < a0) b = mid + 1; else z = mid; }
      for (let c = b; c < e && B.x0[c] <= a1; c++) {
        const lo = Math.max(a0, B.x0[c]), hi = Math.min(a1, B.x1[c]), last = x0.length - 1;
        if (last >= start[j] && x1[last] >= lo - 1) { if (hi > x1[last]) x1[last] = hi; } else { x0.push(lo); x1.push(hi); }
      }
    }
  }
  start[ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
}

/** The pixels of S farther than d pixels (a square) from every pixel of B: S less dilateRuns(B, d), as runs. */
export function awayFrom(S: Runs, B: Runs, d: number): Runs {
  const ny = S.start.length - 1, start = new Int32Array(ny + 1), x0: number[] = [], x1: number[] = [];
  const w = new Int32Array(d + 1).fill(d);
  for (let j = 0; j < ny; j++) {
    start[j] = x0.length;
    for (let q = S.start[j]; q < S.start[j + 1]; q++)
      coverGaps(B, j, S.x0[q], S.x1[q], d, w, (a, z) => {
        const last = x0.length - 1;
        if (last >= start[j] && x1[last] === a - 1) x1[last] = z; else { x0.push(a); x1.push(z); }
      });
  }
  start[ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
}

/**
 * How wide a gap a layer spans between the things holding it up, as the radius of the largest empty disc that
 * still counts as bridged (mm). Between supports (or walls) that stand close on every side, the first layer over
 * them cures as one skin held at all those points, as slicers' 2–3 mm support grids rely on; only past the outer
 * ones does it hang free, where the overhang reach applies. An estimate, for the calibration ledges and pads.
 */
export const BRIDGE_MM = 2;

/** Distance (cells, 1 and √2 steps) from each cell of a w × h grid to the nearest cell where `mask` is `want`. */
function cellDistance(mask: Uint8Array, w: number, h: number, want: number): Float32Array {
  const D = new Float32Array(w * h), s2 = Math.SQRT2, BIG = 1e9;
  for (let o = 0; o < D.length; o++) D[o] = mask[o] === want ? 0 : BIG;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const o = y * w + x;
    if (!D[o]) continue;
    let d = D[o];
    if (x > 0) d = Math.min(d, D[o - 1] + 1);
    if (y > 0) { d = Math.min(d, D[o - w] + 1); if (x > 0) d = Math.min(d, D[o - w - 1] + s2); if (x < w - 1) d = Math.min(d, D[o - w + 1] + s2); }
    D[o] = d;
  }
  for (let y = h - 1; y >= 0; y--) for (let x = w - 1; x >= 0; x--) {
    const o = y * w + x;
    if (!D[o]) continue;
    let d = D[o];
    if (x < w - 1) d = Math.min(d, D[o + 1] + 1);
    if (y < h - 1) { d = Math.min(d, D[o + w] + 1); if (x < w - 1) d = Math.min(d, D[o + w + 1] + s2); if (x > 0) d = Math.min(d, D[o + w - 1] + s2); }
    D[o] = d;
  }
  return D;
}

/**
 * The gaps of B that a layer bridges, near the pixel box [i0, j0, i1, j1]: gaps no disc of BRIDGE_MM radius fits
 * through without touching B (a closing of B, worked on a ~0.1 mm grid), less a thin ring round B itself, which
 * the reach covers anyway. Null when there is nothing to bridge.
 */
export function bridgedGaps(B: Runs, nx: number, pitch: number, box: [number, number, number, number], reach: number): Runs | null {
  const ny = B.start.length - 1, f = Math.max(1, Math.round(0.1 / pitch)), rc = BRIDGE_MM / (f * pitch);
  // what decides the closing within reach of the box lies within 2 radii + reach of it
  const m = Math.ceil((2 * BRIDGE_MM) / pitch + reach) + 2 * f;
  const I0 = Math.max(0, box[0] - m), J0 = Math.max(0, box[1] - m), I1 = Math.min(nx - 1, box[2] + m), J1 = Math.min(ny - 1, box[3] + m);
  // cells, with an empty border wider than the disc all round, so the disc can pass outside what holds the layer:
  // the closing never reaches past the outer supports (past the window counts as empty, which can only fill less
  // near the window's edge, far from the box)
  const pad = Math.ceil(rc) + 2, wi = Math.ceil((I1 - I0 + 1) / f), hi = Math.ceil((J1 - J0 + 1) / f);
  if (wi <= 0 || hi <= 0) return null;
  const w = wi + 2 * pad, h = hi + 2 * pad, Bc = new Uint8Array(w * h);
  let any = false;
  for (let j = J0; j <= J1; j++) {
    const row = ((((j - J0) / f) | 0) + pad) * w + pad;
    for (let q = B.start[j]; q < B.start[j + 1]; q++) {
      const a = Math.max(B.x0[q], I0), b = Math.min(B.x1[q], I1);
      if (a > b) continue;
      Bc.fill(1, row + (((a - I0) / f) | 0), row + (((b - I0) / f) | 0) + 1);
      any = true;
    }
  }
  if (!any) return null;
  const d1 = cellDistance(Bc, w, h, 1), grown = new Uint8Array(w * h);
  for (let o = 0; o < grown.length; o++) grown[o] = d1[o] <= rc ? 1 : 0;
  const d2 = cellDistance(grown, w, h, 0);
  const bridged = (o: number) => d2[o] > rc && d1[o] > 1.5;
  const start = new Int32Array(ny + 1), x0: number[] = [], x1: number[] = [];
  for (let j = 0; j < ny; j++) {
    start[j] = x0.length;
    if (j < J0 || j > J1) continue;
    const row = ((((j - J0) / f) | 0) + pad) * w + pad;
    for (let ci = 0; ci < wi; ) {
      if (!bridged(row + ci)) { ci++; continue; }
      let ce = ci;
      while (ce + 1 < wi && bridged(row + ce + 1)) ce++;
      x0.push(I0 + ci * f); x1.push(Math.min(I1, I0 + (ce + 1) * f - 1));
      ci = ce + 1;
    }
  }
  start[ny] = x0.length;
  return x0.length ? { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) } : null;
}

/**
 * The overhang of C over the layer below (B): cured pixels farther than `reach` pixels from B and from the gaps B
 * bridges (see BRIDGE_MM; `pitch` mm per pixel, 0 for no bridging). Spans as unsupportedSpans gives them.
 */
export function overhangSpans(C: Runs, lc: Int32Array, B: Runs, reach: number, nx: number, pitch: number) {
  const u = unsupportedSpans(C, lc, B, reach);
  if (!u.row.length || !(pitch > 0)) return u;
  let i0 = Infinity, j0 = Infinity, i1 = -1, j1 = -1;
  for (let s = 0; s < u.row.length; s++) { i0 = Math.min(i0, u.x0[s]); i1 = Math.max(i1, u.x1[s]); j0 = Math.min(j0, u.row[s]); j1 = Math.max(j1, u.row[s]); }
  const gaps = bridgedGaps(B, nx, pitch, [i0, j0, i1, j1], reach);
  return gaps ? unsupportedSpans(C, lc, runsOp(B, gaps, 'or'), reach) : u;
}

/**
 * Downward faces flatter than this (degrees from horizontal) need supports. Resin printing guides advise 30–45°;
 * at 35°, Blueprint's supports on the Turbolaser (which are taken to be enough) leave three faces flagged, against
 * twelve at 40° and none at 20°. An estimate until a slope ladder is printed. Each layer reaches only a little
 * past the last, but the shelf they build is a thin cantilever that sags and peels away. The per-layer reach alone never sees it, so each layer's downward face is also compared
 * with the layer SLOPE_WINDOW_MM below: on a face at this angle it lies window ÷ tan(angle) away.
 */
export const SLOPE_DEG = 35;
export const SLOPE_WINDOW_MM = 1;
/** Layers between a face and the layer its slope is judged against (0: the grid is too coarse to tell). */
export const slopeWindow = (g: { layerHeight: number }) => Math.max(2, Math.round(SLOPE_WINDOW_MM / g.layerHeight));
/** How far (pixels) a downward-face pixel may lie from the layer slopeWindow below. */
export const slopeReach = (g: { layerHeight: number; pitch: number }) =>
  (slopeWindow(g) * g.layerHeight) / Math.tan((SLOPE_DEG * Math.PI) / 180) / g.pitch + 1;

/** The spans of runs R (inside C), each with the component of C it lies in. */
function spansIn(R: Runs, C: Runs, lc: Int32Array) {
  const row: number[] = [], x0: number[] = [], x1: number[] = [], comp: number[] = [];
  for (let j = 0; j < R.start.length - 1; j++)
    for (let e = R.start[j], q = C.start[j]; e < R.start[j + 1]; e++) {
      while (q < C.start[j + 1] && C.x1[q] < R.x0[e]) q++;
      if (q >= C.start[j + 1]) break;
      row.push(j); x0.push(R.x0[e]); x1.push(R.x1[e]); comp.push(lc[q]);
    }
  return { row: Int32Array.from(row), x0: Int32Array.from(x0), x1: Int32Array.from(x1), comp: Int32Array.from(comp) };
}
const spanRunsOf = (u: { row: Int32Array; x0: Int32Array; x1: Int32Array }, ny: number): Runs => {
  const start = new Int32Array(ny + 1);
  for (let s = 0; s < u.row.length; s++) start[u.row[s] + 1]++;
  for (let j = 0; j < ny; j++) start[j + 1] += start[j];
  return { start, x0: u.x0, x1: u.x1 };
};

/**
 * The downward face of C (pixels with nothing directly under them on the layer below, B) farther than `reach`
 * pixels from `far` (the layer slopeWindow below) and from the gaps `far` bridges: faces flatter than SLOPE_DEG.
 */
export function slopeSpans(C: Runs, lc: Int32Array, B: Runs, far: Runs, reach: number, nx: number, pitch: number, down?: Runs) {
  const D = down ?? runsOp(C, B, 'sub');
  const none = { row: new Int32Array(0), x0: new Int32Array(0), x1: new Int32Array(0), comp: new Int32Array(0) };
  if (!D.x0.length) return none;
  const v = overhangSpans(D, new Int32Array(D.x0.length), far, reach, nx, pitch);
  return v.row.length ? spansIn(spanRunsOf(v, C.start.length - 1), C, lc) : none;
}

/**
 * Pixels of C that need a support: past the overhang reach of the layer below (overhangSpans), or, given the layer
 * slopeWindow below (`far`, with its reach in pixels), on a face flatter than SLOPE_DEG. Spans as unsupportedSpans.
 */
export function needSpans(C: Runs, lc: Int32Array, B: Runs, reach: number, nx: number, pitch: number, far: { runs: Runs; reach: number } | null, down?: Runs) {
  const u = overhangSpans(C, lc, B, reach, nx, pitch);
  if (!far) return u;
  const v = slopeSpans(C, lc, B, far.runs, far.reach, nx, pitch, down);
  if (!v.row.length) return u;
  if (!u.row.length) return v;
  const ny = C.start.length - 1;
  return spansIn(runsOp(spanRunsOf(u, ny), spanRunsOf(v, ny), 'or'), C, lc);
}

/** Everything the cross-layer checks need from one layer, small enough to keep for a whole print. */
export interface LayerFacts {
  /** cured pixels */
  px: number;
  /** cured components (8-connected) */
  solid: CompStats;
  /** per solid component: unsupported pixels and their centre sums */
  unsup: Float64Array;
  usx: Float64Array;
  usy: Float64Array;
  /** (component, component below it that it touches, shared pixels) triples; empty on layer 0, which sits on the plate */
  solidLinks: Int32Array;
  /** enclosed empty regions in this layer (4-connected, not reaching the edge of the grid) */
  hole: CompStats;
  /** per hole, the solid component around it (the one bordering its first span on the left) */
  holeOwner: Int32Array;
  /** (hole, empty region below, shared pixels) triples, -1 for the empty space outside the part */
  holeLinks: Int32Array;
  /** per solid component: pixels of its downward face with a gap under it short enough to fill in, and their centre sums */
  fuse: Float64Array;
  fsx: Float64Array;
  /**
   * (component, layers down, component there, pixels) quads: where a downward face's gap fills in, the piece it
   * cures onto (the first cured layer under it). The island check counts a piece joined through such a gap as
   * joined; the peel load goes down through one only from a piece the layers don't join to the plate.
   */
  fuseLinks?: Int32Array;
  fsy: Float64Array;
  /** the overhang pixels (past the reach, or on a face too flat) as (row, x0, x1, component) quads, kept for drawing them; not on layer 0 */
  need?: Int32Array;
  /** the downward-face pixels over a gap that fills in, as (row, x0, x1) triples, kept for drawing them; not on layer 0 */
  fused?: Int32Array;
}

/** A layer's solid and empty components: holes numbered from 0, the outside as -1. */
export function layerParts(C: Runs, nx: number) {
  const sl = labelRuns(C, 1);
  const E = complement(C, nx);
  const el = labelRuns(E, 0);
  // components reaching the grid's edge are the outside (the margin makes that one region)
  const ny = C.start.length - 1, outside = new Uint8Array(el.count);
  for (let j = 0; j < ny; j++)
    for (let q = E.start[j]; q < E.start[j + 1]; q++)
      if (j === 0 || j === ny - 1 || E.x0[q] === 0 || E.x1[q] === nx - 1) outside[el.label[q]] = 1;
  const remap = new Int32Array(el.count);
  let nh = 0;
  for (let c = 0; c < el.count; c++) remap[c] = outside[c] ? -1 : nh++;
  const hl = el.label.map((c) => remap[c]);
  return { sl, E, hl, nHoles: nh };
}

export type LayerParts = ReturnType<typeof layerParts>;

/**
 * The facts of layer C, given the layer below (null on layer 0), the overhang reach in pixels and the pixel size
 * (mm, for bridging); `far`, the layer slopeWindow below and its reach, for the slope check.
 */
export function scanLayer(C: Runs, below: { runs: Runs; parts: LayerParts } | null, nx: number, reach: number, under: Runs | null = null, margin = 1, pitch = 0, far: { runs: Runs; reach: number } | null = null,
  deep: { runs: Runs; label: Int32Array; d: number }[] = [], down: Runs | null = null, fresh: Runs | null = null) {
  const parts = layerParts(C, nx);
  const { sl, E, hl, nHoles } = parts;
  const solid = compStats(C, sl.label, sl.count);
  const hole = compStats(E, hl, nHoles);
  const unsup = new Float64Array(sl.count), usx = new Float64Array(sl.count), usy = new Float64Array(sl.count);
  let solidLinks: Int32Array = new Int32Array(0), holeLinks: Int32Array = new Int32Array(0), need: Int32Array | undefined, fused: Int32Array | undefined;
  if (below) {
    solidLinks = touchPairs(C, sl.label, below.runs, below.parts.sl.label);
    holeLinks = overlapPairs(E, hl, below.parts.E, below.parts.hl);
    const u = needSpans(C, sl.label, below.runs, reach, nx, pitch, far, down ?? undefined);
    for (let s = 0; s < u.row.length; s++) {
      const len = u.x1[s] - u.x0[s] + 1, c = u.comp[s];
      unsup[c] += len; usx[c] += ((u.x0[s] + u.x1[s] + 1) / 2) * len; usy[c] += (u.row[s] + 0.5) * len;
    }
    need = new Int32Array(4 * u.row.length);
    for (let s = 0; s < u.row.length; s++) { need[4 * s] = u.row[s]; need[4 * s + 1] = u.x0[s]; need[4 * s + 2] = u.x1[s]; need[4 * s + 3] = u.comp[s]; }
    fused = new Int32Array(0);
  }
  // each hole's surrounding solid: the cured span just left of the hole's first span (the complement starts
  // a span right after a cured one)
  const holeOwner = new Int32Array(nHoles).fill(-1);
  for (let j = 0, q = 0; j < C.start.length - 1; j++)
    for (let e = E.start[j]; e < E.start[j + 1]; e++) {
      const hh = hl[e];
      if (hh < 0 || holeOwner[hh] >= 0) continue;
      q = C.start[j];
      while (q < C.start[j + 1] && C.x1[q] < E.x0[e] - 1) q++;
      if (q < C.start[j + 1] && C.x1[q] === E.x0[e] - 1) holeOwner[hh] = sl.label[q];
    }
  // downward-face pixels over a gap that fills in: farther than `margin` from anything cured on the layer below
  // (closer, the gap is narrower than it is tall: a corner the bleed rounds off, such as around a support tip or a
  // wall's pixel steps, not a slot), and over something cured on one of the few layers under that
  const fuse = new Float64Array(sl.count), fsx = new Float64Array(sl.count), fsy = new Float64Array(sl.count);
  let fuseLinks: Int32Array = new Int32Array(0);
  /** the component of C each span of S (inside C) lies in */
  const labelsIn = (S: Runs) => {
    const l = new Int32Array(S.x0.length);
    for (let j = 0, q = 0; j < C.start.length - 1; j++)
      for (let e = S.start[j]; e < S.start[j + 1]; e++) { q = Math.max(q, C.start[j]); while (C.x1[q] < S.x0[e]) q++; l[e] = sl.label[q]; }
    return l;
  };
  if (below && under) {
    // the downward face over a gap that fills in (`fresh`, when the caller has it already)
    const Y = fresh ?? runsOp(runsOp(C, below.runs, 'sub'), under, 'and');
    const F = awayFrom(Y, below.runs, margin), fl = labelsIn(F);
    fused = new Int32Array(3 * F.x0.length);
    for (let j = 0, o = 0; j < C.start.length - 1; j++)
      for (let e = F.start[j]; e < F.start[j + 1]; e++) { fused[o++] = j; fused[o++] = F.x0[e]; fused[o++] = F.x1[e]; }
    for (let j = 0; j < C.start.length - 1; j++)
      for (let e = F.start[j]; e < F.start[j + 1]; e++) {
        const c = fl[e], len = F.x1[e] - F.x0[e] + 1;
        fuse[c] += len; fsx[c] += ((F.x0[e] + F.x1[e] + 1) / 2) * len; fsy[c] += (j + 0.5) * len;
      }
    // what each gap that fills in cures onto: the first cured layer under each downward-face pixel over one (the
    // cure stops there). Every such pixel counts, however close to the layer below (the margin only keeps corners
    // out of the gap report).
    if (deep.length) {
      let rest = Y;
      const out: number[] = [];
      for (const D of deep) {
        if (!rest.x0.length) break;
        const hit = andSparse(rest, D.runs);
        if (!hit.x0.length) continue;
        const p = overlapPairs(hit, labelsIn(hit), D.runs, D.label);
        for (let o = 0; o < p.length; o += 3) out.push(p[o], D.d, p[o + 1], p[o + 2]);
        rest = runsOp(rest, hit, 'sub');
      }
      fuseLinks = Int32Array.from(out);
    }
  }
  const facts: LayerFacts = { px: runPixels(C), solid, unsup, usx, usy, solidLinks, hole, holeOwner, holeLinks, fuse, fsx, fsy, fuseLinks, need, fused };
  return { facts, parts };
}

/** The pixels of C over a gap that fills in: see scanLayer. */
export function fuseSpans(C: Runs, below: Runs, under: Runs, margin: number) {
  // the downward face over the gap, less what lies within the margin of the layer below
  return awayFrom(runsOp(runsOp(C, below, 'sub'), under, 'and'), below, margin);
}

/** The typed arrays inside a LayerFacts, for transferring it between threads. */
export function factBuffers(f: LayerFacts): ArrayBuffer[] {
  return [f.solid.area, f.solid.sx, f.solid.sy, f.solid.box, f.unsup, f.usx, f.usy, f.solidLinks, f.hole.area, f.hole.sx, f.hole.sy, f.hole.box, f.holeOwner, f.holeLinks, f.fuse, f.fsx, f.fsy,
    ...(f.fuseLinks ? [f.fuseLinks] : []), ...(f.need ? [f.need] : []), ...(f.fused ? [f.fused] : [])]
    .map((a) => a.buffer as ArrayBuffer);
}

/** How far (pixels) from the layer below a filled gap must be to count: as wide as it is tall, at least 1. */
export const gapMargin = (g: Grid, layers: number) => Math.max(1, Math.round((layers * g.layerHeight) / g.pitch));

/** The first layer a scan of [k0, …) must slice: the one below k0, the gap layers under that, and `win` (the slope window) down. */
export const firstSliced = (k0: number, gaps?: Uint8Array, win = 0) => {
  let lo = Math.max(0, k0 - Math.max(1, win));
  if (gaps) for (let k = k0; k < Math.min(gaps.length, k0 + 64); k++) lo = Math.min(lo, Math.max(0, k - 1 - gaps[k]));
  return lo;
};

/**
 * Scans layers [k0, k1) in this thread (workers each run one range); the layers below k0 are sliced for links.
 * `gaps[k]`, when given, is how many empty layers under a downward face of layer k fill in (from the cure).
 */
export function scanStack(t: Tris, g: Grid, reach: number, k0 = 0, k1 = g.nLayers, gaps?: Uint8Array, slope = true): LayerFacts[] {
  const sweep = new LayerSweep(t, g);
  return scanLayers((k) => sweep.at(k), g, reach, k0, k1, gaps, slope);
}

/**
 * scanStack over any source of layers: `at(k)` gives layer k's runs on g, called with k going up. `slope`: also
 * flag downward faces flatter than SLOPE_DEG (see slopeWindow).
 */
export function scanLayers(at: (k: number) => Runs, g: Grid, reach: number, k0 = 0, k1 = g.nLayers, gaps?: Uint8Array, slope = true): LayerFacts[] {
  const out: LayerFacts[] = [];
  const hist = new Map<number, Runs>(), labels = new Map<number, Int32Array>(), win = slope ? slopeWindow(g) : 0, sr = slopeReach(g);
  // a layer's solid labels, for what a filled gap cures onto (kept as long as the runs)
  const labelOf = (k: number) => { let l = labels.get(k); if (!l) { l = layerParts(hist.get(k)!, g.nx).sl.label; labels.set(k, l); } return l; };
  let below: { runs: Runs; parts: LayerParts } | null = null;
  for (let k = firstSliced(k0, gaps, win); k < k1; k++) {
    const runs = at(k);
    hist.set(k, runs);
    hist.delete(k - 1 - Math.max(gaps ? 64 : 1, win));
    labels.delete(k - 1 - Math.max(gaps ? 64 : 1, win));
    if (k < k0) { if (k === k0 - 1) { below = { runs, parts: layerParts(runs, g.nx) }; labels.set(k, below.parts.sl.label); } continue; }
    // the layers 2 … m+1 under this one: where this layer's downward face (the pixels the layer below leaves bare)
    // finds one of them, the gap fills in. The face is small, so it is matched against each of them on its own rows.
    const m = gaps ? gaps[k] : 0, deep: { runs: Runs; label: Int32Array; d: number }[] = [];
    for (let i = 2; i <= m + 1 && k - i >= 0; i++) deep.push({ runs: hist.get(k - i)!, label: [] as unknown as Int32Array, d: i });
    const down = below && k > 0 ? runsOp(runs, below.runs, 'sub') : null;
    let fresh: Runs | null = null;
    if (down && deep.length) for (const D of deep) { const h = andSparse(down, D.runs); fresh = fresh ? runsOp(fresh, h, 'or') : h; }
    const far = win && k - win >= 0 ? { runs: hist.get(k - win)!, reach: sr } : null;
    // labels only when this layer has a downward face over a filled gap (most layers have none)
    const needDeep = !!fresh && fresh.x0.length > 0;
    if (needDeep) for (const D of deep) D.label = labelOf(k - D.d);
    const r = scanLayer(runs, k === 0 ? null : below, g.nx, reach, fresh, gapMargin(g, m), g.pitch, far, needDeep ? deep : [], down, fresh);
    out.push(r.facts);
    below = { runs, parts: r.parts };
    labels.set(k, r.parts.sl.label);
  }
  return out;
}
