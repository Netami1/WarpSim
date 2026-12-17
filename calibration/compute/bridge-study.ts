// npx vite-node calibration/compute/bridge-study.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { BridgeOptions } from '../bridge';
import { rms } from '../fit-core';
import { Pool, RESULTS } from './pool';

const runs = ['PLA1', 'PETG2', 'PETG3', 'PETG3b', 'PLA4'];
const timed = { timing: true };
const cooled = { ...timed, fan: true };
const thermal = { ...cooled, mass: 1.4 };
const trials: [string, BridgeOptions | undefined][] = [
  ['original', undefined], ['schedule', timed], ['fan', cooled],
  ['mix-control', { ...cooled, mass: 1 }], ['thermal', thermal],
  ['soft', { ...thermal, stiffness: 0.5 }], ['stiff', { ...thermal, stiffness: 1.4 }],
  ['contract', { ...thermal, strain: -0.001 }], ['extend', { ...thermal, strain: 0.001 }],
];
const pool = new Pool();
try {
  const results = await Promise.all(trials.map(async ([name, bridge]) => {
    const [pass] = await pool.passes([{}], 'normal', { bridge }, runs);
    const { rows } = pass;
    console.log(name, 'all 16', pass.rms, 'sparse 120 mm', rms(rows.filter(r => /^t[345]$/.test(r.kind))));
    return { name, bridge, rows };
  }));
  const csv = [['material', 'run', 'piece', 'scan_mm', ...results.map(r => r.name)].join(',')];
  results[0].rows.forEach((r, i) => {
    const values = results.map(({ rows }) => {
      const row = rows[i];
      if (row.id !== r.id || row.kind !== r.kind || row.scan !== r.scan) throw Error('Mismatched rows');
      return row.model.toFixed(6);
    });
    csv.push([r.mat, r.id, r.kind, r.scan, ...values].join(','));
  });
  writeFileSync(join(RESULTS, 'bridge-study.csv'), csv.join('\n') + '\n');
  writeFileSync(join(RESULTS, 'bridge-study.json'), JSON.stringify({ code: pool.code, results }, null, 2));
} finally {
  pool.close();
}
