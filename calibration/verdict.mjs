// Runs calibration/verdict.ts for every test print side by side and prints the table: what WarpSim
// says each piece does on the bed against what was seen. Same options (environment) as verdict.ts,
// plus ONLY=ASA1,PETGwall. Run from the repo root: node calibration/verdict.mjs
import { spawn } from 'node:child_process';
const ALL = ['ASA1', 'ASA2', 'ASA3', 'ASA4', 'ASA5', 'PETGwall', 'PETGblock2', 'PLA1', 'PETGback', 'PC1', 'PA2'];
const ids = process.env.ONLY ? process.env.ONLY.split(',') : ALL;
const run = (id) => new Promise((res, rej) => {
  let out = '', err = '';
  const p = spawn('npx', ['vite-node', 'calibration/verdict.ts', id], { shell: true, env: process.env });
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => { const line = out.trim().split('\n').pop(); code ? rej(new Error(`${id}: ${err || out}`)) : res(JSON.parse(line)); });
});
const rows = await Promise.all(ids.map(run));
if (process.env.MAXWELL) console.log('Experimental Maxwell spectrum', process.env.MAXWELL);
// the app's verdict (src/sim/lift.ts): holds / eases = down; marginal = close (a warning); the rest = lift.
// A lift is caught when the call is close or lift; a piece that stayed down is right only when called down,
// and a close call on it is a false alarm (the side WarpSim leans to on purpose).
const call = (k) => (k === 'holds' || k === 'eases' ? 'down' : k === 'marginal' ? 'close' : 'lift');
console.log(`res ${process.env.RES || 'normal'}  calib ${process.env.CALIB || '{}'}  mat ${process.env.MAT || '{}'}`);
const score = (rows, title) => {
  let caught = 0, lifts = 0, held = 0, downs = 0, alarm = 0, wrongLift = 0;
  console.log(`
| Print | ${title} | Seen | Peel risk | WarpSim says | Right? |
|---|---|---|---|---|---|`);
  for (const x of rows) {
    const c = call(x.kind);
    let ok;
    if (x.seen === 'lift') { lifts++; ok = c !== 'down'; if (ok) caught++; }
    else { downs++; ok = c === 'down'; if (ok) held++; else if (c === 'close') alarm++; else wrongLift++; }
    console.log(`| ${x.id} | ${x.name} | ${x.seen} | ${x.peel.toFixed(2)} | ${x.kind} (${c}) | ${ok ? 'yes' : x.seen === 'down' && c === 'close' ? 'false alarm' : '**no**'} |`);
  }
  console.log(`${title}: lifts caught ${caught} of ${lifts}; stayed down and called down ${held} of ${downs} (${alarm} called close, ${wrongLift} called lift)`);
};
const ok = rows.filter((r) => !r.skipped);
for (const r of rows) if (r.skipped) console.log(`${r.id} skipped: ${r.skipped}`);
score(ok.flatMap((r) => r.pieces.map((p) => ({ id: r.id, name: p.name, seen: p.seen, peel: p.peel, kind: p.kind }))), 'Piece');
score(ok.map((r) => ({ id: r.id, name: 'plate', seen: r.pieces.some((p) => p.seen === 'lift') ? 'lift' : 'down', peel: r.peelRisk, kind: r.kind })), 'Plate');
