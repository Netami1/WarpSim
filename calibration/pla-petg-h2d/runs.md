# Run log

WarpSim's predictions in README.md assume a 25 °C room.

| Run | Date | Room | Chamber at end | Lift on the bed at the end | Came off by itself? | Plate | Notes |
|---|---|---|---|---|---|---|---|
| 1 PLA | 2026-12-05 | 78 °F (25.6 °C) | 32 °C (predicted 34 °C) | None seen on either piece (any lift was too small to notice) | | Textured PEI | Printed with the process re-selected as "0.20mm Standard @BBL H2D - Copy"; it prints the same as the file built (README). |
| 2 PETG | 2026-12-06 | | 38 °C (predicted 39 °C) | | | Textured PEI | Printed in black, with the scan markers. |

Run 1 re-predicted for the 25.6 °C room: bar -0.14 mm, plate corners -0.53 mm (README: -0.14 / -0.55), chamber
still 34 °C, so the model runs the chamber 2 °C warm here. At the real 32 °C the ASA bar rule (0.0151 mm per °C ×
(bed − chamber)) gives the bar -0.35 mm, against -0.32 mm at 34 °C.

## Scans

Same method as the ASA set (`../asa-bar-h2d/runs.md`): ScanRuler, auto-aligned standing on the bed face (z = 0
down, the number on top), height maps from above and below in 5 mm cells. The plate is measured as the README
predicts it: after a best-fit plane, the four 10 × 10 mm corners minus a 20 mm circle in the middle, cells within
5 mm of the edge left out. "Scan" axes: the number sits at the scan's +Y edge, so scan +Y is the print's +X.

| Piece | Scan | Size | Thickness | Corners vs middle | Refit / old model | Project |
|---|---|---|---|---|---|---|
| Run 1 PLA plate | Warp_test_pla_block (named block, it is the plate) | 149.6 × 149.6 mm | mean 2.98 mm, 2.81-3.30 off the number | **domed: bed face -0.19 mm, top face -0.11 mm, mid-thickness -0.15 mm** | -0.53 / +0.31 mm | Warp_test_pla_block/run1_plate.scanruler |
| Run 1 PLA bar | warp_test_pla_bar | 199.95 × 20.1 mm | base 3.90 mm (3.78-3.97), even end to end | **arched, ends down: -0.33 mm** (bed face and top face alike; -0.34 / -0.31 at the two ends, no twist) | -0.14 / +0.13 mm; ASA bar rule -0.35 | warp_test_pla_bar/run1_bar.scanruler |
| Run 2 PETG plate | warp_test_petg_block (named block, it is the plate) | 149.5 × 149.5 mm | mean 3.03 mm, 2.90-3.09 as a smooth wedge | **domed: bed face -0.44 mm, top face -0.46 mm, mid-thickness -0.45 mm** | -0.64 / +0.04 mm | warp_test_petg_block/run2_plate.scanruler |
| Run 2 PETG bar | warp_test_petg_bar | 199.4 × 20.0 mm | base 3.92 mm (3.86-4.00 off the glyphs), even end to end | **arched, ends down: -0.24 mm** (bed face; top of base -0.21; -0.23 / -0.25 at the two ends, rows -0.22 to -0.27, no twist) | -0.10 / +0.01 mm; ASA bar rule -0.48 | warp_test_petg_bar/run2_bar.scanruler |

Run 1 plate: hard to scan and stitch, so it was checked first. Size, square outline, mean thickness (2.98 mm),
the number's height (0.59 mm) and four edge sections (one clean wall each, no steps or doubled surfaces) all
agree with a good stitch. One thing is left unconfirmed: two opposite corners read thicker, about 3.3 mm at the
print's back-left and 3.1 mm at its front-right, against 2.85 mm at the other two, the extra all on the bed face
and growing smoothly rather than stepping at a seam. Most likely the bed was a little out of flat there and the
first layers printed into it; a bent bottom-side scan would look the same. Calipers at the corners would settle
it; logged without that check.

So the bed face's corners are not all alike (-0.29 at the thick pair, -0.08 at the thin pair), while the top
face's are (-0.08 to -0.14), and the mid-thickness figure, which takes out the thickness, is the fairest single
number: -0.15 mm.

The plate came out domed, the way the refit predicts and the old model doesn't (it had it curling up 0.31 mm),
but about a third as much as the refit's -0.53 mm: the same over-prediction the refit still makes for the ASA
blocks on a bed near the plastic's softening point.

Run 1 bar: measured as the ASA bars were (outer 10 mm at each end minus the middle 20 mm, after a best-fit line
along it). A clean scan: the right size, the base an even 3.9 mm thick, the bed face and the top of the base
bent alike. It arched -0.33 mm, ends down, which the ASA bars' rule, 0.0151 mm per °C × (bed − chamber), gives
almost exactly at the real chamber (55 − 32 °C: -0.35 mm). The refit under-predicts it (-0.14 mm) and the old
model has it the wrong way (+0.13 mm). The number is at the scan's -X end.

So run 1 splits the refit's two predictions: it over-predicts the plate (-0.53 against -0.15 mm) and
under-predicts the bar (-0.14 against -0.33 mm), while the bed-minus-chamber rule fitted to ASA carries over to
PLA's bar unchanged. Both pieces came off bent the way the refit says, not the way the old model said.

Run 2 plate: CrealityScan's own simplify failed on the 9.5 M-triangle mesh, so it was reduced in Blender
(collapse decimation) to 1.5 M triangles, `Mesh_warp_test_petg_block_1.5M.ply` beside the original, and
measured on that. The scan came in upside down and was turned over onto its bed face. The stitch checks out:
the outline is 149.5 mm square, with all 12 side tabs where the design has them; sections at ±50 mm and
through the middle each way are one clean loop, 3 mm thick, with no doubled surfaces; the glyphs stand
0.6 mm proud. Most telling, the bed face and the top face, scanned in different passes, bend alike (-0.44
and -0.46 mm). The thickness runs as a smooth wedge, 2.90 mm at one corner to 3.09 mm at the opposite one,
which is either the print or a 0.05° tilt between passes. A best-fit plane takes it out, so the warp
figures stand either way. One 5 mm cell, where a tracking sticker's filled patch has a pinhole, was left out.

The plate came out domed by -0.45 mm, as the refit predicts (-0.64 mm, about 40 % too much), against the old
model's +0.04 mm. PETG domed three times as much as PLA (-0.15 mm), on a bed 15 °C hotter (70 against 55 °C)
with the chamber 6 °C warmer (38 against 32 °C). The refit over-predicts it by much less than PLA's plate
(1.4× against 3.5×).

Run 2 bar: 2.4 M triangles, measured as it came, with the same script and cells that give PLA's -0.33 mm. A
clean scan: the outline has all 8 side tabs at the design's places, sections at both ends, the middle and
along both sides are one closed loop each, and the base is an even 3.9 mm thick away from the glyphs. It came
out 199.4 mm long, 0.5 mm shorter than PLA's, about what PETG's larger shrinkage would give. It arched
-0.24 mm, ends down, the bed face and the top of the base alike (-0.24 / -0.21; the top reads a little less
where glyph cells get in), both ends and all four rows the same.

The refit under-predicts it again (-0.10 mm, about 2.4× too little) and the old model has it flat (+0.01 mm).
This time the ASA bar rule over-predicts, by about 2×: 0.0151 × (70 − 38 °C) gives -0.48 mm. So the
bed-minus-chamber rule fits ASA and PLA but not PETG; per °C of bed over chamber, PETG's bar bent 0.0075 mm,
half of ASA's and PLA's 0.0151 and 0.0143.

So run 2 lines up with run 1: the refit over-predicts the plate and under-predicts the bar, with the bar's
gap the larger here (2.4× against 1.4×). Every piece came off bent the way the refit says. A refit to both
materials would need the thin plate bent less and the ribbed bar more.

## Joint refit

`../joint-fit.ts` scores the model against all twelve scanned pieces at once (the eight ASA pieces and these
four), each in the layout and settings it printed with and measured the way its scan was. It changes only
settings shared by every plastic, so ASA moves too; the rule was to keep it only if ASA stayed near its
0.14 mm rms while PLA and PETG improved.

What the search found:

- **Creep was integrated too coarsely.** Creep is solved once per build step (10 mm). A plate whose tallest
  piece is under 10 mm, like these, got one creep solve for the whole print, so the hot bottom relaxed once
  and the stress it shed never moved on. Each step's creep is now spread over several solves (Creep
  accuracy): Standard, 2 solves, is within 0.015 mm of 4 on every piece and is the default; Accurate, 4,
  is what the settings were fitted at.
- **Creep slows by ten for every 50 °C below the solid temperature**, not 30 °C. Creep scale stays 5.
- No shared setting bends the PLA/PETG bars more while bending the plates less: every one moves both the
  same way. The model's bar arch grows with the time the bar spends on the hot bed after it is finished,
  hours in the ASA layout while the 30 mm block prints and minutes in this one. The same PLA bar modelled
  beside the ASA block arches -0.32 mm, beside the plate -0.20 mm (Accurate). The scans show no such
  dependence: PLA's bar, printed beside the plate, follows the bar rule fitted to the ASA bars.

| Piece | Scan | Before | Joint refit | Before − scan | Refit − scan |
|---|---|---|---|---|---|
| ASA 1 bar | -0.53 | -0.62 | -0.51 | -0.09 | +0.02 |
| ASA 2 bar | -0.83 | -0.82 | -0.78 | +0.01 | +0.05 |
| ASA 3 bar | -0.73 | -0.59 | -0.66 | +0.14 | +0.07 |
| ASA 4 bar | -0.52 | -0.44 | -0.57 | +0.08 | -0.05 |
| ASA 1 block | +0.03 | +0.18 | +0.14 | +0.15 | +0.11 |
| ASA 2 block | +0.11 | +0.36 | +0.30 | +0.25 | +0.19 |
| ASA 3 block | +0.37 | +0.49 | +0.39 | +0.12 | +0.02 |
| ASA 4 block | +0.70 | +0.54 | +0.43 | -0.16 | -0.27 |
| PLA 1 bar | -0.33 | -0.14 | -0.10 | +0.19 | +0.23 |
| PLA 1 plate | -0.15 | -0.53 | -0.34 | -0.38 | -0.19 |
| PETG 2 bar | -0.24 | -0.10 | -0.10 | +0.14 | +0.14 |
| PETG 2 plate | -0.45 | -0.64 | -0.51 | -0.19 | -0.06 |
| **rms, all 12** | | | | **0.183** | **0.143** |
| rms, ASA | | | | 0.141 | 0.130 |
| rms, PLA / PETG | | | | 0.246 | 0.167 |

mm, ends (or corners) minus middle; normal resolution, Standard creep accuracy. The plates' scan figures are
the mid-thickness ones; PETG's room temperature wasn't logged and is taken as 25 °C.

ASA got slightly better (its bars much better, its cool-bed block's curl further under) and the plates came
much closer. Still off:

- **The PLA/PETG bars arch 2-3× too little**, because of the time-on-the-bed effect above. Fixing it needs a
  change to how creep builds the arch, not a setting.
- **The ASA blocks' trend with the bed is compressed further**: +0.11 mm too much curl at bed 100, -0.27 mm
  too little at bed 85.
- The PLA plate is still domed twice the scan (-0.34 against -0.15 mm).

Cost: Standard creep accuracy makes a full run about 20% slower than one solve per step; Accurate about 45%.

## Creep settled in time, and the bed's cool-down measured

The joint refit's creep wasn't settled: its answers kept moving with the number of solves per step, the thin
plates by 0.1-0.2 mm between 4, 8 and 16. Two causes:

- **Relax after the solve.** Each solve let a voxel's stress relax, and the next solve put part of it back, so
  more solves meant more rounds of an iteration that never finished. Each slice is now solved with its creep
  built in (the exponential rule for a Maxwell element: over a slice with dose x the voxel's modulus is scaled by
  (1 - e^-x) / x and the stress it carried in decays by e^-x), so a hot voxel ends the slice relaxed in one solve.
- **Time resolution.** Each slice sees the part at one moment's temperatures. The thermal history (a snapshot per
  layer, one a minute through the cool-down) takes about 32 slices to settle: 16 lands within 0.04 mm of 32 on
  every piece, and 32, 64 and every snapshot agree within 0.03 mm.

Settled, at the 10-minute bed cool-down the model assumed, the PLA and PETG bars arch about half as much again as
before (-0.08 / -0.03 mm): the joint refit's better bars came from cutting time too coarsely, not from the physics.

The bed cool-down was a guess, so it was measured: `../templog.ps1` (reads Bambu Studio's Device tab) and
`../cloudlog.mjs` (Bambu's cloud status feed, read-only) logged the H2D after a PLA print at a 60 °C bed. The
bed's lead over the chamber fell with a time constant of 18-20 min (`../templogs/2026-12-06-h2d-bed-cooldown.csv`:
60 to 45 °C in 17.5 min while the chamber held 36-39 °C), not 10. Refitted at 32 slices on all twelve pieces,
the error is flat from 20 to 40 min (rms 0.151 at 10 min, 0.128 at 20, 0.122 at 30, 0.123 at 40, 0.127 at 50),
and creep scale 5 and a slow-down of 50 °C per decade stay the best with it (3, 8 and 55, 60 tried). The default
is now the measured 20 min.

| Piece | Scan | Joint refit (live before) | Now, Accurate | Now, Standard | Joint refit − scan | Now − scan (Accurate) |
|---|---|---|---|---|---|---|
| ASA 1 bar | -0.53 | -0.51 | -0.59 | -0.63 | +0.02 | -0.06 |
| ASA 2 bar | -0.83 | -0.78 | -0.84 | -0.89 | +0.05 | -0.01 |
| ASA 3 bar | -0.73 | -0.66 | -0.64 | -0.68 | +0.07 | +0.09 |
| ASA 4 bar | -0.52 | -0.57 | -0.52 | -0.57 | -0.05 | +0.00 |
| ASA 1 block | +0.03 | +0.14 | +0.12 | +0.13 | +0.11 | +0.09 |
| ASA 2 block | +0.11 | +0.30 | +0.29 | +0.29 | +0.19 | +0.18 |
| ASA 3 block | +0.37 | +0.39 | +0.39 | +0.39 | +0.02 | +0.02 |
| ASA 4 block | +0.70 | +0.43 | +0.43 | +0.43 | -0.27 | -0.27 |
| PLA 1 bar | -0.33 | -0.10 | -0.16 | -0.17 | +0.23 | +0.17 |
| PLA 1 plate | -0.15 | -0.34 | -0.27 | -0.26 | -0.19 | -0.12 |
| PETG 2 bar | -0.24 | -0.10 | -0.12 | -0.14 | +0.14 | +0.12 |
| PETG 2 plate | -0.45 | -0.51 | -0.34 | -0.31 | -0.06 | +0.11 |
| **rms, all 12** | | 0.143 | **0.128** | 0.129 | | |
| rms, ASA | | 0.130 | 0.126 | 0.129 | | |
| rms, PLA / PETG | | 0.167 | 0.132 | 0.131 | | |

mm, measured as above; normal resolution. "Joint refit" is the previous table's (two solves per step, which
wasn't settled). Creep accuracy is now Quick 8 / Standard 16 (default) / Accurate 32 slices per step;
Standard takes about 60 % of Accurate's time, Quick about 40 %, and Standard about 2.5× one slice per step.

Still off:

- **The PLA/PETG bars still arch about half the scan** (-0.16 / -0.12 against -0.33 / -0.24). The bed cool-down
  is the one shared setting that moves them much (-0.21 / -0.18 at 30 min), and it is now measured, so the
  missing arch needs a mechanism, not a setting.
- The ASA blocks' trend with the bed is still compressed: +0.18 mm too much curl at bed 100 (ASA 2), -0.27 mm
  too little at bed 85 (ASA 4).
- The cool-down was measured once, after PLA at a 60 °C bed; the ASA runs cooled from 85-100 °C. Log the next
  prints (`node calibration/cloudlog.mjs log --out calibration/templogs/<run>`) to check it holds there.

## Model-only checks (2026-12-06)

New calibration options, all defaulting to the model as it was: coolGrip (the bed holds the part in shear
through the cool-down), removeMin / removeBedC (taken off after a time, or once the bed reaches a temperature),
chamberCoolMin (the enclosure air's cool-down), adhesionBedPower (grip falling faster on a cooler bed). Scored on
all twelve pieces at Standard creep accuracy; rms 0.129 mm as it was.

- **Bed grip through the cool-down: no.** Any grip makes the bars arch less (PETG -0.14 -> -0.05; 0.154-0.158).
- **Grip falling on a cooler bed: no.** The ASA 4 block curls less, not more (+0.43 -> +0.35 at power 8).
- **Removal time matters a lot.** Off at 10 / 30 / 60 / 120 min: ASA 1 bar -0.71 / -0.63 / -0.56 / -0.47, PLA
  plate -0.39 / -0.26 / -0.13 / -0.03. In the model, the longer a part waits on the bed the more its bend creeps
  back out.
- **The enclosure cools much slower than modelled.** Measured on the H2D: about 135 min to the room (39 -> 36 °C
  in 18 min), against the model's 30. Alone: rms 0.124.
- **The bar still depends on its neighbour.** PLA's bar modelled in the ASA layout (beside the 30 mm block) arches
  -0.35 (scan -0.33), beside the plate -0.17.

Modelled as these parts were taken off (bed down to 37.5 °C, so ASA waits 70-150 min, PETG 47, PLA 28) with the
measured enclosure, the current settings fall to 0.182: the ASA bars creep back nearly flat (ASA 1 -0.23 against
-0.53). The scans kept their bend through that wait, so creep has to die off much faster as the part cools than
ten times per 50 °C:

| Creep slow-down / scale | rms all | ASA | PLA / PETG | |
|---|---|---|---|---|
| 50 °C / 5 (current) | 0.182 | 0.197 | 0.146 | ASA bars creep back |
| 20 °C / 1 | 0.135 | 0.122 | 0.157 | ASA 4 block +0.50 (scan +0.70; was +0.43); PETG bar 0.00 |
| 15 °C / 0.2 | 0.147 | 0.154 | 0.134 | both plates right (-0.16, -0.39); ASA bars 0.1-0.15 too bent |
| 10-15 °C / 1 | 0.206-0.314 | | | ASA 4 block +0.58-0.64 |

A steep slow-down (15-20 °C per decade) is what the ASA blocks' trend with the bed needs, and it keeps the bend
through a long wait. The PLA bar doesn't move in any of these (-0.11 to -0.20 against -0.33): its arch still forms
only with long hot-bed time while other parts print. Not changed in the app yet; next: a proper search over the
shared settings with this removal, and the three-bar print (off at once / 15 min / cold) to test whether a longer
wait on the bed relaxes the arch, as the model says.

## Removal as it really happened, and the H2D's vented cooling (2026-12-06)

**Search.** With the parts taken off as they were (bed down to 37.5 °C) and the measured enclosure
(135 min to the room), a parallel search (6 rounds of 12, scored on all twelve pieces at Standard) over creep
slow-down, creep scale and build step settled at about 23 °C per decade, scale 1.1, step 12.5 mm: rms 0.121
(ASA 0.114, PLA / PETG 0.136), against 0.182 for the old settings with that removal. The optimum is flat
(the top five within 0.0015).

**Vented cooling.** The H2D's cloud log of a print with an unheated chamber shows the air duct in cooling mode
(top vent open) and the chamber fan at 30-50% the whole print, with the chamber at 35-38 °C. That is the
start G-code's chamber auto-cooling (M142 ... U0.3 V0.5); it stops at the end of the print, and the flap
closes. The model had that fan off below its 40 / 50 °C target and gave its draught only 4 W/m²K at full speed.
Now auto-cooling runs the fan at 30-50% (more if needed to hold the target) on every printer that uses it
(H2C, H2D, H2S, H3C, X2D, P2S, P3C), and its draught adds hVent × fan on the part's open faces during the
print. On the PLA / PETG pieces (the ASA runs had the chamber heated or the fan off):

| hVent (W/m²K at 100%) | PLA / PETG rms | PETG bar (scan -0.24) | PETG plate (-0.45) | PLA bar (-0.33) |
|---|---|---|---|---|
| 0 | 0.134 | -0.06 | -0.39 | -0.21 |
| 45 | 0.105 | -0.13 | -0.44 | -0.22 |
| 70 | 0.093 | -0.18 | -0.47 | -0.23 |
| 100 | 0.088 | -0.23 | -0.49 | -0.23 |
| 150 | 0.093 | -0.27 | -0.52 | -0.24 |

The draught mostly reaches PETG: PLA already has its 75% aux fan and a strong part fan. Counting the draught on
the exposed plate as well (a cooler bed surface) made it worse, so it is left out there. hVent 70 (21-35 W/m²K
at the fan's 30-50%) is taken, short of the best fit, as one PETG bar carries most of it.

**New defaults** (creep slow-down 23, creep scale 1.1, build step 12.5, removal at a 37.5 °C bed, enclosure
135 min, hVent 70), all twelve pieces:

| | rms all | ASA | PLA / PETG |
|---|---|---|---|
| Live before | 0.128 | | |
| Standard (16) | 0.106 | 0.114 | 0.088 |
| Accurate (32) | 0.117 | 0.127 | 0.096 |

With the steeper slow-down Accurate no longer matches Standard: creep now happens in a shorter warm window,
and 32 slices leave the ASA bars 0.06-0.11 mm less arched. The fit is at Standard. Left: the ASA 4 block
(+0.42 against +0.70), the PLA bar (-0.23 against -0.33) and plate (-0.28 against -0.15).
