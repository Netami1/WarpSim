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
