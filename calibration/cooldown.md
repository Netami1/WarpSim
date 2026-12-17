# PETG cooldown and loss of bed restraint

**The model can match the change on the sparse plates if restraint vanishes
early. That scenario worsens the absolute fit and is hard to reconcile with
the well-adhered rotated print.** Keep the current default. Treat complete
early release as a sensitivity bound.

## Results

Signed change in corner height relative to center, cold minus warm, in mm.
The last two columns score the change on the three sparse plates and the
absolute heights across all eight scans, respectively. Lower RMS is better.

| Case | 2 mm | 3 mm | 4 mm | 5 mm | Sparse change RMS | All heights RMS |
|---|---:|---:|---:|---:|---:|---:|
| Scanned | +0.120 | +0.090 | +0.080 | +0.100 | — | — |
| Held | +0.122 | +0.243 | +0.265 | +0.254 | 0.165 | 0.114 |
| Shear fades only | +0.122 | +0.242 | +0.265 | +0.254 | 0.164 | 0.114 |
| Center first, 48–34 °C | +0.082 | +0.156 | +0.166 | +0.156 | 0.071 | 0.110 |
| Edges first, 48–34 °C | +0.096 | +0.187 | +0.201 | +0.190 | 0.103 | 0.108 |
| Center first, 48–40 °C | +0.050 | +0.094 | +0.097 | +0.089 | 0.012 | 0.125 |
| Edges first, 48–40 °C | +0.063 | +0.119 | +0.125 | +0.116 | 0.032 | 0.118 |
| Center first, 40–32 °C | +0.102 | +0.198 | +0.214 | +0.203 | 0.116 | 0.108 |
| Abrupt at 40 °C | +0.063 | +0.119 | +0.125 | +0.116 | 0.032 | 0.118 |
| Abrupt at 36 °C | +0.082 | +0.158 | +0.169 | +0.159 | 0.073 | 0.110 |

The measured change is nearly constant across thickness. In the simulations
the solid 2 mm plate responds differently from the sparse plates. The early
center-first case cuts the error on the three sparse changes by about 93%
but misses the 2 mm change by 0.070 mm. It also preserves too much of the
warm error. The 5 mm plate starts at −0.382 mm against a −0.230 mm scan and
finishes at −0.292 mm against −0.130 mm. The two offsets almost cancel when
scoring the change. Conversely, the held control finishes close to the cold
5 mm scan because it starts too curled and flattens too far.

### When some of the plate stays bonded

With the 48–40 °C release window, losing about half the area from either
direction leaves all four changes within 0.001 mm of the held case. A bonded
perimeter can still restrain a plate whose middle has detached. When the edges
let go first, the corners can still push against the bed. At the most extreme
center-first setting, only around 7% of the footprint remains bonded on this
mesh. Even then the sparse plates flatten by 0.170–0.181 mm. The observed
0.080–0.100 mm is smaller.

| Target loss, 48–40 °C | Actual area released | 2 mm | 3 mm | 4 mm | 5 mm |
|---|---:|---:|---:|---:|---:|
| Center 25% | 28% | +0.122 | +0.242 | +0.265 | +0.254 |
| Center 50% | 50% | +0.122 | +0.242 | +0.265 | +0.254 |
| Center 75% | 78% | +0.122 | +0.242 | +0.265 | +0.251 |
| Center 90% | 93% | +0.091 | +0.170 | +0.181 | +0.170 |
| Edges 50% | 50% | +0.123 | +0.243 | +0.266 | +0.254 |
| Edges 75% | 72% | +0.123 | +0.244 | +0.266 | +0.255 |
| Edges 90% | 87% | +0.124 | +0.245 | +0.267 | +0.255 |

Neither the sound during the rotated print nor the need to flex the plate
identifies the bonded fraction. The contrast between partial and complete
release is sensitive to how many rings of nodes remain, especially near the
boundary. Avoid interpreting the last ring as a measured threshold.

### Creep in the 5 mm PETG plate

The bottom-to-top viscous strain difference was −701 microstrain at the warm
checkpoint. With full restraint it moved toward zero, reaching −362 by
94 minutes. In the early center-first case it reached about −592 by 35 minutes
and then drifted back to −614 by 94 minutes. The net change dropped from
339 to 86 microstrain. Releasing the plate changes the stress driving creep,
and the plate retains more of its bend even though stress relaxation continues.
The area mean alone does not predict the corner measurement. In the 90%
edge case the strain difference ended at −430 microstrain, yet the height
change stayed within 0.001 mm of held for this piece.

### Numerical checks

Doubling the post-warm mechanical slices from 13 to 26 moved the predicted
changes by under 0.005 mm for both the held and early center-first cases.
For the 48–34 °C cases, increasing the compressive penalty fivefold moved the
changes by less than 0.0002 mm. Tightening the relative solver tolerance
tenfold in the center-first case moved them by less than 0.001 mm. The
compression-only penalty is 1% of the original bond stiffness by default.
The study records penetration and solver residuals. Contact iterations that
oscillate use a line search along the displacement update.
The CSVs collect converged runs from successive batches as the contact
iteration was refined. The repeated early and half-area center cases
changed by less than 0.0003 mm. Peak compression penetration was under
0.0012 mm across the reported trials. The maximum relative residual was
below 0.00001.

## Experiment

The target is the **difference** in signed corner height relative to the
center, cold minus warm. Positive means the corners moved up. Run 3 came off
at a reported bed temperature of 48 °C. Run 3b came off 94 minutes after the
print ended. They were separate prints. The operator heard release during
cooldown on [rotated run 3c](plate-thickness-h2d/README.md), but at 4:53 pm,
about 103 minutes after printing, the parts remained well adhered at 28 °C
and came off easily after a quick flex. The sounds cannot establish how much
area, if any, lost adhesion. This argues against complete release on that
print. Run 3c is excluded from scoring.

Each model follows the same four-plate print through both checkpoints at
normal resolution. It computes the free room-temperature shape at 48 °C
without disturbing the state used to continue to 94 minutes. The second
checkpoint uses the temperature on the simulated cooling curve at 94 minutes.
This paired sweep puts a mechanical step boundary at the warm checkpoint, so
its fully bonded control can differ slightly from independent default runs.
The simulated checkpoints were 18.08 and 94.01 minutes. The model gives
31.0 °C at the latter point. The 28 °C reading is from a different print.

Only the mechanical boundary condition changes. Heat transfer, calibration,
end-of-print peel check, release solve and geometry stay fixed. Detached
regions keep the same thermal history as the control, isolating the effect of
losing restraint. In particular this test excludes the feedback of an air gap
on heat transfer. The current default still restrains the bottom throughout
cooldown with a very weak tangential spring (one millionth of normal stiffness).

### How the model releases

- The held control uses the ordinary cooldown solve. The sliding control
  progressively removes only tangential stiffness while preserving normal
  attachment.
- For progressive release the target detached fraction grows linearly with
  falling modeled bed temperature. A square front advances from the center
  outward or from all four edges inward on each plate. Discrete rings of FE
  nodes release together. The trace reports actual detached area weighted
  by each node's share of bottom surface. These are prescribed scenarios.
  No front was measured or fitted to the scans.
- Center and edge trials sweep the full footprint from 48 to 34 °C. Early
  release runs from 48 to 40 °C, late from 40 to 32 °C. Cases ending in
  25, 50, 75 and 90 use the early window but limit the target detached area to
  that percentage. The rest stays bonded until the plate is removed. The
  two abrupt controls switch to a fully free solve at a single threshold.
- Released nodes lose tension and shear. Where the plate would push into
  the bed, one-sided compression remains until the surfaces separate.
  Contact is resolved iteratively before committing creep. At complete
  release a free plate can translate clear of the bed with no strain in
  this gravity-free model. Maxwell stress relaxation continues during free
  cooling. The numerical shift used for multigrid is removed from the
  equilibrium operator.
- The trace gives the plastic-volume-weighted mean of (εxx + εyy)/2 for
  viscous strain in bottom voxels minus the corresponding mean in top
  voxels, in microstrain. This diagnostic tracks the strain difference
  driving bending. It is neither a direct measurement nor the entire
  stress field. Release decisions use the same representative snapshot
  as the mechanical solve. Times in the trace are ends of intervals.

## Reproduction

From the repository root in PowerShell with the local dependencies installed.

```powershell
$env:RESULTS = 'calibration/compute/_work/cooldown'
$env:THREADS = '8'
& .\node_modules\.bin\vite-node.cmd calibration/compute/cooldown-study.ts
```

The [scan comparison](cooldown-study.csv) and [creep and contact traces](cooldown-trace.csv)
use the corrected empty-layer model. Set TRIALS to a comma-separated list
of case names to select specific runs. Use a separate output directory to
keep the default report.
