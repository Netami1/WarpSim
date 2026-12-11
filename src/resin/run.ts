// Runs the resin layer scan on a pool of workers. The layers are split into short ranges; each worker gets only
// what its range needs (the triangles that reach into it, as plain xyz, or a sliced file's encoded layers),
// makes the layers, and sends back the per-layer facts. The workers stay between runs and keep the triangles
// they were sent, so the next pass over the same part sends only what they lack.
import type { MeshData } from '../sim/types';
import { firstSliced, layerZ, slopeWindow, trisInZ, zRanges, type Grid, type LayerFacts, type Runs } from './layerscan';
import { fileLayers, type SlicedFile } from './formats/sliced';
import { geomEmpty, geomFor, type FixGeom } from './fix/shapes';
import { mergeHits, QSTRIDE, type ColumnHits } from './fix/columns';
import type { CoarseLayer, LayerFrom, ScanReply, ScanRequest } from './worker';

const POOL = Math.max(1, Math.min(8, (navigator.hardwareConcurrency || 4) - 1));

/** The triangles crossing any slicing plane from layer `first` to k1−1, as 9 floats each. */
function soupFor(mesh: MeshData, zr: { zlo: Float32Array; zhi: Float32Array }, g: Grid, first: number, k1: number) {
  const P = mesh.positions, I = mesh.indices, ts = trisInZ(zr, layerZ(g, first), layerZ(g, k1 - 1));
  const soup = new Float32Array(9 * ts.length);
  let o = 0;
  for (const t of ts)
    for (let c = 0; c < 3; c++) { const v = I[3 * t + c] * 3; soup[o++] = P[v]; soup[o++] = P[v + 1]; soup[o++] = P[v + 2]; }
  return soup;
}

// ---- the pool: workers kept between runs (Simulate, each auto-fix round, a re-check), each keeping the triangle
// soups it was sent for the mesh, so a later pass over the same heights sends nothing again

/** A soup a worker keeps: the triangles of mesh `mesh` reaching heights lo … hi (mm). */
interface Band { id: number; mesh: number; lo: number; hi: number; bytes: number; used: number }
interface Slot { w: Worker; bands: Band[] }
let slots: Slot[] = [];
let queue: Promise<unknown> = Promise.resolve();
let idleTimer: ReturnType<typeof setTimeout> | undefined;
/** a pool call is under way; the workers are to go once it ends */
let running = false, releaseAfter = false;
let bandSeq = 0, useSeq = 0, meshSeq = 0;
const meshIds = new WeakMap<MeshData, number>();
const meshId = (m: MeshData) => { let id = meshIds.get(m); if (id === undefined) meshIds.set(m, (id = ++meshSeq)); return id; };
/** what each worker may keep, bytes (the least recently used soups go first) */
const KEEP_BYTES = 64 << 20;
/** idle workers are let go after this long */
const IDLE_MS = 3 * 60 * 1000;

function stopWorkers() {
  clearTimeout(idleTimer);
  idleTimer = undefined;
  releaseAfter = false;
  for (const s of slots) s.w.terminate();
  slots = [];
}
/** Lets the pool's workers go, and what they kept (the part, its placement or the mode changed): once a call under way ends. */
export function releaseResinWorkers() {
  if (running) releaseAfter = true; else stopWorkers();
}

/** A worker's error event as a message: one with none is a worker that could not load or ran out of memory. */
const workerError = (e: ErrorEvent) => new Error(e.message
  ? `Layer scan failed: ${e.message}`
  : 'The layer scan worker could not start, or ran out of memory. Reload the page and try again.');

/** What the layers of the jobs are made from, with the fixes drawn in (null for jobs that bring their own). */
interface Src { input: LayerInput; g: Grid; fix: FixGeom | null | undefined }
/** A run of layers for one worker: k0 … k1 − 1, sliced from `first` (the layers below k0 feed its facts). */
interface Job { k0: number; k1: number; first: number }
type Make<J> = (j: J, id: number, from: LayerFrom | null, tr: ArrayBuffer[]) => [ScanRequest, ArrayBuffer[]];

/**
 * Runs `jobs` on the pool, one call at a time: `make(job, id, from, tr)` builds a job's request from what its
 * layers are made of (`from`, with the buffers `tr` to hand over), `take` stores a reply and says how much of
 * `total` it covered. A worker is given, when it can be, a job whose triangles it keeps already. Aborting
 * `signal` stops the workers at once and rejects.
 */
function pool<J extends Job>(jobs: J[], total: number, src: Src | null, make: Make<J>, take: (r: ScanReply) => number,
  onProgress: (f: number) => void, signal?: AbortSignal): Promise<void> {
  const run = queue.then(() => poolNow(jobs, total, src, make, take, onProgress, signal));
  queue = run.catch(() => {});
  return run;
}

async function poolNow<J extends Job>(jobs: J[], total: number, src: Src | null, make: Make<J>, take: (r: ScanReply) => number,
  onProgress: (f: number) => void, signal?: AbortSignal) {
  if (signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
  if (!jobs.length) return;
  clearTimeout(idleTimer);
  const want = Math.min(POOL, jobs.length);
  while (slots.length < want) slots.push({ w: new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' }), bands: [] });
  const use = slots.slice(0, want);
  const mesh = src && 'mesh' in src.input ? src.input : null, mid = mesh ? meshId(mesh.mesh) : -1;
  if (mesh) mesh.zr ??= zrOf(mesh.mesh);
  // each job's heights, for the soups kept
  const Z = jobs.map((j) => (src ? [layerZ(src.g, j.first), layerZ(src.g, j.k1 - 1)] : [0, 0]));
  const keeps = (s: Slot, i: number) => s.bands.find((b) => b.mesh === mid && b.lo <= Z[i][0] && b.hi >= Z[i][1]);
  const pending = jobs.map((_, i) => i);
  // a job this worker keeps the triangles of; else one no other worker keeps; else the next
  const pick = (s: Slot) => {
    if (!mesh) return pending.shift()!;
    let i = pending.findIndex((ji) => keeps(s, ji));
    if (i < 0) i = pending.findIndex((ji) => !use.some((o) => o !== s && keeps(o, ji)));
    return pending.splice(Math.max(0, i), 1)[0];
  };
  const fromFor = (s: Slot, ji: number): [LayerFrom | null, ArrayBuffer[]] => {
    if (!src) return [null, []];
    const j = jobs[ji], fix = geomEmpty(src.fix) ? undefined : geomFor(src.fix!, src.g, j.first, j.k1);
    if (!mesh) {
      const sf = fileLayers((src.input as { file: SlicedFile }).file, j.first, j.k1);
      return [{ src: sf, fix }, sf.blobs.map((b) => b.buffer as ArrayBuffer)];
    }
    const kept = keeps(s, ji);
    if (kept) { kept.used = ++useSeq; return [{ band: kept.id, fix }, []]; }
    const soup = soupFor(mesh.mesh, mesh.zr!, src.g, j.first, j.k1), drop: number[] = [];
    // the soups of other meshes go, then the least recently used past what a worker may keep
    s.bands = s.bands.filter((b) => b.mesh === mid || (drop.push(b.id), false));
    let bytes = soup.byteLength;
    for (const b of s.bands) bytes += b.bytes;
    while (bytes > KEEP_BYTES && s.bands.length) {
      let o = 0;
      for (let q = 1; q < s.bands.length; q++) if (s.bands[q].used < s.bands[o].used) o = q;
      bytes -= s.bands[o].bytes;
      drop.push(s.bands[o].id);
      s.bands.splice(o, 1);
    }
    const band: Band = { id: ++bandSeq, mesh: mid, lo: Z[ji][0], hi: Z[ji][1], bytes: soup.byteLength, used: ++useSeq };
    s.bands.push(band);
    return [{ soup, band: band.id, drop, fix }, [soup.buffer]];
  };
  let done = 0, id = 0, ok = false;
  running = true;
  try {
    await new Promise<void>((resolve, reject) => {
      signal?.addEventListener('abort', () => reject(new DOMException('Cancelled', 'AbortError')), { once: true });
      const feed = (s: Slot) => {
        if (!pending.length) return;
        const ji = pick(s), [from, tr] = fromFor(s, ji);
        const [msg, transfer] = make(jobs[ji], id++, from, tr);
        s.w.postMessage(msg, transfer);
      };
      for (const s of use) {
        s.w.onmessage = (ev: MessageEvent<ScanReply>) => {
          if (ev.data.kind === 'error') { reject(new Error(ev.data.message)); return; }
          done += take(ev.data);
          onProgress(done / total);
          if (done >= total) resolve(); else feed(s);
        };
        s.w.onerror = (e) => { e.preventDefault(); reject(workerError(e)); };
        feed(s);
      }
    });
    ok = true;
  } finally {
    running = false;
    // stopped or failed: the workers go (Cancel stops their work at once), and with them what they kept
    if (!ok || releaseAfter) stopWorkers();
    else idleTimer = setTimeout(releaseResinWorkers, IDLE_MS);
  }
}

/** Layers 0 … n − 1 (or only those in `only`, ranges [k0, k1)) as short jobs, on the same boundaries either way. */
function jobsOver(n: number, only?: [number, number][], first: (k0: number) => number = (k) => k): Job[] {
  const chunk = Math.max(4, Math.ceil(n / (POOL * 8))), out: Job[] = [];
  for (const [a, b] of only ?? [[0, n]]) {
    const hi = Math.min(n, b);
    for (let k = Math.max(0, a); k < hi;) {
      const k1 = Math.min(hi, (Math.floor(k / chunk) + 1) * chunk);
      out.push({ k0: k, k1, first: first(k) });
      k = k1;
    }
  }
  return out;
}

const storeFacts = (facts: LayerFacts[]) => (r: ScanReply) => {
  if (r.kind !== 'facts') return 0;
  r.facts.forEach((f, i) => { facts[r.k0 + i] = f; });
  return r.facts.length;
};

/** What the layers are made from: a mesh (plate mm) or a sliced file (its own coordinates, as `g` is). */
export type LayerInput = { mesh: MeshData; zr?: { zlo: Float32Array; zhi: Float32Array } } | { file: SlicedFile };

/** Each mesh's triangle z ranges (and the height index made on them), kept while the mesh lives. */
const zrs = new WeakMap<MeshData, { zlo: Float32Array; zhi: Float32Array }>();
function zrOf(mesh: MeshData) {
  let zr = zrs.get(mesh);
  if (!zr) zrs.set(mesh, (zr = zRanges({ P: mesh.positions, I: mesh.indices })));
  return zr;
}

/**
 * Scans every layer on `g` across the worker pool, with the fixes drawn in. `reach` is the overhang reach in
 * pixels, `gaps` the gap heights (layers) that fill in under each layer's downward faces. `onProgress` gets the
 * fraction done; aborting `signal` stops the workers and rejects. With `only` (ranges [k0, k1)), just those
 * layers' facts are made; the others are left out of the array.
 */
export async function scanWith(input: LayerInput, g: Grid, reach: number, gaps: Uint8Array, fix: FixGeom | null, onProgress: (f: number) => void,
  signal?: AbortSignal, only?: [number, number][]): Promise<LayerFacts[]> {
  const facts: LayerFacts[] = new Array(g.nLayers), win = slopeWindow(g);
  const jobs = jobsOver(g.nLayers, only, (k0) => firstSliced(k0, gaps, win));
  await pool(jobs, jobs.reduce((n, j) => n + j.k1 - j.k0, 0), { input, g, fix }, (j, id, from, tr) =>
    [{ kind: 'scan', id, grid: g, reach, k0: j.k0, k1: j.k1, gaps, ...from! } as ScanRequest, tr], storeFacts(facts), onProgress, signal);
  return facts;
}

export const scanInWorkers = (mesh: MeshData, g: Grid, reach: number, gaps: Uint8Array, onProgress: (f: number) => void, signal?: AbortSignal) =>
  scanWith({ mesh }, g, reach, gaps, null, onProgress, signal);
/** scanInWorkers on a sliced file's own layers; `g` is in the file's plate coordinates. */
export const scanFileInWorkers = (f: SlicedFile, g: Grid, reach: number, gaps: Uint8Array, onProgress: (f: number) => void, signal?: AbortSignal) =>
  scanWith({ file: f }, g, reach, gaps, null, onProgress, signal);

/** Layers `ks` (any order) with the fixes drawn in, made on the pool. */
export async function layersWith(input: LayerInput, g: Grid, ks: Iterable<number>, fix: FixGeom | null, signal?: AbortSignal): Promise<Map<number, Runs>> {
  const want = [...new Set(ks)].filter((k) => k >= 0 && k < g.nLayers).sort((a, b) => a - b), out = new Map<number, Runs>();
  if (!want.length) return out;
  // runs of nearby layers, each sliced by one worker
  const groups: number[][] = [];
  for (const k of want) { const last = groups[groups.length - 1]; if (last && k - last[last.length - 1] <= 8 && last.length < 32) last.push(k); else groups.push([k]); }
  const jobs = groups.map((gr) => ({ k0: gr[0], k1: gr[gr.length - 1] + 1, first: gr[0], ks: gr }));
  await pool(jobs, jobs.length, { input, g, fix }, (j, id, from, tr) =>
    [{ kind: 'layers', id, grid: g, k0: j.k0, k1: j.k1, want: Int32Array.from(j.ks), ...from! } as ScanRequest, tr], (r) => {
    if (r.kind !== 'layers') return 0;
    r.ks.forEach((k, i) => out.set(k, r.runs[i]));
    return 1;
  }, () => {}, signal);
  return out;
}

/** probeColumns (fix/columns.ts) over the whole print, on the pool. */
export async function columnsWith(input: LayerInput, g: Grid, q: Float64Array, fix: FixGeom | null, signal?: AbortSignal): Promise<ColumnHits> {
  const n = q.length / QSTRIDE;
  const hits: ColumnHits = { solidBelow: new Int32Array(n).fill(-1), emptyBelow: new Int32Array(n).fill(-1), emptyAbove: new Int32Array(n).fill(g.nLayers) };
  if (!n) return hits;
  await pool(jobsOver(g.nLayers), g.nLayers, { input, g, fix }, (j, id, from, tr) =>
    [{ kind: 'columns', id, grid: g, k0: j.k0, k1: j.k1, q, ...from! } as ScanRequest, tr], (r) => {
    if (r.kind !== 'columns') return 0;
    mergeHits(hits, r.hits);
    return r.k1 - r.k0;
  }, () => {}, signal);
  return hits;
}

/**
 * Decodes every layer of a sliced file once: each layer's cured box in screen pixels (4 ints, −1 when empty),
 * and every `every`-th layer (from `phase`) as coarse cells of ci × cj pixels for the preview mesh.
 */
export async function surveyInWorkers(f: SlicedFile, ci: number, cj: number, every: number, phase: number, onProgress: (f: number) => void) {
  const boxes = new Int32Array(4 * f.nLayers).fill(-1), coarse: CoarseLayer[] = [];
  await pool(jobsOver(f.nLayers), f.nLayers, null, (j, id) => {
    const src = fileLayers(f, j.k0, j.k1);
    return [{ kind: 'survey', id, src, k0: j.k0, k1: j.k1, ci, cj, every, phase }, src.blobs.map((b) => b.buffer as ArrayBuffer)];
  }, (r) => {
    if (r.kind !== 'survey') return 0;
    boxes.set(r.boxes, 4 * r.k0);
    coarse.push(...r.coarse);
    return r.boxes.length / 4;
  }, onProgress);
  return { boxes, coarse };
}
