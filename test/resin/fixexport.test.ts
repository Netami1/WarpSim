import { describe, expect, it } from 'vitest';
import { strToU8, zipSync } from 'fflate';
import { runsOp, sliceOne, zRanges, type Grid, type Runs, type Tris } from '../../src/resin/layerscan';
import { decodeLayer, fileLayers, parseSliced, toGrid } from '../../src/resin/formats/sliced';
import { fixedGoo, fixedStl, saveFixed } from '../../src/resin/fix/export';
import { fixLayer, type FixGeom } from '../../src/resin/fix/shapes';
import type { MeshData } from '../../src/sim/types';
import { parseSTL } from '../../src/io/loadMesh';
import { boxes } from './shapes';
import { makeGoo, png } from './writers';

const SCREEN = { nx: 200, ny: 100, px: 0.1, py: 0.1 }, H = 0.05, N = 50;
// a hollow-ish block: a 6×6 mm box 2 mm tall and a ledge floating beside it
const PRINT = boxes([[2, 2, 0, 8, 8, 2], [11, 2, 1, 15, 6, 1.6]]);
/** The print's layers on the screen (row 0 at the back, as the files store them). */
function screen(m: MeshData) {
  const t: Tris = { P: m.positions, I: m.indices };
  const g: Grid = { pitch: 0.1, nx: SCREEN.nx, ny: SCREEN.ny, origin: [0, 0], z0: 0, layerHeight: H, nLayers: N };
  const zr = zRanges(t);
  return { g, layers: Array.from({ length: N }, (_, k) => flipRows(sliceOne(t, zr, g, k))) };
}
const flipRows = (R: Runs): Runs => {
  const ny = R.start.length - 1, start = new Int32Array(ny + 1), x0: number[] = [], x1: number[] = [];
  for (let j = 0; j < ny; j++) { start[j] = x0.length; const J = ny - 1 - j; for (let q = R.start[J]; q < R.start[J + 1]; q++) { x0.push(R.x0[q]); x1.push(R.x1[q]); } }
  start[ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
};
const key = (R: Runs) => [...R.start, -1, ...R.x0, -1, ...R.x1].join(',');
// a support under the ledge to the plate, and a hole drilled down through the box
const GEOM: FixGeom = {
  add: [{ t: 'cone', x: 13.03, y: 4.02, z0: 0, z1: 1.05, r0: 0.6, r1: 0.45 }],
  cut: [{ t: 'rod', a: [5.01, 5.02, -0.5], b: [5.01, 5.02, 2.5], r: 0.8 }],
};
/** What each fixed layer should be: the file's own on plate grid g, the fix pixels drawn in. */
function expected(f: ReturnType<typeof parseSliced>, g: Grid, k: number) {
  const L = fileLayers(f, 0, f.nLayers);
  let R = toGrid(decodeLayer(L, k), f, g);
  const px = fixLayer(GEOM, g, k);
  if (px.add) R = runsOp(R, px.add, 'or');
  if (px.cut) R = runsOp(R, px.cut, 'sub');
  return R;
}
function sameAsFixed(f0: ReturnType<typeof parseSliced>, f1: ReturnType<typeof parseSliced>, g: Grid) {
  expect(f1.nLayers).toBe(f0.nLayers);
  expect(f1.settings).toEqual(f0.settings);
  const L1 = fileLayers(f1, 0, f1.nLayers);
  let changed = 0;
  for (let k = 0; k < N; k++) {
    const want = expected(f0, g, k), got = toGrid(decodeLayer(L1, k), f1, g);
    expect(key(got), `layer ${k}`).toBe(key(want));
    if (key(want) !== key(toGrid(decodeLayer(fileLayers(f0, 0, N), k), f0, g))) changed++;
  }
  expect(changed).toBeGreaterThan(30);
}

describe('saving the fixed part', () => {
  const { g, layers } = screen(PRINT);

  it('a .goo keeps its header and untouched layers, and its fixed layers read back as the fixed print (grey edges too)', () => {
    for (const grey of [false, true]) {
      const buf = makeGoo({ nx: SCREEN.nx, ny: SCREEN.ny, W: 20, H: 10, h: H, layers, grey, advanced: true, exposures: layers.map((_, k) => (k < 3 ? 30 : 2.5)) });
      const f0 = parseSliced(buf, 'part.goo');
      const out = fixedGoo(f0, GEOM);
      const f1 = parseSliced(out.slice().buffer as ArrayBuffer, 'part.goo');
      sameAsFixed(f0, f1, g);
      expect(Array.from(f1.exposures!)).toEqual(Array.from(f0.exposures!));
      // a layer the fixes miss is byte for byte the same
      const top = N - 1;
      expect(Array.from(f1.blobs[top])).toEqual(Array.from(f0.blobs[top]));
    }
  });

  it.each(['sl1', 'sl1s'])('a .%s retains its extension and settings and reads back as the fixed print, upright or mirrored', async (ext) => {
    for (const mirrorY of [false, true]) {
      const files: Record<string, Uint8Array> = {
        'config.ini': strToU8(`expTime = 2.4\nexpTimeFirst = 25\nlayerHeight = 0.05\nnumFade = 4\nprinterModel = ${ext.toUpperCase()}\n`),
        'prusaslicer.ini': strToU8(`display_width = 20\ndisplay_height = 10\ndisplay_pixels_x = 200\ndisplay_pixels_y = 100\ndisplay_mirror_x = 0\ndisplay_mirror_y = ${mirrorY ? 1 : 0}\n`),
      };
      layers.forEach((R, k) => { files[`part${String(k).padStart(5, '0')}.png`] = png(mirrorY ? flipRows(R) : R, SCREEN.nx, SCREEN.ny); });
      const name = `part.${ext}`;
      const f0 = parseSliced(zipSync(files).buffer as ArrayBuffer, name);
      const out = await saveFixed({ file: f0 }, GEOM, name);
      expect(out.name).toBe(`part-fixed.${ext}`);
      const f1 = parseSliced(await out.blob.arrayBuffer(), out.name);
      sameAsFixed(f0, f1, g);
    }
  });

  it('an STL gets the supports as shells and the holes cut through the mesh', async () => {
    const box = boxes([[0, 0, 0, 10, 10, 4]]);
    const stl = (m: MeshData) => {
      const P = new Float32Array(m.indices.length * 3);
      m.indices.forEach((v, i) => { P[3 * i] = m.positions[3 * v]; P[3 * i + 1] = m.positions[3 * v + 1]; P[3 * i + 2] = m.positions[3 * v + 2]; });
      const out = new Uint8Array(84 + 50 * (P.length / 9)), v = new DataView(out.buffer);
      v.setUint32(80, P.length / 9, true);
      for (let t = 0; t < P.length / 9; t++) for (let i = 0; i < 9; i++) v.setFloat32(84 + 50 * t + 12 + 4 * i, P[9 * t + i], true);
      return out;
    };
    const mesh = parseSTL(stl(box));
    const geom: FixGeom = {
      add: [{ t: 'cone', x: 5, y: 5, z0: 4, z1: 6, r0: 1, r1: 1 }],
      cut: [{ t: 'rod', a: [2.5, 2.5, -1], b: [2.5, 2.5, 5], r: 1 }],
    };
    const r = await fixedStl(mesh, geom);
    expect(r.note).toBeUndefined();
    const back = parseSTL(r.stl);
    // sliced: the hole goes through, the post stands on top
    const P: Tris = { P: back.positions, I: back.indices };
    const g2: Grid = { pitch: 0.1, nx: 120, ny: 120, origin: [-1, -1], z0: 0, layerHeight: 0.1, nLayers: 60 };
    const zr = zRanges(P);
    const area = (k: number) => { const R = sliceOne(P, zr, g2, k); let n = 0; for (let q = 0; q < R.x0.length; q++) n += R.x1[q] - R.x0[q] + 1; return n * 0.01; };
    expect(area(20)).toBeCloseTo(100 - Math.PI, 0);
    expect(area(50)).toBeCloseTo(Math.PI, 0);
    // a mesh that is not closed: the supports only, and a note listing the holes
    const open = parseSTL(stl({ positions: box.positions, indices: box.indices.slice(0, box.indices.length - 3) }));
    const r2 = await fixedStl(open, geom);
    expect(r2.note).toMatch(/not a closed solid/);
    // a raft slab joined under the part, with a hole cut so the boolean path runs
    const r3 = await fixedStl(mesh, { add: [{ t: 'slab', pts: [-3, -3, 13, -3, 13, 13, -3, 13], z0: -0.5, z1: 0.2 }], cut: geom.cut });
    const b3 = parseSTL(r3.stl), P3: Tris = { P: b3.positions, I: b3.indices }, zr3 = zRanges(P3);
    const g3: Grid = { pitch: 0.1, nx: 200, ny: 200, origin: [-5, -5], z0: -0.5, layerHeight: 0.1, nLayers: 8 };
    let a3 = 0; const R3 = sliceOne(P3, zr3, g3, 2); for (let q = 0; q < R3.x0.length; q++) a3 += R3.x1[q] - R3.x0[q] + 1;
    expect(a3 * 0.01).toBeCloseTo(256 - Math.PI, 0);
  });
});
