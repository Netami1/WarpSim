import { describe, expect, it } from 'vitest';
import type { AutoFix, Outcome } from '../../src/resin/fix/autofix';
import { fixShowOf, fixTabHtml, newFixView } from '../../src/resin/fixpanel';

const o = (kind: Outcome['kind'], state: Outcome['state'], size: number, z: number): Outcome => ({ kind, state, size, at: [0, 0, z], text: `${kind} ${size}` });
const fake = (outcomes: Outcome[]) => ({ fixes: [], skips: [], rounds: 1, outcomes } as unknown as AutoFix);
const rows = (html: string) => [...html.matchAll(/data-outcome="(\d+)"/g)].map((m) => +m[1]);

describe('Fixes tab filter and sort', () => {
  const r = fake([o('overhang', 'fixed', 2, 1), o('island', 'left', 0.5, 3), o('overhang', 'new', 1, 2), o('weak', 'improved', 0.9, 4), o('island', 'fixed', 9, 5)]);

  it('lists what is not fixed first by default, and all of it when everything is fixed', () => {
    expect(fixShowOf(r, newFixView())).toBe('open');
    // new, then left, then better
    expect(rows(fixTabHtml(r, false))).toEqual([2, 1, 3]);
    expect(fixShowOf(fake([o('island', 'fixed', 1, 1)]), newFixView())).toBe('all');
  });

  it('filters by state and kind', () => {
    expect(rows(fixTabHtml(r, false, { ...newFixView(), show: 'fixed' })).sort()).toEqual([0, 4]);
    expect(rows(fixTabHtml(r, false, { ...newFixView(), show: 'all', kind: 'island' })).sort()).toEqual([1, 4]);
    expect(fixTabHtml(r, false, { ...newFixView(), show: 'all', kind: 'island' })).toContain('Not fixed (1)');
  });

  it('sorts by size and by height, either way', () => {
    expect(rows(fixTabHtml(r, false, { ...newFixView(), show: 'all', sort: { col: 'size', dir: -1 } }))).toEqual([4, 0, 2, 3, 1]);
    expect(rows(fixTabHtml(r, false, { ...newFixView(), show: 'all', sort: { col: 'z', dir: 1 } }))).toEqual([0, 2, 1, 3, 4]);
    expect(rows(fixTabHtml(r, false, { ...newFixView(), show: 'all', sort: { col: 'z', dir: -1 } }))).toEqual([4, 3, 1, 2, 0]);
  });
});
