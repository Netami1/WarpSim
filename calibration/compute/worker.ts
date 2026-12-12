// One worker of the pool (pool.ts starts as many as there are cores): reads jobs, one JSON line each, from stdin,
// runs each as calibration/fit-core.ts's evalRun and answers with one line per job, marked so the simulation's own
// output can't be taken for an answer. Started by pool.ts; not run by hand.
import { createInterface } from 'node:readline';
import { evalRun, prepareDrawer, type Overrides, type Res, type RunOptions } from '../fit-core';

export const MARK = '@@job ';
interface Job { key: string; run: string; ov: Overrides; res: Res; opts: RunOptions }

const rl = createInterface({ input: process.stdin });
let chain = Promise.resolve();
rl.on('line', (line) => {
  if (!line.trim()) return;
  chain = chain.then(async () => {
    const job: Job = JSON.parse(line);
    const t0 = Date.now();
    try {
      await prepareDrawer(job.opts);
      const rows = evalRun(job.run, job.ov, job.res, job.opts);
      process.stdout.write(`${MARK}${JSON.stringify({ key: job.key, rows, secs: (Date.now() - t0) / 1000 })}\n`);
    } catch (e) {
      process.stdout.write(`${MARK}${JSON.stringify({ key: job.key, error: String((e as Error)?.stack ?? e) })}\n`);
    }
  });
});
rl.on('close', () => chain.then(() => process.exit(0)));
process.stdout.write(`${MARK}${JSON.stringify({ ready: true })}\n`);
