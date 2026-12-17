// Isolate heating beyond a plate's top face on the original thermal and FE grids.
// This test assumes flat-bottom plates, so a missing slice always follows a real one.
import { layerFill } from '../../src/sim/voxelize';
import { RUNS, measure, settings } from '../fit-core';

for (const id of (process.env.RUNS ?? 'PETG3,PETG3b,PLA4').split(',')) {
  const run = RUNS.find(x => x.id === id)!;
  const s = settings(run, {}, 'normal', {});
  const r = run.sess({}).run(s, undefined, true, undefined, undefined, (vm, fill) => {
    const { per, f } = layerFill(vm, s.process);
    const mix = new Map<number, Float64Array>();
    for (let v = 0; v < fill.length; v++) {
      for (let m = 1; m < per; m++) {
        if (f[per * v + m] > 1e-6) continue;
        const L = per * vm.vk[v] + m;
        if (!mix.has(L)) mix.set(L, new Float64Array(fill.length).fill(-1));
        mix.get(L)![v] = 0;
      }
    }
    return { layers: new Map(), mix, capacityFill: fill, stiffnessFill: fill, birth: new Float64Array(3 * fill.length) };
  });
  for (const p of run.pieces) console.log([id, p.name, measure(r, p.kind, p.rect).toFixed(6)].join(','));
}
