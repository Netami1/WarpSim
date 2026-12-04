// Times one quick + two full runs of the sample plate: npx vite-node scripts/profile.ts
import { buildSettings } from '../src/io/bambu';
import { plate } from '../src/io/samples';
import { WarpSession } from '../src/sim/warp';
const s = buildSettings('X1 Carbon', 'Bambu ABS @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
for (const [res, full] of [['fast', false], ['fast', true], ['normal', true]] as const) {
  s.resolution = res;
  const r = new WarpSession(plate()).run(s, undefined, full);
  const m = r.metrics;
  console.log(res, full ? 'full ' : 'quick', JSON.stringify(r.timings), `risk ${m.peelRisk.toFixed(2)} lift ${m.maxLiftOnBed.toFixed(2)} det ${(m.detachedFraction*100).toFixed(0)}% runaway ${m.runaway} flat ${m.flatnessAfter.toFixed(2)} score ${m.score.toFixed(2)}`);
}
