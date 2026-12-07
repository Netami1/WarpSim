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
