import { describe, expect, it } from 'vitest';
import { buildSettings } from '../../src/io/bambu';
import { abs, fmt, run } from './helpers';

describe('warp trends', () => {
  it('an open-frame P1P lifts ABS more than an enclosed X1C, despite its hotter bed', () => {
    const p1p = buildSettings('P1P', 'Bambu ABS @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
    p1p.temps.bed = abs().temps.bed + 10; // the P1P's own ABS preset runs a 10 °C hotter bed
    const ro = run(p1p), re = run(abs());
    console.log('P1P ', fmt(ro), 'bed', p1p.temps.bed);
    expect(ro.metrics.peelRisk).toBeGreaterThan(1.15 * re.metrics.peelRisk);
  });
});
