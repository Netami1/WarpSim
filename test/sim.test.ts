import { describe, expect, it } from 'vitest';
import { buildSettings } from '../src/io/bambu';
import { block, plate, tray } from '../src/io/samples';
import { brickMatrices } from '../src/sim/fem';
import type { SimSettings } from '../src/sim/types';
import { WarpSession } from '../src/sim/warp';

const abs = () => buildSettings('X1 Carbon', 'Bambu ABS @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
const pla = () => buildSettings('X1 Carbon', 'Bambu PLA Basic @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');

function run(s: SimSettings, mesh = plate()) {
  s.resolution = 'fast';
  return new WarpSession(mesh).run(s, undefined, false);
}
const fmt = (r: ReturnType<typeof run>) =>
  `risk ${r.metrics.peelRisk.toFixed(2)} flat ${r.metrics.flatnessAfter.toFixed(3)} edge ${r.metrics.rockAfter.toFixed(3)} ch ${r.metrics.chamberTemp.toFixed(0)} t ${(r.metrics.printTime / 60).toFixed(0)}min ${JSON.stringify(r.timings)} n=${r.voxels.length}`;

describe('element', () => {
  it('is symmetric and has 6 rigid-body modes', () => {
    const { K } = brickMatrices(3, 3, 0.8, 0.35);
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) expect(Math.abs(K[i * 24 + j] - K[j * 24 + i])).toBeLessThan(1e-9);
    // translation in x gives zero force
    const u = new Float64Array(24);
    for (let a = 0; a < 8; a++) u[3 * a] = 1;
    for (let i = 0; i < 24; i++) { let s = 0; for (let j = 0; j < 24; j++) s += K[i * 24 + j] * u[j]; expect(Math.abs(s)).toBeLessThan(1e-9); }
  });
});

describe('warp trends', () => {
  it('ABS warps more than PLA on the same plate', () => {
    const a = run(abs()), p = run(pla());
    console.log('ABS ', fmt(a));
    console.log('PLA ', fmt(p));
    expect(a.metrics.score).toBeGreaterThan(p.metrics.score);
  });
  it('chamber heat and closed door reduce ABS warp; aux fan increases it', () => {
    const base = abs();
    const hot = abs(); hot.printer.chamberHeaterMax = 65; hot.temps.chamberTarget = 60;
    const open = abs(); open.cooling.doorOpen = true;
    const aux = abs(); aux.cooling.auxFan = 100;
    const rb = run(base), rh = run(hot), ro = run(open), ra = run(aux);
    console.log('base', fmt(rb)); console.log('hot ', fmt(rh)); console.log('open', fmt(ro)); console.log('aux ', fmt(ra));
    expect(rh.metrics.score).toBeLessThan(rb.metrics.score);
    expect(ro.metrics.score).toBeGreaterThan(rb.metrics.score);
    expect(ra.metrics.score).toBeGreaterThanOrEqual(rb.metrics.score);
  });
  it('an open-frame P1P lifts ABS more than an enclosed X1C, despite its hotter bed', () => {
    const p1p = buildSettings('P1P', 'Bambu ABS @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
    p1p.temps.bed = abs().temps.bed + 10; // the P1P's own ABS preset runs a 10 °C hotter bed
    const ro = run(p1p), re = run(abs());
    console.log('P1P ', fmt(ro), 'bed', p1p.temps.bed);
    expect(ro.metrics.peelRisk).toBeGreaterThan(1.15 * re.metrics.peelRisk);
  });
  it('a tall part laid down in build steps comes off less flat than one treated as printed at once', () => {
    const petg = () => buildSettings('X1 Carbon', 'Bambu PETG Basic @BBL X1C', '0.20mm Standard @BBL X1C', 'textured_pei');
    // creep off: with it on, how the warm part relaxes through the print outweighs the build steps
    const steps = petg(), once = petg();
    steps.calib.creepScale = 0; once.calib.creepScale = 0;
    once.calib.buildStep = 1000;
    const rs = run(steps, block()), ro = run(once, block());
    console.log('steps', fmt(rs)); console.log('once ', fmt(ro));
    expect(rs.metrics.flatnessAfter).toBeGreaterThan(1.5 * ro.metrics.flatnessAfter);
    expect(rs.metrics.peelRisk).toBeGreaterThan(ro.metrics.peelRisk);
  });
  it('peel risk does not depend much on voxel size', () => {
    const f = abs(); f.resolution = 'fast';
    const n = abs(); n.resolution = 'normal';
    const sess = new WarpSession(plate());
    const rf = sess.run(f, undefined, false).metrics.peelRisk;
    const rn = sess.run(n, undefined, false).metrics.peelRisk;
    console.log('fast vs normal risk', rf.toFixed(2), rn.toFixed(2));
    expect(Math.abs(rf - rn) / rn).toBeLessThan(0.35);
  });
  it('full run on a tray finishes with contact iterations', () => {
    const s = abs(); s.resolution = 'fast';
    const r = new WarpSession(tray()).run(s, undefined, true);
    console.log('tray', fmt(r), 'lift', r.metrics.maxLiftOnBed.toFixed(2), 'det', r.metrics.detachedFraction.toFixed(2));
    expect(r.dispOnBed.length).toBe(3 * r.nodes.length);
    expect(Number.isFinite(r.metrics.score)).toBe(true);
  });
});
