// Saving the fixed part. A model is saved as STL: the supports as their own closed shells (slicers join
// overlapping shells), the holes cut out of the mesh with manifold-3d. A sliced file is saved in its own format,
// each layer image with the fixes drawn onto the printer's screen pixels: added pixels fully lit, cut pixels dark,
// everything else (the slicer's grey edges) as it was.
import { zipSync, zlibSync, type Zippable } from 'fflate';
import type { MeshData } from '../../sim/types';
import { meshSoup, stlBytes, type Piece } from '../../io/exportPlate';
import { entryBytes, pngRows, zipEntries, type ScreenMap, type SlicedFile } from '../formats/sliced';
import type { Runs } from '../layerscan';
import type { LayerInput } from '../run';
import { fixPixels, shapeTris, shapesTris, type Cone, type FixGeom, type Frame, type Rod, type Shape } from './shapes';

export interface Saved { blob: Blob; name: string; note?: string }

const base = (name: string) => name.replace(/\.[^.]+$/, '') || 'part';

/** The extension shown in the export panel and used for the download. */
export function slicedExportExtension(codec: SlicedFile['codec'], name: string) {
  if (codec === 'goo') return 'goo';
  return /\.sl1s$/i.test(name) ? 'sl1s' : 'sl1';
}

/** Saves the part with the fixes: STL for a model, the file's own format for a sliced file. */
export async function saveFixed(input: LayerInput, geom: FixGeom, name: string, onProgress: (f: number) => void = () => {}): Promise<Saved> {
  if ('file' in input) {
    const f = input.file;
    const bytes = f.codec === 'goo' ? fixedGoo(f, geom, onProgress) : fixedSl1(f, geom, onProgress);
    return { blob: new Blob([bytes as BlobPart]), name: `${base(name)}-fixed.${slicedExportExtension(f.codec, name)}` };
  }
  const r = await fixedStl(input.mesh, geom);
  return { blob: new Blob([r.stl as BlobPart], { type: 'model/stl' }), name: `${base(name)}-fixed.stl`, note: r.note };
}

// ------------------------------------------------------------------ STL

export { stlBytes };
const soup = (m: MeshData) => meshSoup(m);
const cat = (a: Float32Array, b: Float32Array) => { const o = new Float32Array(a.length + b.length); o.set(a); o.set(b, a.length); return o; };

type MF = typeof import('manifold-3d');
type Top = Awaited<ReturnType<MF['default']>>;
let manifoldLib: Promise<Top> | null = null;
/** manifold-3d, loaded on first use (its WebAssembly is fetched only when a part with holes is saved). */
function manifold(): Promise<Top> {
  manifoldLib ??= (async () => {
    const { default: Module } = await import('manifold-3d');
    let w: Top;
    if (typeof window === 'undefined') w = await Module();
    else { const { default: url } = await import('manifold-3d/manifold.wasm?url'); w = await Module({ locateFile: () => url }); }
    w.setup();
    return w;
  })();
  return manifoldLib;
}

/** The mesh with the fixes: supports appended as shells, holes cut (when the mesh is a closed solid manifold can read). */
export async function fixedStl(mesh: MeshData, geom: FixGeom): Promise<{ stl: Uint8Array; note?: string }> {
  const adds = shapesTris(geom.add, 16);
  if (!geom.cut.length) return { stl: stlBytes(cat(soup(mesh), adds)) };
  const M = await manifold();
  const P = soup(mesh);
  const made: { delete(): void }[] = [];
  const keep = <T extends { delete(): void }>(x: T) => { made.push(x); return x; };
  try {
    let part;
    try {
      part = solidOf(M, P, keep);
    } catch {
      return { stl: stlBytes(cat(P, adds)), note: `The model is not a closed solid, so the ${geom.cut.length} hole${geom.cut.length === 1 ? '' : 's'} could not be cut into it: the saved file has the supports only. Drill them in your slicer:\n${holeList(geom.cut as Rod[])}` };
    }
    // holes are cut after the supports are joined, as in the check (a support across a drain does not plug it)
    const sup = geom.add.map((c) => keep(addManifold(M, c)));
    if (sup.length) part = keep(M.Manifold.union([part, ...sup]));
    const holes = geom.cut.map((r) => keep(rodManifold(M, r as Rod)));
    part = keep(part.subtract(keep(M.Manifold.union(holes))));
    return { stl: stlBytes(trisOf(part)) };
  } finally {
    for (const x of made) { try { x.delete(); } catch { /* already gone */ } }
  }
}

type Keep = <T extends { delete(): void }>(x: T) => T;
/** Plain triangles as one manifold solid; separate shells that overlap (supports pushed into the part, a raft) joined. Throws when not closed. */
function solidOf(M: Top, P: Float32Array, keep: Keep) {
  const n = P.length / 3;
  const m = new M.Mesh({ numProp: 3, vertProperties: P, triVerts: Uint32Array.from({ length: n }, (_, i) => i) }).merge();
  let part = keep(new M.Manifold(m));
  const parts = part.decompose();
  parts.forEach(keep);
  if (parts.length > 1) part = keep(M.Manifold.union(parts));
  return part;
}
function trisOf(part: { getMesh(): { triVerts: Uint32Array; vertProperties: Float32Array; numProp: number } }) {
  const out = part.getMesh(), tv = out.triVerts, vp = out.vertProperties, np = out.numProp;
  const T = new Float32Array(tv.length * 3);
  for (let i = 0; i < tv.length; i++) { const v = tv[i] * np; T[3 * i] = vp[v]; T[3 * i + 1] = vp[v + 1]; T[3 * i + 2] = vp[v + 2]; }
  return T;
}

/** The same triangles facing the other way. */
function flipped(T: Float32Array) {
  const o = T.slice();
  for (let i = 0; i < o.length; i += 9) for (let a = 0; a < 3; a++) { o[i + 3 + a] = T[i + 6 + a]; o[i + 6 + a] = T[i + 3 + a]; }
  return o;
}

/**
 * The plate's parts with their fixes, each part and its supports (and raft) as separate pieces, a hollowed part's
 * cavity (`cavity`: its surface, facing out of the cavity) and the holes cut out (with manifold-3d). A part that is
 * not a closed solid keeps no holes and is saved with its cavity as a second shell inside it, facing in (which
 * slicers read as hollow); the note says which and where the holes go.
 */
export async function fixedPieces(parts: { name: string; tris: Float32Array; add: Shape[]; cavity?: Float32Array }[], cut: Shape[]): Promise<{ pieces: Piece[]; note?: string }> {
  if (!cut.length && !parts.some((p) => p.cavity)) {
    const pieces: Piece[] = [];
    for (const p of parts) {
      pieces.push({ name: p.name, tris: p.tris });
      if (p.add.length) pieces.push({ name: `${p.name} supports`, tris: shapesTris(p.add, 16) });
    }
    return { pieces };
  }
  const M = await manifold();
  const made: { delete(): void }[] = [];
  const keep: Keep = (x) => { made.push(x); return x; };
  const open: string[] = [];
  try {
    const holes = cut.length ? keep(M.Manifold.union(cut.map((r) => keep(rodManifold(M, r as Rod))))) : null;
    const pieces: Piece[] = [];
    for (const p of parts) {
      try {
        let s = solidOf(M, p.tris, keep);
        if (p.cavity) s = keep(s.subtract(solidOf(M, p.cavity, keep)));
        if (holes) s = keep(s.subtract(holes));
        pieces.push({ name: p.name, tris: trisOf(s) });
      } catch { open.push(p.name); pieces.push({ name: p.name, tris: p.cavity ? cat(p.tris, flipped(p.cavity)) : p.tris }); }
      if (p.add.length) {
        // holes are cut through the supports too, as in the check (a support across a drain does not plug it)
        const sup = keep(M.Manifold.union(p.add.map((c) => keep(addManifold(M, c)))));
        pieces.push({ name: `${p.name} supports`, tris: trisOf(holes ? keep(sup.subtract(holes)) : sup) });
      }
    }
    const what = cut.length ? `the holes could not be cut into ${open.length === 1 ? 'it' : 'them'}` : 'the hollow is saved as a second shell inside';
    return { pieces, note: open.length ? `${open.join(', ')} ${open.length === 1 ? 'is' : 'are'} not a closed solid, so ${what}.${cut.length ? ` Drill them in your slicer:\n${holeList(cut as Rod[])}` : ''}` : undefined };
  } finally {
    for (const x of made) { try { x.delete(); } catch { /* already gone */ } }
  }
}

function addManifold(M: Top, s: Shape) {
  if (s.t === 'cone') return coneManifold(M, s);
  if (s.t === 'rod') return rodManifold(M, s);
  if (s.t === 'ball') return M.Manifold.sphere(s.r, 16).translate(s.c[0], s.c[1], s.c[2]);
  const T = Float32Array.from(shapeTris(s)), n = T.length / 3;
  return new M.Manifold(new M.Mesh({ numProp: 3, vertProperties: T, triVerts: Uint32Array.from({ length: n }, (_, i) => i) }).merge());
}
function coneManifold(M: Top, c: Cone) {
  return M.Manifold.cylinder(c.z1 - c.z0, Math.max(c.r0, 1e-3), Math.max(c.r1, 1e-3), 16).translate(c.x, c.y, c.z0);
}
/** A rod as a manifold cylinder: built along +z and turned onto its axis. */
function rodManifold(M: Top, r: Rod) {
  const d = [r.b[0] - r.a[0], r.b[1] - r.a[1], r.b[2] - r.a[2]], L = Math.hypot(d[0], d[1], d[2]);
  const w = d.map((x) => x / L), h = Math.abs(w[2]) < 0.9 ? [0, 0, 1] : [1, 0, 0];
  let u = [h[1] * w[2] - h[2] * w[1], h[2] * w[0] - h[0] * w[2], h[0] * w[1] - h[1] * w[0]];
  const lu = Math.hypot(u[0], u[1], u[2]); u = u.map((x) => x / lu);
  const v = [w[1] * u[2] - w[2] * u[1], w[2] * u[0] - w[0] * u[2], w[0] * u[1] - w[1] * u[0]];
  // column-major 4×4: columns u, v, w, a
  const m = [u[0], u[1], u[2], 0, v[0], v[1], v[2], 0, w[0], w[1], w[2], 0, r.a[0], r.a[1], r.a[2], 1] as Parameters<ReturnType<Top['Manifold']['cylinder']>['transform']>[0];
  return M.Manifold.cylinder(L, r.r, r.r1 ?? r.r, 24).transform(m);
}

const holeList = (rods: Rod[]) => rods.map((r) => {
  const level = Math.abs(r.a[2] - r.b[2]) < 1e-6;
  return `• ${(2 * r.r).toFixed(1)} mm ${level ? 'sideways' : 'up/down'} from (${r.a.map((v) => v.toFixed(1)).join(', ')}) to (${r.b.map((v) => v.toFixed(1)).join(', ')}) mm`;
}).join('\n');

// ------------------------------------------------------------------ screen pixels

/** The screen as a frame in the file's plate mm: frame pixel (i, j) is screen pixel (u, v) below. */
const screenFrame = (m: ScreenMap): Frame => ({ ox: 0, oy: 0, px: m.px, py: m.py, nx: m.nx, ny: m.ny });
const toU = (m: ScreenMap, i: number) => (m.mirrorX ? m.nx - 1 - i : i);
const toV = (m: ScreenMap, j: number) => (m.mirrorY ? j : m.ny - 1 - j);

/** Per screen row, the spans set lit (255) or dark (0) by the fixes at layer k: [u0, u1, value] triples. */
function screenEdits(f: SlicedFile, geom: FixGeom, k: number): Map<number, number[]> | null {
  const z = (k + 0.5) * f.layerHeight + 1.37e-7, px = fixPixels(geom, screenFrame(f), z);
  if (!px.add && !px.cut) return null;
  const rows = new Map<number, number[]>();
  const put = (R: Runs | null, val: number) => {
    if (!R) return;
    for (let j = 0; j < f.ny; j++) for (let q = R.start[j]; q < R.start[j + 1]; q++) {
      const a = toU(f, R.x0[q]), b = toU(f, R.x1[q]), v = toV(f, j);
      let l = rows.get(v);
      if (!l) rows.set(v, (l = []));
      l.push(Math.min(a, b), Math.max(a, b), val);
    }
  };
  put(px.add, 255);
  put(px.cut, 0); // after the additions: cuts win
  return rows;
}

/** A row of grey levels with the edits applied (later edits over earlier ones). */
function applyRow(grey: Uint8Array, ed: number[]) {
  for (let e = 0; e < ed.length; e += 3) grey.fill(ed[e + 2], ed[e], ed[e + 1] + 1);
}

// ------------------------------------------------------------------ .goo

/** The (value, length) runs of a .goo layer image (marker, chunks, checksum). */
function gooValues(d: Uint8Array, total: number): { v: Uint8Array; n: Uint32Array; count: number } {
  let cap = 1024, v = new Uint8Array(cap), n = new Uint32Array(cap), count = 0;
  const push = (val: number, len: number) => {
    if (count && v[count - 1] === val) { n[count - 1] += len; return; }
    if (count === cap) { cap *= 2; const v2 = new Uint8Array(cap), n2 = new Uint32Array(cap); v2.set(v); n2.set(n); v = v2; n = n2; }
    v[count] = val; n[count] = len; count++;
  };
  const end = d.length - 1;
  let i = 1, p = 0, prev = 0;
  while (i < end && p < total) {
    const b0 = d[i++], type = b0 >> 6;
    let val: number, len: number;
    if (type === 2) { val = b0 & 0x20 ? prev - (b0 & 15) : prev + (b0 & 15); len = b0 & 0x10 ? d[i++] : 1; }
    else {
      val = type === 1 ? d[i++] : type === 0 ? 0 : 0xff;
      len = b0 & 15;
      const extra = (b0 >> 4) & 3;
      for (let e = 0; e < extra; e++) len += d[i++] << (4 + 8 * (extra - 1 - e));
    }
    len = Math.min(len, total - p);
    if (len > 0) push(val, len);
    p += len;
    prev = val;
  }
  return { v, n, count };
}

/** Encodes (value, length) runs as a .goo layer image: marker, chunks, checksum. */
function gooEncode(v: Uint8Array, n: Uint32Array, count: number): Uint8Array {
  const out: number[] = [0x55];
  let sum = 0;
  const b = (x: number) => { out.push(x); sum += x; };
  for (let r = 0; r < count; r++) {
    let len = n[r];
    const val = v[r];
    while (len > 0) {
      const l = Math.min(len, (1 << 28) - 1);
      const extra = l < 16 ? 0 : l < 1 << 12 ? 1 : l < 1 << 20 ? 2 : 3;
      const type = val === 0 ? 0 : val === 0xff ? 3 : 1;
      b((type << 6) | (extra << 4) | (l & 15));
      if (type === 1) b(val);
      for (let e = 0; e < extra; e++) b((l >> (4 + 8 * (extra - 1 - e))) & 0xff);
      len -= l;
    }
  }
  out.push((~sum) & 0xff);
  return Uint8Array.from(out);
}

/** A .goo layer image with the edits applied. */
function gooEdited(d: Uint8Array, f: SlicedFile, rows: Map<number, number[]>): Uint8Array {
  const W = f.nx, total = W * f.ny, src = gooValues(d, total);
  // new runs: walk the image row by row; edited rows are expanded, the rest copied run by run
  let cap = src.count + 4 * rows.size + 16, v = new Uint8Array(cap), n = new Uint32Array(cap), count = 0;
  const push = (val: number, len: number) => {
    if (len <= 0) return;
    if (count && v[count - 1] === val) { n[count - 1] += len; return; }
    if (count === cap) { cap *= 2; const v2 = new Uint8Array(cap), n2 = new Uint32Array(cap); v2.set(v); n2.set(n); v = v2; n = n2; }
    v[count] = val; n[count] = len; count++;
  };
  let r = 0, left = src.count ? src.n[0] : 0; // the source run and how much of it is still to copy
  const take = (len: number, sink: ((val: number, len: number) => void)) => {
    while (len > 0 && r < src.count) {
      const t = Math.min(len, left);
      sink(src.v[r], t);
      len -= t; left -= t;
      if (!left) { r++; left = r < src.count ? src.n[r] : 0; }
    }
  };
  const grey = new Uint8Array(W);
  const sorted = [...rows.keys()].sort((a, b) => a - b);
  let p = 0;
  for (const row of sorted) {
    take(row * W - p, push);
    let x = 0;
    take(W, (val, len) => { grey.fill(val, x, x + len); x += len; });
    applyRow(grey, rows.get(row)!);
    for (let a = 0; a < W; ) { let e = a; while (e + 1 < W && grey[e + 1] === grey[a]) e++; push(grey[a], e - a + 1); a = e + 1; }
    p = (row + 1) * W;
  }
  take(total - p, push);
  return gooEncode(v, n, count);
}

/** The .goo file with every layer that the fixes touch re-encoded; the rest of the file as it was. */
export function fixedGoo(f: SlicedFile, geom: FixGeom, onProgress: (x: number) => void = () => {}): Uint8Array {
  const file = new Uint8Array(f.blobs[0].buffer), parts: Uint8Array[] = [];
  // each layer record: 66 bytes of settings, the image's byte count, the image, 2 bytes (see parseGoo)
  let at = 0;
  for (let k = 0; k < f.nLayers; k++) {
    const blob = f.blobs[k], rec = blob.byteOffset - 70;
    const rows = screenEdits(f, geom, k);
    if (!rows) continue;
    const img = gooEdited(blob, f, rows), size = new Uint8Array(4);
    new DataView(size.buffer).setInt32(0, img.length);
    parts.push(file.subarray(at, rec + 66), size, img);
    at = blob.byteOffset + blob.length;
    if (k % 16 === 0) onProgress(k / f.nLayers);
  }
  parts.push(file.subarray(at));
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

// ------------------------------------------------------------------ .sl1

/** An 8-bit greyscale PNG. */
function greyPng(w: number, h: number, rows: (y: number) => Uint8Array): Uint8Array {
  const raw = new Uint8Array(h * (w + 1));
  for (let y = 0; y < h; y++) raw.set(rows(y), y * (w + 1) + 1);
  const crcT = Array.from({ length: 256 }, (_, n) => { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; return c >>> 0; });
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    let c = 0xffffffff;
    for (let i = 4; i < 8 + data.length; i++) c = crcT[(c ^ out[i]) & 0xff] ^ (c >>> 8);
    v.setUint32(8 + data.length, (c ^ 0xffffffff) >>> 0);
    return out;
  };
  const ihdr = new Uint8Array(13), hv = new DataView(ihdr.buffer);
  hv.setUint32(0, w); hv.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 0;
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw, { level: 6 })), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

/** The .sl1 with each layer the fixes touch redrawn (as 8-bit grey PNG); every other entry as it was. */
export function fixedSl1(f: SlicedFile, geom: FixGeom, onProgress: (x: number) => void = () => {}): Uint8Array {
  const all = zipEntries(new Uint8Array(f.blobs[0].buffer));
  // the file's layers are its zip entries' data: matched by where they sit in the file
  const layerOf = new Map<number, number>();
  f.blobs.forEach((b, k) => layerOf.set(b.byteOffset, k));
  const out: Zippable = {};
  all.forEach((e) => {
    const k = layerOf.get(e.data.byteOffset);
    let data = entryBytes(e);
    if (k !== undefined) {
      const rows = screenEdits(f, geom, k);
      if (rows) {
        // decode, edit in screen rows, write back in the image's own orientation
        let img: Uint8Array[] = [];
        const info = pngRows(data, f, (_y, grey) => { img.push(grey.slice()); });
        if (!info.turned) for (const [v, ed] of rows) applyRow(img[v], ed);
        else {
          // image column x is screen row x, image row y screen column y
          for (const [v, ed] of rows) for (let e = 0; e < ed.length; e += 3) for (let u = ed[e]; u <= ed[e + 1]; u++) img[u][v] = ed[e + 2];
        }
        data = greyPng(info.w, info.h, (y) => img[y]);
        img = [];
      }
      if (k % 16 === 0) onProgress(k / f.nLayers);
    }
    out[e.name] = [data, { level: /\.png$/i.test(e.name) ? 0 : 6 }];
  });
  return zipSync(out);
}
