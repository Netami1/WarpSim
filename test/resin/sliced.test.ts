import { describe, expect, it } from 'vitest';
import { strToU8, zipSync, zlibSync } from 'fflate';
import { findIssues } from '../../src/resin/issues';
import { gridFor, scanLayers, scanStack, sliceOne, zRanges, type Grid, type Runs, type Tris } from '../../src/resin/layerscan';
import { decodeLayer, fileLayers, gooRuns, parseSliced, toGrid, unreadableReason, type SlicedFile } from '../../src/resin/formats/sliced';
import { downsample, surfaceNets } from '../../src/resin/formats/voxmesh';
import { layerExposure } from '../../src/resin/cure';
import { defaultResinSettings } from '../../src/resin/settings';
import { boxes } from './shapes';

// ------------------------------------------------------------------ writers, from the formats' descriptions

/** Bytes, big-endian, as a .goo header writes them. */
class Out {
  b: number[] = [];
  str(s: string, n: number) { const u = new TextEncoder().encode(s); for (let i = 0; i < n; i++) this.b.push(i < u.length ? u[i] : 0); }
  u8(x: number) { this.b.push(x & 255); }
  i16(x: number) { this.b.push((x >> 8) & 255, x & 255); }
  i32(x: number) { this.b.push((x >>> 24) & 255, (x >> 16) & 255, (x >> 8) & 255, x & 255); }
  f32(x: number) { const d = new DataView(new ArrayBuffer(4)); d.setFloat32(0, x); for (let i = 0; i < 4; i++) this.b.push(d.getUint8(i)); }
  zeros(n: number) { for (let i = 0; i < n; i++) this.b.push(0); }
}

/** One .goo layer image: cured runs as 0xff runs or grey runs (with a step down and back up), empty as 0 runs. */
function gooImage(R: Runs, nx: number, ny: number, grey: boolean) {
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

interface GooSpec { nx: number; ny: number; W: number; H: number; h: number; layers: Runs[]; exposures?: number[]; advanced?: boolean; mirrorX?: boolean; mirrorY?: boolean; lift?: number; grey?: boolean }
function makeGoo(s: GooSpec): ArrayBuffer {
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
function png(R: Runs, w: number, h: number, value = 255) {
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

// ------------------------------------------------------------------ shapes as screens

/** A test print: a block on the plate, a pillar, and a ledge floating beside it from 1.5 mm. */
const PRINT = boxes([[2, 2, 0, 8, 8, 1], [3, 3, 0, 4, 4, 3], [5, 3, 1.5, 9, 6, 2.5], [12, 2, 1.5, 15, 5, 2]]);
const SCREEN = { nx: 200, ny: 100, px: 0.1, py: 0.1 };
const H = 0.05;
/** The print's layers on a screen whose pixel (i, j) covers plate [i, i+1) × [j, j+1) × 0.1 mm (row 0 at y = 0). */
function screenLayers(t: Tris, nLayers: number) {
  const g: Grid = { pitch: SCREEN.px, nx: SCREEN.nx, ny: SCREEN.ny, origin: [0, 0], z0: 0, layerHeight: H, nLayers };
  const zr = zRanges(t);
  return Array.from({ length: nLayers }, (_, k) => sliceOne(t, zr, g, k));
}
const mirrorRow = (R: Runs, nx: number): Runs => {
  const x0 = new Int32Array(R.x0.length), x1 = new Int32Array(R.x1.length);
  for (let j = 0; j + 1 < R.start.length; j++) {
    const a = R.start[j], b = R.start[j + 1];
    for (let q = a; q < b; q++) { x0[a + b - 1 - q] = nx - 1 - R.x1[q]; x1[a + b - 1 - q] = nx - 1 - R.x0[q]; }
  }
  return { start: R.start, x0, x1 };
};
const sameRuns = (a: Runs, b: Runs) => expect([...a.start, ...a.x0, ...a.x1]).toEqual([...b.start, ...b.x0, ...b.x1]);

describe('sliced files', () => {
  const t: Tris = { P: PRINT.positions, I: PRINT.indices };
  const g = gridFor(t, 0.1, H);
  const layers = screenLayers(t, g.nLayers);

  it('reads a .goo: header settings, per-layer exposures, and layer images that decode exactly (grey runs and steps too)', () => {
    const buf = makeGoo({ ...SCREEN, W: 20, H: 10, h: H, layers, mirrorY: true, grey: true, advanced: true, exposures: layers.map((_, k) => (k < 3 ? 30 : 2.5)) });
    const f = parseSliced(buf, 'print.goo');
    expect([f.nx, f.ny, f.nLayers, f.px, f.py]).toEqual([200, 100, layers.length, 0.1, 0.1]);
    expect(f.printer).toBe('Test Printer');
    expect(f.resinProfile).toBe('Résine');
    expect(f.settings).toMatchObject({ layerHeight: H, exposure: 2.5, bottomExposure: 30, bottomLayers: 3, transition: 0.1, liftDistance: 5, liftSpeed: 120, retractSpeed: 150, waitBefore: 1.5 });
    expect(f.settings.release).toBeUndefined();
    const s = { ...defaultResinSettings(), ...f.settings, layerExposures: f.exposures };
    expect([layerExposure(s, 0), layerExposure(s, 2), layerExposure(s, 3)]).toEqual([30, 30, 2.5]);
    const L = fileLayers(f, 0, f.nLayers);
    layers.forEach((R, k) => sameRuns(decodeLayer(L, k), R));
  });

  it('a .goo that does not lift on normal layers peels by tilting; a damaged image fails its checksum', () => {
    const f = parseSliced(makeGoo({ ...SCREEN, W: 20, H: 10, h: H, layers: layers.slice(0, 4), lift: 0 }), 'tilt.goo');
    expect(f.settings.release).toBe('tilt');
    expect(f.exposures).toBeNull();
    const img = Uint8Array.from(gooImage(layers[0], SCREEN.nx, SCREEN.ny, false));
    expect(() => gooRuns(img, SCREEN.nx, SCREEN.ny, 128)).not.toThrow();
    img[3] ^= 1;
    expect(() => gooRuns(img, SCREEN.nx, SCREEN.ny, 128)).toThrow();
  });

  it('checking the file\'s own layers finds what checking the model finds, mirrored or not', () => {
    const fromMesh = findIssues(scanStack(t, g, 7), g);
    for (const mirrorX of [false, true]) {
      const shown = mirrorX ? layers.map((R) => mirrorRow(R, SCREEN.nx)) : layers;
      const f = parseSliced(makeGoo({ ...SCREEN, W: 20, H: 10, h: H, layers: shown, mirrorX, mirrorY: true }), 'p.goo');
      const L = fileLayers(f, 0, f.nLayers);
      const facts = scanLayers((k) => toGrid(decodeLayer(L, k), f, g), g, 7);
      const fromFile = findIssues(facts, g);
      expect(Array.from(fromFile.perLayer.area)).toEqual(Array.from(fromMesh.perLayer.area));
      expect(fromFile.islands.length).toBe(fromMesh.islands.length);
      expect(fromMesh.islands.length).toBeGreaterThan(0);
    }
  });

  it('reads a Prusa .sl1: settings from its ini files, layers from PNGs (stored or deflated, every filter, upright or turned)', () => {
    const files: Record<string, Uint8Array | [Uint8Array, { level: 0 }]> = {
      'config.ini': strToU8('action = print\njobDir = part\nexpTime = 2.4\nexpTimeFirst = 25\nlayerHeight = 0.05\nnumFade = 4\nprinterModel = SL1S\nmaterialName = Test Tough\n'),
      'prusaslicer.ini': strToU8('display_width = 20\ndisplay_height = 10\ndisplay_pixels_x = 200\ndisplay_pixels_y = 100\ndisplay_mirror_x = 0\ndisplay_mirror_y = 1\n'),
      'thumbnail/thumbnail400x400.png': png(layers[0], SCREEN.nx, SCREEN.ny),
    };
    layers.forEach((R, k) => { const p = png(R, SCREEN.nx, SCREEN.ny, k % 2 ? 255 : 180); files[`part${String(k).padStart(5, '0')}.png`] = k % 3 ? p : [p, { level: 0 }]; });
    const f = parseSliced(zipSync(files).buffer as ArrayBuffer, 'part.sl1');
    expect(f.nLayers).toBe(layers.length);
    expect(f.printer).toBe('Prusa SL1S');
    expect(f.settings).toMatchObject({ layerHeight: 0.05, exposure: 2.4, bottomExposure: 25, bottomLayers: 1, transition: 0.2 });
    const L = fileLayers(f, 0, f.nLayers);
    layers.forEach((R, k) => sameRuns(decodeLayer(L, k), R));
    // a portrait screen stores its images turned a quarter: image column x is screen row x
    const k = 25, R = layers[k];
    const turned: Runs[] = [];
    const tr = { start: new Int32Array(SCREEN.nx + 1), x0: [] as number[], x1: [] as number[] };
    for (let y = 0; y < SCREEN.nx; y++) {
      tr.start[y] = tr.x0.length;
      let open = -1;
      for (let x = 0; x <= SCREEN.ny; x++) {
        let on = false;
        if (x < SCREEN.ny) for (let q = R.start[x]; q < R.start[x + 1]; q++) if (R.x0[q] <= y && y <= R.x1[q]) on = true;
        if (on && open < 0) open = x;
        if (!on && open >= 0) { tr.x0.push(open); tr.x1.push(x - 1); open = -1; }
      }
    }
    tr.start[SCREEN.nx] = tr.x0.length;
    turned.push({ start: tr.start, x0: Int32Array.from(tr.x0), x1: Int32Array.from(tr.x1) });
    const f2: SlicedFile = { ...f, blobs: [png(turned[0], SCREEN.ny, SCREEN.nx)], methods: Uint8Array.of(0), nLayers: 1 };
    sameRuns(decodeLayer(fileLayers(f2, 0, 1), 0), R);
  });

  it('names the slice formats it cannot read', () => {
    expect(unreadableReason('x.ctb')).toMatch(/encrypted/);
    expect(unreadableReason('x.stl')).toBe('');
    expect(() => parseSliced(new ArrayBuffer(10), 'x.ctb')).toThrow(/encrypted/);
  });
});

describe('preview mesh', () => {
  /** Signed volume and whether every edge is shared by exactly two triangles, running opposite ways. */
  function check(m: { positions: Float32Array; indices: Uint32Array }) {
    const P = m.positions, I = m.indices, edges = new Map<string, number>();
    let vol = 0;
    for (let t = 0; t < I.length; t += 3) {
      const [a, b, c] = [I[t], I[t + 1], I[t + 2]];
      const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2], bx = P[3 * b], by = P[3 * b + 1], bz = P[3 * b + 2], cx = P[3 * c], cy = P[3 * c + 1], cz = P[3 * c + 2];
      vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
      for (const [u, v] of [[a, b], [b, c], [c, a]]) { const k = `${u},${v}`; edges.set(k, (edges.get(k) ?? 0) + 1); }
    }
    let closed = true;
    for (const [k, n] of edges) { const [u, v] = k.split(','); if (n !== 1 || edges.get(`${v},${u}`) !== 1) closed = false; }
    return { vol, closed };
  }

  it('is closed, faces out, and holds about the volume of the cells, also when an axis is mirrored', () => {
    const X = 12, Y = 10, Z = 8, vol = new Uint8Array(X * Y * Z);
    for (let z = 1; z < 7; z++) for (let y = 2; y < 8; y++) for (let x = 2; x < 10; x++) if (!(x > 4 && x < 7 && y > 3 && y < 6)) vol[(z * Y + y) * X + x] = 1; // a block with a hole through
    const cells = vol.reduce((a, v) => a + v, 0);
    for (const sx of [1, -1]) {
      const m = surfaceNets(vol, X, Y, Z, { o: [0, 0, 0], s: [sx, 1, 1] });
      const r = check(m);
      expect(r.closed).toBe(true);
      expect(r.vol).toBeGreaterThan(0.8 * cells);
      expect(r.vol).toBeLessThan(1.05 * cells);
    }
    const d = downsample(vol, X, Y, Z, 2);
    expect([d.X, d.Y, d.Z]).toEqual([6, 5, 4]);
  });
});
