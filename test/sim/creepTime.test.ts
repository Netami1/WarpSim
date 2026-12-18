import { expect, it } from 'vitest';
import { printedSeconds } from '../../src/sim/warp';

it('counts only the printed portion of each creep interval', () => {
  const deposit = 691.5;
  expect(printedSeconds(0, 600, deposit)).toBe(0);
  expect(printedSeconds(600, 800, deposit)).toBe(108.5);
  expect(printedSeconds(800, 900, deposit)).toBe(100);
  expect(printedSeconds(0, 900, deposit)).toBe(208.5);
});
