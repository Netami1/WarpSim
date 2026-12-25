import { describe, expect, it } from 'vitest';
import { buildSettings } from '../src/io/bambu';
import { defaultOn, defaultParams, optimize, reusingEvaluate, type OptContext } from '../src/sim/optimize';
import type { Metrics, RemovalPoint, SimSettings } from '../src/sim/types';

// Whatever the timing, the advice must be the sweep of the settings the search ends on.
describe('the optimizer\'s early removal sweep', () => {
  const base = () => {
    const s = buildSettings('X1 Carbon', 'Bambu ABS @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
    s.temps.bed = 90; s.process.brimType = 'none'; s.bed.glue = false;
    return s;
  };
  // a bowl in bed temperature and brim, with glue a small help. Brim 6 is best, which the first steps
  // (0, 4, 8) miss: a round finds nothing, the steps halve, and the next round finds it
  let bedBest = 105;
  const metrics = (s: SimSettings): Metrics => {
    const brim = s.process.brimType === 'none' ? 0 : s.process.brimWidth;
    const risk = 0.3 + 0.002 * (s.temps.bed - bedBest) ** 2 + 0.05 * (brim - 6) ** 2 - (s.bed.glue ? 0.05 : 0);
    return { peelRisk: risk, flatnessAfter: 0.1, maxLiftOnBed: 0, chamberTemp: 30, score: 0.1 + 2 * risk } as Metrics;
  };
  const point = (s: SimSettings): RemovalPoint => ({ bedC: s.temps.bed, coolTime: 0, flatnessAfter: s.temps.bed / 1000, rockAfter: 0 });

  function ctx(log: { started: number[]; aborted: number[] }): OptContext {
    return {
      parallel: 4,
      autoBrimWidth: () => 0,
      evaluate: async (list, onEach) => list.map((s) => { onEach?.(); return metrics(s); }),
      sweep: (s, _temps, progress, signal) => new Promise((resolve, reject) => {
        log.started.push(s.temps.bed);
        signal?.addEventListener('abort', () => { log.aborted.push(s.temps.bed); reject(new Error('Cancelled')); });
        setTimeout(() => { progress?.(1); resolve([point(s)]); }, 5);
      }),
    };
  }

  it('respects a plate limit between bed temperature steps', async () => {
    const s = base();
    s.bed.maxTemp = 98;
    const params = defaultParams(s).filter(p => p.key === 'bedTemp');
    const r = await optimize(ctx({ started: [], aborted: [] }), s, params, 12);
    expect(r.values.bedTemp).toBe(98);
  });

  it.each([100, 90])('tries the upper limit in a spare worker and checks the winner (optimum %i)', async (optimum) => {
    bedBest = optimum;
    const s = base();
    s.bed.maxTemp = 95;
    const params = defaultParams(s).filter(p => ['bedTemp', 'glue', 'brimWidth'].includes(p.key));
    const log = { started: [] as number[], aborted: [] as number[] };
    const pool = ctx(log);
    const evaluator = () => reusingEvaluate(async settings => ({ metrics: metrics(settings) }), async settings => metrics(settings));
    pool.evaluate = evaluator();
    const reference = await optimize(ctx({ started: [], aborted: [] }), s, params, 90);
    const progress: number[] = [];
    const run = optimize(pool, s, params, 90, f => progress.push(f));
    // Three distinct bed solves plus a sweep, even though five settings are scored.
    expect(log.started).toEqual([95]);
    const result = await run;
    expect(result).toEqual(reference);
    expect(log.aborted).toEqual(optimum === 100 ? [] : [95]);
    expect(log.started.at(-1)).toBe(result.values.bedTemp);
    expect(progress).toEqual([...progress].sort((a, b) => a - b));
    expect(progress.at(-1)).toBe(1);

    const full = { started: [] as number[], aborted: [] as number[] };
    const queued = optimize({ ...ctx(full), parallel: 3, evaluate: evaluator() }, s, params, 90);
    expect(full.started).toEqual([]);
    await queued;
  });

  const search = async (best: number, parallel = 4) => {
    bedBest = best;
    const s = base(), log = { started: [] as number[], aborted: [] as number[] };
    const on = defaultOn(s);
    const params = defaultParams(s).filter((p) => on.has(p.key) && ['bedTemp', 'brimWidth', 'glue'].includes(p.key));
    const r = await optimize({ ...ctx(log), parallel }, s, params, 90);
    expect(r.values.brimWidth).toBe(6);
    expect(r.removal?.points.map((p) => p.bedC)).toEqual([r.values.bedTemp]);
    // every sweep but the last was dropped, and the last is the one for the suggestion's bed temperature
    expect(log.started.length - log.aborted.length).toBe(1);
    expect(log.started[log.started.length - 1]).toBe(r.values.bedTemp);
    return { r, log };
  };

  it('overlaps the second bed move and cancels that sweep when refinement wins', async () => {
    const { r, log } = await search(108);
    expect(r.values.bedTemp).toBe(105);
    expect(log.started).toEqual([110, 105]);
    expect(log.aborted).toEqual([110]);
  });

  it('discards a predicted move that loses without changing ranking or advice', async () => {
    const { r, log } = await search(105);
    expect(log.started).toEqual([110, 100]);
    expect(log.aborted).toEqual([110]);
    const serial = (await search(105, 1)).r;
    expect(r.values).toEqual(serial.values);
    expect(r.impact).toEqual(serial.impact);
    expect(r.removal).toEqual(serial.removal);
  });

  it('keeps the early sweep when later rounds only change the brim or glue', async () => {
    // a sweep is a quick run: brim and glue only set how much the bonds hold (mechanicsKey). The early
    // sweep of brim 4 is the sweep of brim 6, so it runs on instead of starting again
    const { r, log } = await search(105, 1);
    expect(r.history.map((h) => h.values.brimWidth)).toEqual([0, 4, 4, 6]);
    expect(log.started).toEqual([100]);
    expect(log.aborted).toEqual([]);
  });
});
