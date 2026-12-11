import { describe, expect, it } from 'vitest';
import { issueRows, rowTitle, type Issue } from '../../src/resin/panel';
import type { WeakSpot } from '../../src/resin/peel';

const weak = (peak: number, x: number, ratio: number, count = 1): WeakSpot => ({
  kind: 'weak', start: peak, end: peak, peak, ratio, force: 1, capacity: 1 / ratio, at: [x, 0, 1], count, neckLayer: 10, neckArea: 0.06, neckAt: [x, 0, 0.5],
});

describe('Issues tab rows', () => {
  it('puts the weak spots under one piece in one row, worst first, and keeps the others apart', () => {
    // a row of tips 4.5 mm apart under the piece pulled hardest at layer 80, a lone one under another piece
    const list: Issue[] = [weak(80, 0, 1.1, 2), weak(80, 4.5, 0.85), weak(120, 0, 0.8), weak(80, 9, 0.85), weak(80, 60, 0.75)];
    const rows = issueRows(list);
    expect(rows.length).toBe(3);
    expect(rows[0].group.map((w) => w.ratio)).toEqual([1.1, 0.85, 0.85]);
    expect(rowTitle(rows[0])).toContain('4 sections');
    expect(rows[1].group.length).toBe(1);
    expect(rows[2].group.length).toBe(1);
  });
});
