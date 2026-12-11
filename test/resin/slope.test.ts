import { describe, expect, it } from 'vitest';
import { findIssues } from '../../src/resin/issues';
import { gridFor, scanStack, type Tris } from '../../src/resin/layerscan';
import { cone } from './shapes';

const overhangArea = (t: Tris, slope: boolean) => {
  const g = gridFor(t, 0.1, 0.05);
  return findIssues(scanStack(t, g, 7, 0, g.nLayers, undefined, slope), g).overhangs.reduce((a, o) => a + o.total, 0);
};

describe('downward faces flatter than 40°', () => {
  it('flags a 25° face that the per-layer reach lets through, and not a 55° one', () => {
    expect(overhangArea(cone(25), false)).toBe(0);
    // most of the cone's underside (π (6² − 1²) = 110 mm² in plan) less what lies within the slope window of the flat
    expect(overhangArea(cone(25), true)).toBeGreaterThan(60);
    expect(overhangArea(cone(55), true)).toBe(0);
  });
});
