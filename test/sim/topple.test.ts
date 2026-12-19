import { expect, it } from 'vitest';
import { block } from '../../src/io/samples';
import { defaultParams, optimize, reusingEvaluate } from '../../src/sim/optimize';
import { resistingMoment, TOPPLE_CAUTION, WarpSession } from '../../src/sim/warp';
import type { FEModel } from '../../src/sim/mechanics';
import { pla } from './helpers';

function settings() {
  const s = pla();
  s.resolution = 'fast';
  // Skip intermediate creep solves to keep these geometry checks fast.
  s.calib.buildStep = 200;
  s.calib.creepSubsteps = 1;
  s.process.brimType = 'none';
  s.bed.glue = false;
  return s;
}

it('uses the remaining peel margin where a sideways push loads the base', () => {
  // Four independent 1 N contacts at the corners of a 20 mm square.
  const nodes = [0, 1, 2, 3];
  const fe = { bottom: Int32Array.from(nodes), nodeComp: new Int32Array(4), spacing: [1, 1, 1],
    bottomXY: Float64Array.of(0, 0, 20, 0, 0, 20, 20, 20) } as FEModel;
  const capacity = new Float64Array(4).fill(1);
  const state = new Uint8Array(4).fill(1), use = new Float64Array(4);
  const free = resistingMoment(fe, capacity, nodes, { state, use });
  expect(free).toBeCloseTo(40 / Math.sqrt(3));
  // A diagonal push loads one corner by M * sqrt(2) / 40. Only 0.1 N remains.
  use[0] = 0.9;
  expect(resistingMoment(fe, capacity, nodes, { state, use })).toBeCloseTo(4 / Math.sqrt(2));
  expect(resistingMoment(fe, capacity, nodes)).toBe(free);
});

it('distinguishes a tall post from a short post and a broader base', () => {
  const s = settings();
  const risk = (w: number, h: number) => new WarpSession(block(w, w, h)).run(s, undefined, false).metrics.toppleRisk;
  expect(risk(8, 120)).toBeGreaterThan(1);
  expect(risk(8, 12)).toBeLessThan(TOPPLE_CAUTION);
  expect(risk(20, 120)).toBeLessThan(TOPPLE_CAUTION);
});

it('keeps a narrow post separate from a wider neighbour on the same plate', () => {
  const base = block(20, 20, 5), post = block(6, 6, 70);
  const mesh = {
    positions: Float32Array.from([...base.positions, ...post.positions.map((x, i) => i % 3 === 0 ? x + 25 : x)]),
    indices: Uint32Array.from([...base.indices, ...post.indices.map(i => i + base.positions.length / 3)]),
  };
  const m = new WarpSession(mesh).run(settings(), undefined, false).metrics;
  expect(m.pieces).toHaveLength(2);
  expect(m.pieces[0].toppleRisk).toBeLessThan(TOPPLE_CAUTION);
  expect(m.pieces[1].toppleRisk).toBeGreaterThan(1);
  expect(m.toppleRisk).toBe(m.pieces[1].toppleRisk);
});

it('responds to adhesion and the assumed contact force in a full run', () => {
  const s = settings(), session = new WarpSession(block(8, 8, 100));
  s.temps.bed = 35;
  const cold = session.run(s, undefined, false).metrics;
  s.temps.bed = 60;
  const warm = session.run(s).metrics;
  expect(warm.toppleRisk).toBeLessThan(cold.toppleRisk);
  s.calib.nozzleForce = 0;
  expect(session.run(s, undefined, false).metrics.toppleRisk).toBe(0);
});

it('excludes released bonds from the full simulation’s resistance to a push', () => {
  const s = settings(), session = new WarpSession(block(45, 45, 5));
  s.calib.adhesionScale = 0.1;
  s.temps.bed = 35;
  const intact = session.run(s, undefined, false).metrics;
  const peeled = session.run(s).metrics;
  expect(peeled.detachedFraction).toBeGreaterThan(0);
  expect(peeled.toppleRisk).toBeGreaterThan(intact.toppleRisk);
});

it('Optimize recommends a brim for an exposed post and rescoring matches simulation', async () => {
  const s = settings(), session = new WarpSession(block(8, 8, 120));
  const evaluate = reusingEvaluate(async v => session.run(v, undefined, false), async (v, bed) => session.rescore(v, bed));
  const result = await optimize({ evaluate, sweep: async () => undefined, autoBrimWidth: () => 0, parallel: 1 },
    s, defaultParams(s).filter(p => p.key === 'brimWidth'), 12);
  expect(result.values.brimWidth).toBeGreaterThan(0);
  expect(result.best.toppleRisk).toBeLessThan(result.baseline.toppleRisk);
  s.process.brimType = 'outer';
  s.process.brimWidth = result.values.brimWidth!;
  expect(session.run(s).metrics.toppleRisk).toEqual(result.best.toppleRisk);
});
