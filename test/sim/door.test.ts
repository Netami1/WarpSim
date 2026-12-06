import { describe, expect, it } from 'vitest';
import { abs, fmt, run } from './helpers';

describe('warp trends', () => {
  it('an open door increases ABS warp', () => {
    const open = abs(); open.cooling.doorOpen = true;
    const rb = run(abs()), ro = run(open);
    console.log('base', fmt(rb)); console.log('open', fmt(ro));
    expect(ro.metrics.score).toBeGreaterThan(rb.metrics.score);
  });
});
