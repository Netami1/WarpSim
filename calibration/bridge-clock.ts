// npx vite-node calibration/bridge-clock.ts PETG3   (also PETG3b and PLA4)
// Keep total time fixed, and probe the centre of each roof while it cools.
import { bridgeTrial, type BridgeOptions } from './bridge';
import { RUNS, settings, measure } from './fit-core';

const id = process.argv[2];
const run = RUNS.find(r => r.id === id)!;
const variants: Record<string, BridgeOptions> = {
  clock: { clock: true, timing: true },
  thermal: { clock: true, timing: true, fan: true, mass: 1.4 },
};
for (const [name, options] of Object.entries(variants)) {
  const s = settings(run, {}, 'normal', {});
  const trace: { layer: number; start: number; after5?: number; after30?: number; beforeNext?: number; dwell?: number }[] = [];
  const result = run.sess({}).run(s, undefined, true, undefined, undefined, (vm, fill, settings) => {
    const trial = bridgeTrial(id, options)(vm, fill, settings);
    const per = Math.round(vm.grid.dz / s.process.layerHeight);
    const probes = [...trial.layers].map(([L, event]) => {
      const piece = run.pieces[(L - 10) / 5 + 1];
      const [x0, x1, y0, y1] = piece.rect;
      const { origin, dx, nx, ny } = vm.grid;
      const column = Math.floor(((x0 + x1) / 2 - origin[0]) / dx) + nx * Math.floor(((y0 + y1) / 2 - origin[1]) / dx);
      const v = vm.map[column + nx * ny * Math.floor(L / per)];
      if (vm.comp[v] !== event.component) throw Error('Missing probe');
      trace.push({ layer: L + 1, start: -1 });
      return { v, L, above: vm.map[column + nx * ny * Math.floor((L + 1) / per)] };
    });
    trial.observe = (time, layer, dep, temp) => {
      probes.forEach(({ v, L, above }, j) => {
        if (layer < L || layer > L + 1 || dep[v] <= L % per || dep[above] > (L + 1) % per) return;
        const t = trace[j];
        if (t.start < 0) t.start = time;
        t.dwell = time - t.start;
        if (t.dwell >= 5) t.after5 ??= temp[v];
        if (t.dwell >= 30) t.after30 ??= temp[v];
        t.beforeNext = temp[v];
      });
    };
    return trial;
  });
  const corners = run.pieces.map(p => measure(result, p.kind, p.rect));
  console.log(JSON.stringify({ id, name, minutes: result.metrics.printTime / 60, corners, trace }));
}
