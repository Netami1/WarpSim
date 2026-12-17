# Radiation through sparse infill

The question is whether a wider core lets enough heat pass by radiation to reduce
the extra curl predicted for thick plates. The [experiment](../src/sim/radiation.ts)
is off by default. It adds direct heat exchange between inner skins during printing
and cooldown. All other heat transfer, creep settings and bed conditions stay fixed
within each comparison.

## Findings (2026-12-16)

Keep the defaults. Radiation gives a small improvement on the nine sparse
thickness plates and makes the overall fit slightly worse. Most of the improvement
in the combined trial was already present with [Maxwell alone](maxwell.md).

RMS error in mm at normal resolution, one vote per piece. The 3–5 mm column
includes the two PETG copies and PLA4. The final column is mean flattening
between PETG copies at 3–5 mm, measured at +0.090 mm. The Maxwell trial uses
65% at the original time, 25% at ten times that time and 10% elastic.
See the [signed predictions for every piece](radiation-study.csv).

| Trial | All 27 | ASA | PLA | PETG | 3–5 mm | PETG change |
|---|---:|---:|---:|---:|---:|---:|
| Original | 0.1105 | 0.1221 | 0.1127 | 0.0946 | 0.0786 | +0.220 |
| Screened | 0.1114 | 0.1263 | 0.1065 | 0.0957 | 0.0762 | +0.209 |
| Open | 0.1191 | 0.1439 | 0.1028 | 0.0957 | 0.0728 | +0.193 |
| Maxwell | 0.1561 | 0.2128 | 0.1065 | 0.0958 | 0.0442 | +0.152 |
| Screened + Maxwell | 0.1592 | 0.2183 | 0.1035 | 0.0977 | 0.0422 | +0.144 |
| Open + Maxwell | 0.1679 | 0.2331 | 0.1030 | 0.1000 | 0.0417 | +0.133 |

The screened model with and without Maxwell flagged all nine observed lifts.
Three were marginal warnings with Maxwell and two without. For both models,
seven of twelve pieces that stayed down were called down, four close and one
lifting. Only the two screened variants were rerun on the lift suite.

The 4 mm plate came out flatter than the 3 mm plate by 0.070 mm (warm PETG),
0.060 mm (cold PETG) and 0.090 mm (PLA). Screened radiation alone still predicts
the opposite in all three runs. Even open + Maxwell only achieves 0.018, 0.016
and 0.028 mm. The 2 mm solid plates have no internal link and their RMS is
unchanged to four decimals at each creep setting. Keep the [rotated print](plate-thickness-h2d/README.md)
as an independent check before fitting the gap model to this layout.

Two additional comparisons used screened radiation with the material candidates
from the Maxwell study. PLA with the 5% spring improved from 0.1051 to 0.1006 mm
versus the spring alone, but the PLA1 bar and PLA4 solid plate still got worse
than the original. PETG with the 25% slow branch improved from 0.1116 to 0.1075 mm
versus the slow branch alone and still trailed the original. These are exploratory
comparisons on the same prints used to identify those candidates.

## Physics and limits

The earlier rough estimate added conductivity proportional to gap width throughout
the core. Here heat goes directly between the voxels at the two faces of an enclosed
vertical gap, starting when the first solid roof layer is deposited. After each
conduction step, the pair exchanges equal and opposite energy. For absolute
temperatures T1 and T2 the model uses

```text
G = σ A F (T1 + T2)(T1² + T2²) / (2/ε − 1)
Q = G Δt (T1 − T2) / [1 + G Δt (1/C1 + 1/C2)]
```

G is conductance in W/K, A is the projected open area in m², C is each node's
heat capacity in J/K, and Q is the transferred energy in joules. This is an implicit
pair update with G frozen for one time step. The [parallel gray plate relation](https://megrad.unm.edu/Graduate/Heat/heat2024.pdf#page=11)
gives the unobstructed case. The assumed emissivity ε = 0.90 is informed by
[infrared measurements of printed ABS and PLA](https://www.osti.gov/servlets/purl/1341825/#page=10).
It is not a measured hemispherical emissivity of these specific filaments.

- **Screened** uses the [direct view factor for equal coaxial disks](https://dl.tufts.edu/downloads/rj430g491?filename=m900p618c.pdf#page=103)
  as an approximation for F. The diameter is estimated as line width × (1 − fill) / fill,
  or 3.78 mm at 0.42 mm line width and 10% infill.
- **Open** sets F to 1 over the same open area. This is a deliberately generous
  direct-exchange comparison. Both cases omit radiation absorbed and re-emitted
  by the gyroid walls, oblique paths between different columns and external radiation.
  Neither resolves the actual gyroid. Skin temperatures are voxel averages.

For a 50 °C mean temperature and 90% open area, the linearized unobstructed
conductance per gross area is 5.64 W/(m² K). The equivalent conductivity below
is G times the gap divided by gross area, for comparison with conduction only.

| Gap | Screened F | Screened equivalent W/(m K) | Open equivalent W/(m K) |
|---|---:|---:|---:|
| 1 mm | 0.593 | 0.00334 | 0.00564 |
| 2 mm | 0.363 | 0.00409 | 0.01127 |
| 3 mm | 0.233 | 0.00394 | 0.01691 |

The wider gap increases the relative importance of radiation only while the
two skins can still see each other. In the screened approximation the additional
equivalent conductivity levels off around 2 mm. That trend depends on the chosen
geometry. It has not been measured in a gyroid.

## Reproduce

Run `npx vite-node calibration/compute/radiation-study.ts` at the repo root.
It writes JSON and CSV in the [compute results directory](compute/README.md).
Set FOLLOWUP=1 to run only the five additional PLA and PETG checks.
For the two screened lift checks in PowerShell:

```powershell
$env:CALIB = '{"infillEmissivity":0.9}'
$env:MAXWELL = $null
node calibration/verdict.mjs
$env:MAXWELL = '[{"weight":0.65,"tau":1},{"weight":0.25,"tau":10}]'
node calibration/verdict.mjs
$env:CALIB = $null
$env:MAXWELL = $null
```
