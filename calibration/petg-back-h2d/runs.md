# Run log

WarpSim's prediction in README.md assumes a 25 °C room. Log the room with `../templog.ps1` if you can.

| Run | Date | Room | Chamber at end | Rim lifted during the print? | Where / when | Came off by itself? | Rim flatness after | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 PETG | 2026-12-07 | 77 °F (25.0 °C) at the start, 80.6 °F (27.0 °C) at the end | 39 °C (predicted 36 °C) | No (paper test at 37%, 98% and the end) | | No, but half came free at a nudge just after the print | **0.08 mm** peak to valley (σ 0.012 mm): flat to the scan's noise. Predicted 0.21 (Normal) / 0.26 mm (Fast) | | Your process ("0.20mm Standard @BBL H2D - Copy"), black PETG Basic; slices with no brim, no supports. About 10:15 (layer ~139/485, 37%): no lift by eye, paper would not go under the rim; the door was opened for the check (chamber 38 to 37 °C). About 11:30 (layer ~450/485, 98%): paper still would not go under the rim, from the angles reachable mid-print. Print ended 11:34. Just after, paper still would not go under; then a hand nudged the part by accident and one half of it came off the plate with little force, while the other half stayed down. Left on the plate to cool as planned; the bed reached 38 °C at 12:18, and the rest of the part then came off easily. Temperatures: `../templogs/2026-12-07-petg-back-cloud/temps.csv`. |

## Scan

Scanned rim side and outside with a Creality Pika (CrealityScan), no markers on the part; mesh
`Mesh_Back_petg_warp_test.ply`, 1.6 M triangles. Measured in ScanRuler (project `Back_petg_warp_test/run1_back.scanruler`):

1. Best-fit the scan onto `_work/Run 1 back.stl` (the part as placed on the plate): 0.138 mm RMS over 23k of
   25k sample points, so the whole shell is close to the model.
2. Height map of the rim face looking up through the bed plane, 1 mm cells, 1,412 cells on the rim. Cells with
   a missing neighbour (the rim's edges and chamfer) left out: 747 across the face, both free ends included.
3. Best-fit plane through those (3-sigma cut drops 7): **peak to valley 0.067 mm, 0.081 mm with every cell kept,
   σ 0.011-0.012 mm**. Along the arch, in 15° stations from one free end to the other, the mean stays within
   ±0.010 mm of the plane: no bow, no lifted ends, no twist. It cannot rock.

So the rim came off flat: what is left is the textured PEI's grain and the scan's noise. WarpSim predicted
0.21 mm (Normal) / 0.26 mm (Fast), three times too much, and a peel risk of 1.59 / 1.35 for a rim that never
lifted. Both point the same way: for this PETG shell the model is too pessimistic, on the bed and after it.

