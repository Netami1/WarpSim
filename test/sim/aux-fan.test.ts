import { describe, expect, it } from 'vitest';
import { abs, fmt, run } from './helpers';

describe('warp trends', () => {
  it('the aux fan does not reduce ABS warp', () => {
    const aux = abs(); aux.cooling.auxFan = 100;
    const rb = run(abs()), ra = run(aux);
    console.log('base', fmt(rb)); console.log('aux ', fmt(ra));
    expect(ra.metrics.score).toBeGreaterThanOrEqual(rb.metrics.score);
  });
});
