# ABS drawer front on the H2D

A big real part after the calibration's bars, blocks and plates, and the helmet back: plate 7 ("Bottom drawer -
Left") of the third-party project "Bambu Station L Drawer Fronts", a drawer front panel 410 mm long, 237 mm tall
and 14 mm thick. It prints standing on its long bottom edge, set diagonally across the plate. The front is a
5 mm solid skin (the smooth show face). The back is a frame of ribs, 14 mm deep: along the bottom (0-8 mm up),
across at about 60 mm, along the top, down both ends and down the middle, with 9 mm deep pockets between them.
At the top centre is a notch about 100 mm wide.

It tests WarpSim on what none of the earlier pieces had: a tall, thin, ribbed panel in ABS whose 410 mm bottom
edge is all that holds it to the plate.

The model is third-party (BY-NC-SA). Neither the project, nor any STL, nor anything built from its geometry is in
the repo (`.gitignore`). The project carries the designer's public MakerWorld IDs (Designer, DesignerUserId,
ProfileUserId) and nothing of ours. `place.ts` and `predict.ts` read it where it lies.

## As printed (plate 7's settings, from the project)

| | |
|---|---|
| Printer | Bambu Lab H2D, 0.4 mm standard nozzles; the plate maps its filament to nozzle 2 of 2 |
| Plate | Textured PEI, **100 °C** (first layer too: raised from the profile's default) |
| Filament | Profile **Bambu ABS @BBL H2D**. The spool was **Ambrosia ABS Matte**, a brand with no profile of its own: WarpSim's ABS is Bambu's |
| Nozzle | 270 °C, 260 °C first layer |
| Process | "0.20mm Standard @BBL H2D - Copy": 0.20 mm layers (0.20 first), 3 walls (Arachne), 5 top / 5 bottom layers, 10% adaptive cubic infill, aligned seam |
| Brim | Outer only, 10 mm, 0.1 mm gap |
| Supports | On: tree (slim), critical regions only, 30° threshold. WarpSim doesn't model supports |
| Cooling | Part fan 10-60%, off for the first 3 layers, overhang fan 80%, aux fan 0%, slow down for layer time 12 s |
| Chamber | Heater to **65 °C**; exhaust 70% (WarpSim's chamber fan logic: off while heating) |
| Placement | One part, turned 135° about z: the bottom edge runs from the plate's front-left (33, 14) to its back-right (322, 304), centred at (177.7, 159.2). The smooth face looks to the back-left; the ribs face the front-right. Footprint 4,685 mm² |

The project's other plates and the designer's profile title ("0.24mm layer, 4 walls, 20% infill") don't apply:
the project was re-sliced with the settings above.

## Prediction

_Made before the fix described under "Why the bow came out backwards": the on-plate figures and the bottom's
flatness and rock are unchanged by it; the sideways bows after removal changed (see there)._

`npx vite-node calibration/abs-drawer-h2d/predict.ts "<path to Bambu Station L Drawer Fronts (1).3mf>"`, with
`RES=fast|normal|fine`. A 25 °C room, everything else as the project has it, applied the way the app applies a
project (`parseBambuConfig`). Fast, Normal and Fine run in parallel in about 1, 3 and 8 minutes.

The frame: **u** along the bottom edge, from 0 at the plate's front-left end to 410 at the back-right end.
**+v** is out of the smooth show face. **z** is up.

| | Fast | Normal | Fine |
|---|---|---|---|
| Voxel (mm) | 9.3 x 2.4 | 6.6 x 1.6 | 4.7 x 1.2 |
| Peel risk (above 1: the edge lifts) | 10.2 | 11.0 | 13.6 |
| First layer let go by the end of the print | 62% | 66% | 71% |
| Peel front still advancing ("runaway": may come off) | yes | yes | yes |
| Lift at the u = 0 end, on the plate at the end of the print | 0.78 mm | 0.75 mm | 0.62 mm |
| Lift at the u = 410 end | 0.76 mm | 0.73 mm | 0.61 mm |
| Bottom edge flatness after removal | 0.98 mm | 1.00 mm | 0.87 mm |
| Rocks on a flat table (an end rises) | 0.78 mm | 0.82 mm | 0.64 mm |
| Even scale in the best fit of the predicted shape (not the material's shrinkage: see below) | 0.54% | 0.55% | 0.52% |
| RMS from the model after a best fit (rigid / rigid + even scale) | 0.47 / 0.43 mm | 0.46 / 0.41 mm | 0.41 / 0.36 mm |
| Chamber at the end | 65 °C | 65 °C | 65 °C |

**On the plate.** Both ends of the bottom edge peel, symmetrically. Lift (mm) along the edge at the end of the
print, at Fine, in 34 mm stations:

| u (mm) | 17 | 51 | 85 | 119 | 154 | 188 | 222 | 256 | 290 | 324 | 358 | 392 |
|---|---|---|---|---|---|---|---|---|---|---|---|---|
| Lift | 0.62 | 0.48 | 0.33 | 0.22 | 0.10 | 0 | 0 | 0.10 | 0.21 | 0.32 | 0.47 | 0.61 |
| Let go | 100% | 100% | 100% | 100% | 29% | 0 | 0 | 29% | 100% | 100% | 100% | 100% |

So WarpSim expects about 130 mm at each end to come up, peaking at the very corners at 0.6-0.8 mm, with only the
middle 100-150 mm still holding. It flags runaway: the peel front is still moving, so the part may let go
altogether. It doesn't say it came off (offBed is false).

**After removal** (best-fit to the model, rigid, as a scan is aligned; mean deviation along the face normal, mm,
+ = outward; Fine, Normal in brackets). The panel is cut into thirds along u and z; each cell averages its middle
part (the outer sixths at the ends, the middle third in the middle):

Smooth face (+v):

| | u = 0 end | centre | u = 410 end |
|---|---|---|---|
| Top | +0.09 (+0.09) | -0.16 (-0.30) | 0.00 (-0.10) |
| Middle | +0.15 (+0.26) | -0.22 (-0.25) | +0.53 (+0.68) |
| Bottom | +0.38 (+0.33) | **-1.06 (-1.11)** | +0.42 (+0.36) |

Ribbed back (-v):

| | u = 0 end | centre | u = 410 end |
|---|---|---|---|
| Top | -0.24 (-0.31) | +0.21 (+0.32) | -0.38 (-0.45) |
| Middle | -0.56 (-0.74) | +0.30 (+0.30) | -0.50 (-0.66) |
| Bottom | +0.01 (+0.10) | **+1.16 (+1.20)** | -0.14 (-0.02) |

Read together (both faces move the same way): the panel **bows sideways, concave on the smooth face**. Most of it
is along the bottom: the middle of the bottom edge sits about 1.1 mm towards the ribbed side, and the ends
0.3-0.4 mm towards the smooth side, so the bottom edge bows **about 1.4 mm** out of straight in the plate's plane.
At the top the bow is much smaller: about 0.4 mm. The u = 410 end at mid-height leans 0.5-0.7 mm towards the
smooth side: a slight twist.

The bottom edge after removal, height along u (rigid best fit, Fine; 41 mm bins):
+0.38 +0.05 -0.15 -0.29 -0.39 -0.41 -0.37 -0.28 -0.15 +0.12 mm. That's the peel locked in: the ends curl up and
the middle stays low, **0.8-0.9 mm** end to middle. The top edge stays nearly straight: +0.17 ... -0.19 mm.

The three resolutions agree within about 0.15 mm everywhere, so the voxel size isn't what drives these numbers.
At 4.7 mm, though, Fine still has only one voxel through the 5 mm skin, and the voxels run at 45° to the panel.

### Things to keep in mind

- **Even shrinkage isn't in the prediction.** WarpSim removes the part's even thermal shrinkage, taking it as
  made up by the slicer's shrink factor, and keeps only the distortion. This project's filament shrink is 100%
  (none made up), so the print should come out about 0.5-0.7% small all over on top of the warp: a 2 mm short
  410 mm edge. Compare the scan after a best fit **with an even scale**. Of the rigid fit, read only the
  distortion.
- **Room and removal don't move it.** Taken off at a fully cooled plate (27 °C, 4 h after the print, instead of
  the default 2.6 h), and in a 15 °C room, Normal gives the same numbers to 0.01 mm. The heated chamber sets the
  print's thermal history, and the room only shifts the even shrinkage that's removed anyway.

- **Filament.** The print was Ambrosia ABS Matte on Bambu's ABS profile. WarpSim's ABS is Bambu's. Matte grades
  are usually filled, which tends to cut shrinkage and warp, so a print that warps less than predicted is partly
  expected.
- **Supports** (tree, critical regions only) aren't modelled. Any under the back ribs' horizontal undersides
  would be small and wouldn't touch the bottom edge.
- **Brim.** WarpSim counts the 10 mm brim as extra grip along the whole edge, and the ends still peel.
- **The earlier pieces.** WarpSim over-predicted the PETG helmet back (taller than it was fitted on) and lifted
  the ASA bars less than the prints did. This part is taller still (237 mm, nineteen 12.5 mm build steps), so
  the build-step mismatch may again be too strong. See `../petg-back-h2d/runs.md`.

## As it printed

Both ends lifted during the print, about **1 mm or more by eye**, against WarpSim's 0.62 (Fine) / 0.75 (Normal) mm
at the corners. The part stayed attached through the print; WarpSim had the peel still spreading but the part
holding. The chamber held 65 °C on the heater. The room varied a lot (overnight, winter). The part was taken off
once the plate was fully cold. So the lift's pattern is right (both ends, symmetrical, the middle holding) and its
size is somewhat low. The scan will show how much of it stayed in the part. Details in `runs.md`.

## The scans (back face with the bottom and ends; then the smooth face)

Details in `runs.md`. Against WarpSim (Fine / Normal):

- **Bottom edge curl:** ends 0.8-1.0 mm above the middle, against 0.52 / 0.68 mm predicted. Same shape (a smooth
  curl to both ends), about 1.5 times as much, like the lift on the plate.
- **Sideways bow: the wrong way.** The smooth face is convex. Its centre stands 0.36-0.46 mm proud of its ends in
  the front-face scan, and 0.45-0.58 mm on the back-face scan's evidence, about the same at every height. WarpSim
  has the smooth face concave by 0.26-1.2 mm, most at the bottom. Two scans from opposite faces, with different
  markers, agree, so the bow is the part's: WarpSim has it backwards. That's the first thing to look into in
  the model: the 5 mm skin against the 14 mm deep ribs, and which side ends up shorter.
- **Even shrinkage** 0.56%, which WarpSim leaves out by design.

## Why the bow came out backwards, and the fix

`bow.ts` builds a box model of the panel (the 5 mm skin, the ribs behind it at the real part's places) and runs it
with plate 7's settings, one setting changed at a time (see the table in `runs.md`). The bow came from two things:

1. **The peeled ends' curl, carried sideways into the part after removal.** When the ends let go of the plate,
   WarpSim kept their curl (`bed.u - bed.uBonded`) and added it to the free shape, including how far the ends had
   swung sideways on the plate. That swing put the ends out towards the smooth face along the bottom, the big bow
   at the bottom row. It shouldn't be kept: the nozzle lays every layer at its own x and y whatever the part below
   has done, and the in-plane mismatch that leaves is the birth strain's, already in the free solve. WarpSim now
   keeps only the curl's height. **Every calibration piece scores exactly the same** (verdict table and joint scan
   fit unchanged: rms 0.105 mm all, 0.111 ASA, 0.088 PLA/PETG), because they are all measured on their bottom's
   height.
2. **What's left of it** at the top row comes from the build steps' layer-on-layer mismatch (no steps: no bow and
   almost no curl) with the ribs on one side (mirror the ribs to the other face and it turns round; a plain 14 mm
   slab or 5 mm skin has none).

After the fix, the smooth face (ends minus centre, + = concave):

| Row | Scan | Fine before | Fine now | Normal before | Normal now |
|---|---|---|---|---|---|
| Top | -0.46 | +0.26 | -0.65 | +0.40 | -1.17 |
| Middle | -0.36 | +0.69 | -0.07 | +0.86 | -0.21 |
| Bottom | -0.37 | +1.20 | +0.20 | +1.17 | +0.24 |

Scan minus prediction over the whole part (rigid + scale), Fine / Normal: back scan 0.63 / 0.70 mm before, 0.37 /
0.40 now; smooth-face scan 0.64 / 0.73 before, 0.35 / 0.38 now. The correlation went from -0.7 to -0.85 to about 0:
the bow is no longer backwards, but the part's even convexity isn't there either. WarpSim's bow now follows the top
rib and the bottom one (convex at the top, about flat lower down) instead of being even top to bottom.

**Still open: the curl is about 1.5 times too small** (bottom edge ends minus middle 0.51 Fine / 0.67 Normal
against 0.98; lift on the plate 0.62 / 0.75 against about 1 mm or more). The fix doesn't touch it. In the box
model, slower creep (creepScale 3.3, or creepDecadeK 15-18) brings the curl to the scanned size, but turns the
bow concave again (+0.4 to +0.8 mm in the middle row). No single setting gets both. Slower creep would also move
every calibration piece, and this is the only tall ABS part scanned so far (ABS itself is uncalibrated: it keeps
the handbook cte, 90e-6, where ASA was fitted down to 64e-6). So it's left alone until a second tall part shows
whether it's this filament (Ambrosia ABS on the Bambu profile) or the model.

`compare.ts` does the comparison: `npx vite-node calibration/abs-drawer-h2d/compare.ts "_work/scan aligned.ply"
"_work/predicted fine.json"` (paths under this folder), from the cloud ScanRuler exports after its best fit.

## Saved for the scan

`predict.ts` writes these into `_work/` (never committed: they're built from the model):

- `plate7 placed.stl`: the part exactly as placed on plate 7 (plate coordinates, z = 0 on the plate). This is the
  reference for a deviation comparison. `npx vite-node calibration/abs-drawer-h2d/place.ts "<3mf>" "<out.stl>" 7`
  writes it on its own.
- `predicted <res>.stl`: the part after removal and cool-down, moved by WarpSim's displacement (1x), in the same
  coordinates. `predicted <res> x20.stl` exaggerates the displacement 20x, for looking at.
- `predicted <res>.json`: every vertex of the surface mesh, with its position, normal, displacement after removal
  and displacement on the plate. Also the frame (centre, u, v, length, height), the metrics and both best fits.
  The per-region comparison with the scan reads this.
- `normal.txt`, `fine.txt`: the runs' printed output.

## Measuring the scan

Same as the earlier scans (`../asa-bar-h2d/runs.md`, `../petg-back-h2d/runs.md`), in ScanRuler:

1. Best-fit the scan onto `_work/plate7 placed.stl`. Do it once rigid and once with an even scale (ABS shrinks
   about 0.5%), since the predicted regions above are given after the same fits.
2. Deviation along the normal, averaged over the same 3 x 3 cells on both faces, to set beside the tables above.
3. The bottom edge: a height map of the bottom face looking up through the plate (5 mm cells), levelled on its
   best-fit plane. Ends minus middle against the predicted 0.8-0.9 mm, and flatness against 0.87-1.0 mm.
4. The sideways bow: a section through the panel at about 4 mm, 60 mm, 120 mm and 230 mm up. Fit a line to the
   smooth face's trace and compare the middle's offset with the predicted 1.1 mm (bottom) and 0.3 mm (top).
5. Optionally stand it on its bottom edge on something flat and feeler-gauge under each end (predicted rock
   0.64-0.82 mm).
