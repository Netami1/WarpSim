// Runs predict.ts for the whole plate and for each piece on its own, side by side, and prints the table.
// Same options (environment) as predict.ts. Run from the repo root: node calibration/asa-thin-h2d/predict.mjs
import { spawn } from 'node:child_process';
const NAMES = process.env.NAMES ? process.env.NAMES.split(',') : ['flat4', 'ribbed8', 'flat8'];
const run = (only) => new Promise((res, rej) => {
  let out = '', err = '';
  const env = { ...process.env }; if (only) env.ONLY = only; else delete env.ONLY;
  const p = spawn('npx', ['vite-node', 'calibration/asa-thin-h2d/predict.ts'], { shell: true, env });
  p.stdout.on('data', (d) => { out += d; });
  p.stderr.on('data', (d) => { err += d; });
  p.on('close', (code) => { const line = out.trim().split('\n').pop(); code ? rej(new Error(`${only}: ${err || out}`)) : res(JSON.parse(line)); });
});
const rows = await Promise.all([null, ...NAMES].map(run));
// what the app shows (main.ts liftKind)
const kind = (m) => m.offBed ? 'off' : m.peelRisk < 0.7 ? 'holds' : m.peelRisk <= 1 ? 'marginal' : m.runaway ? 'lifts'
  : m.lift < 0.05 && m.letGo < 0.1 ? 'eases' : m.lift < 0.2 && m.letGo < 0.25 ? 'slight' : 'lifts';
const plate = rows[0];
console.log(`room ${process.env.ROOM || 24.2} °C, ${process.env.RES || 'normal'}, CAL ${process.env.CAL || '{}'}`);
console.log(`Whole plate: app says ${kind(plate)} (peel risk ${plate.peelRisk.toFixed(2)}, lift ${plate.lift.toFixed(2)} mm, let go ${(100 * plate.letGo).toFixed(0)}%), print ${plate.printMin} min, chamber ${plate.chamber.toFixed(0)} °C`);
console.log('\n| Piece | On the plate: lift / let go / peel load | Ends minus middle after | On its own: app says (peel risk) | lift / let go | print |\n|---|---|---|---|---|---|');
for (const name of NAMES) {
  const p = plate.pieces.find((q) => q.name === name), a = rows.find((x) => x.only === name);
  console.log(`| ${name} | ${p.lift.toFixed(2)} mm / ${(100 * p.letGo).toFixed(0)}% / ${p.use.toFixed(2)} | ${p.ends >= 0 ? '+' : ''}${p.ends.toFixed(2)} mm | ${kind(a)} (${a.peelRisk.toFixed(2)}) | ${a.lift.toFixed(2)} mm / ${(100 * a.letGo).toFixed(0)}% | ${a.printMin} min |`);
}
