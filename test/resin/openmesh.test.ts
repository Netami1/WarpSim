import { describe, expect, it } from 'vitest';
import { gridFor, sliceOne, zRanges, type Tris } from '../../src/resin/layerscan';
import { boxes } from './shapes';

type V = [number, number, number];
/** Triangles as plain xyz, each turned to face away from `c` (outward for a convex piece). */
function faces(quads: V[][], c: V): number[] {
  const out: number[] = [];
  const tri = (a: V, b: V, d: V) => {
    const u = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], v = [d[0] - a[0], d[1] - a[1], d[2] - a[2]];
    const n = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const m = [(a[0] + b[0] + d[0]) / 3 - c[0], (a[1] + b[1] + d[1]) / 3 - c[1], (a[2] + b[2] + d[2]) / 3 - c[2]];
    out.push(...(n[0] * m[0] + n[1] * m[1] + n[2] * m[2] >= 0 ? [...a, ...b, ...d] : [...a, ...d, ...b]));
  };
  for (const q of quads) { tri(q[0], q[1], q[2]); tri(q[0], q[2], q[3]); }
  return out;
}
/**
 * A support column [x, x+1] × [0, 1] standing on the plate, open at the top (as some slicers export them, ending
 * inside the tip): its top edge slopes from z 9 on its −x side up to 10 on its +x side, so a cut at z 9.5 crosses
 * its +x wall only: one crossing leaving the solid with nothing to pair it.
 */
function openColumn(x: number): number[] {
  const lo = (X: number, Y: number): V => [X, Y, 0], hi = (X: number, Y: number): V => [X, Y, X > x ? 10 : 9];
  const X1 = x + 1;
  return faces([
    [lo(x, 0), lo(X1, 0), lo(X1, 1), lo(x, 1)],
    [lo(x, 0), lo(X1, 0), hi(X1, 0), hi(x, 0)],
    [lo(x, 1), lo(X1, 1), hi(X1, 1), hi(x, 1)],
    [lo(x, 0), lo(x, 1), hi(x, 1), hi(x, 0)],
    [lo(X1, 0), lo(X1, 1), hi(X1, 1), hi(X1, 0)],
  ], [x + 0.5, 0.5, 5]);
}

describe('slicing a mesh that is not closed', () => {
  it('does not fill the gap between two support towers whose columns end open inside their heads', () => {
    // two towers 10 mm apart: an open column and a closed head over its top
    const heads = boxes([[-0.5, -0.5, 9.2, 1.5, 1.5, 11], [9.5, -0.5, 9.2, 11.5, 1.5, 11]]);
    const hp = new Float32Array(heads.indices.length * 3);
    heads.indices.forEach((v, i) => { hp[3 * i] = heads.positions[3 * v]; hp[3 * i + 1] = heads.positions[3 * v + 1]; hp[3 * i + 2] = heads.positions[3 * v + 2]; });
    const P = Float32Array.from([...hp, ...openColumn(0), ...openColumn(10)]);
    const t: Tris = { P, I: null }, g = gridFor(t, 0.1, 0.1);
    const k = Math.floor((9.5 - g.z0) / g.layerHeight), R = sliceOne(t, zRanges(t), g, k);
    const solid = (x: number, y: number) => {
      const i = Math.floor((x - g.origin[0]) / g.pitch), j = Math.floor((y - g.origin[1]) / g.pitch);
      for (let q = R.start[j]; q < R.start[j + 1]; q++) if (R.x0[q] <= i && i <= R.x1[q]) return true;
      return false;
    };
    // both heads are there, and nothing between them
    expect(solid(0.5, 0.5)).toBe(true);
    expect(solid(10.5, 0.5)).toBe(true);
    for (let x = 2; x < 9.4; x += 0.25) expect(solid(x, 0.5)).toBe(false);
    // and a closed part on its own is still read as before, also saved inside out
    const box = boxes([[0, 0, 0, 4, 4, 4]]), inv = { P: box.positions, I: Uint32Array.from(box.indices, (_, i) => box.indices[i - (i % 3) + [0, 2, 1][i % 3]]) };
    for (const tt of [{ P: box.positions, I: box.indices }, inv] as Tris[]) {
      const g2 = gridFor(tt, 0.1, 0.1), R2 = sliceOne(tt, zRanges(tt), g2, 20);
      let n = 0;
      for (let q = 0; q < R2.x0.length; q++) n += R2.x1[q] - R2.x0[q] + 1;
      expect(n).toBe(1600);
    }
  });
});
