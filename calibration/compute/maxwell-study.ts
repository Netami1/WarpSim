// npx vite-node calibration/compute/maxwell-study.ts
// Keep print IDs together when judging transfer to a different print.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rms, runIds, type Row } from '../fit-core';
import { Pool, RESULTS } from './pool';

const variants = [
  { name: 'original', spring: 0, slow: 0 },
  { name: 'spring', spring: 0.10, slow: 0 },
  { name: 'slow', spring: 0, slow: 0.25 },
  { name: 'both', spring: 0.10, slow: 0.25 },
  { name: 'half-spring', spring: 0.05, slow: 0 },
  { name: 'half-slow', spring: 0, slow: 0.125 },
  { name: 'shorter-slow', spring: 0, slow: 0.25, ratio: 3 },
  { name: 'longer-base', spring: 0, slow: 0, base: 1.5 },
];
const runs = runIds({});
const group = (id: string) => id === 'PETG3b' ? 'PETG3' : id;

// Select on other prints of the same material. Also keep repeated copies of
// the same PETG layout together to check transfer between the two geometries.
function heldOut(pieces: Row[][], key: (id: string) => string) {
  const held: Row[] = [];
  for (const id of new Set(pieces[0].map(x => key(x.id)))) {
    const train = pieces.map(rows => rms(rows.filter(x => key(x.id) !== id)));
    const best = train.indexOf(Math.min(...train));
    const test = pieces[best].filter(x => key(x.id) === id);
    console.log('Held out', id, 'selected', variants[best].name, 'test RMS', rms(test).toFixed(4));
    held.push(...test);
  }
  return rms(held).toFixed(4);
}

const pool = new Pool();
try {
  const results = await Promise.all(variants.map(async ({ name, spring, slow, ratio = 10, base = 1 }) => {
    const spectrum = name === 'original' ? undefined : [
      { weight: 1 - spring - slow, tau: base },
      ...(slow ? [{ weight: slow, tau: base * ratio }] : []),
    ];
    const [pass] = await pool.passes([{}], 'normal', { spectrum }, runs);
    console.log(name, pass.rms);
    return { name, spectrum, rows: pass.rows };
  }));
  writeFileSync(join(RESULTS, 'maxwell-study.json'), JSON.stringify({ code: pool.code, results }, null, 2));
  const csv = [['material', 'run', 'piece', 'scan_mm', ...variants.map(v => v.name)].join(',')];
  results[0].rows.forEach((r, i) => {
    const predictions = results.map(({ rows }) => {
      const row = rows[i];
      if (row.id !== r.id || row.kind !== r.kind || row.scan !== r.scan) throw new Error('Inconsistent piece order');
      return row.model.toFixed(6);
    });
    csv.push([r.mat, r.id, r.kind, r.scan, ...predictions].join(','));
  });
  writeFileSync(join(RESULTS, 'maxwell-study.csv'), csv.join('\n') + '\n');
  for (const mat of ['ASA', 'PLA', 'PETG']) {
    const pieces = results.map(r => r.rows.filter(x => x.mat === mat));
    const ids = [...new Set(pieces[0].map(x => x.id))];
    console.log(mat, 'RMS (mm)', ...ids);
    pieces.forEach((rows, i) => console.log(results[i].name, rms(rows).toFixed(4),
      ...ids.map(id => rms(rows.filter(x => x.id === id)).toFixed(4))));
    console.log(mat, 'leave-one-print-out RMS', heldOut(pieces, id => id));
    if (mat === 'PETG') console.log(mat, 'leave-one-layout-out RMS', heldOut(pieces, group));
  }
} finally {
  pool.close();
}
