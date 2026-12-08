// Runs calibration/verdict.ts for every test print side by side and prints the table: what WarpSim
// says each piece does on the bed against what was seen. Same options (environment) as verdict.ts,
// plus ONLY=ASA1,PETGwall. Run from the repo root: node calibration/verdict.mjs
import { spawn } from 'node:child_process';
const ALL = ['ASA1', 'ASA2', 'ASA3', 'ASA4', 'ASA5', 'PETGwall', 'PETGblock2', 'PLA1', 'PETGback'];
const ids = process.env.ONLY ? process.env.ONLY.split(',') : ALL;
const run = (id) => new Promise((res, rej) => {
  let out = '', err = '';
  const p = spawn('npx', ['vite-node', 'calibration/verdict.ts', id], { shell: true, env: process.env });
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => { const line = out.trim().split('\n').pop(); code ? rej(new Error(`${id}: ${err || out}`)) : res(JSON.parse(line)); });
});
const rows = await Promise.all(ids.map(run));
const SEEN = 0.1; // paper under an end
console.log(`res ${process.env.RES || 'normal'}  calib ${process.env.CALIB || '{}'}  mat ${process.env.MAT || '{}'}`);
console.log('| Print | Piece | Seen | Peel risk (plate) | Model lift | Let go | Model says | Right? |\n|---|---|---|---|---|---|---|---|');
let right = 0, total = 0;
for (const r of rows) {
  if (r.skipped) { console.log(`| ${r.id} | skipped: ${r.skipped} |`); continue; }
  for (const p of r.pieces) {
    const says = p.lift >= SEEN || p.letGo >= 0.1 ? 'lift' : 'down';
    const ok = says === p.seen; total++; if (ok) right++;
    console.log(`| ${r.id} | ${p.name} | ${p.seen} | ${r.peelRisk.toFixed(2)} | ${p.lift.toFixed(2)} mm | ${(100 * p.letGo).toFixed(0)}% | ${says} | ${ok ? 'yes' : '**no**'} |`);
  }
}
console.log(`${right} of ${total} pieces right`);
// what the app shows for the whole plate (main.ts liftKind): holds / eases count as staying down
const kind = (m) => m.offBed ? 'off' : m.peelRisk < 0.7 ? 'holds' : m.peelRisk <= 1 ? 'marginal' : m.runaway ? 'lifts'
  : m.lift < 0.05 && m.letGo < 0.1 ? 'eases' : m.lift < 0.2 && m.letGo < 0.25 ? 'slight' : 'lifts';
let pr = 0, pt = 0;
console.log('\n| Print | Seen | App says | Peel risk | Lift | Let go | Flatness after | Right? |\n|---|---|---|---|---|---|---|---|');
for (const r of rows) {
  if (r.skipped) continue;
  const seen = r.pieces.some((p) => p.seen === 'lift') ? 'lift' : 'down';
  const k = kind(r), says = k === 'holds' || k === 'eases' ? 'down' : k === 'marginal' ? 'close' : 'lift';
  const ok = says === seen; pt++; if (ok) pr++;
  console.log(`| ${r.id} | ${seen} | ${k} | ${r.peelRisk.toFixed(2)} | ${r.lift.toFixed(2)} mm | ${(100 * r.letGo).toFixed(0)}% | ${r.flat.toFixed(2)} mm | ${ok ? 'yes' : '**no**'} |`);
}
console.log(`${pr} of ${pt} plates right`);
