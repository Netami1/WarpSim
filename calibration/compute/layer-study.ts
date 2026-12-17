// RESULTS=calibration/compute/_work/layers THREADS=10 npx vite-node calibration/compute/layer-study.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rms, runIds, type RunOptions } from '../fit-core';
import { Pool, RESULTS } from './pool';

const moments = process.env.MOMENTS === '1';
const names = moments ? ['base', 'geometry', 'slabs', 'moments'] as const
  : ['base', 'control', 'thermal', 'slabs', 'layers'] as const;
const ids = process.env.RUNS?.split(',') ?? runIds({});
const dt = Number(process.env.DT ?? 1);
const pool = new Pool();
try {
  // Interleave variants of each print. Elapsed times here are under pool load.
  const jobs = await Promise.all(ids.flatMap(id => names.map(async name => {
    const opts: RunOptions = { profile: true };
    if (name !== 'base') opts.history = { mode: name, dt };
    const [p] = await pool.passes([{}], 'normal', opts, [id]);
    const profile = p.rows[0].profile!;
    if (p.rows.some(r => !Number.isFinite(r.model))) throw Error('Invalid prediction ' + id);
    console.log(id, name, p.secs, profile.ms.thermal, profile.ms.build, p.rms.toFixed(5));
    return { id, name, ...p, ...profile };
  })));
  const csv = [['material', 'run', 'piece', 'scan_mm', ...names].join(',')];
  const times = ['run,mode,voxels,nodes,dz_mm,print_min,thermal_ms,build_ms,elapsed_s'];
  for (const id of ids) {
    const group = jobs.filter(j => j.id === id);
    const b = group[0];
    for (const j of group) {
      if (j.voxels !== b.voxels || j.nodes !== b.nodes || j.dz !== b.dz ||
          Math.abs(j.rows[0].minutes - b.rows[0].minutes) > 0.001) throw Error('Mesh or clock changed ' + id);
      times.push([id, j.name, j.voxels, j.nodes, j.dz.toFixed(3), j.rows[0].minutes.toFixed(5),
        j.ms.thermal, j.ms.build, j.secs].join(','));
    }
    b.rows.forEach((r, i) => csv.push([r.mat, id, r.kind, r.scan, ...group.map(j => j.rows[i].model.toFixed(6))].join(',')));
  }
  for (const name of names) {
    const subset = jobs.filter(j => j.name === name), rows = subset.flatMap(j => j.rows);
    console.log(name, 'sum worker seconds', subset.reduce((a, j) => a + j.secs, 0),
      'RMSE all / ASA / PLA / PETG / sparse', rms(rows), ...['ASA', 'PLA', 'PETG'].map(m => rms(rows.filter(r => r.mat === m))),
      rms(rows.filter(r => /^t[345]$/.test(r.kind))));
  }
  const prefix = moments ? 'moment' : 'layer';
  writeFileSync(join(RESULTS, prefix + '-study.csv'), csv.join('\n') + '\n');
  writeFileSync(join(RESULTS, prefix + '-times.csv'), times.join('\n') + '\n');
} finally {
  pool.close();
}
