import { expect, it } from 'vitest';
import { DOMParser } from '@xmldom/xmldom';
import { formatMetric, partMetricsHtml } from '../src/ui/metrics';

it('shows two decimal places and preserves peel loads above bond strength', () => {
  expect(formatMetric(8)).toBe('8.00');
  expect(formatMetric(0.12346, true)).toBe('12.35%');
  expect(formatMetric(1.25, true)).toBe('125.00%');
  expect(formatMetric(999.99)).toBe('999.99');
});

const parts = [
  { name: 'Base & <clip>', kind: 'slight' as const, peelRisk: 2.54, toppleRisk: 0.09 },
  { name: 'Cover', kind: 'marginal' as const, peelRisk: 0.84, toppleRisk: 0.02 },
];

it('groups each marker, name and load with its own peel verdict in supplied order', () => {
  const tile = new DOMParser().parseFromString(partMetricsHtml(parts, true), 'text/html');
  const rows = Array.from(tile.getElementsByClassName('part-row'));
  expect(rows).toHaveLength(2);
  for (const [i, row] of rows.entries()) {
    expect(row.getElementsByClassName('status-dot')[0].getAttribute('style')).toContain('--warning');
    expect(row.getElementsByTagName('strong')[0].textContent).toBe(parts[i].name);
  }
  expect(rows[0].textContent).toMatch(/Knock-over 9.00%\s+Peel 254.00% · Corners lift slightly/);
  expect(rows[1].textContent).toMatch(/Knock-over 2.00%\s+Peel 84.00% · Close to lifting/);
});

it('keeps every long name without nozzle loads and omits the tile for one part', () => {
  expect(partMetricsHtml(parts.slice(0, 1), true)).toBe('');
  const many = Array.from({ length: 25 }, (_, i) => ({ ...parts[0], name: 'x'.repeat(200) + i }));
  const html = partMetricsHtml(many, false);
  expect(html).not.toContain('Knock-over');
  const tile = new DOMParser().parseFromString(html, 'text/html');
  expect(Array.from(tile.getElementsByTagName('strong'), e => e.textContent)).toEqual(many.map(p => p.name));
});

it('keeps extreme results readable and marks unavailable values', () => {
  expect(formatMetric(1.3106355572070054e26, true)).toBe('>999.99%');
  expect(formatMetric(8.726119260936162e26)).toBe('>999.99');
  expect(formatMetric(-1e26, false, true)).toBe('<−999.99');
  expect(formatMetric(NaN, true)).toBe('–');
  expect(formatMetric(Infinity)).toBe('–');
});
