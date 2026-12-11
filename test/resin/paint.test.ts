import { describe, expect, it } from 'vitest';
import { gapLayers } from '../../src/resin/cure';
import { overhangReach } from '../../src/resin/issues';
import { gridFor, LayerSweep, scanLayers } from '../../src/resin/layerscan';
import { PAINT, paintMesh } from '../../src/resin/paint';
import { findResinPrinter } from '../../src/resin/printers';
import { resinRun } from '../../src/resin/result';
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
