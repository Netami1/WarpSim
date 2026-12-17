# Physical layer histories on the existing mechanical grid

Historical benchmark before the empty-layer fix. The [follow-up study](moments.md)
uses the corrected default. Running the original scripts now uses that fix too.

**Keep the current default.** Resolving both temperature and creep worsened
the sparse plate error by 22% and took 73% more time across the suite. Nearly
all of the change on the sparse plates came from the heat model at 5 mm.
Increasing the mechanical solve frequency moved no sparse plate by more than
0.0011 mm once each layer already had its own history.

| Variant | All 27 RMS mm | ASA 11 | PLA 6 | PETG 10 | Sparse 9 | Mean seconds per print |
|---|---:|---:|---:|---:|---:|---:|
| Original | 0.1105 | 0.1221 | 0.1127 | 0.0946 | 0.0786 | 51.5 |
| Implicit control | 0.1142 | 0.1313 | 0.1115 | 0.0938 | 0.0782 | 45.9 |
| Layer temperatures | 0.1119 | 0.1212 | 0.1155 | 0.0983 | 0.0938 | 69.2 |
| Layer creep, solve every 0.6 mm | 0.1149 | 0.1263 | 0.1190 | 0.0979 | 0.0964 | 72.6 |
| Layer creep, solve every 0.2 mm | 0.1159 | 0.1281 | 0.1207 | 0.0973 | 0.0961 | 89.0 |

The full variant improved 15 individual pieces but increased the RMS error for
every material. The time-step control also affects some ASA predictions,
especially the ASA4 bar (+0.050 mm). Small differences in the overall ranking
should therefore be treated cautiously. The large 5 mm shift on PETG and PLA
is absent from the control.

These timings are one interleaved pass with ten workers on this machine.
Mean thermal time grew from 14.1 to 33.6 s and build time from 24.4 to 43.6 s.
The extra mechanical solves cost more for tall prints. ASA1 went from 50.8 to
114.6 s, compared with 72.7 to 98.3 s for PETG3. The latter used the same
13,223 elements and 16,702 nodes throughout, with 191.56 simulated print minutes.

## Thickness trend

Positive numbers mean **flatter than the 3 mm plate**, using the signed scan
convention. All entries are differences in mm.

| Print | Thickness | Scan | Original | Layer temperatures | Full layer history |
|---|---:|---:|---:|---:|---:|
| PETG warm | 4 | +0.070 | −0.036 | −0.032 | −0.032 |
| PETG warm | 5 | +0.140 | +0.061 | −0.021 | −0.029 |
| PETG cold | 4 | +0.060 | −0.014 | −0.013 | −0.013 |
| PETG cold | 5 | +0.150 | +0.017 | −0.012 | −0.014 |
| PLA | 4 | +0.090 | −0.007 | −0.006 | −0.006 |
| PLA | 5 | +0.120 | +0.053 | +0.008 | +0.003 |

Halving the experimental time step from 1 to 0.5 s on warm PETG moved each
full-history prediction by less than 0.0007 mm. The 5 mm prediction went from
−0.3867 to −0.3874 mm against −0.230 mm scanned. This checks the direction
of the result for that print only.

### Empty slices in the last voxel

The original thermal solver uses each layer's fill for the print clock but
visits every parent voxel in the slab for each deposition pass. A 5 mm plate
ends one layer into the 4.8–5.4 mm voxel. The next two passes have zero plastic
there, yet mix in nozzle temperature with weights of 1/2 and 1/3. On this layout
they coincide with the end of the print. The same issue occurs earlier in the
2 mm plate, which has much longer to cool before the print ends.

[The empty-slice control](compute/layer-empty.ts) keeps the old grid, clock,
thermal equation and creep code. Only the mixing weights of unfilled slices
are zeroed for these flat-bottom plates. This isolates an error that happens
to improve the 5 mm fit. It cannot explain the 4 mm trend, where the warm
PETG prediction changes by just −0.0017 mm.

| 5 mm piece | Scan | Original | Skip empty heat only | Full layer history |
|---|---:|---:|---:|---:|
| PETG warm | −0.230 | −0.296 | −0.382 | −0.387 |
| PETG cold | −0.130 | −0.113 | −0.142 | −0.145 |
| PLA | −0.050 | −0.117 | −0.159 | −0.165 |

Before refitting, correct deposition for partial voxels and test the same
geometry with different numbers of layers per element. A separate mechanical
test would preserve the first moment of the layer stresses about the element
center, including the actual height of the top skin. More frequent updates to
the same mean strain do little for these plates.

## Experiment

Ten prints, 27 scanned pieces, normal resolution, full solves. These are errors on
the existing calibration set. No refit, bridge overrides, radiation or generalized
Maxwell branches. The score is the RMS error in signed ends or corners minus
center after removal, in mm. The nine sparse plates are the 3, 4 and 5 mm pieces
from PETG3, PETG3b and PLA4. PETG3 came off at 48 °C and PETG3b after 94 minutes.

| CSV column | Heat solve | Creep during printing |
|---|---|---|
| base | Original solver, mixed voxel temperatures | Original snapshot sampling and build slices |
| control | Implicit vertical conduction on the original thermal grid | Original |
| thermal | Separate 0.2 mm temperatures and thermal relaxation, projected back by plastic volume | Original |
| slabs | Same separate temperatures | Independent Maxwell states, solve at each completed voxel height |
| layers | Same separate temperatures | Independent Maxwell states, solve after each physical layer |

The thermal solver uses the existing shell and infill fractions and layer-time
model. It drops empty slices above partial voxels from heat exchange and deposition,
keeping the original scheduled overhead. Raster direction still alternates by
parent slab. Removing empty slices can change the order fractions within a layer.
The fine snapshots wait until the scheduled layer boundary. The original code
samples when the last cell is deposited. The thermal comparison includes these
differences in deposition, surface exposure, thermal mass and fan reach.

The experimental step uses a tridiagonal solve along each vertical column so
that a thin layer does not force a very short explicit time step. Boundary
losses and the local temperature are implicit, lateral neighbor temperatures
are lagged. The control estimates how much of the change comes from this scheme.

In the two independent creep runs, each deposited slice accumulates the integral
of inverse relaxation time at every thermal step during printing. The existing
single-branch exponential update uses this dose between mechanical solves.
At each solve, the layer stiffnesses add in parallel and their stress-free
strains are weighted by tangent stiffness. Each layer then updates its own
viscous and elastic strain using the element's mean in-plane strain. The two
runs retain the original cooldown slicing and minute sampling with separate
temperatures and creep states. Final release uses volume-weighted residual
strains. The calibrated birth stages stay fixed.

This resolves **history**, with limits. The mechanical element still sees one
mean strain. Opposing stresses within it cannot supply an independent bending
moment. The layer integral also cannot distinguish shrinkage early vs late
within a mechanical step. The end-of-print peel check uses projected fields.
The study retains full layer snapshots in memory for diagnosis.

## Reproduction

From the repository root in PowerShell, use a fresh results directory for
timings. The pool otherwise reuses earlier jobs.

```powershell
$env:RESULTS = 'calibration/compute/_work/layer'
$env:THREADS = '10'
& .\node_modules\.bin\vite-node.cmd calibration/compute/layer-study.ts
& .\node_modules\.bin\vite-node.cmd calibration/compute/layer-empty.ts
```

Set RUNS to a comma-separated subset of print IDs and DT to a step in seconds
to check sensitivity. DT defaults to 1 and applies only to experimental runs.
The [piece predictions](layer-study.csv) and [per-print timings](layer-times.csv)
include a check that the FE counts and scheduled print durations match the base.
Times are elapsed per job under parallel load, including voxelization, thermal
history, creep, peel, release and measurement. The thermal and build columns
are individual phases in milliseconds. Build includes the on-bed creep solves
during printing and cooldown. Job times vary with CPU load and worker reuse.
