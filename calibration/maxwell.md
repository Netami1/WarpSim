# Generalized Maxwell creep experiment

The question is whether more than one relaxation time can keep the thick PETG plates
from flattening so much during cooldown while also reducing their warm curl. The
browser continues to use the original model. The calibration study selects the
experimental law explicitly. The individual scan and lift checks opt in via MAXWELL.

## Reproduce the first trial

From the repo root in PowerShell, with the default normal resolution and no other overrides:

```powershell
$env:MAXWELL = '[{"weight":0.65,"tau":1},{"weight":0.25,"tau":10}]'
npx vite-node calibration/joint-fit.ts
node calibration/verdict.mjs
Remove-Item Env:MAXWELL
```

Run both commands without MAXWELL for the shipped reference. For the single-branch
control use `[{"weight":1,"tau":1}]`. The experimental integrator evaluates the
exponential directly. The original floors its gain at 0.001 for very large doses.

Each branch gets a fraction of the instantaneous stiffness and a multiplier on the
existing temperature-dependent relaxation time. The remaining fraction stays elastic.
The trial assigns 65% to the original time, 25% to a tenfold slower one and 10% to the
equilibrium spring. These are exploratory values shared across materials. They have
not been fitted to independent stress-relaxation measurements.

The [implementation](maxwell.ts) uses a separate internal strain per branch with the
same temperature shift for both. It adds the branches' stiffness and history loads
before each solve. Only the mechanical in-plane creep calculation changes. The thermal
relaxation in thermal.ts, FE geometry, contact, and instantaneous unloading remain as
before. This approximation does not simulate recovery after removal.

## First trial at normal resolution

Signed mean corner height minus centre height on the bed face in mm. More negative
means more curl. Columns within a cell are 2, 3, 4 and 5 mm thickness, respectively.

| Run | Scanned | Original | Trial |
|---|---|---|---|
| PETG3 at 48 °C | −0.05 / −0.37 / −0.30 / −0.23 | −0.186 / −0.357 / −0.393 / −0.296 | −0.223 / −0.371 / −0.373 / −0.245 |
| PETG3b after 94 min | +0.07 / −0.28 / −0.22 / −0.13 | −0.073 / −0.130 / −0.144 / −0.113 | −0.138 / −0.208 / −0.202 / −0.124 |
| PLA4 at 34 °C | −0.17 / −0.17 / −0.08 / −0.05 | −0.098 / −0.170 / −0.176 / −0.117 | −0.106 / −0.180 / −0.157 / −0.071 |

Mean flattening between the PETG copies for 3–5 mm falls from 0.220 to 0.152 mm
against 0.090 mm measured. These are separate prints. The 2 mm plate gets worse
on both, and the warm 3 and 4 mm predictions remain nearly equal. The change cannot
explain the 0.07 mm measured difference between them.

The trial gives 0.089 mm RMS on these 12 pieces, 0.194 mm on the other 15, and
**0.156 mm on all 27**, worse than the original 0.111 mm. All four ASA bars in
ASA1–4 curl too little by 0.20–0.34 mm. The earlier PLA1 bar also loses too
much curl (−0.129 vs −0.33 mm). The verdict check still catches 9 of 9 lifts,
including three marginal warnings. Of the 12 pieces that held, seven are called
down, four close and one lifting.

## Separate effects of the spring and slow branch

Run `npx vite-node calibration/compute/maxwell-study.ts` from the repo root.
It scores eight settings on the same ten print jobs (27 pieces) at normal resolution.
It writes the per-piece predictions to `maxwell-study.csv` and the full records to
`maxwell-study.json` in the compute results directory. THREADS and RESULTS work
as in the [other studies](compute/README.md). The [rotated repeat](plate-thickness-h2d/README.md)
is reserved for checking position dependence.

All comparisons keep the instantaneous stiffness, temperature shift, thermal model,
bed and adhesion unchanged. Adding a spring or a slow branch takes that share from
the original branch. The slow time is relative to the original time at each temperature.
For the two separate lift checks use the first trial's verdict command above with
these MAXWELL values:

- Spring only: `[{"weight":0.9,"tau":1}]`
- Slow only: `[{"weight":0.75,"tau":1},{"weight":0.25,"tau":10}]`

### Results, 2026-12-16

RMS error in mm, equally weighted per piece. The last column is the mean signed
change in corner height between PETG3 and PETG3b over the 3–5 mm plates only.
The measured change was +0.090 mm. All pieces, including the 2 mm ones, count
in the RMS columns. See [per-piece results](maxwell-study.csv).

| Variant | ASA (11) | PLA (6) | PETG (10) | All (27) | PETG change |
|---|---:|---:|---:|---:|---:|
| Original | 0.1221 | 0.1127 | 0.0946 | 0.1105 | +0.220 |
| 10% spring | 0.1553 | 0.1021 | 0.1039 | 0.1270 | +0.192 |
| 25% slow at 10× | 0.1724 | 0.1209 | 0.1116 | 0.1413 | +0.177 |
| Both | 0.2128 | 0.1065 | 0.0958 | 0.1561 | +0.152 |
| 5% spring | 0.1358 | 0.1051 | 0.0962 | 0.1157 | +0.206 |
| 12.5% slow at 10× | 0.1453 | 0.1154 | 0.0968 | 0.1226 | +0.199 |
| 25% slow at 3× | 0.1387 | 0.1401 | 0.1042 | 0.1274 | +0.205 |
| Single branch at 1.5× | 0.1410 | 0.1631 | 0.1165 | 0.1380 | +0.205 |

Both isolated variants caught all nine lifts. Three of those were marginal warnings
(ASA1 bar, ASA2 bar and PETGblock2). Among the twelve pieces that stayed down,
both called seven down, four close and one lifting (ASA1 block). The extra four
controls were scored against scans only.

The spring and slow branch reduce the PETG change in different ways. For the same
three thicknesses the spring improves warm RMS from 0.066 to 0.049 mm but worsens
cold RMS from 0.098 to 0.130. The slow branch improves cold RMS to 0.024 but
worsens warm RMS to 0.098. Both together reduce RMS across these six readings
from 0.084 to 0.043 but increase the two solid 2 mm plates' RMS from 0.140 to
0.192. A single cooldown statistic would hide this tradeoff.

### How much transfers to another print?

For each print, choose the lowest RMS of the eight variants on the other prints
of that material, then score only that print. Pool the held-out errors by piece.
This checks the stability of choosing a variant. The original calibration already
used these data, so this is not independent validation of the model.

| Material | Prints | Original RMS | Selection RMS | Interpretation |
|---|---:|---:|---:|---|
| ASA | 5 | 0.1221 | 0.1221 | The original won every training split. |
| PLA | 2 | 0.1127 | 0.1134 | PLA1 picked the 10% spring, PLA4 picked both. |
| PETG | 3 | 0.0946 | 0.1158 | Two splits picked 5% spring, one picked 25% slow at 3×. |

Keeping PETG3 and PETG3b together raises PETG selection RMS to 0.1177 mm. Training
on PETG2 alone picks the 25% slow branch at 10×. Training on the thickness plates
alone picks the 5% spring. There are only two distinct PETG layouts here.

### Parameter decisions

- **ASA:** leave the current model alone. None of these changes improved its aggregate score.
- **PLA:** the equilibrium fraction is the first parameter worth testing separately.
  A 5% spring improves both print-level scores slightly. A 10% spring scores best
  overall for PLA, mainly because the 150 mm plate improves, while its companion
  bar gets worse. Check 0/5/10% on another bar-and-plate print before adopting it.
- **PETG:** keep the current settings. To investigate the slow fraction, hold the
  time ratio fixed and compare identical pieces at several removal times, including
  a time between the current two observations. Repeat the solid and sparse cases.
  With these data, changing the slow time and weight together is hard to justify.
- **Other materials:** no scan-based spectrum estimates from this study. Keep the
  original temperature shift and relaxation time for all materials. Only a longer
  base time was tested here. The temperature shift was held fixed.
