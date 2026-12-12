// The same settings scored at several resolutions, in parallel: how much of each piece's prediction is the grid
// (compare with the joint fit's rms and with NOISE in the study). Run from the repo root:
//   npx vite-node calibration/compute/resolution.ts
// Options (environment): RESES=fast,normal,fine (default)  FROM=results/refit-fast.json (score the refit's best
// instead of WarpSim's defaults)  THREADS  DRAWER=<project.3mf>
// Writes results/resolution.md and prints it.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Overrides, Row, RunOptions } from '../fit-core';
import { Pool, RESULTS } from './pool';

const RESES = (process.env.RESES || 'fast,normal,fine').split(',') as any[];
const opts: RunOptions = { drawer: process.env.DRAWER };
const ov: Overrides = process.env.FROM ? JSON.parse(readFileSync(process.env.FROM, 'utf8')).overrides : {};
const rms = (rows: Row[]) => Math.sqrt(rows.reduce((a, r) => a + (r.model - r.scan) ** 2, 0) / rows.length);

(async () => {
  const pool = new Pool();
  const t0 = Date.now();
  const res = await Promise.all(RESES.map((r) => pool.passes([ov], r, opts).then((x) => x[0])));
  pool.close();
  const f = (v: number) => (v >= 0 ? '+' : '') + v.toFixed(3);
  const L = [`# Resolution check`, '', `Code ${pool.code}; settings: ${process.env.FROM ? process.env.FROM : "WarpSim's defaults"}; ${((Date.now() - t0) / 60000).toFixed(1)} min on ${pool.threads} threads.`, ''];
  L.push(`| Piece | Scan | ${RESES.join(' | ')} | ${RESES.slice(1).map((r) => `${r} - ${RESES[0]}`).join(' | ')} |`, `|---|---|${RESES.map(() => '---|').join('')}${RESES.slice(1).map(() => '---|').join('')}`);
  res[0].rows.forEach((row, i) => L.push(`| ${row.id} ${row.kind} | ${f(row.scan)} | ${res.map((r) => f(r.rows[i].model)).join(' | ')} | ${res.slice(1).map((r) => f(r.rows[i].model - row.model)).join(' | ')} |`));
  L.push('', `| | ${RESES.join(' | ')} |`, `|---|${RESES.map(() => '---|').join('')}`);
  L.push(`| rms vs scans | ${res.map((r) => rms(r.rows).toFixed(3)).join(' | ')} |`);
  L.push(`| run time (core-minutes) | ${res.map((r) => (r.secs / 60).toFixed(1)).join(' | ')} |`);
  for (let k = 1; k < res.length; k++) {
    const d = res[k].rows.map((r, i) => r.model - res[k - 1].rows[i].model);
    L.push('', `${RESES[k]} vs ${RESES[k - 1]}: pieces move by ${Math.sqrt(d.reduce((a, v) => a + v * v, 0) / d.length).toFixed(3)} mm rms, at most ${Math.max(...d.map(Math.abs)).toFixed(3)} mm.`);
  }
  const md = L.join('\n');
  writeFileSync(join(RESULTS, 'resolution.md'), md + '\n');
  console.log(md);
})().catch((e) => { console.error(e); process.exit(1); });
