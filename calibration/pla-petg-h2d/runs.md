# Run log

WarpSim's predictions in README.md assume a 25 °C room.

| Run | Date | Room | Chamber at end | Lift on the bed at the end | Came off by itself? | Plate | Notes |
|---|---|---|---|---|---|---|---|
| 1 PLA | 2026-12-05 | 78 °F (25.6 °C) | 32 °C (predicted 34 °C) | | | Textured PEI | Printed with the process re-selected as "0.20mm Standard @BBL H2D - Copy"; it prints the same as the file built (README). |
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
