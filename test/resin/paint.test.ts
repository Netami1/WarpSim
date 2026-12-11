import { describe, expect, it } from 'vitest';
import { gapLayers } from '../../src/resin/cure';
import { overhangReach } from '../../src/resin/issues';
import { gridFor, LayerSweep, scanLayers, sliceOne, zRanges } from '../../src/resin/layerscan';
import { PAINT, paintMesh } from '../../src/resin/paint';
import { findResinPrinter } from '../../src/resin/printers';
import { layerClassSpans, resinRun } from '../../src/resin/result';
import { defaultResinSettings } from '../../src/resin/settings';
import { boxes } from './shapes';

/** Checks mesh m at 0.1 mm pixels, then paints it. */
async function painted(list: Parameters<typeof boxes>[0]) { return (await paintedAll(list)).tri; }
async function paintedAll(list: Parameters<typeof boxes>[0]) {
  const m = boxes(list), s = { ...defaultResinSettings(findResinPrinter('heygears-reflex-rs')!), pitch: 0.1 }, reach = overhangReach(s);
  const t = { P: m.positions, I: m.indices }, g = gridFor(t, 0.1, s.layerHeight), gaps = gapLayers(s, g.nLayers), sw = new LayerSweep(t, g);
  const run = resinRun(scanLayers((k) => sw.at(k), g, reach / g.pitch, 0, g.nLayers, gaps), g, s, reach, gaps);
  const sw2 = new LayerSweep(t, g);
  return paintMesh(m, run, (k) => sw2.at(k), false);
}
// boxes() makes 12 triangles a box, in the order: bottom (2), top (2), then the four sides (8)
const box = (cls: Uint8Array, b: number) => Array.from(cls.subarray(12 * b, 12 * b + 12));

describe('issues painted on the part', () => {
  it('paints a T-shelf underside as overhang, a floating cube as island, and leaves the post plain', async () => {
    const cls = await painted([
      [9, 9, 0, 11, 11, 5], // post
      [4, 9, 5, 16, 11, 6], // shelf on it, 5 mm out each side
      [25, 9, 3, 27, 11, 5], // floating cube
    ]);
    expect(box(cls, 0).every((c) => c === PAINT.none)).toBe(true);
    expect(box(cls, 1).slice(0, 2)).toEqual([PAINT.overhang, PAINT.overhang]);
    expect(box(cls, 1).slice(2, 4)).toEqual([PAINT.none, PAINT.none]);
    expect(box(cls, 2).every((c) => c === PAINT.island)).toBe(true);
  });

  it('draws a suction cup as a solid filling its empty space', async () => {
    // a 10 mm tray on a 1 mm floor, walls 1 mm: an 8 × 8 mm cup open to the film
    const p = await paintedAll([[0, 0, 0, 10, 10, 1], [0, 0, 1, 1, 10, 5], [9, 0, 1, 10, 10, 5], [1, 0, 1, 9, 1, 5], [1, 9, 1, 9, 10, 5]]);
    const cups = p.voids.filter((v) => v.cls === PAINT.cup);
    expect(cups.length).toBe(1);
    const P = cups[0].mesh.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i++) { lo[i % 3] = Math.min(lo[i % 3], P[i]); hi[i % 3] = Math.max(hi[i % 3], P[i]); }
    for (const c of [0, 1]) { expect(lo[c]).toBeCloseTo(1, 0); expect(hi[c]).toBeCloseTo(9, 0); }
    expect(lo[2]).toBeCloseTo(1, 0);
    expect(hi[2]).toBeGreaterThan(4);
  });
});

describe('the overhang and gap pixels kept from the scan', () => {
  it('draws each layer as finding them again does', () => {
    // a shelf, a slab over a gap short enough to fill in, a stair that steps out a little each layer, a floating cube
    const m = boxes([[9, 9, 0, 11, 11, 5], [4, 9, 5, 16, 11, 6], [20, 0, 0, 30, 10, 1], [20, 0, 1.15, 30, 10, 2],
      ...Array.from({ length: 12 }, (_, i) => [34, 0, 0.2 * i, 36 + 0.15 * i, 4, 0.2 * i + 0.2] as [number, number, number, number, number, number]), [40, 9, 3, 42, 11, 5]]);
    const s = { ...defaultResinSettings(findResinPrinter('heygears-reflex-rs')!), pitch: 0.1 }, reach = overhangReach(s);
    const t = { P: m.positions, I: m.indices }, g = gridFor(t, 0.1, s.layerHeight), gaps = gapLayers(s, g.nLayers), sw = new LayerSweep(t, g);
    const run = resinRun(scanLayers((k) => sw.at(k), g, reach / g.pitch, 0, g.nLayers, gaps), g, s, reach, gaps);
    const zr = zRanges(t), at = (k: number) => sliceOne(t, zr, g, k), cls = new Set<number>();
    for (let k = 0; k < g.nLayers; k++) for (const all of [false, true]) {
      const kept: number[] = [], found: number[] = [];
      layerClassSpans(at, at(k), run, k, all, (c, j, x0, x1) => { kept.push(c, j, x0, x1); cls.add(c); });
      // a copy of the run has no facts kept with it: its spans are found again from the layers
      layerClassSpans(at, at(k), { ...run }, k, all, (c, j, x0, x1) => found.push(c, j, x0, x1));
      expect(kept, `layer ${k}`).toEqual(found);
    }
    expect(cls.has(5) && cls.has(6)).toBe(true); // overhangs and gaps were drawn
  }, 60_000);
});
