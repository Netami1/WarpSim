import { describe, expect, it } from 'vitest';
import { abs, fmt, run } from './helpers';

describe('warp trends', () => {
  it('chamber heat reduces ABS warp', () => {
    const hot = abs(); hot.printer.chamberHeaterMax = 65; hot.temps.chamberTarget = 60;
    const rb = run(abs()), rh = run(hot);
    console.log('base', fmt(rb)); console.log('hot ', fmt(rh));
    expect(rh.metrics.score).toBeLessThan(rb.metrics.score);
  });
});
