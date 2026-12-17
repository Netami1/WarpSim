# Calibration compute: the sensitivity study and the refit

Scripts that score WarpSim against every scanned calibration piece many times over, in parallel, to answer two
questions: which of WarpSim's settings the scans actually pin down, and what those settings should be. They use
the same runs and measurements as [joint-fit.ts](../joint-fit.ts) (both in [fit-core.ts](../fit-core.ts)).

| Script | What it does |
|---|---|
| `maxwell-study.ts` | [Generalized Maxwell comparison](../maxwell.md). Scores the default and seven variants by material, holding out whole prints and grouping the two PETG copies for a second check. |
| `radiation-study.ts` | [Heat exchange across infill](../radiation.md). Compares three radiation assumptions with two creep models. FOLLOWUP=1 runs the material-specific checks separately. |
| `bridge-study.ts` | [First bridge over gyroid](../bridge.md). Varies timing, fan, deposited mass, stiffness and axial strain for five measured PLA and PETG print jobs. |
| `layer-study.ts` | [Layer temperatures and creep](../layer-history.md). Compares five ways of tracking print history on the same mechanical mesh and records simulation time. |
| `layer-study.ts` with MOMENTS=1 | [Layer bending moments](../moments.md). Compares the corrected default and two moment models with a separate layer-history control. |
| `cooldown-study.ts` | [Loss of restraint during cooldown](../cooldown.md). Compares warm and cold PETG removal on a shared trajectory and records through-thickness creep. |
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
  normal. *Since fixed for the most part: see below.*

The full tables are in `results/sensitivity-fast.md` after a run.

## Making the grids agree (2026-12-12)

Five causes, each found by forcing one grid size while holding the others (fixed in `src/sim/`):

1. **Each voxel holds its layers' state as one.** A voxel's creep state locks in at its last layer, so a thick voxel
   averages layers laid down minutes apart. The 3 mm PETG plate curled -0.77 mm with one layer per voxel, -0.69 with
   four and -0.59 with six, while the real plate thickness (3.0, 3.2, 3.6 mm) made no difference. FDM grids now keep
   at most 3 layers in a voxel (`MAX_LAYERS_PER_VOXEL`, dz 0.6 mm at 0.2 mm layers) and allow flatter bricks (aspect
   up to 12) to pay for it. This is why the plates curl more than before: the coarse grids were under-predicting them.
2. **The first slab was timed as the first layer.** Every layer in the bottom voxel ran at first-layer speed, so the
   print time hung on dz (9069, 8232, 7301 s at dz 1.0, 0.8, 0.6). Each layer is now timed from its own volume.
3. **Shells and infill in one voxel conducted heat in parallel.** Up through the part they are in series; the
   vertical conductance now adds each half-voxel's layers as resistances in series. Solid parts were already fine;
   10% infill wasn't.
4. **Voxels are in or out by their centre.** A 3 mm plate on a 1.2 mm grid came out 2.4 or 3.6 mm column by column,
   and the 4 mm rib of ASA5 was 0, 2.65 and 5.6 mm wide at fast, normal and fine. The voxelizer now casts several
   rays a column and keeps each voxel's covered fraction (`occ`) and covered height (`zLo`/`zHi`): it is in if a fifth
   of it is covered, and its mass, heat capacity, convecting faces and bed contact scale with what is covered.
5. **The measurement read the mesh, not the part.** `fit-core` read heights at nodes, which can sit up to a voxel
   outside the outline. It now samples every millimetre over each piece's real outline (`rect`).

The thin explicit steps in partly covered voxels are stepped point-implicitly so they don't shrink the time step.
`test/sim/resolution.test.ts` holds the rib's width, the print time, the layer cap and a lone PETG plate's curl
(fast against normal within 0.03 mm) to it.

| Piece | Scan | before: fast | normal | fine | after: fast | normal | fine |
|---|---|---|---|---|---|---|---|
| ASA1 bar | -0.530 | -0.508 | -0.540 | -0.513 | -0.479 | -0.458 | -0.466 |
| ASA1 block | +0.030 | +0.062 | +0.076 | +0.075 | +0.020 | +0.056 | +0.070 |
| ASA2 bar | -0.830 | -0.831 | -0.909 | -0.899 | -0.836 | -0.815 | -0.830 |
| ASA2 block | +0.110 | +0.231 | +0.240 | +0.246 | +0.228 | +0.238 | +0.242 |
| ASA3 bar | -0.730 | -0.598 | -0.704 | -0.708 | -0.629 | -0.615 | -0.617 |
| ASA3 block | +0.370 | +0.350 | +0.354 | +0.359 | +0.346 | +0.352 | +0.353 |
| ASA4 bar | -0.520 | -0.466 | -0.503 | -0.464 | -0.479 | -0.443 | -0.372 |
| ASA4 block | +0.700 | +0.426 | +0.423 | +0.420 | +0.417 | +0.418 | +0.412 |
| ASA5 flat4 | -0.490 | -0.517 | -0.491 | -0.506 | -0.533 | -0.545 | -0.547 |
| ASA5 ribbed8 | -0.320 | -0.515 | -0.390 | -0.349 | -0.324 | -0.376 | -0.355 |
| ASA5 flat8 | -0.350 | -0.170 | -0.187 | -0.162 | -0.187 | -0.180 | -0.178 |
| PLA1 bar | -0.330 | -0.229 | -0.226 | -0.216 | -0.202 | -0.202 | -0.224 |
| PLA1 plate | -0.150 | -0.210 | -0.275 | -0.326 | -0.357 | -0.359 | -0.360 |
| PETG2 bar | -0.240 | -0.146 | -0.175 | -0.144 | -0.325 | -0.269 | -0.277 |
| PETG2 plate | -0.450 | -0.388 | -0.471 | -0.684 | -0.773 | -0.780 | -0.783 |

| | before: fast | normal | fine | after: fast | normal | fine |
|---|---|---|---|---|---|---|
| move from the next coarser grid (rms, max mm) | | 0.057, 0.125 | 0.060, 0.213 | | 0.025, 0.055 | 0.021, 0.071 |
| rms vs scans (WarpSim's defaults) | 0.118 | 0.105 | 0.130 | 0.143 | 0.148 | 0.151 |
| run time (core-minutes, all 7 runs) | 0.8 | 4.6 | 9.4 | 2.7 | 5.8 | 10.9 |

- The three grids now agree to about 0.02 mm rms, and fine no longer scores worse than normal. **The fit to the
  scans got worse** (0.105 to 0.148 mm at normal), mostly because the converged plates curl about twice what was
  scanned (PETG -0.78 against -0.45, PLA -0.36 against -0.15). The defaults were tuned by hand on the old grids'
  under-prediction, so they need a refit (`overnight.ts`) before the app's numbers are better than before; this
  change doesn't retune them.
- **Fast costs about 3x what it did** (flat bricks need about twice the solver iterations and the thinner slabs a
  shorter thermal step); normal and fine about 1.2x. The timings in *Time* above are from before.
- **Still mesh-dependent: peeling.** The peel bond carries an end's pull within about 1.7 mm, under one voxel, so the
  pull a peel is judged on grows as the grid shrinks. That is the ASA4 bar (-0.48, -0.44, -0.37: 1%, 10% and 28% of
  its ends let go) and some of the ASA1 block. It needs a peel criterion on energy rather than peak pull. The PETG
  bar at fast (0.055 off) and the ASA5 rib (0.05 spread) are what is left otherwise. Keeping coarse slabs with a
  layer-resolved creep state inside each voxel would win back fast's speed.
