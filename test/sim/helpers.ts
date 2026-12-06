// Shared set-up for the simulation tests. Each test is its own file so the runner spreads them
// over the CPU's threads (it runs files in parallel, the tests inside a file one after another).
import { buildSettings } from '../../src/io/bambu';
import { plate } from '../../src/io/samples';
import type { SimSettings } from '../../src/sim/types';
import { WarpSession } from '../../src/sim/warp';

export const abs = () => buildSettings('X1 Carbon', 'Bambu ABS @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
export const pla = () => buildSettings('X1 Carbon', 'Bambu PLA Basic @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
export const petg = () => buildSettings('X1 Carbon', 'Bambu PETG Basic @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');

export function run(s: SimSettings, mesh = plate()) {
  s.resolution = 'fast';
  return new WarpSession(mesh).run(s, undefined, false);
}
export const fmt = (r: ReturnType<typeof run>) =>
  `risk ${r.metrics.peelRisk.toFixed(2)} flat ${r.metrics.flatnessAfter.toFixed(3)} edge ${r.metrics.rockAfter.toFixed(3)} ch ${r.metrics.chamberTemp.toFixed(0)} t ${(r.metrics.printTime / 60).toFixed(0)}min ${JSON.stringify(r.timings)} n=${r.voxels.length}`;
