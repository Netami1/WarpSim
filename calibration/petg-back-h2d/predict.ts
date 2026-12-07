// WarpSim's prediction for the helmet back as build.py lays it out: turned rim-down the way auto-orient
// turns it, centred on the plate, textured PEI, Bambu's 0.20mm Standard @BBL H2D with no brim.
// Run from the repo root: npx vite-node calibration/petg-back-h2d/predict.ts <Back.stl>
// Options (environment): MAT=PETG|PLA|ASA (default PETG), RES=fast|normal|fine (default normal), ROOM=25,
// PROC='{"infill":0.1,"bottomLayers":5}' (process overrides)
import { buildSettings } from '../../src/io/bambu';
import { WarpSession } from '../../src/sim/warp';
import { placed } from './place';

const FIL: Record<string, string> = {
  ASA: 'Bambu ASA @BBL H2D 0.4 nozzle', PLA: 'Bambu PLA Basic @BBL H2D', PETG: 'Bambu PETG Basic @BBL H2D 0.4 nozzle',
};
const mat = process.env.MAT || 'PETG';
const s = buildSettings('H2D', FIL[mat], '0.20mm Standard @BBL H2D', 'textured_pei');
s.process.brimType = 'none';
if (process.env.PROC) Object.assign(s.process, JSON.parse(process.env.PROC)); // e.g. '{"infill":0.1,"bottomLayers":5}'
s.resolution = (process.env.RES as any) || 'normal';
s.temps.room = process.env.ROOM ? Number(process.env.ROOM) : 25;
const t0 = Date.now();
const r = new WarpSession(placed(process.argv[2]).mesh).run(s, undefined, true);
const m = r.metrics;
const f = (v: number, d = 2) => v.toFixed(d);
console.log(`${mat}, ${s.resolution}, room ${s.temps.room} °C, bed ${s.temps.bed} °C (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
console.log(`peel risk ${f(m.peelRisk)}, first layer let go ${f(100 * m.detachedFraction, 0)}%, runaway ${m.runaway}, off the bed ${m.offBed}`);
console.log(`lift on the bed ${f(m.maxLiftOnBed)} mm; after removal: rim flatness ${f(m.flatnessAfter)} mm, rock ${f(m.rockAfter, 3)} mm, most movement ${f(m.maxDispAfter)} mm`);
console.log(`print ${f(m.printTime / 3600, 1)} h, chamber ${f(m.chamberTemp, 0)} °C, taken off after ${f(m.coolTime / 60, 0)} min`);
for (const w of r.warnings) console.log('warning: ' + w);
