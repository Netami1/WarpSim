# Run log

WarpSim's predictions in README.md assume a 25 °C room.

| Run | Date | Room | Chamber at end | Lift on the bed at the end | Came off by itself? | Plate | Notes |
|---|---|---|---|---|---|---|---|
| 1 PLA | 2026-12-05 | 78 °F (25.6 °C) | 32 °C (predicted 34 °C) | | | Textured PEI | Printed with the process re-selected as "0.20mm Standard @BBL H2D - Copy"; it prints the same as the file built (README). |
| 2 PETG | | | (predicted 39 °C) | | | Textured PEI | |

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
