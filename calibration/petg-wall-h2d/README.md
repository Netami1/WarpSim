# PETG block and wall (Bambu Lab H2D)

The PETG helmet back (`../petg-back-h2d`) came off flat where WarpSim had its rim bow 0.21 mm and its arch
open 0.3 mm. Nearly all of that comes from WarpSim's layer-on-layer mismatch (each build step laid onto a body
that has already shrunk), which was fitted to the four ASA blocks (`../asa-bar-h2d`): 150 × 20 × 30 mm, the only
calibration pieces tall enough to reach a second build step. Nothing in the model tells a 20 mm block that needs
the mismatch from a 5 mm shell that doesn't. This plate tells the possible reasons apart:

| If the scans show | Then |
|---|---|
| the wall flat, the block bowed | thin walls lock in less than WarpSim says (the new layer's heat goes right through them) |
| both flat | PETG locks in less than ASA |
| both bowed as WarpSim predicts | it's something about tall curved shells |

## The print

`PETG_H2D_1_block-wall_textured-pei_nobrim.3mf`, written by `build.py` with the Bambu Studio CLI:

| Piece | Size | Where on the plate | Marked |
|---|---|---|---|
| Block | 150 × 20 × 30 mm, the ASA blocks' shape | behind, centre (175, 205) | **1** on top near the +X end |
| Wall | 150 × 5 × 30 mm, as thick as the helmet's shell | in front, centre (175, 115) | small **1** on top near the +X end |

Bambu PETG Basic @BBL H2D 0.4 nozzle, Textured PEI, bed 70 °C (the filament's own), 0.20mm Standard @BBL H2D
with the process the earlier test plates printed with: 5 bottom layers, 10% gyroid, Arachne walls, no brim, no
supports. 1 h 15 min (slicer).

**Scan markers**: 5 × 5-pixel glyphs (triangle, ring, cross, L, arrow, T, Z, H), 0.6 mm proud, on both long side
faces of each piece, with glyphs and dots on the block's top and dots and dashes along the wall's top. None on
the bed face or within 4 mm of it. At 0.6 mm they barely stiffen the pieces.

Reference shapes for the scans (no number, no markers): `../asa-bar-h2d/block_150x20x30.stl` and
`wall_150x5x30.stl`, both centred on x, y and standing on z = 0.

## WarpSim's prediction

`npx vite-node calibration/petg-wall-h2d/predict.ts` (room 25 °C). The bottom of each piece after removal,
levelled on its best-fit plane, outer 10 mm at each end minus the middle 20 mm: positive means the ends stand
proud of the middle (a dome, as the ASA blocks came off).

| | Fast | Normal | Fine | Normal, no build steps |
|---|---|---|---|---|
| Block, ends minus middle | +0.12 mm | +0.18 mm | +0.16 mm | -0.06 mm |
| Wall, ends minus middle | +0.43 mm | +0.47 mm | +0.44 mm | +0.06 mm |
| Peel risk (above 1: an edge lifts) | 2.07 | 2.17 | 2.28 | 1.27 |
| Lift on the bed by the end | 0.39 mm | 0.41 mm | 0.39 mm | 0.16 mm |

So WarpSim, as calibrated, expects the wall's ends to lift off the bed during the print (about 0.4 mm, enough
for paper) and both pieces to come off domed, the wall more than twice as much as the block. Without its
build-step mismatch, it expects both to stay nearly flat. The ASA blocks, for comparison, came off +0.03 to
+0.70 mm.

## Doing the run

1. Note the room temperature. Start the temperature log (Bambu cloud, read-only):
   `node calibration/cloudlog.mjs log --out calibration/templogs/2026-12-07-petg-wall-cloud --interval 30 --minutes 150`
   (put the day you print in the folder name).
2. Clean the textured PEI plate (dish soap and water, or IPA), no glue. Load the 3MF, check it shows two objects,
   no brim, and send it as it is.
3. Every 15-20 minutes, look at the wall's two ends: lift starts there if it starts at all. Note when (time or
   layer) and how far paper slides under each end of each piece. Keep the door shut between checks.
4. When it ends, note the chamber temperature, then leave both pieces on the plate until the bed is down to about
   38 °C, as the earlier test pieces were (about 40 minutes).
5. Note whether either piece came off by itself or with very little force, then take them off.
6. Leave them an hour. Stand each on something flat, bed face down, and note whether it rocks and how big the
   gap under the middle or the ends is.
7. Scan both pieces, the bed face included, the same way as the earlier pieces (0.15-0.2 mm resolution is
   enough). The markers on the sides are there to help the passes stitch.
8. Fill in `runs.md`.

## Run 2: pushed to warp

Run 1 stayed down on the bed (no paper under any end) where WarpSim, as then calibrated, had the wall's ends
lifting 0.4 mm; the helmet back hadn't lifted either. So PETG's grip on textured PEI was raised from 1.1 to 4 to
match (`../verdict.ts` scores every test print's lift). Run 2 checks the other side: the same plate, pushed to
warp, which WarpSim then said lifts. (The prediction below is the one made before printing, at grip 4.)

`PETG_H2D_2_block-wall_textured-pei_nobrim_bed50-fans100-door-open.3mf` (`python build.py 2`): run 1's plate and
process, marked **2**, with the filament changed to a 50 °C bed (first layer too) and the part fan and aux fan
at 100% (from layer 4, as the filament has it). The door stays open for the whole print. 1 h 15 min (slicer).
The H2D preset has no air filtration, so the slicer can't run the exhaust fan: the printer's chamber
auto-cooling does, as in run 1.

`RUN=2 npx vite-node calibration/petg-wall-h2d/predict.ts` (room 26 °C):

| | Fast | Normal | Fine |
|---|---|---|---|
| Wall: lift on the bed | 0.40 mm, 38% let go | 0.55 mm, 58% let go | 0.58 mm, 67% let go |
| Block: lift on the bed | 0.13 mm, 8% let go | 0.13 mm, 6% let go | 0.10 mm, 5% let go |
| Peel risk (above 1: an edge lifts) | 1.49 | 1.52 | 1.65 |
| Wall, ends minus middle after removal | +0.67 mm | +0.83 mm | +0.86 mm |
| Block, ends minus middle after removal | +0.33 mm | +0.32 mm | +0.31 mm |

So the wall's ends should lift clearly (paper slides well in), and the block's at most just enough for paper.
WarpSim shows the plate as "Will lift". For comparison, with run 1's settings it now has both pieces holding
(peel risk 0.57) and coming off nearly flat (+0.04 and +0.10 mm). At a 45 °C bed it has both pieces lifting
(`RUN=2 BED=45`: wall 0.60 mm, block 0.34 mm), if run 2 doesn't.

1. Note the room temperature. Start the temperature log with the date in the folder name, as for run 1
   (`--out calibration/templogs/<date>-petg-wall-2-cloud`).
2. Clean the plate as for run 1, no glue. Open the door before the print starts and leave it open.
3. Every 15 minutes, check both ends of both pieces with paper; note when each first lifts and how far paper
   goes in. If a piece breaks loose and the nozzle starts knocking it, stop the print: that's a result too.
4. When it ends, note the chamber temperature, wait for the bed to reach 38 °C (with the door open it gets there
   in about 15 minutes), note whether either piece is loose, take them off.
5. After an hour, stand each on something flat, bed face down: does it rock, and how big is the gap?
   Scanning is optional; the rock test and the lift during the print answer the question.

### How run 2 went

The wall never stuck: nothing of it was on the plate, only strings, from the first layer on. That's the first
layer failing on a 50 °C bed, which WarpSim doesn't model, not lift; so the wall says nothing about warping and
the block printed alone (the wall skipped at layer 33). Paper went under the block's corners by layer 33 and it
lifted visibly more after that. At grip 4 WarpSim had the block alone barely lifting (0.10 mm, "corners lift
slightly"); at 3.5 it lifts 0.19 mm and keeps peeling, while run 1 still holds (peel risk 0.66). PETG's grip is
3.5.

### Run 2's block, scanned

Scanned and measured the way the ASA blocks were (`../asa-bar-h2d/runs.md`, "Scans"): bed face levelled on its
best-fit plane, 5 mm cells, outer 10 mm at each end minus the middle 20 mm. The top face (its markers left out)
gives the thickness. Project: PETG_big_warp_test/run2_block.scanruler.

| | Number end (plate right) | Other end (plate left) | Mean | WarpSim, block alone, grip 3.5, room 26 °C |
|---|---|---|---|---|
| Bed face, ends minus middle | +0.46 mm | +0.59 mm | +0.52 mm | +0.40 mm |
| Thinner than the middle (curl while printing) | 0.26 mm | 0.53 mm | 0.40 mm | lift on the bed 0.19 mm |
| Bed face flatness (max minus min) | | | 0.98 mm (0.80 of it one corner cell at the plate-left end) | 0.53 mm |

The block came off domed, ends up, as WarpSim has it, and most of that dome is curl from printing: the ends are
thinner than the middle, so they had lifted off the plate while the layers above were laid level on them. WarpSim
gets the call right (it lifts) and the bow 0.12 mm under; the curl while printing it has at about half, as with
ASA run 4. The end on the plate's left, on the aux fan's side (run at 100%), curled twice as much as the other;
WarpSim has both ends the same. A room of 24 °C instead of 26 changes the prediction by 0.02 mm.
