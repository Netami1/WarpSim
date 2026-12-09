import { describe, expect, it } from 'vitest';
import { choosePitch, isCured, layerArea, sliceMesh } from '../../src/resin/slice';
import { boxes, join, sphere } from './shapes';

describe('resin slicer', () => {
  it('slices a box into equal full layers', () => {
    const s = sliceMesh(boxes([[0, 0, 0, 10, 8, 5]]), 0.05, 0.1);
    expect(s.layers.length).toBe(100);
    for (const k of [0, 50, 99]) expect(layerArea(s, k)).toBeCloseTo(80, 0);
  });

  it('keeps a hollow box hollow (nested shells)', () => {
    const s = sliceMesh(join(boxes([[0, 0, 0, 20, 20, 20]]), boxes([[5, 5, 5, 15, 15, 15]])), 0.1, 0.1);
    expect(layerArea(s, 20)).toBeCloseTo(400, 0); // below the hollow
    expect(layerArea(s, 100)).toBeCloseTo(300, 0); // through it
    // the centre pixel is empty in the hollow's layers, full below it
    const ic = Math.floor((10 - s.origin[0]) / s.pitch), jc = Math.floor((10 - s.origin[1]) / s.pitch);
    expect(isCured(s, 100, ic, jc)).toBe(false);
    expect(isCured(s, 20, ic, jc)).toBe(true);
  });

  it("matches a sphere's cross-sections and volume", () => {
    const r = 10, h = 0.1;
    const s = sliceMesh(sphere(r), h, 0.05);
    for (const k of [10, 50, 100, 150, 190]) {
      const z = (k + 0.5) * h;
      expect(layerArea(s, k) / (Math.PI * (r * r - (z - r) ** 2))).toBeCloseTo(1, 1);
    }
    const vol = s.layers.reduce((a, _, k) => a + layerArea(s, k) * h, 0);
    expect(vol / ((4 / 3) * Math.PI * r ** 3)).toBeCloseTo(1, 1);
  });

  it('coarsens the pixel only when a part would not fit the budget', () => {
    expect(choosePitch([20, 20, 30], 0.05, 0.03)).toBe(0.03);
    const big = choosePitch([200, 200, 116], 0.05, 0.03);
    expect(big).toBeGreaterThan(0.3);
    expect(((200 / big) * (200 / big) * 116) / 0.05).toBeLessThanOrEqual(4.01e8);
  });
});
