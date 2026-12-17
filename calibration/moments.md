# Bending moments inside coarse FDM elements

**Keep the empty-layer fix. Leave moment integration off by default.** Both
moment comparisons slightly increased RMS error, and neither reproduced the
measured flattening of the thicker plates. Resolving layer histories still
costs considerably more than the mechanical correction itself.

## Results

RMS errors in mm. Time is mean elapsed seconds per print under parallel load.

| Variant | All 27 | ASA 11 | PLA 6 | PETG 10 | Sparse 9 | Seconds |
|---|---:|---:|---:|---:|---:|---:|
| Before fix, historical | 0.1105 | 0.1221 | 0.1127 | 0.0946 | 0.0786 | — |
| Corrected base | 0.1102 | 0.1113 | 0.1153 | 0.1059 | 0.0954 | 48.0 |
| Geometry | 0.1114 | 0.1128 | 0.1148 | 0.1078 | 0.0967 | 50.0 |
| Separate histories | 0.1149 | 0.1263 | 0.1190 | 0.0979 | 0.0964 | 65.0 |
| Separate histories and moments | 0.1154 | 0.1244 | 0.1186 | 0.1023 | 0.0980 | 66.2 |

The fix made the ASA5 flat 8 mm prediction more negative (−0.179 to −0.288 mm,
scan −0.350 mm) and improved the ASA group enough to offset the higher PETG
and PLA errors. The corrected thickness predictions match the earlier
empty-pass control to six decimal places. The historical timings used a
different worker count and are excluded from the comparison.

The geometry correction took 4.2% more time than base. Adding moments to the
separate histories took 1.9% more time than those histories alone. These small
timing differences are estimates from one pass. Build time rose from 22.2 to
23.5 s and from 23.2 to 25.0 s respectively. For PETG3, all four runs used
13,223 elements and 16,702 nodes and modeled 191.56 minutes of printing.

The separate on-bed check (`node calibration/verdict.mjs`, corrected default
only) flagged all 9 observed lifts, including 2 marginal warnings. Of 12
pieces that held, 6 were called down, 5 marginal and 1 lifting (ASA1 block).
The scan RMS alone does not capture those false alarms.

### Do thicker plates flatten?

The entries are signed differences from the 3 mm plate in mm. Positive means
flatter. The largest change from adding moments to separate histories on any
of the nine sparse plates was 0.0068 mm, on warm PETG at 4 mm.

| Print | Thickness | Scan | Corrected base | Geometry | Separate histories | Histories and moments |
|---|---:|---:|---:|---:|---:|---:|
| PETG warm | 4 | +0.070 | −0.037 | −0.045 | −0.032 | −0.038 |
| PETG warm | 5 | +0.140 | −0.024 | −0.029 | −0.030 | −0.032 |
| PETG cold | 4 | +0.060 | −0.014 | −0.017 | −0.013 | −0.015 |
| PETG cold | 5 | +0.150 | −0.012 | −0.014 | −0.014 | −0.015 |
| PLA | 4 | +0.090 | −0.007 | −0.011 | −0.006 | −0.008 |
| PLA | 5 | +0.120 | +0.011 | +0.009 | +0.002 | +0.001 |

One independent clue is the change between the two PETG runs. The 5 mm plate
flattened by 0.100 mm in the scans. The corrected model predicts 0.240 mm and
the separate histories with moments predict 0.245 mm. Testing loss of bed
restraint during cooldown is a useful next step. The audible release on
rotated run 3c does not establish a specific release time or explain the
warm thickness discrepancy by itself.

## What changed

The default thermal solver now skips deposition where the physical layer has
no plastic in that voxel, including roundoff at a layer boundary. Those passes
neither add heat nor increase the count used in future mixing. The print clock,
travel allowance and raster slots are unchanged. The [earlier results](layer-history.md)
use the old default. Its fictitious heating reduced the predicted curl of the
5 mm plates, concealing part of the discrepancy.

The bending changes remain experimental. This comparison uses the same 27
scanned pieces from ten prints, material constants, full solve, normal grid
and per-print removal conditions. The quantity scored is signed corner or end
height minus center height after removal. The sparse subset consists of the
3, 4 and 5 mm plates in PETG3, PETG3b and PLA4. The rotated run is outside the
dataset. No parameters were fitted.

| Column | Heat and creep | In-plane mechanics |
|---|---|---|
| base | Corrected default | Uniform within a brick |
| geometry | Corrected default | Use each layer's real plastic fraction and height for stiffness and loads. Sample shared creep at the plastic centroid. |
| slabs | Separate temperatures and Maxwell states, 1 s thermal step | Use the original brick with tangent-weighted mean loads. |
| moments | Same thermal and creep schedule as slabs | Integrate stiffness and stress-free strains over layer height. Sample solved strain at each layer centroid. |

Compare geometry against base and moments against slabs to isolate the cost and
benefit of the mechanical changes. The two layer-history runs solve mechanics
at each completed 0.6 mm slab, with three 0.2 mm layers per brick. All four
variants retain the calibrated stress-free birth stages and same FE topology.

## Mechanics

Let z range from −1 to +1 through a brick. Its horizontally averaged in-plane
strain is **e₀ + z e₁**, where e₀ is the mean of the two face strains and e₁
is half their difference. The code replaces just the plane-stress contribution
of these modes in the existing Wilson brick. For each layer covering [a,b]
its mean z is (a+b)/2 and its mean z² is ((a+b)/2)² + (b−a)²/12. Clipping to
the actual occupied interval matters for partial skins. Plastic fill already
includes the occupied height fraction.

With brackets denoting stiffness-weighted averages, the membrane stiffness
stays fixed. The new membrane-to-bending coupling is proportional to ⟨z⟩ and
the bending stiffness correction to ⟨z²⟩ − 1/3. The stress-free load includes
⟨z e*⟩, so equal and opposite layer strains can cause pure bending. The code
stores its covariance part separately so removing uniform shrinkage also
removes its moment about the element center. Both corrections act during
printing, cooldown, the end-of-print peel check and release.

This is a reduced in-plane correction. Other strain modes retain the original
brick stiffness, and the projected end-of-print modulus and mean load for the
peel check are retained. The layer-history branch uses local softened weights
for the moment at that check. No new FE displacement unknowns are introduced.

## Reproduce

Use a fresh results directory for timings. The pool caches completed jobs.

```powershell
$env:MOMENTS = '1'
$env:RESULTS = 'calibration/compute/_work/moment'
$env:THREADS = '8'
& .\node_modules\.bin\vite-node.cmd calibration/compute/layer-study.ts
```

[Individual predictions](moment-study.csv) and [simulation timings](moment-times.csv)
are from a single interleaved pass with eight parallel workers. Durations
are elapsed seconds per print under load, including final measurement. The
two phase columns are milliseconds. Compare runs within this pass since system
load and worker reuse affect timing. The runner checks FE counts and simulated
print time against the corrected default.
