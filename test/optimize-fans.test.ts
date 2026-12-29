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
  const reference = await search(score, 1);
  const trial = await search(score);
  expect(trial.result.history).toEqual(reference.result.history);
  expect(trial.batches.slice(2)).toEqual(reference.batches.slice(2));
  expect(trial.count).toBe(reference.count + 1);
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
});

it('can raise one fan while lowering the part fan only to its own minimum', async () => {
  const { batches, result } = await search((a, b) => 100 - a + b, 3, 90, true);
  expect(batches[1]).toEqual([[70, 50], [100, 30]]);
  expect(result.values).toEqual({ auxFan: 100, fanMax: 30 });
});

it('reserves the last evaluation or worker for the ordinary combination', async () => {
  const limited = await search(lower, 3, 6);
  expect(limited.count).toBe(6);
  expect(limited.batches[1]).toEqual([[50, 50]]);
  expect((await search(lower, 1)).batches[1]).toEqual([[50, 50]]);
});

it('propagates cancellation while scoring the limits', async () => {
  await expect(search((a, b) => {
    if (!a && !b) throw new Error('Cancelled');
    return a + b;
  })).rejects.toThrow('Cancelled');
});
