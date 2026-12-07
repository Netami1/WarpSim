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

## Why the model over-predicts this part

Same part, settings as printed (10% gyroid, 5 bottom layers, room 26 °C), each change on its own:

| Run | Voxel (mm) | Peel risk | Let go | Lift on the bed | Rim flatness after |
|---|---|---|---|---|---|
| Fast | 4.5 | 1.33 | 37% | 0.21 mm | 0.25 mm |
| Normal | 2.9 | 1.56 | 60% | 0.18 mm | 0.21 mm |
| Fine | 2.1 | 1.74 | 59% | 0.11 mm | 0.14 mm |
| 64k voxels | 1.8 | 1.82 | 59% | 0.14 mm | 0.15 mm |
| 120k voxels | 1.3 | 1.83 | 59% | 0.10 mm | 0.12 mm |
| Normal, creep off | 2.9 | 1.52 | 58% | 0.17 mm | 0.23 mm |
| Normal, build step 25 mm (12.5 calibrated) | 2.9 | 1.21 | 47% | 0.15 mm | 0.16 mm |
| Normal, no build steps | 2.9 | 1.02 | 26% | 0.07 mm | **0.067 mm** |
| **Scan** | | | | under a sheet of paper | **0.067 mm** |

- **Resolution.** The shell wall is about 5 mm (volume over half the area), so Fast and Normal have one or two
  voxels through it. Rim flatness falls from 0.25 to 0.14-0.15 mm by 2 mm voxels, then only slowly (0.12 mm at
  1.3 mm voxels, 17 minutes a run): part of the gap, not most of it.
- **Build steps.** The layer-on-layer mismatch (each 12.5 mm step laid stress-free onto a body that has
  already shrunk) is what makes nearly all of it. Without it the rim comes out at 0.067 mm, the scan's figure,
  and the peel risk falls to 1.0 with 0.07 mm of lift. `buildStep` was fitted to the twelve calibration
  pieces, none taller than 30 mm (two steps at most); this part is 97 mm tall and takes eight, and the
  mismatch adds up with each.
- **The whole shell.** Best-fitting the scan to the part as designed (5 mm cells, outside and inside faces,
  818 cells), the difference is mostly shrinkage: an even 0.45% across the plate and 0.18% in height take the
  RMS from 0.18 to 0.12 mm. The model's own shape change (Normal) is the arch opening: 0.30 mm wider between the
  free ends, 0.55 mm shallower from the middle to the ends. Its weight in that fit is -0.02: it is not in the
  part at all. The opening is the build steps too: without them it drops to 0.05 / 0.29 mm.
- **Peel.** The rim never lifted where paper could find it, but half the part came free at a nudge as the
  print ended: the bond had largely let go while the rim stayed down. The model's 26-60% let go with
  0.07-0.18 mm of lift isn't far from that. A gauge that small can't settle it.

So the build-step mismatch, fitted on short pieces, is too strong for a tall part. It locks in a fresh
mismatch every 12.5 mm however tall the part is. A fix has to make the lock-in depend on something other than
how many steps fit in the part's height, then be refitted with this part as a thirteenth piece in
`../joint-fit.ts`.

