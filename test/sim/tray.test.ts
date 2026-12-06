import { describe, expect, it } from 'vitest';
import { tray } from '../../src/io/samples';
import { WarpSession } from '../../src/sim/warp';
import { abs, fmt } from './helpers';

describe('warp trends', () => {
  it('full run on a tray finishes with contact iterations', () => {
    const s = abs(); s.resolution = 'fast';
    s.calib.creepSubsteps = 4; // this checks the run completes, not creep accuracy
    const r = new WarpSession(tray()).run(s, undefined, true);
    console.log('tray', fmt(r), 'lift', r.metrics.maxLiftOnBed.toFixed(2), 'det', r.metrics.detachedFraction.toFixed(2));
    expect(r.dispOnBed.length).toBe(3 * r.nodes.length);
    expect(Number.isFinite(r.metrics.score)).toBe(true);
  });
});
