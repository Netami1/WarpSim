import { expect, it } from 'vitest';
import { buildSettings } from '../src/io/bambu';
import { defaultParams, optimize, type OptContext } from '../src/sim/optimize';
import type { Metrics, ParamKey } from '../src/sim/types';

type Pair = [number, number];
const lower = (a: number, b: number) => a + b;

async function search(score = lower, parallel = 3, budget = 90, partFan = false) {
  const base = buildSettings('X1 Carbon', 'Bambu PLA Basic @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
  Object.assign(base.cooling, { auxFan: partFan ? 40 : 70, exhaustFan: 70, chamberFan: 'fixed', fanMin: 0, fanMax: 70 });
  const keys: ParamKey[] = ['auxFan', partFan ? 'fanMax' : 'exhaustFan'];
  const params = defaultParams(base).filter(p => keys.includes(p.key));
  const batches: Pair[][] = [];
  const ctx: OptContext = {
    parallel, autoBrimWidth: () => 0,
    evaluate: async (list, done) => {
      const batch: Pair[] = list.map(({ cooling: c }) => [c.auxFan, partFan ? c.fanMax : c.exhaustFan]);
      batches.push(batch);
      return batch.map(([a, b]) => {
        const m = { score: score(a, b) } as Metrics;
        done?.();
        return m;
      });
    },
    sweep: async () => undefined,
  };
  let last = 0, count = 0;
  const result = await optimize(ctx, base, params, budget, (fraction, status) => {
    expect(fraction).toBeGreaterThanOrEqual(last);
    last = fraction;
    if (status.includes('search round')) {
      count = parseInt(status);
      expect(status).toContain(`/ up to ${budget} simulations done`);
      expect(count).toBeLessThanOrEqual(budget);
    }
  });
  return { result, batches, count };
}

it('scores both limits alongside the ordinary combination and wins in round one', async () => {
  const { batches, result, count } = await search();
  expect(batches[1]).toEqual([[50, 50], [0, 0]]);
  expect(result.history[1].values).toEqual({ auxFan: 0, exhaustFan: 0 });
  expect(count).toBe(result.evaluations - result.suggestionRuns - 2 - 1);
});

it('keeps the same moves when the limit combination loses', async () => {
  const score = (a: number, b: number) => (a - 50) ** 2 + (b - 50) ** 2;
  for (const parallel of [1, 3]) {
    const { batches, result, count } = await search(score, parallel);
    expect(batches[1]).toEqual([[50, 50], [0, 0]]);
    // The same two rounds after the ordinary combination as in 1.8.1.
    expect(batches.slice(2, 4)).toEqual([
      [[30, 50], [80, 50], [50, 30], [50, 80]],
      [[40, 50], [60, 50], [50, 40], [50, 60]],
    ]);
    expect(count).toBe(14 + 1);
    expect(result.history).toEqual([
      { score: 800, values: { auxFan: 70, exhaustFan: 70 } },
      { score: 0, values: { auxFan: 50, exhaustFan: 50 } },
    ]);
    expect(result.values).toEqual(result.history[1].values);
  }
});

it('requires more than a marginal gain over the best single move', async () => {
  const { result } = await search((a, b) => {
    if (!a && !b) return 0.99995;
    if (a === 50 && b === 70) return 1;
    if (a === 70 && b === 50) return 2;
    return 3;
  });
  expect(result.history[1].values).toEqual({ auxFan: 50, exhaustFan: 70 });
});

it('skips the jump without a combination and avoids duplicate limits', async () => {
  const single = await search(a => a);
  expect(single.batches[1]).toEqual([[30, 70], [80, 70]]);
  const up = await search((a, b) => 200 - a - b);
  expect(up.batches[1]).toEqual([[100, 100]]);
});

it('steps back and refines to an interior optimum after a jump', async () => {
  const { result } = await search((a, b) => (a - 10) ** 2 + b ** 2);
  expect(result.history[1].values.auxFan).toBe(0);
  expect(result.values.auxFan).toBe(10);
});

it('keeps the original delay when turning off the fans makes the final change redundant', async () => {
  const base = buildSettings('X1 Carbon', 'Bambu PLA Basic @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
  Object.assign(base.cooling, { auxFan: 70, exhaustFan: 70, chamberFan: 'fixed', closeFanFirstLayers: 1 });
  const params = defaultParams(base).filter(p => ['auxFan', 'exhaustFan', 'closeFanFirstLayers'].includes(p.key));
  const ctx: OptContext = {
    parallel: 4, autoBrimWidth: () => 0, sweep: async () => undefined,
    evaluate: async (list, done) => list.map(({ cooling: c }) => {
      done?.();
      const fans = c.auxFan + c.exhaustFan;
      return { score: fans + (fans > 100 ? c.closeFanFirstLayers : 0) } as Metrics;
    }),
  };
  const result = await optimize(ctx, base, params, 90);
  expect(result.history[1].values).toEqual({ auxFan: 0, exhaustFan: 0, closeFanFirstLayers: 1 });
  // With only one spare slot, the full combination takes priority.
  const limited = await optimize({ ...ctx, parallel: 3 }, base, params, 90);
  expect(limited.history[1].values.closeFanFirstLayers).toBe(0);
  const busy = await optimize({ ...ctx, parallel: 2 }, base, params, 90);
  expect(busy.history[1].values).toEqual(result.history[1].values);
});

it('can raise one fan while lowering the part fan only to its own minimum', async () => {
  const { batches, result } = await search((a, b) => 100 - a + b, 3, 90, true);
  expect(batches[1]).toEqual([[70, 50], [100, 30]]);
  expect(result.values).toEqual({ auxFan: 100, fanMax: 30 });
});

it('reserves the last evaluation for the ordinary combination but can queue behind one worker', async () => {
  const limited = await search(lower, 3, 6);
  expect(limited.count).toBe(6);
  expect(limited.batches[1]).toEqual([[50, 50]]);
  expect((await search(lower, 1, 6)).batches[1]).toEqual([[50, 50]]);
  const single = await search(lower, 1, 7);
  expect(single.batches[1]).toEqual([[50, 50], [0, 0]]);
  expect(single.result.history[1].values).toEqual({ auxFan: 0, exhaustFan: 0 });
});

async function manyChanges(parallel: number, fans: 'all' | 'none' | 'one step' = 'all') {
  const base = buildSettings('X1 Carbon', 'Bambu PLA Basic @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
  Object.assign(base.cooling, { auxFan: fans === 'one step' ? 10 : 70, exhaustFan: 70, chamberFan: 'fixed', fanMin: 40,
    fanMax: 90, closeFanFirstLayers: 4, doorOpen: false });
  base.bed.glue = false;
  const keys = ['auxFan', 'exhaustFan', 'fanMin', 'fanMax', 'closeFanFirstLayers', 'doorOpen', 'glue'];
  const params = defaultParams(base).filter(p => keys.includes(p.key));
  const sizes: number[] = [];
  const result = await optimize({
    parallel, autoBrimWidth: () => 0, sweep: async () => undefined,
    evaluate: async (list, done) => {
      sizes.push(list.length);
      return list.map(({ cooling: c, bed }) => {
        done?.();
        const cooling = fans === 'none' ? 0 : fans === 'one step' ? c.auxFan
          : c.auxFan + c.exhaustFan + c.fanMin + c.fanMax;
        return { score: cooling + 2 * c.closeFanFirstLayers + (c.doorOpen ? 0 : 2) + (bed.glue ? 0 : 1) } as Metrics;
      });
    },
  }, base, params, 90);
  return { size: sizes[1], winner: result.history[1].values };
}

it('includes helpful changes beyond the four ordinary combinations in the winning run', async () => {
  const { size, winner } = await manyChanges(4);
  expect(size).toBe(5);
  expect(winner).toEqual({ auxFan: 0, exhaustFan: 0, fanMin: 0, fanMax: 30,
    closeFanFirstLayers: 2, doorOpen: 1, glue: 1 });
});

it('leaves six busy workers with just the six ordinary combinations', async () => {
  const { size, winner } = await manyChanges(6);
  expect(size).toBe(6);
  expect(winner.auxFan).toBe(50);
});

it('requires a helpful fan that can move beyond its ordinary step when busy', async () => {
  expect((await manyChanges(1, 'none')).size).toBe(1);
  expect((await manyChanges(1, 'one step')).size).toBe(1);
});

it('propagates cancellation while scoring the limits', async () => {
  await expect(search((a, b) => {
    if (!a && !b) throw new Error('Cancelled');
    return a + b;
  })).rejects.toThrow('Cancelled');
});
