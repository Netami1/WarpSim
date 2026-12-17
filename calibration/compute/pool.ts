// Runs many calibration passes in parallel and remembers every answer.
// A pass is one set of overrides (calibration, material, process) scored on every scanned run (fit-core.ts). Each
// run of each pass is one job, handed to a pool of worker processes (THREADS of them, default one per core). Each
// answer is appended to results/cache.jsonl the moment it arrives, keyed by the job and by the code it ran on (the
// simulation's source and fit-core.ts, and a hash of any uncommitted change under src/), so a run that is stopped
// or a machine that is taken away (a spot VM) loses only the jobs in flight: start it again and it carries on.
import { spawn, execSync, type ChildProcess } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';
import { rms, runIds, type Overrides, type Res, type Row, type RunOptions } from '../fit-core';

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, '../..');
const MARK = '@@job ';
export const RESULTS = process.env.RESULTS || join(HERE, 'results');

/** JSON with object keys sorted, so equal overrides make equal keys. */
export const canon = (v: any): string =>
  v && typeof v === 'object' && !Array.isArray(v)
    ? `{${Object.keys(v).sort().filter((k) => v[k] !== undefined).map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`
    : JSON.stringify(v);
const sha = (s: string) => createHash('sha1').update(s).digest('hex').slice(0, 16);
const maxwellVersion = sha(readFileSync(join(ROOT, 'calibration/maxwell.ts'), 'utf8').replace(/\r\n/g, '\n'));
const bridgeVersion = sha(readFileSync(join(ROOT, 'calibration/bridge.ts'), 'utf8').replace(/\r\n/g, '\n'));
const cooldownVersion = sha(readFileSync(join(ROOT, 'calibration/cooldown.ts'), 'utf8').replace(/\r\n/g, '\n'));

/**
 * The code a result belongs to: what the simulation runs, not the commit, so a commit that only touches these
 * scripts keeps the cache. The git tree of src/ and the content of fit-core.ts, plus a hash of uncommitted changes.
 */
export function codeVersion() {
  try {
    const tree = execSync('git rev-parse HEAD:src', { cwd: ROOT }).toString().trim().slice(0, 10);
    const core = sha(readFileSync(join(ROOT, 'calibration/fit-core.ts'), 'utf8').replace(/\r\n/g, '\n')).slice(0, 8);
    const diff = execSync('git diff HEAD -- src', { cwd: ROOT, maxBuffer: 1 << 28 }).toString();
    // git diff omits new solver modules until they are staged.
    const added = execSync('git ls-files --others --exclude-standard -z -- src', { cwd: ROOT }).toString()
      .split('\0').filter(path => path.endsWith('.ts'))
      .map(path => [path, sha(readFileSync(join(ROOT, path), 'utf8').replace(/\r\n/g, '\n'))]);
    return `src ${tree} core ${core}${diff ? ` +${sha(diff).slice(0, 8)}` : ''}${added.length ? ` new ${sha(canon(added))}` : ''}`;
  } catch {
    return process.env.CODE || 'unknown'; // no git (a copied tree): name the code yourself
  }
}

export interface PassResult { ov: Overrides; rows: Row[]; rms: number; secs: number }
interface Pending { key: string; run: string; ov: Overrides; res: Res; opts: RunOptions; done: (rows: Row[], secs: number) => void; fail: (e: Error) => void }

export class Pool {
  readonly threads: number;
  readonly code = codeVersion();
  private cache = new Map<string, { rows: Row[]; secs: number }>();
  private workers: { p: ChildProcess; busy: Pending | null; ready: boolean }[] = [];
  private queue: Pending[] = [];
  private file: string;
  private stats = { jobs: 0, cached: 0, done: 0, secs: 0, t0: Date.now(), last: 0 };

  constructor(threads = Number(process.env.THREADS) || availableParallelism()) {
    this.threads = threads;
    mkdirSync(RESULTS, { recursive: true });
    this.file = join(RESULTS, 'cache.jsonl');
    if (existsSync(this.file))
      for (const line of readFileSync(this.file, 'utf8').split('\n')) {
        if (!line) continue;
        try { const r = JSON.parse(line); if (r.code === this.code) this.cache.set(r.key, { rows: r.rows, secs: r.secs }); } catch { /* a line cut short by a stop */ }
      }
  }

  private spawnWorker() {
    const p = spawn(process.execPath, [join(ROOT, 'node_modules/vite-node/vite-node.mjs'), join(HERE, 'worker.ts')], {
      cwd: ROOT, stdio: ['pipe', 'pipe', 'inherit'], env: { ...process.env, NODE_OPTIONS: process.env.NODE_OPTIONS || '--max-old-space-size=4096' },
    });
    const w = { p, busy: null as Pending | null, ready: false };
    createInterface({ input: p.stdout! }).on('line', (line) => {
      if (!line.startsWith(MARK)) return;
      const m = JSON.parse(line.slice(MARK.length));
      if (m.ready) { w.ready = true; this.pump(); return; }
      const job = w.busy!;
      w.busy = null;
      if (m.error) job.fail(new Error(`${job.run}: ${m.error}`));
      else {
        appendFileSync(this.file, `${JSON.stringify({ key: job.key, code: this.code, run: job.run, res: job.res, ov: job.ov, opts: job.opts, rows: m.rows, secs: m.secs, at: new Date().toISOString() })}\n`);
        this.cache.set(job.key, { rows: m.rows, secs: m.secs });
        this.stats.done++; this.stats.secs += m.secs;
        this.progress();
        job.done(m.rows, m.secs);
      }
      this.pump();
    });
    p.on('exit', (c) => { if (w.busy) w.busy.fail(new Error(`worker exited (${c}) during ${w.busy.run}`)); });
    this.workers.push(w);
  }

  private pump() {
    for (const w of this.workers) {
      if (!w.ready || w.busy || !this.queue.length) continue;
      const job = this.queue.shift()!;
      w.busy = job;
      w.p.stdin!.write(`${JSON.stringify({ key: job.key, run: job.run, ov: job.ov, res: job.res, opts: job.opts })}\n`);
    }
  }

  private progress(force = false) {
    const s = this.stats, now = Date.now();
    if (!force && now - s.last < 15000) return;
    s.last = now;
    const left = s.jobs - s.cached - s.done, per = s.done ? (now - s.t0) / 1000 / s.done : 0;
    console.error(`[pool] ${s.done + s.cached}/${s.jobs} jobs (${s.cached} from the cache), ${((now - s.t0) / 60000).toFixed(1)} min` +
      (s.done ? `, about ${((left * per) / 60).toFixed(0)} min left` : ''));
  }

  private job(run: string, ov: Overrides, res: Res, opts: RunOptions): Promise<{ rows: Row[]; secs: number }> {
    const key = sha(canon({ run, ov, res, opts, maxwell: opts.spectrum ? maxwellVersion : undefined,
      bridge: opts.bridge ? bridgeVersion : undefined, release: opts.release ? cooldownVersion : undefined }));
    this.stats.jobs++;
    const hit = this.cache.get(key);
    if (hit) { this.stats.cached++; return Promise.resolve(hit); }
    if (this.workers.length < this.threads) this.spawnWorker();
    return new Promise((done, fail) => { this.queue.push({ key, run, ov, res, opts, done: (rows, secs) => done({ rows, secs }), fail }); this.pump(); });
  }

  /** Score each set of overrides on every run (or `runs`), in parallel. */
  async passes(list: Overrides[], res: Res, opts: RunOptions = {}, runs = runIds(opts)): Promise<PassResult[]> {
    const out = await Promise.all(list.map(async (ov) => {
      const parts = await Promise.all(runs.map((r) => this.job(r, ov, res, opts)));
      const rows = parts.flatMap((p) => p.rows);
      return { ov, rows, rms: rms(rows), secs: parts.reduce((a, p) => a + p.secs, 0) };
    }));
    this.progress(true);
    return out;
  }

  close() { for (const w of this.workers) w.p.stdin!.end(); }
}
