# Performance harness

Times Simulate and Optimize the way the page runs them: the same worker code on Node worker threads
(`nodeWorker.ts`), the same pool and queue (`src/sim/pool.ts`) and the same optimizer, with the
development counters of `src/sim/perf.ts` (solves, PCG iterations, multigrid builds, thermal steps,
build stages) returned with every job.

```sh
# the Leg shell project is private: point at a local copy (it is never copied into the repo)
export WARPSIM_LEGSHELL=/path/to/leg-shell-project.3mf
npx vite-node scripts/perf/run.ts -- --case leg-nobrim --mode optimize --variant alternate --repeat 4 --out results.json
```

- `--case`: `leg-nobrim`, `leg-brim5` (append `-60C` for a 60 °C bed), or a generated control:
  `post-8x8x30`, `post-8x8x120`, `post-8x8x180`, `post-16x16x30`, `plate-150x150x3`, `mixed-2-parts` (`cases.ts`).
- `--mode`: `optimize`, `simulate` (main run beside its removal sweep, as the page does), `quick` (one
  optimizer run), `full` (one Simulate main run).
- `--variant`: `new`, `base` (the switch back: `earlySweep.byMechanics = false`) or `alternate`.
- `--workers`: pool size (default: the page's, half the hardware threads, at most 8).

Each run prints the user-visible marks (baseline scored, best found, changes ranked, done), peak RSS,
how many seconds ran with 0..N workers busy, per job type the worker time, queue time and summed
counters, and the outcome, so baseline and candidate can be checked for identical results. `--out`
also keeps every job's queue, start and end time.

In the page, add `?perf` to the address (or use the dev server) to record the pool's jobs:
`__warpsimPerf.trace()` in the console; `__warpsimPerf.earlySweep.byMechanics = false` switches back.
`__warpsimPerf.optimize(settings, keys, byMechanics, onlyObjectName)` runs Optimize on the loaded plate
with the page's own pool and returns the same marks; `export-case.ts` writes a case's settings and ticked
keys as JSON for it, so the browser runs the search the harness runs:

```sh
npx vite-node scripts/perf/export-case.ts -- --case leg-nobrim --out leg-nobrim.json
```
