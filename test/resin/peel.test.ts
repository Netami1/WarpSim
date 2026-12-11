import { describe, expect, it } from 'vitest';
import { findIssues } from '../../src/resin/issues';
import { gridFor, scanStack, type Tris } from '../../src/resin/layerscan';
import { CUP_PRESSURE, HELD_PEEL, findLoads, greenHolds, peelStress } from '../../src/resin/peel';
import { defaultResinSettings } from '../../src/resin/settings';
import type { MeshData } from '../../src/sim/types';
import { boxes } from './shapes';

type Box = [number, number, number, number, number, number];
const s = defaultResinSettings();
const P = 0.1, H = 0.1;
function loads(m: MeshData, st = s) {
  const t: Tris = { P: m.positions, I: m.indices }, g = gridFor(t, P, H);
  const facts = scanStack(t, g, 0.74 / P);
  return findLoads(facts, findIssues(facts, g), g, st);
}
/** A w × w × 2 plate at z 5–7, held on `n` square pillars of side `t` along its edges. */
function onPillars(w: number, t: number, n = 4): MeshData {
  const b: Box[] = [[0, 0, 5, w, w, 7]];
  for (let i = 0; i < n; i++) {
    const inset = 1 + Math.floor(i / 4) * 4; // the second four sit 4 mm farther in
    const x = i % 2 ? w - t - inset : inset, y = Math.floor(i / 2) % 2 ? w - t - 1 : 1;
    b.push([x, y, 0, x + t, y + t, 5]);
  }
  return boxes(b);
}
const worst = (m: MeshData) => loads(m).worst!.ratio;

describe('peel force and load path', () => {
  it('a plate on four pillars: ratio = peel stress × plate area / what the pillars hold', () => {
    const r = worst(onPillars(20, 1));
    expect(r / ((peelStress(s) * 400) / (4 * greenHolds(1, s.material.strengthGreen)))).toBeCloseTo(1, 1);
  });

  it('a section holds more per mm² the thinner it is, within the tip sizes measured', () => {
    const S = s.material.strengthGreen, perMm2 = (d: number) => greenHolds((Math.PI * d * d) / 4, S) / ((Math.PI * d * d) / 4);
    expect(perMm2(0.5)).toBeCloseTo(S, 6);
    expect(perMm2(0.3)).toBeGreaterThan(perMm2(0.8));
    expect(perMm2(0.1)).toBeCloseTo(perMm2(0.3), 6);
    expect(perMm2(3)).toBeCloseTo(perMm2(0.8), 6);
  });

  it("a piece pulls hardest on the layer it first appears", () => {
    const L = loads(boxes([[4, 4, 0, 6, 6, 3], [0, 0, 3, 10, 10, 6]]));
    const sig = peelStress(s);
    expect(L.force[30] / (sig * 100)).toBeCloseTo(1 - 0.04 * (1 - HELD_PEEL), 1); // first layer of the 10 × 10 block, on a 2 × 2 column
    expect(L.force[45] / (sig * 100)).toBeCloseTo(HELD_PEEL, 2); // its later layers
  });

  it('thinner pillars and a larger plate raise the ratio; more pillars share the load', () => {
    const base = worst(onPillars(20, 1)), S = s.material.strengthGreen;
    expect(worst(onPillars(20, 0.5)) / base).toBeCloseTo(greenHolds(1, S) / greenHolds(0.25, S), 0);
    expect(worst(onPillars(30, 1)) / base).toBeCloseTo(2.25, 0);
    expect(worst(onPillars(20, 1, 8)) / base).toBeCloseTo(0.5, 1);
  });

  it('names the pillars as the narrowest section', () => {
    const L = loads(onPillars(20, 0.5));
    const w = L.weak.length ? L.weak[0] : null;
    // the four 0.5 mm pillars, 1 mm² between them
    if (w) { expect(w.neckLayer).toBeLessThan(50); expect(w.neckArea * Math.max(1, w.count)).toBeCloseTo(1, 0); }
    expect(L.worst!.layer).toBeGreaterThanOrEqual(50);
  });

  it('a ledge on a thin column standing on the part shares the whole part\'s supports', () => {
    // a plate on four pillars; on its top a taller block over half of it, and beside that a 0.5 mm column
    // carrying a small ledge. The column joins the part where the block also stands, but the part is rigid:
    // the ledge's pull goes into the plate and spreads over all four pillars
    const m = boxes([
      [0, 0, 5, 20, 20, 7], [0, 0, 7, 10, 20, 15], [15, 10, 7, 15.5, 10.5, 12], [13, 8, 12, 17, 12, 13],
      [1, 1, 0, 2, 2, 5], [18, 1, 0, 19, 2, 5], [1, 18, 0, 2, 19, 5], [18, 18, 0, 19, 19, 5],
    ]);
    // a strong resin, so that only how the pull is shared decides it (its column alone would fail)
    const L = loads(m, { ...s, material: { ...s.material, strengthGreen: 25 } });
    expect(L.worst!.ratio).toBeLessThan(0.2);
    expect(L.weak.length).toBe(0);
  });

  it("an open cup's suction adds to the pull, and a vent takes it away", () => {
    const tray = (vent: boolean): MeshData => {
      const b: Box[] = [
        [0, 0, 5, 20, 20, 6], [0, 19, 6, 20, 20, 12], [0, 1, 6, 1, 19, 12], [19, 1, 6, 20, 19, 12],
        [1, 1, 0, 2, 2, 5], [18, 1, 0, 19, 2, 5], [1, 18, 0, 2, 19, 5], [18, 18, 0, 19, 19, 5],
      ];
      if (vent) b.push([0, 0, 6, 8, 1, 12], [12, 0, 6, 20, 1, 12], [8, 0, 8, 12, 1, 12]); // slot at the bottom of the front wall
      else b.push([0, 0, 6, 20, 1, 12]);
      return boxes(b);
    };
    const sealed = loads(tray(false)), vented = loads(tray(true));
    // the walls alone pull little; the sealed cup's 18 × 18 mm opening pulls hard
    const top = (L: ReturnType<typeof loads>) => L.force[L.force.length - 1];
    expect(top(sealed) - top(vented)).toBeGreaterThan(0.9 * CUP_PRESSURE * 18 * 18);
    expect(sealed.worst!.ratio).toBeGreaterThanOrEqual(vented.worst!.ratio);
  });

  it('a small base cannot grip the plate under a wide layer; a block can', () => {
    const mushroom = loads(boxes([[0, 0, 0, 1, 1, 1], [-15, -15, 1, 15, 15, 2]]));
    expect(mushroom.grip[0].ratio).toBeGreaterThan(1);
    expect(loads(boxes([[0, 0, 0, 20, 20, 10]])).grip[0].ratio).toBeLessThan(0.2);
  });

  it('peels harder with faster lifts and colder resin', () => {
    expect(peelStress({ ...s, liftSpeed: 240 })).toBeGreaterThan(peelStress(s));
    expect(peelStress({ ...s, resinTemp: 15 })).toBeGreaterThan(peelStress(s));
    expect(peelStress({ ...s, release: 'tilt' })).toBeLessThan(peelStress(s));
  });
});
