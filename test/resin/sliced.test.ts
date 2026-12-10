import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { findIssues } from '../../src/resin/issues';
import { gridFor, scanLayers, scanStack, sliceOne, zRanges, type Grid, type Runs, type Tris } from '../../src/resin/layerscan';
import { decodeLayer, fileLayers, gooRuns, parseSliced, toGrid, unreadableReason, type SlicedFile } from '../../src/resin/formats/sliced';
import { downsample, surfaceNets } from '../../src/resin/formats/voxmesh';
import { layerExposure } from '../../src/resin/cure';
import { defaultResinSettings } from '../../src/resin/settings';
import { boxes } from './shapes';

import { gooImage, makeGoo, png } from './writers';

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
