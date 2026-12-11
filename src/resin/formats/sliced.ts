// Sliced resin files: the layer images the printer will expose, with the settings the slicer wrote into them.
//
// Read: Elegoo .goo (Elegoo's published format spec, V1.2) and Prusa .sl1 / .sl1s (a zip of layer PNGs with
// the slicer's settings as ini files). Encrypted formats (newer CHITUBOX .ctb, HeyGears .ultx) are not read.
//
// Each layer decodes to runs in screen pixels (layerscan's Runs: per pixel row, the cured spans), the way the
// checks already take layers, then is resampled onto the analysis grid. Everything here is plain functions on
// plain data, so the workers run the same code on the slices of the file they are sent.
import { inflateSync, unzlibSync } from 'fflate';
import type { Grid, Runs } from '../layerscan';
import type { ResinSettings } from '../types';

/** How a layer's bytes are encoded: Elegoo's run-length scheme, or a PNG (stored or deflated in a zip). */
export type Codec = 'goo' | 'png';

/** The screen: pixels, pixel size (mm) and whether the slicer mirrored the image. */
export interface ScreenMap {
  nx: number;
  ny: number;
  px: number;
  py: number;
  mirrorX: boolean;
  mirrorY: boolean;
}

/** Encoded layers, as sent to a worker: layers kFirst, kFirst+1, … */
export interface FileLayers {
  codec: Codec;
  /** grey levels at or above this cure (half the file's grey range) */
  threshold: number;
  map: ScreenMap;
  kFirst: number;
  blobs: Uint8Array[];
  /** zip compression per layer (0 stored, 8 deflate), PNG layers only */
  methods: Uint8Array | null;
}

export interface SlicedFile extends ScreenMap {
  /** 'Elegoo GOO', 'Prusa SL1' */
  format: string;
  software: string;
  /** the printer the file is for, as the file names it */
  printer: string;
  /** the resin profile the slicer used, as named in the file ('' if none) */
  resinProfile: string;
  /** printable area and height, mm */
  build: [number, number, number];
  layerHeight: number;
  nLayers: number;
  codec: Codec;
  threshold: number;
  blobs: Uint8Array[];
  methods: Uint8Array | null;
  /** the slicer's settings, as resin settings */
  settings: Partial<ResinSettings>;
  /** each layer's exposure when the printer takes it from the file layer by layer (s), else null */
  exposures: Float32Array | null;
  notes: string[];
}

/** File names this module reads, and ones it recognises but cannot (with why). */
export const SLICED_EXT = ['.goo', '.sl1', '.sl1s'];
const UNREADABLE: Record<string, string> = {
  '.ctb': 'CHITUBOX .ctb files are encrypted by newer CHITUBOX versions, so WarpSim cannot read them',
  '.cbddlp': 'CHITUBOX .cbddlp files are not read yet',
  '.photon': '.photon files are not read yet',
  '.pwmx': 'Anycubic .pwmx files are not read yet', '.pwma': 'Anycubic files are not read yet', '.pwms': 'Anycubic files are not read yet',
  '.pm3': 'Anycubic files are not read yet', '.pm4n': 'Anycubic files are not read yet', '.pm5': 'Anycubic files are not read yet',
  '.ultx': 'HeyGears .ultx files are encrypted, so WarpSim cannot read them',
  '.jxs': 'Konica files are not read', '.zip': '',
};
const ext = (name: string) => { const m = /\.[^.]+$/.exec(name.toLowerCase()); return m ? m[0] : ''; };
export const isSlicedName = (name: string) => SLICED_EXT.includes(ext(name));
/** Why a resin slice file cannot be opened, or '' when it is not one WarpSim knows about. */
export function unreadableReason(name: string) {
  const why = UNREADABLE[ext(name)];
  return why ? `${why}. Export the supported model from your slicer as STL (or 3MF, OBJ) instead, or slice to .goo or .sl1.` : '';
}

/** Opens a sliced file from its bytes. */
export function parseSliced(buf: ArrayBuffer, name: string): SlicedFile {
  const e = ext(name);
  if (e === '.goo') return parseGoo(buf);
  if (e === '.sl1' || e === '.sl1s') return parseSl1(buf);
  throw new Error(unreadableReason(name) || 'not a sliced file WarpSim reads');
}

/** The layers [k0, k1) of `f` as a worker takes them (copies, so they can be transferred). */
export function fileLayers(f: SlicedFile, k0: number, k1: number): FileLayers {
  return {
    codec: f.codec, threshold: f.threshold, map: screenOf(f), kFirst: k0,
    blobs: f.blobs.slice(k0, k1).map((b) => b.slice()),
    methods: f.methods ? f.methods.slice(k0, k1) : null,
  };
}
export const screenOf = (f: ScreenMap): ScreenMap => ({ nx: f.nx, ny: f.ny, px: f.px, py: f.py, mirrorX: f.mirrorX, mirrorY: f.mirrorY });

/** Layer k of the layers sent, decoded to runs in screen pixels. */
export function decodeLayer(L: FileLayers, k: number): Runs {
  const b = L.blobs[k - L.kFirst];
  if (L.codec === 'goo') return gooRuns(b, L.map.nx, L.map.ny, L.threshold);
  const png = L.methods && L.methods[k - L.kFirst] === 8 ? inflateSync(b) : b;
  return pngRuns(png, L.map, L.threshold);
}

// ------------------------------------------------------------------ building runs

/** Collects cured spans in pixel order (index = row × nx + x) into per-row runs, merging spans that touch. */
class RunBuilder {
  private x0: number[] = [];
  private x1: number[] = [];
  private rows: number[] = [];
  constructor(private nx: number, private ny: number) {}
  /** pixels [p, p + len) are cured */
  add(p: number, len: number) {
    const nx = this.nx;
    while (len > 0) {
      const j = Math.floor(p / nx), x = p - j * nx, n = Math.min(len, nx - x);
      const last = this.x0.length - 1;
      if (last >= 0 && this.rows[last] === j && this.x1[last] === x - 1) this.x1[last] = x + n - 1;
      else { this.rows.push(j); this.x0.push(x); this.x1.push(x + n - 1); }
      p += n; len -= n;
    }
  }
  done(): Runs {
    const ny = this.ny, start = new Int32Array(ny + 1);
    for (const j of this.rows) if (j < ny) start[j + 1]++;
    for (let j = 0; j < ny; j++) start[j + 1] += start[j];
    const n = start[ny];
    return { start, x0: Int32Array.from(this.x0.slice(0, n)), x1: Int32Array.from(this.x1.slice(0, n)) };
  }
}

// ------------------------------------------------------------------ Elegoo .goo

const GOO_MAGIC = [0x07, 0x00, 0x00, 0x00, 0x44, 0x4c, 0x50, 0x00];
const PREVIEW_BYTES = 2 * 116 * 116 + 2 + 2 * 290 * 290 + 2;

class Reader {
  o = 0;
  private v: DataView;
  constructor(private b: Uint8Array) { this.v = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  need(n: number) { if (this.o + n > this.b.length) throw new Error('the file ends early (truncated?)'); }
  str(n: number) { this.need(n); let e = 0; while (e < n && this.b[this.o + e]) e++; const s = new TextDecoder().decode(this.b.subarray(this.o, this.o + e)); this.o += n; return s.trim(); }
  u8() { this.need(1); return this.b[this.o++]; }
  i16() { this.need(2); const x = this.v.getInt16(this.o); this.o += 2; return x; }
  i32() { this.need(4); const x = this.v.getInt32(this.o); this.o += 4; return x; }
  f32() { this.need(4); const x = this.v.getFloat32(this.o); this.o += 4; return x; }
  skip(n: number) { this.need(n); this.o += n; }
}

/** Reads a .goo file: the header (all big-endian), then each layer's settings and run-length image. */
export function parseGoo(buf: ArrayBuffer): SlicedFile {
  const b = new Uint8Array(buf), r = new Reader(b);
  const version = r.str(4);
  r.need(8);
  if (GOO_MAGIC.some((c, i) => b[r.o + i] !== c)) throw new Error('not an Elegoo .goo file (no GOO header)');
  r.skip(8);
  const software = r.str(32), softwareVersion = r.str(24);
  r.skip(24); // file time
  const printer = r.str(32);
  r.skip(32); // printer type
  const resinProfile = r.str(32);
  r.skip(6); // anti-aliasing, grey and blur levels
  r.skip(PREVIEW_BYTES);
  const nLayers = r.i32(), nx = r.i16() & 0xffff, ny = r.i16() & 0xffff;
  const mirrorX = r.u8() === 1, mirrorY = r.u8() === 1;
  const W = r.f32(), H = r.f32(), Z = r.f32(), h = round(r.f32()), exposure = round(r.f32());
  const delayStatic = r.u8() === 1;
  const turnOff = r.f32();
  r.skip(12); // bottom waits before lift, after lift, after retract
  r.skip(8); // before lift, after lift
  const afterRetract = r.f32();
  const bottomExposure = round(r.f32()), bottomLayers = r.i32();
  r.skip(8); // bottom lift distance, speed
  const lift = r.f32(), liftSpeed = r.f32();
  r.skip(8); // bottom retract distance, speed
  r.skip(4); // retract distance
  const retractSpeed = r.f32();
  r.skip(8); // bottom second lift
  const lift2 = r.f32();
  r.skip(4); // second lift speed
  r.skip(8); // bottom second retract
  r.skip(4); // second retract distance
  const retract2Speed = r.f32();
  r.skip(2); // bottom light PWM
  const pwm = r.i16();
  const advanced = r.u8() === 1;
  r.skip(4 + 4 + 4 + 4 + 8); // print time, volume, weight, price, price unit
  const layerStart = r.i32();
  const grey255 = r.u8() === 1;
  const transitionLayers = r.i16();
  if (!(nx > 0 && ny > 0 && nLayers >= 0 && W > 0 && H > 0)) throw new Error('the .goo header does not make sense (no screen size)');
  if (!(h > 0 && h < 1)) throw new Error(`the .goo header gives a layer height of ${h} mm`);
  r.o = layerStart;
  const blobs: Uint8Array[] = [], exposures = new Float32Array(nLayers), z = new Float32Array(nLayers);
  // each layer's own motion: off time, before lift, after lift, after retract, lift, lift speed, second lift,
  // its speed, retract, retract speed, second retract, its speed
  const motion: Float32Array[] = [];
  for (let k = 0; k < nLayers; k++) {
    r.skip(2 + 4); // pause flag, pause position
    z[k] = r.f32();
    exposures[k] = round(r.f32());
    const mo = new Float32Array(12);
    for (let i = 0; i < 12; i++) mo[i] = r.f32();
    motion.push(mo);
    r.skip(2 + 2); // PWM, delimiter
    const size = r.i32();
    r.need(size + 2);
    if (b[r.o] !== 0x55) throw new Error(`layer ${k + 1}'s image does not start with the GOO marker`);
    blobs.push(b.subarray(r.o, r.o + size));
    r.skip(size + 2);
  }
  const notes: string[] = [];
  // layers should stack evenly; the checks take one layer height
  let uneven = 0;
  for (let k = 1; k < nLayers; k++) if (Math.abs(z[k] - z[k - 1] - h) > 0.25 * h) uneven++;
  if (uneven) notes.push(`${uneven} layer${uneven > 1 ? 's' : ''} in the file are not one layer height (${h} mm) above the one before; WarpSim checks the layers as if evenly stacked.`);
  // in advanced mode the printer moves as each layer says (Lychee leaves the header's lifts at 0): take a normal layer's
  const mo = advanced && nLayers ? motion[Math.min(nLayers - 1, Math.max(bottomLayers + transitionLayers, nLayers >> 1))] : null;
  const motionSet = mo
    ? { liftDistance: mo[4] + mo[6], liftSpeed: mo[5], retractSpeed: mo[9] > 0 ? mo[9] : mo[11], waitBefore: delayStatic ? mo[3] : mo[0] }
    : { liftDistance: lift + lift2, liftSpeed, retractSpeed: retractSpeed > 0 ? retractSpeed : retract2Speed, waitBefore: delayStatic ? afterRetract : turnOff };
  // no lift on normal layers: the printer peels by tilting the vat
  const tilt = motionSet.liftDistance <= 0;
  if (tilt) notes.push('The file does not lift the plate on normal layers, so the printer peels each layer by tilting the vat: release set to tilt.');
  if (advanced) notes.push(`The printer takes each layer's settings from the file (advanced mode): ${exposureRuns(exposures)}.`);
  if (pwm > 0 && pwm < 255) notes.push(`The file sets the light to ${Math.round((pwm / 255) * 100)}% power; set "Light at the vat" to match.`);
  return {
    format: `Elegoo GOO ${version}`, software: [software, softwareVersion].filter(Boolean).join(' '), printer, resinProfile,
    nx, ny, px: W / nx, py: H / ny, mirrorX, mirrorY, build: [W, H, Z], layerHeight: h, nLayers,
    codec: 'goo', threshold: grey255 ? 128 : 8, blobs, methods: null,
    settings: {
      layerHeight: h, exposure, bottomExposure, bottomLayers: Math.max(0, bottomLayers), secondExposure: 0,
      transition: Math.max(0, transitionLayers) * h, supportExtra: 0,
      ...(tilt ? { release: 'tilt' as const } : {}),
      liftDistance: round(Math.max(0, motionSet.liftDistance)), waitBefore: round(Math.max(0, motionSet.waitBefore)),
      ...(motionSet.liftSpeed > 0 ? { liftSpeed: round(motionSet.liftSpeed) } : {}), ...(motionSet.retractSpeed > 0 ? { retractSpeed: round(motionSet.retractSpeed) } : {}),
    },
    // the printer runs each layer's own settings in advanced mode, the header's otherwise
    exposures: advanced ? exposures : null,
    notes,
  };
}

const round = (x: number) => Math.round(x * 1e4) / 1e4;
/** "layer 1 at 2 s, layers 2–5 at 25 s, then 2 s": the exposure schedule in a few words. */
export function exposureRuns(e: Float32Array) {
  const runs: [number, number, number][] = [];
  for (let k = 0; k < e.length; k++) { const l = runs[runs.length - 1]; if (l && l[2] === e[k]) l[1] = k; else runs.push([k, k, e[k]]); }
  const say = ([a, b, t]: [number, number, number], last: boolean) => (last && b === e.length - 1 && a > 0 ? `then ${t} s` : a === b ? `layer ${a + 1} at ${t} s` : `layers ${a + 1}–${b + 1} at ${t} s`);
  const shown = runs.slice(0, 5).map((x, i, all) => say(x, i === all.length - 1));
  return shown.join(', ') + (runs.length > 5 ? `, and ${runs.length - 5} more changes` : '');
}

/**
 * A .goo layer image as runs. After the 0x55 marker, chunks: byte 0's top two bits say what the run is
 * (00 all 0, 01 a grey value in the next byte, 10 a step up or down from the pixel before, 11 all 0xff); for
 * the plain runs bits 5–4 say how many more bytes carry the length (its high bits, byte 0's low nibble the
 * lowest four); for a step bit 5 is its sign, bit 4 says the next byte is its length (else 1). The last byte
 * is a checksum (the inverted sum of the bytes between marker and checksum).
 */
export function gooRuns(d: Uint8Array, nx: number, ny: number, threshold: number): Runs {
  const out = new RunBuilder(nx, ny), end = d.length - 1, total = nx * ny;
  let i = 1, p = 0, prev = 0, sum = 0;
  while (i < end && p < total) {
    const b0 = d[i++];
    sum += b0;
    const type = b0 >> 6;
    let v: number, len: number;
    if (type === 2) {
      v = b0 & 0x20 ? prev - (b0 & 15) : prev + (b0 & 15);
      if (b0 & 0x10) { len = d[i++]; sum += len; } else len = 1;
    } else {
      if (type === 1) { v = d[i++]; sum += v; } else v = type === 0 ? 0 : 0xff;
      len = b0 & 15;
      const extra = (b0 >> 4) & 3;
      for (let e = 0; e < extra; e++) { const x = d[i++]; sum += x; len += x << (4 + 8 * (extra - 1 - e)); }
    }
    if (len > total - p) len = total - p;
    if (v >= threshold && len > 0) out.add(p, len);
    p += len;
    prev = v;
  }
  if (p !== total) throw new Error(`a .goo layer image covers ${p} pixels, not the screen's ${total}`);
  if (((~sum) & 0xff) !== d[end]) throw new Error('a .goo layer image fails its checksum (damaged file?)');
  return out.done();
}

// ------------------------------------------------------------------ PNG

/**
 * Decodes a PNG layer image row by row: `row(y, grey)` gets each image row's grey levels (the brightest channel).
 * The image is the screen, or the screen turned a quarter (`turned`: image column x is screen row x).
 */
export function pngRows(png: Uint8Array, map: ScreenMap, row: (y: number, grey: Uint8Array) => void): { w: number; h: number; turned: boolean } {
  const v = new DataView(png.buffer, png.byteOffset, png.byteLength);
  if (v.getUint32(0) !== 0x89504e47) throw new Error('a layer image is not a PNG');
  let o = 8, w = 0, h = 0, depth = 0, color = 0, interlace = 0;
  let palette: Uint8Array | null = null;
  const idat: Uint8Array[] = [];
  while (o + 8 <= png.length) {
    const len = v.getUint32(o), type = String.fromCharCode(png[o + 4], png[o + 5], png[o + 6], png[o + 7]);
    const data = png.subarray(o + 8, o + 8 + len);
    if (type === 'IHDR') { w = v.getUint32(o + 8); h = v.getUint32(o + 12); depth = png[o + 16]; color = png[o + 17]; interlace = png[o + 20]; }
    else if (type === 'PLTE') palette = data;
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    o += 12 + len;
  }
  if (interlace) throw new Error('interlaced PNG layers are not read');
  const channels = ({ 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 } as Record<number, number>)[color];
  if (!channels || ![1, 2, 4, 8, 16].includes(depth)) throw new Error(`PNG layers of colour type ${color}, ${depth}-bit are not read`);
  // the image is the screen, possibly turned a quarter (portrait screens store their images upright)
  const turned = w !== map.nx && w === map.ny && h === map.nx;
  if (!turned && (w !== map.nx || h !== map.ny)) throw new Error(`a layer image is ${w}×${h} pixels, not the screen's ${map.nx}×${map.ny}`);
  let n = 0;
  for (const c of idat) n += c.length;
  const z = new Uint8Array(n);
  n = 0;
  for (const c of idat) { z.set(c, n); n += c.length; }
  const raw = unzlibSync(z);
  const bpp = Math.max(1, (channels * depth) >> 3), stride = Math.ceil((w * channels * depth) / 8);
  if (raw.length < h * (stride + 1)) throw new Error('a PNG layer image is cut short');
  let prev = new Uint8Array(stride), cur = new Uint8Array(stride);
  const grey = new Uint8Array(w);
  const pal = palette ? Uint8Array.from({ length: palette.length / 3 }, (_, i) => Math.max(palette![3 * i], palette![3 * i + 1], palette![3 * i + 2])) : null;
  for (let y = 0; y < h; y++) {
    const f = raw[y * (stride + 1)], src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
    for (let i = 0; i < stride; i++) {
      const a = i >= bpp ? cur[i - bpp] : 0, up = prev[i], c = i >= bpp ? prev[i - bpp] : 0;
      let x = src[i];
      if (f === 1) x += a;
      else if (f === 2) x += up;
      else if (f === 3) x += (a + up) >> 1;
      else if (f === 4) { const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c); x += pa <= pb && pa <= pc ? a : pb <= pc ? up : c; }
      cur[i] = x;
    }
    if (depth === 8) {
      if (channels === 1) grey.set(cur.subarray(0, w));
      else for (let x = 0; x < w; x++) { const q = x * channels; grey[x] = channels >= 3 ? Math.max(cur[q], cur[q + 1], cur[q + 2]) : cur[q]; }
    } else if (depth === 16) {
      for (let x = 0; x < w; x++) { const q = 2 * x * channels; grey[x] = channels >= 3 ? Math.max(cur[q], cur[q + 2], cur[q + 4]) : cur[q]; }
    } else {
      const per = 8 / depth, max = (1 << depth) - 1;
      for (let x = 0; x < w; x++) { const s = (cur[Math.floor(x / per)] >> (8 - depth * (1 + (x % per)))) & max; grey[x] = color === 3 ? s : Math.round((s * 255) / max); }
    }
    if (pal) for (let x = 0; x < w; x++) grey[x] = pal[grey[x]] ?? 0;
    row(y, grey);
    const t = prev; prev = cur; cur = t;
  }
  return { w, h, turned };
}

/** A PNG layer image as runs on the screen: pixels whose grey (brightest channel) is at or above threshold. */
export function pngRuns(png: Uint8Array, map: ScreenMap, threshold: number): Runs {
  // runs in image rows first; a turned image is transposed below
  const rowRuns: { x0: number[]; x1: number[] }[] = [];
  const { turned } = pngRows(png, map, (_y, grey) => {
    const x0: number[] = [], x1: number[] = [], w = grey.length;
    for (let x = 0; x < w; ) {
      if (grey[x] < threshold) { x++; continue; }
      const s = x;
      while (x < w && grey[x] >= threshold) x++;
      x0.push(s); x1.push(x - 1);
    }
    rowRuns.push({ x0, x1 });
  });
  const out = new RunBuilder(map.nx, map.ny);
  if (!turned) { rowRuns.forEach((r, y) => r.x0.forEach((a, q) => out.add(y * map.nx + a, r.x1[q] - a + 1))); return out.done(); }
  // turned: image column x is screen row x, image row y screen column y
  const cols: number[][] = Array.from({ length: map.ny }, () => []);
  rowRuns.forEach((r, y) => r.x0.forEach((a, q) => { for (let x = a; x <= r.x1[q]; x++) cols[x].push(y); }));
  cols.forEach((ys, j) => { for (let q = 0; q < ys.length; ) { let e = q; while (e + 1 < ys.length && ys[e + 1] === ys[e] + 1) e++; out.add(j * map.nx + ys[q], ys[e] - ys[q] + 1); q = e + 1; } });
  return out.done();
}

// ------------------------------------------------------------------ zip (Prusa .sl1)

interface ZipEntry { name: string; method: number; data: Uint8Array }

/** The entries of a zip, with their (still compressed) data. */
export function zipEntries(b: Uint8Array): ZipEntry[] {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  let e = -1;
  for (let o = b.length - 22; o >= Math.max(0, b.length - 65557); o--) if (v.getUint32(o, true) === 0x06054b50) { e = o; break; }
  if (e < 0) throw new Error('not a zip archive');
  const count = v.getUint16(e + 10, true);
  let o = v.getUint32(e + 16, true);
  if (o === 0xffffffff) throw new Error('zip64 archives are not read');
  const out: ZipEntry[] = [];
  const dec = new TextDecoder();
  for (let i = 0; i < count; i++) {
    if (v.getUint32(o, true) !== 0x02014b50) throw new Error('damaged zip directory');
    const method = v.getUint16(o + 10, true), size = v.getUint32(o + 20, true);
    const nl = v.getUint16(o + 28, true), xl = v.getUint16(o + 30, true), cl = v.getUint16(o + 32, true), local = v.getUint32(o + 42, true);
    const name = dec.decode(b.subarray(o + 46, o + 46 + nl));
    if (v.getUint32(local, true) !== 0x04034b50) throw new Error(`damaged zip entry ${name}`);
    const start = local + 30 + v.getUint16(local + 26, true) + v.getUint16(local + 28, true);
    out.push({ name, method, data: b.subarray(start, start + size) });
    o += 46 + nl + xl + cl;
  }
  return out;
}
export const entryBytes = (e: ZipEntry) => {
  if (e.method === 0) return e.data;
  if (e.method === 8) return inflateSync(e.data);
  throw new Error(`zip entry ${e.name} uses compression method ${e.method}`);
};
/** key = value lines */
function ini(text: string) {
  const m = new Map<string, string>();
  for (const line of text.split(/\r?\n/)) { const q = line.indexOf('='); if (q > 0 && !line.startsWith('#')) m.set(line.slice(0, q).trim(), line.slice(q + 1).trim()); }
  return m;
}

/** Reads a Prusa .sl1 / .sl1s: config.ini (the print), prusaslicer.ini (the printer), and one PNG per layer. */
export function parseSl1(buf: ArrayBuffer): SlicedFile {
  const entries = zipEntries(new Uint8Array(buf));
  const find = (n: string) => entries.find((e) => e.name.toLowerCase() === n);
  const cfgE = find('config.ini');
  if (!cfgE) throw new Error('not a Prusa SL1 file (no config.ini)');
  const dec = new TextDecoder();
  const cfg = ini(dec.decode(entryBytes(cfgE)));
  const ps = find('prusaslicer.ini') ? ini(dec.decode(entryBytes(find('prusaslicer.ini')!))) : new Map<string, string>();
  const num = (m: Map<string, string>, k: string, d = NaN) => { const x = parseFloat(m.get(k) ?? ''); return Number.isFinite(x) ? x : d; };
  const layers = entries
    .map((e) => ({ e, m: /^(?!thumbnail\/)(?:.*\/)?[^/]*?(\d{5})\.png$/i.exec(e.name) }))
    .filter((x) => x.m)
    .sort((a, b) => +a.m![1] - +b.m![1])
    .map((x) => x.e);
  if (!layers.length) throw new Error('the SL1 file has no layer images');
  // the screen: from prusaslicer.ini, else the first layer's own size on an SL1's 0.047 mm pixel
  let nx = num(ps, 'display_pixels_x'), ny = num(ps, 'display_pixels_y');
  let W = num(ps, 'display_width'), H = num(ps, 'display_height');
  const notes: string[] = [];
  if (!(nx > 0 && ny > 0 && W > 0 && H > 0)) {
    const png = entryBytes(layers[0]), v = new DataView(png.buffer, png.byteOffset, png.byteLength);
    nx = v.getUint32(16); ny = v.getUint32(20); W = nx * 0.04725; H = ny * 0.04725;
    notes.push('The file does not give the screen size; WarpSim takes the SL1\'s 0.047 mm pixel.');
  }
  const h = num(cfg, 'layerHeight', num(ps, 'layer_height', 0.05));
  const exposure = num(cfg, 'expTime', num(ps, 'exposure_time', 2));
  const first = num(cfg, 'expTimeFirst', num(ps, 'initial_exposure_time', 30));
  const fade = Math.round(num(cfg, 'numFade', num(ps, 'faded_layers', 10)));
  const model = cfg.get('printerModel') ?? ps.get('printer_model') ?? 'SL1';
  notes.push('Prusa printers expose the first layer at the initial exposure and fade to the normal exposure over the faded layers; WarpSim reads it that way.');
  return {
    format: 'Prusa SL1', software: cfg.get('prusaSlicerVersion') ?? cfg.get('printerProfile') ?? '', printer: `Prusa ${model}`, resinProfile: cfg.get('materialName') ?? '',
    nx: Math.round(nx), ny: Math.round(ny), px: W / nx, py: H / ny,
    mirrorX: ps.get('display_mirror_x') === '1', mirrorY: ps.get('display_mirror_y') === '1',
    build: [W, H, num(ps, 'max_print_height', 150)], layerHeight: h, nLayers: layers.length,
    codec: 'png', threshold: 128, blobs: layers.map((e) => e.data), methods: Uint8Array.from(layers.map((e) => e.method)),
    settings: { layerHeight: h, exposure, bottomExposure: first, bottomLayers: 1, secondExposure: 0, transition: Math.max(0, fade) * h, supportExtra: 0 },
    exposures: null, notes,
  };
}

// ------------------------------------------------------------------ screen ↔ plate

/** Plate mm of screen column edge u (0 … nx) and row edge v (0 … ny): image row 0 is the back (+y) unless mirrored. */
export const plateX = (m: ScreenMap, u: number) => (m.mirrorX ? (m.nx - u) * m.px : u * m.px);
export const plateY = (m: ScreenMap, v: number) => (m.mirrorY ? v * m.py : (m.ny - v) * m.py);

/** Screen runs resampled onto grid g (in the file's plate mm): a grid pixel is cured when the screen pixel under its centre is. */
export function toGrid(R: Runs, m: ScreenMap, g: Grid): Runs {
  const start = new Int32Array(g.ny + 1), x0: number[] = [], x1: number[] = [];
  const row: [number, number][] = [];
  for (let J = 0; J < g.ny; J++) {
    start[J] = x0.length;
    const y = g.origin[1] + (J + 0.5) * g.pitch;
    const j = Math.floor(m.mirrorY ? y / m.py : m.ny - y / m.py);
    if (j < 0 || j >= m.ny) continue;
    row.length = 0;
    for (let q = R.start[j]; q < R.start[j + 1]; q++) {
      // screen pixels a … b cover plate x [xa, xb)
      const xa = m.mirrorX ? plateX(m, R.x1[q] + 1) : plateX(m, R.x0[q]), xb = m.mirrorX ? plateX(m, R.x0[q]) : plateX(m, R.x1[q] + 1);
      const i0 = Math.max(0, Math.ceil((xa - g.origin[0]) / g.pitch - 0.5)), i1 = Math.min(g.nx - 1, Math.ceil((xb - g.origin[0]) / g.pitch - 0.5) - 1);
      if (i1 >= i0) row.push([i0, i1]);
    }
    if (m.mirrorX) row.reverse();
    for (const [a, b] of row) {
      const last = x0.length - 1;
      if (last >= start[J] && a <= x1[last] + 1) x1[last] = Math.max(x1[last], b);
      else { x0.push(a); x1.push(b); }
    }
  }
  start[g.ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
}

/** Screen pixel box of the cured pixels [i0, j0, i1, j1] (inclusive), or null when the layer is empty. */
export function runsBox(R: Runs, ny: number): [number, number, number, number] | null {
  let i0 = Infinity, i1 = -1, j0 = -1, j1 = -1;
  for (let j = 0; j < ny; j++) {
    const a = R.start[j], b = R.start[j + 1];
    if (a === b) continue;
    if (j0 < 0) j0 = j;
    j1 = j;
    if (R.x0[a] < i0) i0 = R.x0[a];
    if (R.x1[b - 1] > i1) i1 = R.x1[b - 1];
  }
  return j0 < 0 ? null : [i0, j0, i1, j1];
}

/**
 * Coarse cells of ci × cj screen pixels, filled where at least half the pixels are cured: the layer for the
 * preview mesh. Returns the cells over [I0, I0 + w) × [J0, J0 + h) (null when the layer is empty).
 */
export function coarseCells(R: Runs, m: ScreenMap, ci: number, cj: number) {
  const box = runsBox(R, m.ny);
  if (!box) return null;
  const I0 = Math.floor(box[0] / ci), J0 = Math.floor(box[1] / cj);
  const w = Math.floor(box[2] / ci) - I0 + 1, h = Math.floor(box[3] / cj) - J0 + 1;
  const cells = new Uint8Array(w * h), count = new Uint32Array(w), half = (ci * cj) / 2;
  for (let J = 0; J < h; J++) {
    count.fill(0);
    for (let j = (J0 + J) * cj; j < Math.min(m.ny, (J0 + J + 1) * cj); j++)
      for (let q = R.start[j]; q < R.start[j + 1]; q++) {
        let a = R.x0[q];
        const b = R.x1[q];
        while (a <= b) {
          const I = Math.floor(a / ci), e = Math.min(b, (I + 1) * ci - 1);
          count[I - I0] += e - a + 1;
          a = e + 1;
        }
      }
    for (let I = 0; I < w; I++) if (count[I] >= half) cells[J * w + I] = 1;
  }
  return { I0, J0, w, h, cells, box };
}
