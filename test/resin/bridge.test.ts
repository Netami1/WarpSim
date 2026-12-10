import { describe, expect, it } from 'vitest';
import { overhangSpans, type Runs } from '../../src/resin/layerscan';

// a 0.05 mm grid, 10 × 10 mm, pixel (i, j) centred at ((i + ½) P, (j + ½) P)
const P = 0.05, N = 200, REACH = 0.72 / P;
const shape = (inside: (x: number, y: number) => boolean): Runs => {
  const start = new Int32Array(N + 1), x0: number[] = [], x1: number[] = [];
  for (let j = 0; j < N; j++) {
    start[j] = x0.length;
    for (let i = 0; i < N; ) {
      if (!inside((i + 0.5) * P, (j + 0.5) * P)) { i++; continue; }
      const a = i;
      while (i < N && inside((i + 0.5) * P, (j + 0.5) * P)) i++;
      x0.push(a); x1.push(i - 1);
    }
  }
  start[N] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
};
const tips = (pts: number[][]) => shape((x, y) => pts.some(([a, b]) => Math.hypot(x - a, y - b) <= 0.2));
const grid = (xs: number[], ys: number[]) => ys.flatMap((y) => xs.map((x) => [x, y]));
const square = shape((x, y) => x > 2 && x < 8 && y > 2 && y < 8);
const hanging = (C: Runs, B: Runs, pitch = P) => {
  const u = overhangSpans(C, new Int32Array(C.x0.length), B, REACH, N, pitch);
  let n = 0;
  for (let s = 0; s < u.row.length; s++) n += u.x1[s] - u.x0[s] + 1;
  return n * P * P;
};

describe('overhangs bridge between supports', () => {
  it('a 6 mm square on a 3 × 3 grid of tips 2.75 mm apart is held', () => {
    expect(hanging(square, tips(grid([2.25, 5, 7.75], [2.25, 5, 7.75])))).toBe(0);
    // without bridging the same tips leave most of it hanging
    expect(hanging(square, tips(grid([2.25, 5, 7.75], [2.25, 5, 7.75])), 0)).toBeGreaterThan(10);
  });
  it('tips at its corners only, 5.5 mm apart, leave its middle hanging', () => {
    expect(hanging(square, tips(grid([2.25, 7.75], [2.25, 7.75])))).toBeGreaterThan(4);
  });
  it('a ledge out from a wall still hangs past the reach: bridging needs support on every side', () => {
    const wall = shape((x, y) => x > 2 && x < 4 && y > 2 && y < 8), ledge = shape((x, y) => x > 2 && x < 7 && y > 2 && y < 8);
    expect(hanging(ledge, wall)).toBeCloseTo((7 - 4 - 0.72) * 6, 0);
  });
  it('the rim past the outer tips hangs when they stand back more than the reach', () => {
    expect(hanging(square, tips(grid([3.5, 5, 6.5], [3.5, 5, 6.5])))).toBeGreaterThan(5);
  });
});
