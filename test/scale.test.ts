import { describe, expect, it } from 'vitest';
import { buildFit, orientObject, plateMesh, scaledBase, scaleObject, toObject } from '../src/io/plates';
import { gridFor, LayerSweep, runPixels } from '../src/resin/layerscan';
import { cavityMesh, holeRods, placeHole, refitHoles, toBase, toMesh, type DrainHole } from '../src/resin/partcut';
import { meshBounds, meshVolume } from '../src/sim/voxelize';
import type { MeshData } from '../src/sim/types';
import { boxes, inward, join, sphere } from './resin/shapes';

const L = { n: 1, w: 256, d: 256 };
const bounds = meshBounds;
/** A 40 × 20 × 10 mm block standing on the plate's middle. */
const block = () => toObject(boxes([[108, 118, 0, 148, 138, 10]]), 1, 'block');

describe('part scale', () => {
  it('scales the mesh, footprint and height about the part centre, on the bed, on its plate', () => {
    const o = block();
    scaleObject(o, 1.5, L);
    expect(o.scale).toBe(1.5);
    expect(o.half[0]).toBeCloseTo(30, 4);
    expect(o.half[1]).toBeCloseTo(15, 4);
    expect(o.height).toBeCloseTo(15, 4);
    expect([o.x, o.y]).toEqual([128, 128]);
    const b = bounds(o.mesh);
    expect(b.min[2]).toBeCloseTo(0, 6);
    expect(b.max[0] - b.min[0]).toBeCloseTo(60, 4);
    // the part as simulated (the plate mesh) is the scaled part
    const p = bounds(plateMesh([o], 0, L)!);
    expect(p.min[0]).toBeCloseTo(98, 3);
    expect(p.max[0]).toBeCloseTo(158, 3);
    expect(p.max[2]).toBeCloseTo(15, 4);
    // and back to 100% is the file's part again
    scaleObject(o, 1, L);
    expect(o.scale).toBeUndefined();
    expect(o.half[0]).toBeCloseTo(20, 4);
  });

  it('keeps its scale when turned, and its turn when scaled', () => {
    const o = block();
    scaleObject(o, 2, L);
    // a quarter turn about x: the 20 mm depth stands up
    orientObject(o, [1, 0, 0, 0, 0, -1, 0, 1, 0], L);
    expect(o.height).toBeCloseTo(40, 4);
    expect(o.half[1]).toBeCloseTo(10, 4);
    scaleObject(o, 0.5, L);
    expect(o.height).toBeCloseTo(10, 4);
    expect(o.half[0]).toBeCloseTo(10, 4);
    // reset to the file's orientation keeps the scale
    orientObject(o, [1, 0, 0, 0, 1, 0, 0, 0, 1], L);
    expect(o.height).toBeCloseTo(5, 4);
    expect(o.half[0]).toBeCloseTo(10, 4);
    expect(bounds(scaledBase(o)).max[0] - bounds(scaledBase(o)).min[0]).toBeCloseTo(20, 4);
  });

  it("scales the volume by s³ and each slice's area by s²", () => {
    const s = 1.6;
    const o = toObject(sphere(8), 1, 'ball');
    o.x = o.y = 128;
    const a = plateMesh([o], 0, L)!;
    scaleObject(o, s, L);
    const b = plateMesh([o], 0, L)!;
    expect(meshVolume(b) / meshVolume(a)).toBeCloseTo(s ** 3, 3);
    // sliced at the same height relative to the part (a third of the way up), on the resin slicer's grid
    const area = (m: MeshData, frac: number) => {
      const t = { P: m.positions, I: m.indices }, g = gridFor(t, 0.05, 0.1), k = Math.floor(frac * g.nLayers);
      return runPixels(new LayerSweep(t, g).at(k)) * 0.05 * 0.05;
    };
    expect(area(b, 1 / 3) / area(a, 1 / 3)).toBeCloseTo(s * s, 1);
    // a 40 × 20 block: every layer 800 mm² at 100%, 800·s² scaled
    const blk = block();
    scaleObject(blk, s, L);
    expect(area(plateMesh([blk], 0, L)!, 0.5)).toBeCloseTo(800 * s * s, -1);
  });

  it('carries drain holes and the hollow, kept in the file frame, along with the scale', () => {
    // a 20 mm cube with a 16 mm cavity inside (2 mm walls)
    const o = toObject(join(boxes([[0, 0, 0, 20, 20, 20]]), inward(boxes([[2, 2, 2, 18, 18, 18]]))), 1, 'cube');
    o.x = o.y = 128;
    o.hollow = { wall: 2, inner: inward(boxes([[2, 2, 2, 18, 18, 18]])) };
    const h = placeHole(o, [5, 0, 20], [0, 0, 1], 2) as DrainHole;
    expect('why' in h).toBe(false);
    o.holes = [h];
    const len0 = h.len;
    scaleObject(o, 2, L);
    // the spot on the part scales with it: 5 mm right of centre on top is now 10 mm, 40 mm up
    const p = toMesh(o, h.p);
    expect(p[0]).toBeCloseTo(10, 4);
    expect(p[2]).toBeCloseTo(40, 4);
    const back = toBase(o, p);
    for (let c = 0; c < 3; c++) expect(back[c]).toBeCloseTo(h.p[c], 4);
    // the cavity scales with the part (until it is made again at the new size)
    const cb = bounds(cavityMesh(o)!);
    expect(cb.max[2] - cb.min[2]).toBeCloseTo(32, 3);
    // the hole is measured again through the now 4 mm wall
    refitHoles(o);
    expect(o.holes![0].len).toBeCloseTo(len0 + 2, 1);
    const r = holeRods(o)[0];
    expect(r.a[0]).toBeCloseTo(10, 3);
    expect(r.r).toBe(1); // the hole's size is the one picked, not scaled
  });

  it('tells when the scaled part no longer fits the build volume', () => {
    const o = block();
    expect(buildFit(o, 222, 122, 230).fits).toBe(true);
    scaleObject(o, 4, L); // 160 × 80 × 40
    expect(buildFit(o, 222, 122, 230)).toEqual({ size: [expect.closeTo(160, 3), expect.closeTo(80, 3), expect.closeTo(40, 3)], fits: true });
    scaleObject(o, 6.5, L); // 260 × 130 × 65
    expect(buildFit(o, 222, 122, 230).fits).toBe(false);
    scaleObject(o, 4, L);
    o.lift = 5;
    expect(buildFit(o, 222, 122, 42).fits).toBe(true);
    expect(buildFit(o, 222, 122, 42, true).fits).toBe(false);
  });
});
