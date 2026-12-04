// Calibration matrix: known real-world outcomes vs model. Run: npx vite-node scripts/calibrate.ts
import { buildSettings, filamentsFor, processesFor } from '../src/io/bambu';
import { plate } from '../src/io/samples';
import { WarpSession } from '../src/sim/warp';
import type { SimSettings } from '../src/sim/types';
const session = new WarpSession(plate());
const fil = (printer: string, type: string) => {
  const l = filamentsFor(printer).filter((f) => f.type === type);
  return (l.find((f) => /^Bambu \w+ (Basic )?@/.test(f.name)) ?? l.find((f) => f.name.startsWith('Bambu')) ?? l.find((f) => f.name.startsWith('Generic')) ?? l[0]).name;
};
const proc = (printer: string) => processesFor(printer).find((p) => p.name.startsWith('0.20mm Standard'))!.name;
const cases: [string, string, string, string, (s: SimSettings) => void][] = [
  ['PLA X1C', 'X1 Carbon', 'PLA', '~0.3', () => {}],
  ['PETG X1C', 'X1 Carbon', 'PETG', '~0.3', () => {}],
  ['ABS X1C default', 'X1 Carbon', 'ABS', '0.7-1', () => {}],
  ['ABS X1C no brim', 'X1 Carbon', 'ABS', '~1', (s) => { s.process.brimWidth = 0; }],
  ['ABS X1C door+aux', 'X1 Carbon', 'ABS', '>1.3', (s) => { s.cooling.doorOpen = true; s.cooling.auxFan = 100; }],
  ['ABS P1P open', 'P1P', 'ABS', '>1.5', () => {}],
  ['ABS H2D 65C', 'H2D', 'ABS', '~0.5', (s) => { s.temps.chamberTarget = 65; }],
  ['ASA X1C', 'X1 Carbon', 'ASA', '0.7-1', () => {}],
  ['PC X1C', 'X1 Carbon', 'PC', '>1.2', () => {}],
  ['PLA A1', 'A1', 'PLA', '~0.3', () => {}],
];
const res = (process.argv[2] as any) || 'fast';
for (const [label, printer, type, expect, mod] of cases) {
  const s = buildSettings(printer, fil(printer, type), proc(printer), 'textured_pei');
  s.resolution = res;
  mod(s);
  const t = performance.now();
  const m = session.run(s, undefined, false).metrics;
  console.log(`${label.padEnd(18)} ${s.filamentType.padEnd(5)} expect ${expect.padEnd(6)} risk ${m.peelRisk.toFixed(2)}  flat ${m.flatnessAfter.toFixed(2)}mm  ch ${m.chamberTemp.toFixed(0)}C  bed ${s.temps.bed} fan ${s.cooling.fanMin}-${s.cooling.fanMax} aux ${s.cooling.auxFan} exh ${s.cooling.exhaustFan} brim ${s.process.brimWidth}  ${((performance.now() - t) / 1000).toFixed(1)}s`);
}
