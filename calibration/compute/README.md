# Calibration compute: the sensitivity study and the refit

Scripts that score WarpSim against every scanned calibration piece many times over, in parallel, to answer two
questions: which of WarpSim's settings the scans actually pin down, and what those settings should be. They use
the same runs and measurements as [joint-fit.ts](../joint-fit.ts) (both in [fit-core.ts](../fit-core.ts)).

| Script | What it does |
|---|---|
| `sensitivity.ts` | Each setting a step up and down: the slopes of every piece, which settings the scans pin down, which trade off, which are free. Optional Morris screening (non-linearity) and candidate test prints (which would pin down most). |
| `refit.ts` | CMA-ES over the pinned settings, at one resolution or several at once, a gentle pull back to the defaults, some pieces held out to check for over-fitting. |
| `resolution.ts` | The same settings at fast, normal and fine: how much of a prediction is the grid. |
| `overnight.ts` | All of the above in order, unattended, with a status file for a watcher. |
| `pool.ts`, `worker.ts` | The parallel runner: one worker process per core, one job per run, every answer cached. |
| `params.ts`, `linalg.ts` | The settings varied (in steps of x1.25, or a fixed amount), and small matrix helpers. |

Each script lists its options at the top. Outputs go to `results/` (git-ignored): a `.md` report and a `.json`
of everything behind it per script, `cache.jsonl` (every job's answer), `overnight-status.json` and
`overnight.log`.

## Running

From the repo root:

```
npx vite-node calibration/compute/overnight.ts
```

or one step at a time (`RES=fast npx vite-node calibration/compute/sensitivity.ts`, then `refit.ts`, ...).

**Stopping and starting again is free.** Every job's answer is written to `results/cache.jsonl` the moment it
finishes, keyed by the job and by the code it ran on (the simulation's source under `src/` and `fit-core.ts`, plus
any uncommitted change under `src/`; a commit that only touches these scripts keeps the cache). Start a script again and what it had done comes back from the cache in seconds; only the jobs
that were running when it stopped are lost. The refit's search is seeded, so it replays the same points. A code
change starts a fresh cache (old answers stay in the file but aren't used).

**Threads:** `THREADS=n` (default: one per core). Each worker takes up to 4 GB (`NODE_OPTIONS` to change); fast
and normal runs use far less.

## Time

Measured on a 16-thread desktop:

| Step | Jobs | Time |
|---|---|---|
| One joint-fit pass (7 runs, one after another) | 7 | 33 s fast, 107 s normal |
| Study at fast (34 settings, Morris 10, 8 candidates) | 3,125 | 39 min |
| Refit at fast (10 settings, 231 passes) | 1,617 | 22 min |

Jobs are independent, so the time falls about in proportion to cores. With 16 runs at once each is about 2.5x slower
than alone (shared memory bandwidth): a fast job took about 12 s of one thread, a normal one about 3x that. A fine job is
about 2x a normal one. So `overnight.ts` (two 200-pass refits, each pass at normal and fine) is about 6-7 hours
here: one night. A 96-192 vCPU machine would take it to about an hour, or run bigger budgets and more holdouts in a
night.

## On a rented VM

Nothing here needs credentials, and the repo is public.

1. Start a Linux machine with many cores (compute-optimised; ARM such as AWS Graviton runs Node fine and usually
   costs less). Spot pricing suits this: an interruption loses only the jobs in flight.
2. Set the instance to **terminate** when it shuts down, and its disk to delete on termination, so a shutdown
   ends the billing.
3. On the machine: `bash boot.sh 6` (from a clone, or fetched from the repo's raw URL). It schedules a hard
   power-off in 6 hours *first*, then installs Node and the repo.
4. `cd WarpSim && npx vite-node calibration/compute/overnight.ts`
5. Bring back `calibration/compute/results/` (scp, or commit the `.md` reports to a branch).

A spend limit: AWS Budgets only sends alerts (hours behind), it doesn't stop anything by itself. The hard limits
are the power-off timer from `boot.sh`, a one-time spot request that terminates on interruption, and a small
number of instances.

## What the first study found (fast, 2026-12-12, code df02c1a)

- The 15 scanned pieces pin down **9 independent combinations** of the 34 settings. About 20 settings are
  essentially free: the scans can't tell what they should be. More scans of new kinds of piece are worth more than
  more compute.
- Best pinned: ASA's `tSolid`, `creepDecadeK`, ASA's `cte`, `passiveChamberGain`, `shrinkScale`. `shrinkScale`
  and ASA's `cte` trade off strongly (only their product is seen on the ASA pieces; PLA and PETG tell them apart a
  little).
- Free (spread over 0.9): `creepScale`, the relaxation settings, `hVent`, `fanDecayMm`, `plateResistance`,
  `hBedContact`, `adhesionBedPower`, every material's `E` and the PLA/PETG adhesion.
- Most effects bend or interact (Morris σ about μ* or more), so a global search (the refit) is the right tool
  rather than a straight-line fit. A straight-line fit to the slopes would reach 0.074 mm from 0.118 (fast).
- None of the 8 candidate test prints modelled (other beds, taken off hot, swapped filaments) would pin down a free
  setting on its own; the PLA and PETG plates at another bed temperature add the most.
- **A refit at fast doesn't carry over.** Fitting the 10 pinned settings at fast took the fitted pieces from 0.125 to
  0.107 mm, but the held-out pieces got worse (0.085 to 0.093), and at normal the fit was worse than the defaults
  (0.105 to 0.119 mm all, held-out 0.074 to 0.138). It was fitting fast's grid error and the pieces it could see.
  WarpSim's defaults, tuned by hand at normal, are already close to what 15 pieces can support.
- **The predictions still depend on the grid** about as much as a refit could gain: pieces move about 0.06 mm rms
  from fast to normal and again from normal to fine, and fine scores worse than normal against the scans (0.130
  against 0.105 mm; fast 0.118). The PETG plate keeps sliding as the grid gets finer (-0.39, -0.47, -0.68 mm), and
  the PLA plate with it. So `overnight.ts` fits normal and fine together, and the plates' convergence is worth
  fixing in the model before trusting a refit's numbers. The app's default is fast; the calibration was tuned at
  normal.

The full tables are in `results/sensitivity-fast.md` after a run.
