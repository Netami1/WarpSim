# PC and PA6-CF warp test prints for the H2D

The first engineering plastics in the calibration set. WarpSim's PC and PA models are handbook numbers that no
print has checked, above all how hard they grip the plate: PETG's grip had to go from 1.1 to 3.5 once its prints
stayed down (`../verdict.ts`). These two plates test that, and the hot-chamber side of the model.

Each plate carries the ASA set's two pieces (`../asa-bar-h2d`), so the results line up with the ASA, PLA and
PETG prints. They sit near the plate's centre, 20 mm apart, so the glue goes on one small patch (the earlier
plates had them 70-115 mm apart):

- **Bar** (front): the ribbed bar, 200 × 20 mm, a 4 mm base with a 4 × 4 mm rib. The bed bond and the arch after
  removal.
- **Block** (back): 150 × 20 × 30 mm. Tall enough to reach a second build step (the layer-on-layer mismatch), and
  the likelier of the two to lift.

Every piece carries its run number (**1 PC, 2 PA6-CF**), raised 0.6 mm near its **+X end** (the right-hand end,
seen from the front): on the bar, on the base beside the rib; on the block, on its top. The bed face is the side
without the number. Scan markers as on the PETG pieces: glyphs and dots 0.6 mm proud on the top faces, tabs on
the bar's sides (1 mm out, from the bed up, as on the PETG bar), glyphs on the block's long sides (none within 4 mm
of the bed). Nothing is on the bed face.

## The prints

Both on the **Textured PEI Plate with Bambu glue stick** (Bambu lists glue as required for PC and PA on Textured
PEI), no brim, the chamber heater on, and the process the earlier plates printed with: 0.20mm Standard @BBL H2D
with 5 bottom layers, 10% gyroid infill and Arachne walls.

| File | Filament | Preset | Nozzle | Bed | Chamber heater | Print time (slicer) |
|---|---|---|---|---|---|---|
| `PC_H2D_1_textured-pei-glue_nobrim.3mf` | Overture PC Professional | Generic PC @BBL H2D, brought inside Overture's figures (nozzle 250–270 °C, bed 90–106 °C) | 270 °C | 105 °C | 65 °C | 1 h 29 min |
| `PA6-CF_H2D_2_textured-pei-glue_nobrim.3mf` | Bambu PA6-CF | Bambu PA6-CF @BBL H2D, unchanged | 275 °C | 100 °C | 60 °C | 1 h 49 min |

`python build.py` writes both and slice-checks them with the Bambu Studio CLI (`python build.py 2` for one).

Before printing:
- **Dry both spools.** Overture says under 75 °C for 7 hours for PC (longer makes it brittle); dry the PA6-CF as its
  spool label says. Wet nylon and PC print badly and stick worse, which would spoil the test.
- **Glue**: one thin, even coat of the Bambu glue stick over one patch covering both pieces, about x 70–280,
  y 125–195 mm (the bar is at x 74–276, y 129–151; the block at x 100–250, y 169–191), the same on both plates.
  Note anything different.
- **PA6-CF needs a hardened nozzle** (the preset asks for HRC 40): check the extruder it prints with has one.

During the print, as before: slide a sheet of paper at each end of each piece now and then, and note when (layer or
time) it first goes under, which end, and the room temperature. After: note the bed temperature at removal, then scan.

## Prediction

Written before the prints, with WarpSim's handbook numbers. Both plates stayed down, and PC and nylon have
since been fitted to the scans: see `runs.md`.

`npx vite-node calibration/pc-pa6cf-h2d/predict.ts` (Normal resolution, 25 °C room; `GLUE=0` for no glue):

| Run | Plate | Bar: peel / lift / let go | Block: peel / lift / let go | Distortion after removal |
|---|---|---|---|---|
| 1 PC | comes off the bed | 4.2 / 0.14 mm / 88% | 11.3 / 0.53 mm / 91% | 1.04 mm |
| 2 PA6-CF | lifts | 2.9 / 0.36 mm / 83% | 7.1 / 0.23 mm / 87% | 0.33 mm |

Peel is the bond's load over its strength: WarpSim calls anything over 1 lifting. Without glue it is worse still
(PC 6.3 and 16.9, PA6-CF 7.2 and 17.9).

These are far past anything the earlier prints reached, and they rest on the grip WarpSim guesses on Textured
PEI: about 0.28 for PC and 0.17 for PA6-CF (× 1.5 and × 2.5 with glue), against PETG's fitted 3.5. If the pieces stay down, those guesses are too low and these prints set them; if they lift, how early
and how far says by how much. Either way, watch the first half hour: a block that lets go can be knocked over.
