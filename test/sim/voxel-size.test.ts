import { describe, expect, it } from 'vitest';
import { plate } from '../../src/io/samples';
import { WarpSession } from '../../src/sim/warp';
import { abs } from './helpers';

describe('warp trends', () => {
  it('peel risk does not depend much on voxel size', () => {
    const f = abs(); f.resolution = 'fast';
    const n = abs(); n.resolution = 'normal';
    f.calib.creepSubsteps = n.calib.creepSubsteps = 8; // same creep slicing on both: the voxel size is what is compared
    const sess = new WarpSession(plate());
    const rf = sess.run(f, undefined, false).metrics.peelRisk;
    const rn = sess.run(n, undefined, false).metrics.peelRisk;
    console.log('fast vs normal risk', rf.toFixed(2), rn.toFixed(2));
    expect(Math.abs(rf - rn) / rn).toBeLessThan(0.35);
  });
});
