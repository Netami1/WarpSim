import { describe, expect, it } from 'vitest';
import { abs, fmt, pla, run } from './helpers';

describe('warp trends', () => {
  it('ABS warps more than PLA on the same plate', () => {
    const a = run(abs()), p = run(pla());
    console.log('ABS ', fmt(a));
    console.log('PLA ', fmt(p));
    expect(a.metrics.score).toBeGreaterThan(p.metrics.score);
  });
});
