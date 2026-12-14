import { describe, expect, it } from 'vitest';
import { block } from '../../src/io/samples';
import { reusingEvaluate } from '../../src/sim/optimize';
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
  });
});
