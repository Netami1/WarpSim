// WarpSim's predictions for the four ASA bar runs, with the same settings as the 3MFs build.py writes.
// Run from the repo root: npx vite-node calibration/asa-bar-h2d/predict.ts
import { buildSettings } from '../../src/io/bambu';
import { bar } from '../../src/io/samples';
import { WarpSession } from '../../src/sim/warp';
import type { SimSettings } from '../../src/sim/types';

const sess = new WarpSession(bar());
const base = () => {
  const s = buildSettings('H2D', 'Bambu ASA @BBL H2D 0.4 nozzle', '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimWidth = 0; // every run: no brim
  s.resolution = 'normal';
  return s;
};
const runs: [string, (s: SimSettings) => void][] = [
  ['1 heater 65, no brim', () => {}],
  ['2 heater off, no brim', (s) => { s.temps.chamberTarget = 0; }],
  ['3 heater off, no brim, bed 90', (s) => { s.temps.chamberTarget = 0; s.temps.bed = 90; }],
  ['4 heater off, no brim, bed 85', (s) => { s.temps.chamberTarget = 0; s.temps.bed = 85; }],
];
console.log('run'.padEnd(32), 'peel risk  lift on bed  let go  bottom flatness  edge rise  chamber');
for (const [label, f] of runs) {
  const s = base(); f(s);
  const m = sess.run(s, undefined, true).metrics;
  console.log(label.padEnd(32), m.peelRisk.toFixed(2).padStart(9), `${m.maxLiftOnBed.toFixed(2)} mm`.padStart(12), `${(100 * m.detachedFraction).toFixed(0)}%`.padStart(7),
    `${m.flatnessAfter.toFixed(2)} mm`.padStart(16), `${m.rockAfter.toFixed(2)} mm`.padStart(10), `${m.chamberTemp.toFixed(0)} °C`.padStart(8));
}
