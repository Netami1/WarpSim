import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { RUNS, type Res } from '../fit-core';
import type { Release } from '../cooldown';
import { Pool, RESULTS } from './pool';

const trials: Record<string, Release> = {
  held: { mode: 'held', start: 48, end: 34 },
  slide: { mode: 'slide', start: 48, end: 34 },
  center: { mode: 'center', start: 48, end: 34 },
  edge: { mode: 'edge', start: 48, end: 34 },
  early: { mode: 'center', start: 48, end: 40 },
  late: { mode: 'center', start: 40, end: 32 },
  abrupt40: { mode: 'abrupt', start: 40, end: 40 },
  abrupt36: { mode: 'abrupt', start: 36, end: 36 },
};
const checks: Record<string, Release> = {
  centerStiff: { ...trials.center, contactScale: 0.05 },
  edgeStiff: { ...trials.edge, contactScale: 0.05 },
  centerTight: { ...trials.center, tol: 1e-6 },
  prior: { mode: 'center', start: 55, end: 40 },
  heldFine: { ...trials.held, refineAfterFirst: 2 },
  earlyFine: { ...trials.early, refineAfterFirst: 2 },
  earlyStiff: { ...trials.early, contactScale: 0.05, tol: 1e-6 },
  edgeEarly: { ...trials.early, mode: 'edge' },
  center25: { ...trials.early, maxLoss: 0.25 },
  center50: { ...trials.early, maxLoss: 0.50 },
  center75: { ...trials.early, maxLoss: 0.75 },
  center90: { ...trials.early, maxLoss: 0.90 },
  edge50: { ...trials.early, mode: 'edge', maxLoss: 0.50 },
  edge75: { ...trials.early, mode: 'edge', maxLoss: 0.75 },
  edge90: { ...trials.early, mode: 'edge', maxLoss: 0.90 },
};
const names = process.env.TRIALS?.split(',') ?? [...Object.keys(trials), ...Object.keys(checks)];
const warm = RUNS.find(r => r.id === 'PETG3')!.pieces;
const rms = (a: number[]) => Math.sqrt(a.reduce((s, x) => s + x * x, 0) / a.length);
const pool = new Pool();
const res = (process.env.RES ?? 'normal') as Res;
try {
  const jobs = await Promise.allSettled(names.map(async name => {
    const release = trials[name] ?? checks[name];
    if (!release) throw Error(name);
    const [p] = await pool.passes([{}], res, { release }, ['PETG3b']);
    const points = p.rows.map((r, i) => {
      const c = r.cooldown!;
      const a = c.trace.find(x => Math.abs(x.min - c.warmMin) < 1e-6)!;
      const b = c.trace[c.trace.length - 1];
      if (!a || Math.abs(b.min - 94) > 0.1 || !Number.isFinite(c.warm + r.model)) throw Error('Invalid endpoints');
      return { piece: r.kind, warm: c.warm, cold: r.model, change: r.model - c.warm,
        scanWarm: warm[i].scan, scanCold: r.scan, observed: r.scan - warm[i].scan,
        warmCreep: a.creep, coldCreep: b.creep, trace: c.trace };
    });
    const error = points.map(x => x.change - x.observed);
    const cold = points.map(x => x.cold - x.scanCold);
    const scores = [rms(error), rms(error.slice(1)), rms(cold), rms([...cold, ...points.map(x => x.warm - x.scanWarm)])];
    const residual = Math.max(...points.flatMap(x => x.trace.map(t => t.residual)));
    const penetration = Math.max(...points.flatMap(x => x.trace.map(t => t.penetration)));
    if (residual > (release.tol ?? 1e-5) || penetration > 0.002)
      throw Error('Check contact accuracy for ' + name + ': ' + JSON.stringify({ residual, penetration }));
    console.log(name, p.secs, 'delta', points.map(x => +x.change.toFixed(4)), 'rms', scores, 'residual', residual, 'penetration', penetration);
    return { name, release, scores, residual, points };
  }));
  const runs = jobs.map(job => { if (job.status === 'rejected') throw job.reason; return job.value; });
  const csv = ['trial,piece,warm_mm,cold_mm,change_mm,scan_warm_mm,scan_cold_mm,observed_change_mm,warm_creep_ue,cold_creep_ue'];
  const time = ['trial,piece,minutes,bed_C,solve_bed_C,released_area,compressive_contact_area,bottom_minus_top_creep_ue,rounds,max_residual,max_penetration_mm'];
  for (const { name, points } of runs) for (const p of points) {
    const { piece, trace, ...fields } = p;
    csv.push([name, piece, ...Object.values(fields).map(x => x.toFixed(6))].join(','));
    for (const t of trace) time.push([name, piece, t.min, t.bed, t.solveBed, t.released, t.contact,
      t.creep, t.rounds, t.residual, t.penetration].join(','));
  }
  writeFileSync(join(RESULTS, 'cooldown-study.csv'), csv.join('\n') + '\n');
  writeFileSync(join(RESULTS, 'cooldown-trace.csv'), time.join('\n') + '\n');
} finally {
  pool.close();
}
