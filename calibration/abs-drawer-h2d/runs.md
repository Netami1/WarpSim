# Run log

WarpSim's prediction in README.md assumes a 25 °C room.

| Run | Date | Filament | Room | Chamber at end | Lift on the plate during / at the end of the print | Came off by itself? | Notes |
|---|---|---|---|---|---|---|---|
| 1 | 2026-12 (before the 12th) | Ambrosia ABS Matte, printed with the Bambu ABS @BBL H2D profile at a 100 °C plate | Overnight in winter: varied a lot, not logged | 65 °C, held by the heater (predicted 65 °C) | **Both ends lifted, about 1 mm or more by eye.** Predicted 0.62 (Fine) / 0.75 (Normal) mm at the corners, both ends alike | No: stayed attached through the print (WarpSim: the peel keeps spreading, but it doesn't come off) | Plate 7 of the project as set: 10 mm outer brim, chamber 65 °C, tree supports (critical regions only). Taken off once the plate had cooled completely, later than WarpSim's default removal point (2.6 h after the print). A whole-part scan is to come. |

## Scan

A partial scan: the **ribbed back face**, the bottom face and the ends, two Creality Pika scans merged in
CrealityScan (0.2 mm voxel), mesh `Mesh_Drawer.ply` (3.1 M vertices). The smooth face and almost all of the top
weren't scanned. Measured in ScanRuler (project `Drawer/drawer_plate7_vs_model.scanruler`) and with `../compare.ts`:

1. Best-fit (auto, rigid) onto `_work/plate7 placed.stl`: 0.28 mm RMS over 21k of 25k sample points. The aligned
   cloud is `_work/scan aligned.ply`; the map picture is `_work/scan deviation back face (jet, +-1.5 mm).png`.
2. Noise: a plane on a pocket floor (1,330 mm², 34.7k points) fits to σ 0.014 mm. Every difference below is far
   above it. A long merged scan can pick up a slight bend from its own stitching, and nothing here rules that out.
3. `compare.ts` pairs every 8th scan point (364k, 361k after a 3-sigma cut) with the nearest vertex of the
   predicted surface, then fits the scan's and the prediction's normal deviations the same way over the same points.

| Region | Scan | Fine | Normal |
|---|---|---|---|
| Bottom edge, ends minus middle (fit-independent) | **+0.98 mm** (+0.80 with the sparse last bin left out) | +0.52 mm | +0.68 mm |
| Bottom edge along u, 41 mm bins (rigid fit) | +1.07 +0.65 +0.42 +0.33 +0.25 +0.25 +0.40 +0.56 +1.04 +1.39 | +0.30 +0.07 -0.09 -0.21 -0.28 -0.28 -0.21 -0.10 +0.06 +0.18 | |
| Back face, top row: ends minus centre | **+0.58 mm** | -0.22 mm | -0.38 mm |
| Back face, middle row: ends minus centre | **+0.46 mm** | -0.69 mm | -0.86 mm |
| Back face, bottom row: ends minus centre | **+0.45 mm** | -1.16 mm | -1.11 mm |
| Even shrinkage (7-parameter fit) | 0.56% | (0.46%: not shrinkage, see the README) | (0.47%) |
| RMS after rigid / rigid + scale | 0.44 / 0.29 mm | 0.48 / 0.40 mm | 0.54 / 0.47 mm |
| Correlation, scan with prediction (rigid + scale) | | -0.67 | -0.71 |

On the back face, + is outward (towards the ribs, -v). The ends-minus-centre contrasts and the bottom edge's
ends-minus-middle don't depend on the fit: a shift or tilt can't change them.

- **The bottom edge curls up at both ends, as predicted, about 1.5 times as much:** 0.8-1.0 mm against 0.52
  (Fine) / 0.68 (Normal). The shape along it matches: a smooth curl, rising steadily to both ends. Like the lift
  seen on the plate (about 1 mm or more against 0.62-0.75 mm), it's the right shape and about 1.5 times too small.
- **The sideways bow is the other way round.** The scan has the back face's ends 0.45-0.58 mm further out
  (towards the ribs) than its centre, the same in all three rows: the back face is dished, the smooth face
  convex. WarpSim has the opposite: smooth face concave, 0.2-1.2 mm, most at the bottom. That's why the
  whole-face correlation is negative (-0.7).
- **Even shrinkage, 0.56%,** is close to ABS's usual 0.5-0.7%. WarpSim leaves it out (it assumes the slicer
  makes up for it, and this project doesn't).

### The smooth face, scanned on its own

`Mesh_DrawerFront.ply` (2.1 M vertices): the smooth face and the top edge, lying flat, with six marker towers
standing on the face (which leave holes in it and add stray points) and two square gaps in the data. ScanRuler
project `DrawerFront/drawer_front_vs_model.scanruler`.

1. The auto best fit came out upside down (the scan's notch on the model's bottom edge): an easy wrong turn on a
   part this close to symmetric. Re-aligned from four corner pairs (5 mm in from the face's corners, the notch edge
   matched to the top), then refined: 0.25 mm RMS over 22.7k of 25k sample points. The cloud is
   `_work/scan front aligned.ply`.
2. The towers fall out of `compare.ts` by themselves: their sides don't face the panel's way, and their tops stand
   more than 3 mm off it. 235k points pair with the model, 221k of them on the face; a 3-sigma cut keeps 234k.

| Smooth face (+ = outward, towards +v) | Scan | Fine | Normal |
|---|---|---|---|
| Top row: ends minus centre | **-0.46 mm** | +0.26 mm | +0.40 mm |
| Middle row: ends minus centre | **-0.36 mm** | +0.69 mm | +0.86 mm |
| Bottom row: ends minus centre | **-0.37 mm** | +1.20 mm | +1.17 mm |
| Correlation with the prediction (rigid + scale) | | -0.80 | -0.85 |

Both scans give the same answer, from opposite faces, scanned on different days with different markers: **the
smooth face is convex**, its centre standing 0.36-0.46 mm (front scan) / 0.45-0.58 mm (back scan) proud of its
ends, about the same at every height. WarpSim has it **concave**, by 0.26-1.2 mm and most at the bottom. A
stitching bend repeating itself the same way in both scans is very unlikely: the bow is the part's, and WarpSim
has it backwards. A straightedge on the smooth face would still be a quick third check: it should rock on the
middle, with about 0.4 mm under each end.

## Finding the cause (box model, `bow.ts`)

The panel as boxes (skin y 2..7, ribs to y -7 at the real places), Normal, plate 7's settings, one thing changed at a
time. Bow = smooth face, ends minus centre (+ = concave; the scans about -0.4); curl = bottom edge after removal,
ends minus middle (scan 0.8-1.0); lift = most on the plate (seen about 1 mm or more).

| Run | Bow bottom / middle / top | Curl | Lift |
|---|---|---|---|
| As WarpSim was | +0.95 / -0.08 / -0.85 | 0.73 | 0.65 |
| No build steps (buildStep 1000) | +0.06 / -0.13 / -0.07 | 0.14 | 0.26 |
| No creep | +2.78 / +2.12 / +2.50 | 2.68 | 1.69 |
| No steps and no creep | +0.16 / -0.03 / +0.14 | 0.31 | 0.38 |
| The bond never lets go | +0.07 / -0.19 / -0.97 | 0.26 | 0.00 |
| No chamber heat | +2.45 / +1.47 / +0.83 | 2.12 | 1.40 |
| Ribs mirrored to the other face | -0.99 / +0.06 / +0.80 | 0.76 | 0.66 |
| Plain 14 mm slab | -0.16 / -0.08 / -0.10 | 0.63 | 0.49 |
| Plain 5 mm skin | -0.02 / 0.00 / 0.00 | 1.09 | 0.75 |
| Fine | +0.84 / -0.34 / -1.19 | 0.85 | 0.69 |
| **Curl kept in height only (the fix)** | **+0.07 / -0.19 / -0.97** | **0.73** | **0.65** |
| the fix, Fine | -0.04 / -0.42 / -1.42 | 0.85 | 0.69 |
| the fix + creepScale 3.3 | +0.59 / +0.41 / -0.36 | 1.31 | 0.95 |
| the fix + creepScale 11 | +0.95 / +0.96 / +0.41 | 1.83 | 1.20 |
| the fix + creepDecadeK 18 | +0.51 / +0.38 / -0.37 | 1.24 | 0.89 |
| the fix + creepDecadeK 15 | +0.70 / +0.79 / +0.25 | 1.67 | 1.08 |
| the fix + ASA's cte (64e-6) | +0.05 / -0.14 / -0.69 | 0.61 | 0.54 |
| the fix + buildStep 25 | +0.16 / +0.01 / -0.50 | 0.66 | 0.58 |
| the fix + both perimeters in one-voxel walls | -0.11 / -0.33 / -1.01 | 0.53 | 0.49 |

- The bottom row's big concave bow was the peeled ends' sideways swing carried into the part (the bond never
  letting go removes it, so does keeping only the curl's height). Fixed in `src/sim/warp.ts`.
- Bow and curl both come from the build steps and both get bigger as creep slows: a slower creep that gives the
  scanned curl turns the bow concave again. Left alone (see the README).
- Counting both perimeters in a wall one voxel thick (the 5 mm skin at Normal) was tried and dropped: it hardly
  moves the bow and turns the PETG 5 mm wall's verdict from close to lift (it stayed down).

