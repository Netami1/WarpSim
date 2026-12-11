import { zlibSync } from 'fflate';
import type { Runs } from '../../src/resin/layerscan';

// ------------------------------------------------------------------ writers, from the formats' descriptions

/** Bytes, big-endian, as a .goo header writes them. */
export class Out {
  b: number[] = [];
  str(s: string, n: number) { const u = new TextEncoder().encode(s); for (let i = 0; i < n; i++) this.b.push(i < u.length ? u[i] : 0); }
  u8(x: number) { this.b.push(x & 255); }
  i16(x: number) { this.b.push((x >> 8) & 255, x & 255); }
  i32(x: number) { this.b.push((x >>> 24) & 255, (x >> 16) & 255, (x >> 8) & 255, x & 255); }
  f32(x: number) { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, x); for (let i = 0; i < 4; i++) this.b.push(d.getUint8(i)); }
  zeros(n: number) { for (let i = 0; i < n; i++) this.b.push(0); }
}

/** One .goo layer image: cured runs as 0xff runs or grey runs (with a step down and back up), empty as 0 runs. */
export function gooImage(R: Runs, nx: number, ny: number, grey: boolean) {
  const d: number[] = [0x55];
  const run = (type: number, len: number, value?: number) => {
    while (len > 0) {
      const n = Math.min(len, (1 << 28) - 1);
      const extra = n < 16 ? 0 : n < 1 << 12 ? 1 : n < 1 << 20 ? 2 : 3;
      d.push((type << 6) | (extra << 4) | (n & 15));
      if (type === 1) d.push(value!);
      for (let e = extra - 1; e >= 0; e--) d.push((n >> (4 + 8 * e)) & 255);
      len -= n;
    }
  };
  let p = 0;
  const total = nx * ny;
  for (let j = 0; j < ny; j++)
    for (let q = R.start[j]; q < R.start[j + 1]; q++) {
      const a = j * nx + R.x0[q], len = R.x1[q] - R.x0[q] + 1;
      run(0, a - p);
      if (grey && len >= 3) {
        run(1, len - 2, 200);
        d.push(0b10_1_0_0011); // one pixel 3 darker (still cured)
        d.push(0b10_0_0_0011); // and back up
      } else run(3, len);
      p = a + len;
    }
  run(0, total - p);
  let sum = 0;
  for (let i = 1; i < d.length; i++) sum += d[i];
  d.push(~sum & 255);
  return d;
}

export interface GooSpec { nx: number; ny: number; W: number; H: number; h: number; layers: Runs[]; exposures?: number[]; advanced?: boolean; mirrorX?: boolean; mirrorY?: boolean; lift?: number; grey?: boolean }
export function makeGoo(s: GooSpec): ArrayBuffer {
  const o = new Out();
  o.str('V3.0', 4); [0x07, 0, 0, 0, 0x44, 0x4c, 0x50, 0].forEach((x) => o.u8(x));
  o.str('Test Slicer', 32); o.str('1.0', 24); o.str('2026-01-01', 24); o.str('Test Printer', 32); o.str('MSLA', 32); o.str('Résine', 32);
  o.i16(1); o.i16(1); o.i16(0);
  o.zeros(2 * 116 * 116); o.u8(13); o.u8(10); o.zeros(2 * 290 * 290); o.u8(13); o.u8(10);
  o.i32(s.layers.length); o.i16(s.nx); o.i16(s.ny); o.u8(s.mirrorX ? 1 : 0); o.u8(s.mirrorY ? 1 : 0);
  o.f32(s.W); o.f32(s.H); o.f32(100); o.f32(s.h); o.f32(2.5);
  o.u8(1); o.f32(0); o.f32(0); o.f32(0); o.f32(0); o.f32(0); o.f32(0); o.f32(1.5); // static delay; waits; 1.5 s after retract
  o.f32(30); o.i32(3); // bottom exposure, bottom layers
  const lift = s.lift ?? 5;
  [6, 60, lift, 120, 6, 150, lift, 150, 0, 0, 0, 0, 0, 0, 0, 0].forEach((x) => o.f32(x));
  o.i16(255); o.i16(255); o.u8(s.advanced ? 1 : 0);
  o.i32(100); o.f32(1); o.f32(1); o.f32(1); o.str('$', 8);
  const offsetAt = o.b.length;
  o.i32(0); o.u8(1); o.i16(2); // offset (patched), 8-bit grey, 2 transition layers
  const start = o.b.length;
  o.b.splice(offsetAt, 4, (start >>> 24) & 255, (start >> 16) & 255, (start >> 8) & 255, start & 255);
  s.layers.forEach((R, k) => {
    o.i16(0); o.f32(0); o.f32((k + 1) * s.h); o.f32(s.exposures?.[k] ?? 2.5); o.f32(0);
    [0, 0, 1.5, lift, 120, 0, 0, lift, 150, 0, 0].forEach((x) => o.f32(x));
    o.i16(255); o.u8(13); o.u8(10);
    const img = gooImage(R, s.nx, s.ny, !!s.grey);
    o.i32(img.length); img.forEach((x) => o.u8(x)); o.u8(13); o.u8(10);
  });
  [0, 0, 0, 7, 0, 0, 0, 0x44, 0x4c, 0x50, 0].forEach((x) => o.u8(x));
  return Uint8Array.from(o.b).buffer;
}

/** A greyscale PNG of a layer, rows filtered with each of the five filters in turn. */
export function png(R: Runs, w: number, h: number, value = 255) {
  const img = new Uint8Array(w * h);
  for (let j = 0; j < h; j++) for (let q = R.start[j]; q < R.start[j + 1]; q++) img.fill(value, j * w + R.x0[q], j * w + R.x1[q] + 1);
  const raw = new Uint8Array(h * (w + 1));
  for (let y = 0; y < h; y++) {
    const f = y % 5;
    raw[y * (w + 1)] = f;
    for (let x = 0; x < w; x++) {
      const v = img[y * w + x], a = x ? img[y * w + x - 1] : 0, up = y ? img[(y - 1) * w + x] : 0, c = x && y ? img[(y - 1) * w + x - 1] : 0;
      const p = a + up - c, pa = Math.abs(p - a), pb = Math.abs(p - up), pc = Math.abs(p - c);
      const pred = [0, a, up, (a + up) >> 1, pa <= pb && pa <= pc ? a : pb <= pc ? up : c][f];
      raw[y * (w + 1) + 1 + x] = (v - pred) & 255;
    }
  }
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length), v = new DataView(out.buffer);
    v.setUint32(0, data.length);
    for (let i = 0; i < 4; i++) out[4 + i] = type.charCodeAt(i);
    out.set(data, 8);
    return out; // CRC left 0: the reader does not check it
  };
  const ihdr = new Uint8Array(13), v = new DataView(ihdr.buffer);
  v.setUint32(0, w); v.setUint32(4, h); ihdr[8] = 8; ihdr[9] = 0;
  const parts = [Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', zlibSync(raw)), chunk('IEND', new Uint8Array(0))];
  const out = new Uint8Array(parts.reduce((a, p) => a + p.length, 0));
  let o = 0;
  for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
}

