// The whole calibration sequence, one step after another, for an unattended night (here or on a rented VM):
//   1. study-fast       sensitivity.ts at fast, with the Morris screening and the candidate prints (a cheap screen)
//   2. study-normal     sensitivity.ts at normal, round WarpSim's defaults: the slopes the refit chooses settings by
//   3. refit            refit.ts over the settings that study pins down, every pass scored at normal and at fine
//                       and fitted to both, held out ASA3 and PLA1's plate
//   4. refit-b          the same with other pieces held out (ASA4, PETG2's bar): does the fit hold either way?
//   5. resolution       resolution.ts on the refit's best: fast, normal and fine side by side
// Refits fit normal and fine together, never one resolution alone: WarpSim's pieces still move about 0.06 mm rms
// between resolutions, and a refit at fast alone fitted fast's own grid error (tried 2026-12-12: better at fast,
// worse at normal and on the held-out pieces).
// Run from the repo root:   npx vite-node calibration/compute/overnight.ts
// Options (environment): FROM_STEP=refit (start there; earlier steps' outputs must exist), ONLY_STEP=...,
//   EVALS=200 (each refit's budget), THREADS, DRAWER=<project.3mf>; anything else is passed on to the steps.
// Every pass is cached (pool.ts), so running this again after a stop, a crash or a reboot replays what was done in
// seconds and carries on. Progress: results/overnight-status.json (rewritten after every step, for whatever is
// watching) and results/overnight.log (every step's output).
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeVersion, RESULTS } from './pool';

const HERE = dirname(fileURLToPath(import.meta.url)), ROOT = resolve(HERE, '../..');
const R = (f: string) => join(RESULTS, f);
const D = process.env.DRAWER ? '-drawer' : ''; // the outputs' names with the drawer included
interface Step { name: string; script: string; env: Record<string, string>; makes: string }
const EVALS = process.env.EVALS || '200'; // about 3 h per refit at normal + fine on 16 threads
const STEPS: Step[] = [
  { name: 'study-fast', script: 'sensitivity.ts', env: { RES: 'fast', MORRIS: '10', DESIGN: '1' }, makes: `sensitivity-fast${D}.json` },
  { name: 'study-normal', script: 'sensitivity.ts', env: { RES: 'normal' }, makes: `sensitivity-normal${D}.json` },
  { name: 'refit', script: 'refit.ts', env: { RES: 'normal,fine', EVALS, HOLDOUT: 'ASA3,PLA1:plate' }, makes: `refit-normal+fine${D}.json` },
  { name: 'refit-b', script: 'refit.ts', env: { RES: 'normal,fine', EVALS, HOLDOUT: 'ASA4,PETG2:bar', TAG: `normal+fine${D}-b` }, makes: `refit-normal+fine${D}-b.json` },
  { name: 'resolution', script: 'resolution.ts', env: { FROM: R(`refit-normal+fine${D}.json`) }, makes: 'resolution.md' },
];

const status = { code: codeVersion(), started: new Date().toISOString(), steps: [] as { name: string; started: string; ended?: string; minutes?: number; exit?: number | null; makes: string }[], state: 'running' as string };
const save = () => writeFileSync(R('overnight-status.json'), JSON.stringify(status, null, 1));
const log = (s: string) => { appendFileSync(R('overnight.log'), s); process.stdout.write(s); };

function run(step: Step): Promise<number | null> {
  return new Promise((done) => {
    const p = spawn(process.execPath, [join(ROOT, 'node_modules/vite-node/vite-node.mjs'), join(HERE, step.script)], { cwd: ROOT, env: { ...process.env, ...step.env } });
    p.stdout.on('data', (d) => log(d.toString()));
    p.stderr.on('data', (d) => log(d.toString()));
    p.on('exit', done);
  });
}

(async () => {
  let go = !process.env.FROM_STEP;
  for (const step of STEPS) {
    if (process.env.FROM_STEP === step.name) go = true;
    if (!go || (process.env.ONLY_STEP && process.env.ONLY_STEP !== step.name)) continue;
    const st = { name: step.name, started: new Date().toISOString(), makes: step.makes } as (typeof status.steps)[number];
    status.steps.push(st); save();
    log(`\n=== ${st.started} ${step.name} ===\n`);
    const t0 = Date.now(), exit = await run(step);
    Object.assign(st, { ended: new Date().toISOString(), minutes: +((Date.now() - t0) / 60000).toFixed(1), exit });
    if (exit !== 0 || !existsSync(R(step.makes))) {
      status.state = `failed at ${step.name} (exit ${exit})`; save();
      log(`=== ${step.name} failed (exit ${exit}); run again to carry on from the cache ===\n`);
      process.exit(1);
    }
    save();
  }
  status.state = 'done'; save();
  log(`\n=== done ${new Date().toISOString()} ===\n`);
})();
