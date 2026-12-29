import { describe, expect, it } from 'vitest';
import { block } from '../../src/io/samples';
import { removalTemps, reusingEvaluate } from '../../src/sim/optimize';
import type { Metrics, SimSettings } from '../../src/sim/types';
import { mechanicsKey, WarpSession } from '../../src/sim/warp';
import { abs } from './helpers';

// The optimizer scores settings that differ only in glue stick or brim from one quick run's bed solve
// (WarpSession.rescore). That must give exactly what running them gives, to the last bit.
describe('rescoring a quick run for other glue and brim', () => {
  // One test per variant: each is a full run, and kept apart they let the test worker answer vitest
  // between them (one long synchronous test can outlast vitest's 60 s reply limit on a busy machine).
  const mesh = block(40, 40, 40);
  const base = abs();
  base.resolution = 'fast';
  base.process.brimType = 'none';
  base.bed.glue = false;
  const variants: [string, (s: SimSettings) => void][] = [
    ['glue', (s) => { s.bed.glue = true; }],
    ['a 5 mm brim', (s) => { s.process.brimType = 'outer'; s.process.brimWidth = 5; }],
    ['an auto brim', (s) => { s.process.brimType = 'auto'; }],
    ['glue and a 12 mm brim', (s) => { s.bed.glue = true; s.process.brimType = 'outer'; s.process.brimWidth = 12; }],
  ];
  let ses: WarpSession, from: NonNullable<ReturnType<WarpSession['run']>['quickBed']>;
  const quick = () => {
    if (!ses) { ses = new WarpSession(mesh); from = ses.run(base, undefined, false).quickBed!; }
    return from;
  };
  for (const [name, v] of variants) {
    it(`gives the same metrics as running it: ${name}`, () => {
      expect(quick()).toBeDefined();
      const s = structuredClone(base);
      v(s);
      expect(mechanicsKey(s)).toBe(mechanicsKey(base));
      const direct = new WarpSession(mesh).run(s, undefined, false).metrics;
      expect(ses.rescore(s, from)).toEqual(direct);
    });
  }

  // The optimizer keeps its early removal sweep through rounds that only change glue or brim: the sweep
  // is a quick run with removal points, and must come out the same to the last bit for either.
  it('gives the same removal sweep for any glue and brim', () => {
    const s0 = structuredClone(base);
    s0.calib.creepSubsteps = 4;
    const s1 = structuredClone(s0);
    s1.bed.glue = true; s1.process.brimType = 'outer'; s1.process.brimWidth = 12;
    expect(mechanicsKey(s1)).toBe(mechanicsKey(s0));
    const temps = removalTemps(s0);
    expect(temps.length).toBeGreaterThan(1);
    expect(removalTemps(s1)).toEqual(temps);
    const a = new WarpSession(mesh).run(s0, undefined, false, temps).removal;
    const b = new WarpSession(mesh).run(s1, undefined, false, temps).removal;
    expect(a?.length).toBe(temps.length);
    expect(b).toEqual(a);
  });

  it('keeps the last reached removal point when cooling continues past it', () => {
    const s = structuredClone(base);
    s.calib.creepSubsteps = 1;
    s.calib.removeMin = 1;
    const session = new WarpSession(block(12, 8, 3));
    const hot = s.temps.bed + 10;
    const immediate = session.run(s, undefined, false, [hot]);
    // Zero selects timed cooling and is never reached.
    const timeout = session.run(s, undefined, false, [hot, 0]);
    expect(timeout.metrics.coolTime).toBeGreaterThan(immediate.metrics.coolTime);
    expect(immediate.removal).toHaveLength(1);
    expect(timeout.removal).toEqual(immediate.removal);
  });

  it('runs each glue/brim-free configuration once and rescores the rest', async () => {
    let runs = 0, rescores = 0;
    const m = (score: number) => ({ score }) as Metrics;
    const evaluate = reusingEvaluate(
      async (s) => { runs++; return { metrics: m(s.temps.bed), quickBed: { uz: new Float64Array(0), doneAt: new Float64Array(0), metrics: m(s.temps.bed) } }; },
      async (s, from) => { rescores++; return m(from.metrics.score + (s.bed.glue ? 0.5 : 0)); },
    );
    const s = (bed: number, glue: boolean) => { const x = abs(); x.temps.bed = bed; x.bed.glue = glue; return x; };
    const a = await evaluate([s(90, false), s(90, true), s(100, false)]);
    expect(a.map((x) => x.score)).toEqual([90, 90.5, 100]);
    const b = await evaluate([s(100, true), s(105, true)]);
    expect(b.map((x) => x.score)).toEqual([100.5, 105]);
    expect([runs, rescores]).toEqual([3, 2]);

    // Only one slot is free. The later ranking changes the glue setting and
    // must score the prepared solve with the final bonds, once per entry.
    evaluate.prepare!([s(90, true), s(95, false), s(110, false)], 1);
    expect(runs).toBe(4);
    let done = 0;
    const ranked = await evaluate([s(95, true), s(110, false)], () => done++);
    expect(ranked.map(x => x.score)).toEqual([95.5, 110]);
    expect([runs, rescores, done]).toEqual([5, 3, 2]);
  });
});

describe('sharing quick runs by chamber conditions', () => {
  function enclosed(target = 0, bed = 80) {
    const s = abs();
    s.printer.chamberHeaterMax = 60;
    Object.assign(s.temps, { room: 20, bed, chamberTarget: target });
    Object.assign(s.cooling, { doorOpen: false, chamberFan: 'off' });
    s.calib.passiveChamberGain = 0.25;
    return s;
  }

  it('shares below the passive temperature and checks it again for each bed temperature', () => {
    // Passive chamber is 35 °C at 80 °C bed, but only 30 °C at 60 °C bed.
    expect(mechanicsKey(enclosed(32))).toBe(mechanicsKey(enclosed()));
    expect(mechanicsKey(enclosed(32, 60))).not.toBe(mechanicsKey(enclosed(0, 60)));
    expect(mechanicsKey(enclosed(35.000001))).not.toBe(mechanicsKey(enclosed()));
    expect(mechanicsKey(enclosed(45, 60))).not.toBe(mechanicsKey(enclosed(45)));
  });

  it('ignores the heater with the door open', () => {
    const a = enclosed(), b = enclosed(50);
    a.cooling.doorOpen = b.cooling.doorOpen = true;
    expect(mechanicsKey(a)).toBe(mechanicsKey(b));
  });

  it('shares auto targets on the fan floor but keeps different airflow at the same temperature separate', () => {
    const a = enclosed(50), b = enclosed(50);
    a.cooling.chamberFan = b.cooling.chamberFan = 'auto';
    a.cooling.chamberAutoTemp = 45;
    b.cooling.chamberAutoTemp = 60;
    expect(mechanicsKey(a)).toBe(mechanicsKey(b));
    b.cooling.chamberFan = 'fixed';
    b.cooling.exhaustFan = 30;
    expect(mechanicsKey(a)).toBe(mechanicsKey(b));
    b.cooling.exhaustFan = 30.000001;
    expect(mechanicsKey(a)).not.toBe(mechanicsKey(b));
  });

  it('retries after a shared chamber run fails', async () => {
    let runs = 0;
    const metrics = { score: 1 } as Metrics;
    const evaluate = reusingEvaluate(async () => {
      if (++runs === 1) throw new Error('failed solve');
      return { metrics };
    }, async () => metrics);
    await expect(evaluate([enclosed(), enclosed(32)])).rejects.toThrow('failed solve');
    expect(runs).toBe(1);
    await expect(evaluate([enclosed(32)])).resolves.toEqual([metrics]);
    expect(runs).toBe(2);
  });
});
