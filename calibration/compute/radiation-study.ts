// npx vite-node calibration/compute/radiation-study.ts
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { rms, type Row } from '../fit-core';
import { Pool, RESULTS } from './pool';

const maxwell = [{ weight: 0.65, tau: 1 }, { weight: 0.25, tau: 10 }];
const variants = [
  { name: 'radiation', screening: 1, creep: false },
  { name: 'radiation-maxwell', screening: 1, creep: true },
  { name: 'open', screening: 0, creep: false },
  { name: 'open-maxwell', screening: 0, creep: true },
  { name: 'original', screening: undefined, creep: false },
  { name: 'maxwell', screening: undefined, creep: true },
];
// Optional follow-up: the separate material candidates in calibration/maxwell.md.
// Run just these five jobs when FOLLOWUP=1. Keep them out of the factorial comparison.
const followup = process.env.FOLLOWUP === '1';
const pool = new Pool();
try {
  if (followup) {
    const candidates = [
      { runs: ['PETG2', 'PETG3', 'PETG3b'], spectrum: [{ weight: 0.75, tau: 1 }, { weight: 0.25, tau: 10 }] },
      { runs: ['PLA1', 'PLA4'], spectrum: [{ weight: 0.95, tau: 1 }] },
    ];
    const checks = await Promise.all(candidates.map(async ({ runs, spectrum }) => {
      const [pass] = await pool.passes([{ calib: { infillEmissivity: 0.9, infillScreening: 1 } }], 'normal', { spectrum }, runs);
      console.log(runs, pass.rms);
      return { spectrum, ...pass };
    }));
    writeFileSync(join(RESULTS, 'radiation-followup.json'), JSON.stringify(checks, null, 2));
  } else await compare();
} finally {
  pool.close();
}

async function compare() {
  const results = await Promise.all(variants.map(async ({ name, screening, creep }) => {
    const spectrum = creep ? maxwell : undefined;
    const calib = screening === undefined ? undefined : { infillEmissivity: 0.9, infillScreening: screening };
    const [pass] = await pool.passes([{ calib }], 'normal', { spectrum });
    const { rows } = pass;
    const score = (filter: (r: Row) => boolean) => rms(rows.filter(filter)).toFixed(5);
    console.log(name, 'all, ASA, PLA, PETG, 2 mm, 3–5 mm:', pass.rms,
      ...['ASA', 'PLA', 'PETG'].map(m => score(r => r.mat === m)),
      score(r => r.kind === 't2'), score(r => /^t[345]$/.test(r.kind)));
    return { name, spectrum, calib, rows };
  }));
  writeFileSync(join(RESULTS, 'radiation-study.json'), JSON.stringify({ code: pool.code, results }, null, 2));
  const csv = [['material', 'run', 'piece', 'scan_mm', ...variants.map(v => v.name)].join(',')];
  results[0].rows.forEach((r, i) => {
    const predictions = results.map(({ rows }) => {
      const row = rows[i];
      if (row.id !== r.id || row.kind !== r.kind || row.scan !== r.scan) throw new Error('Inconsistent piece order');
      return row.model.toFixed(6);
    });
    csv.push([r.mat, r.id, r.kind, r.scan, ...predictions].join(','));
  });
  writeFileSync(join(RESULTS, 'radiation-study.csv'), csv.join('\n') + '\n');
}
