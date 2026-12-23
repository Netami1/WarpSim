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

- `--case`: `gridfinity` (the 4×2×4U sample on X1 Carbon with Bambu ABS and textured PEI),
  `leg-nobrim`, `leg-brim5` (append `-60C` for a 60 °C bed), or a generated control:
  `post-8x8x30`, `post-8x8x120`, `post-8x8x180`, `post-16x16x30`, `plate-150x150x3`, `mixed-2-parts` (`cases.ts`).
- `--mode`: `optimize`, `simulate` (main run beside its removal sweep, as the page does), `quick` (one
  optimizer run), `full` (one Simulate main run).
- `--variant`: `new`, `base` (the switch back: `earlySweep.byMechanics = false`) or `alternate`.
- `--workers`: pool size (default: the page's, half the hardware threads, at most 8).

Each run prints the user-visible marks (baseline scored, best found, changes ranked, done), peak RSS,
how many seconds ran with 0..N workers busy, per job type the worker time, queue time and summed
counters, and the outcome, so baseline and candidate can be checked for identical results. `--out`
also keeps every job's queue, start and end time and the unrounded Optimize result in `fullResult`.
To compare revisions, use the same harness and `--variant new` on both revisions. The `base` switch
only changes early sweep reuse within one revision.

In the page, add `?perf` to the address (or use the dev server) to record the pool's jobs:
`__warpsimPerf.trace()` in the console; `__warpsimPerf.earlySweep.byMechanics = false` switches back.
`__warpsimPerf.optimize(settings, keys, byMechanics, onlyObjectName)` runs Optimize on the loaded plate
with the page's own pool and returns the same marks; `export-case.ts` writes a case's settings and ticked
keys as JSON for it, so the browser runs the search the harness runs:

```sh
npx vite-node scripts/perf/export-case.ts -- --case leg-nobrim --out leg-nobrim.json
```

## WebGPU comparison

Run the actual FDM worker in an isolated Chrome profile served on localhost. No cross-origin
isolation or special GPU flags are needed. Set CHROME to the executable path outside the
default Windows installation. A hardware adapter is needed to measure acceleration.

```powershell
$env:GPU_NORMAL = "1"
node node_modules/vite-node/vite-node.mjs scripts/perf/gpu/benchmark.ts
```

The default cases cover a 120 mm post, a broad flat plate and a mixed two-part plate.
GPU_CASES takes a comma-separated list of the case IDs above. Simulate defaults to Normal
resolution in this harness. Set GPU_NORMAL=0 to use the case default. GPU_OPTIMIZE=1 runs the full search at Fast resolution.
GPU_AUTO_ONLY=1 skips the CPU reference. GPU_LOSS=1 destroys the worker's test device
after the first submission to exercise CPU recovery. Unset it for normal comparisons.

Check the gpu (preconditioner builds), cpu (CPU runs) and fallback (retries) counters
to see which path ran. Compare contact states and maximum absolute displacement
component differences in mm. Times include worker startup and GPU setup. Simulate
measures the main job alone. Optimize includes its removal sweep and uses eight workers.
