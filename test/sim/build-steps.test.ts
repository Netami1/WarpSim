import { describe, expect, it } from 'vitest';
import { block } from '../../src/io/samples';
import { fmt, petg, run } from './helpers';

describe('warp trends', () => {
  it('a tall part laid down in build steps comes off less flat than one treated as printed at once', () => {
    // creep off: with it on, how the warm part relaxes through the print outweighs the build steps
    const steps = petg(), once = petg();
    steps.calib.creepScale = 0; once.calib.creepScale = 0;
    once.calib.buildStep = 1000;
    const rs = run(steps, block()), ro = run(once, block());
    console.log('steps', fmt(rs)); console.log('once ', fmt(ro));
    expect(rs.metrics.flatnessAfter).toBeGreaterThan(1.5 * ro.metrics.flatnessAfter);
    expect(rs.metrics.peelRisk).toBeGreaterThan(ro.metrics.peelRisk);
  });
});
