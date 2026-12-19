import { expect, it } from 'vitest';
import { formatMetric } from '../src/ui/metrics';

it('shows two decimal places and preserves peel loads above bond strength', () => {
  expect(formatMetric(8)).toBe('8.00');
  expect(formatMetric(0.12346, true)).toBe('12.35%');
  expect(formatMetric(1.25, true)).toBe('125.00%');
  expect(formatMetric(999.99)).toBe('999.99');
});

it('keeps extreme results readable and marks unavailable values', () => {
  expect(formatMetric(1.3106355572070054e26, true)).toBe('>999.99%');
  expect(formatMetric(8.726119260936162e26)).toBe('>999.99');
  expect(formatMetric(-1e26, false, true)).toBe('<−999.99');
  expect(formatMetric(NaN, true)).toBe('–');
  expect(formatMetric(Infinity)).toBe('–');
});
