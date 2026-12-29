import { expect, it } from 'vitest';
import { applySuggestion, defaultOn, defaultParams, getParam, optimize, sensitivity, setParam, type OptContext } from '../src/sim/optimize';
import type { Metrics, ObjectProcess, SimSettings } from '../src/sim/types';
import { pla } from './sim/helpers';

const keys = ['wallLoops', 'bottomLayers', 'topLayers', 'infill'] as const;
const context = (score: (s: SimSettings) => number): OptContext => ({
  parallel: 8,
  autoBrimWidth: () => 0,
  evaluate: async (list, done) => list.map(s => {
    done?.();
    return { score: score(s), chamberTemp: 25 } as Metrics;
  }),
  sweep: async () => undefined,
});

it('leaves all four unticked and includes low and high object values in the range', () => {
  const s = pla();
  const ranges = () => keys.map(key => {
    const spec = defaultParams(s).find(p => p.key === key)!;
    expect(spec.offByDefault).toBe(true);
    expect(defaultOn(s).has(key)).toBe(false);
    return [spec.min, spec.max];
  });
  s.process.byPart = [{ wallLoops: 8, bottomLayers: 13, topLayers: 12, infill: 0.75 }];
  expect(ranges()).toEqual([[2, 8], [3, 13], [3, 12], [10, 75]]);
  s.process.byPart = [{ wallLoops: 1, bottomLayers: 0, topLayers: 2, infill: 0.08 }];
  expect(ranges().map(r => r[0])).toEqual([1, 0, 2, 8]);
});

it.each(keys)('rejects marginal %s gains but reports a clear win without its cost', async key => {
  const s = pla();
  Object.assign(s.process, { wallLoops: 4, bottomLayers: 10, topLayers: 6, infill: 0.3 });
  const params = defaultParams(s).filter(p => p.key === key);
  const current = getParam(s, key);
  const run = (gain: number) => optimize(context(t => getParam(t, key) < current ? 1 - gain : 1), s, params, 90);
  expect((await run(0.001)).values[key]).toBe(current);
  const win = await run(0.5);
  expect(win.values[key]).toBeLessThan(current);
  expect(win.best.score).toBe(0.5);
});

it('tests unticked reductions from the winner without changing the search or ranking', async () => {
  const s = pla();
  s.bed.glue = false;
  Object.assign(s.process, { wallLoops: 4, bottomLayers: 3, topLayers: 2, infill: 0.08 });
  const probes: number[] = [];
  const ctx = context(t => {
    if (t.process.wallLoops === 4) return t.bed.glue ? 1 : 2;
    expect(t.bed.glue).toBe(true);
    probes.push(t.process.wallLoops);
    return 0.94; // pays for one wall but not two
  });
  const result = await optimize(ctx, s, defaultParams(s).filter(p => p.key === 'glue'), 90);
  expect(probes).toEqual([3, 2]);
  expect(result).toMatchObject({
    baseline: { score: 2 }, best: { score: 1 }, suggestionRuns: 2,
    suggestions: [{ key: 'wallLoops', current: 4, tested: 3, gain: expect.closeTo(0.06) }],
  });
  expect(result.values).toEqual({ glue: 1 });
  expect(result.impact).toEqual({ glue: 1 });
  expect(result.evaluations).toBe(6); // baseline, glue, ranking, two checks and removal
});

it('skips ticked and low settings and rejects small gains when the search stays put', async () => {
  const s = pla();
  Object.assign(s.process, { wallLoops: 2, bottomLayers: 2, topLayers: 6, infill: 0.2 });
  const ctx = context(t => {
    expect(t.process.wallLoops).toBe(2);
    expect(t.process.bottomLayers).toBe(2);
    if (t.process.infill === 0.2) return 1;
    expect(t.process.topLayers).toBe(6);
    return t.process.infill === 0.15 ? 0.956 : 0.93; // within margin or below cost
  });
  const result = await optimize(ctx, s, defaultParams(s).filter(p => p.key === 'topLayers'), 90);
  expect(result.suggestionRuns).toBe(2);
  expect(result.suggestions).toEqual([]);
});

it('tests one common value and charges the largest change without flattening other settings', async () => {
  const s = pla();
  s.process.byPart = [
    { wallLoops: 4, bottomLayers: 4, topLayers: 3, infill: 0.1 },
    { wallLoops: 1, bottomLayers: 2, topLayers: 2, infill: 0.05 },
  ];
  const original = structuredClone(s);
  const ctx = context(t => {
    const parts = t.process.byPart!;
    expect(parts.map(p => p.topLayers)).toEqual([3, 2]);
    expect(parts.map(p => p.infill)).toEqual([0.1, 0.05]);
    if (parts[0].wallLoops !== 4) {
      expect(parts[1].wallLoops).toBe(parts[0].wallLoops);
      expect(parts.map(p => p.bottomLayers)).toEqual([4, 2]);
      return 0.94; // even 3 walls costs 0.08 for the second object
    }
    expect(parts[1].wallLoops).toBe(1);
    if (parts[0].bottomLayers === 4) return 1;
    expect(parts.map(p => p.bottomLayers)).toEqual([3, 3]);
    return 0.8;
  });
  const result = await optimize(ctx, s, [], 90);
  expect(result.suggestionRuns).toBe(3);
  expect(result.suggestions).toEqual([{ key: 'bottomLayers', current: 4, tested: 3, gain: expect.closeTo(0.2) }]);
  expect(s).toEqual(original);
});

it('keeps the best net gain per setting and reports the raw score drop', async () => {
  const s = pla();
  Object.assign(s.process, { wallLoops: 2, bottomLayers: 3, topLayers: 5, infill: 0.2 });
  const ctx = context(t => {
    if (t.process.topLayers === 4) return 0.95;
    if (t.process.topLayers === 3) return 0.945; // another layer buys just 0.005
    return t.process.infill === 0.1 ? 0.8 : 1;
  });
  const result = await optimize(ctx, s, [], 90);
  expect(result.suggestions).toEqual([
    { key: 'topLayers', current: 5, tested: 4, gain: expect.closeTo(0.05) },
    { key: 'infill', current: 20, tested: 10, gain: expect.closeTo(0.2) },
  ]);
});

it('propagates cancellation while checking unticked settings', async () => {
  const s = pla();
  s.process.wallLoops = 3;
  const ctx = context(t => {
    if (t.process.wallLoops === 2) throw new Error('Cancelled');
    return 1;
  });
  await expect(optimize(ctx, s, [], 90)).rejects.toThrow('Cancelled');
});

it('scores common values and applies them only to selected objects, preserving unchanged mixes', async () => {
  const s = pla();
  s.process.wallLoops = 9;
  const objects: { process?: ObjectProcess }[] = [
    { process: { wallLoops: 4, infill: 0.3, bottomLayers: 8, topLayers: 6 } },
    { process: { wallLoops: 2, infill: 0, bottomLayers: 4, topLayers: 3 } },
    {},
  ];
  const selected = objects.slice(0, 2);
  const plate = structuredClone(s);
  plate.process.byPart = selected.map(o => ({ ...o.process }));
  const params = defaultParams(plate).filter(p => p.key === 'wallLoops' || p.key === 'infill');
  const sweep = await sensitivity(context(t => getParam(t, 'wallLoops')), plate, params);
  expect(sweep.entries.find(e => e.key === 'wallLoops')).toMatchObject({ base: 4, low: { score: 2 } });
  const scored = structuredClone(plate);
  setParam(scored, 'wallLoops', 3);
  setParam(scored, 'infill', 20);
  setParam(scored, 'bottomLayers', 5);
  applySuggestion(s, selected, {
    baseValues: { wallLoops: 4, infill: 30, bottomLayers: 8, topLayers: 6 },
    values: { wallLoops: 3, infill: 20, bottomLayers: 5, topLayers: 6 },
  });
  expect(selected.map(o => o.process)).toEqual(scored.process.byPart);
  expect(selected.map(o => o.process?.topLayers)).toEqual([6, 3]);
  expect(getParam(scored, 'infill')).toBe(20);
  expect(objects[2].process).toBeUndefined();
  expect(s.process.wallLoops).toBe(9);
});

it('keeps the original default search and reaches every new setting with all ticks within 90 runs', async () => {
  const s = pla();
  s.printer.chamberHeaterMax = 60;
  s.process.brimType = 'none';
  const params = defaultParams(s);
  const original = params.filter(p => !['fanMin', 'fanMax', ...keys].includes(p.key));
  const ctx = context(t => 100 - t.temps.bed / 2);
  const legacy = await optimize(ctx, s, original, 90);
  expect(await optimize(ctx, s, params.filter(p => defaultOn(s).has(p.key)), 90)).toEqual(legacy);
  const batches: SimSettings[][] = [];
  const all = context(t => keys.reduce((sum, key) => sum + getParam(t, key), 0) + t.temps.bed);
  const evaluate = all.evaluate;
  all.evaluate = (list, done) => { batches.push(list); return evaluate(list, done); };
  const result = await optimize(all, s, params, 90);
  for (const key of keys) expect(batches[0].some(t => getParam(t, key) !== getParam(s, key))).toBe(true);
  expect(result.evaluations).toBeLessThanOrEqual(90);
});
