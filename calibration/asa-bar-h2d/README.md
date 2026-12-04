# ASA warp calibration prints for the H2D

Four plates, each with two test pieces, going from a setup that should hold to one that should lift.
Scan each piece, and WarpSim's predictions below get checked against real parts.

- **Bar** (front of the plate): WarpSim's "Ribbed bar 200 mm" sample, 200 × 20 mm, a 4 mm base with a
  4 × 4 mm rib on top. Thin, so it tests the bed bond and cooling without much build-up.
- **Block** (back of the plate): a solid 150 × 20 × 30 mm block. Tall, so it tests how layers laid onto
  an already cooled part lock in curl (WarpSim's build step).

Every piece carries its run number, raised 0.6 mm, near its **+X end** (the right-hand end, seen from
the front): on the bar, on the base beside the rib; on the block, on its top. So the numbers tell you
both which plate a piece came from and which way round it was printed.

Every file is Bambu's own **H2D 0.4 nozzle**, **0.20mm Standard @BBL H2D** and **Bambu ASA @BBL H2D 0.4
nozzle** presets, on the **Textured PEI Plate** (the CryoGrip plate isn't rated for ASA), with only
these changes:

| File | Brim | Chamber heater | Bed | Print time |
|---|---|---|---|---|
| `ASA_H2D_1_heater65_nobrim.3mf` | none | 65 °C (profile) | 100 °C (profile) | 1 h 18 min (includes chamber heat-up) |
| `ASA_H2D_2_heater-off_nobrim.3mf` | none | off | 100 °C | 1 h 07 min |
| `ASA_H2D_3_heater-off_nobrim_bed90.3mf` | none | off | 90 °C | 1 h 07 min |
| `ASA_H2D_4_heater-off_nobrim_bed85.3mf` | none | off | 85 °C | 1 h 07 min |

All four were checked with the Bambu Studio CLI: each slices, and its G-code sets those bed and chamber
temperatures with no brim. If you change the plate type in Bambu Studio, note it: the bed temperature
then comes from that plate's setting in the filament profile.

## WarpSim's predictions (before any print)

| Run | Piece | Bond load | Lift on the bed | First layer let go | Bottom flatness after removal | Ends vs middle | Chamber air |
|---|---|---|---|---|---|---|---|
| 1 heater 65 | bar | 0.86 | 0.02 mm | 0% | 0.22 mm | +0.17 mm | 65 °C |
| 1 heater 65 | block | 1.08 | 0.21 mm | 56% | 0.28 mm | +0.22 mm | 65 °C |
| 2 heater off | bar | 0.89 | 0.08 mm | 7% | 0.21 mm | +0.13 mm | 48 °C |
| 2 heater off | block | 0.95 | 0.28 mm | 70% | 0.41 mm | +0.33 mm | 48 °C |
| 3 heater off, bed 90 | bar | 1.20 | 0.40 mm | 50% | 0.40 mm | +0.27 mm | 45 °C |
| 3 heater off, bed 90 | block | 0.90 | 0.23 mm | 84% | 0.36 mm | +0.28 mm | 45 °C |
| 4 heater off, bed 85 | bar | 1.29 | 0.43 mm | 61% | 0.43 mm | +0.29 mm | 43 °C |
| 4 heater off, bed 85 | block | 0.83 | 0.20 mm | 89% | 0.35 mm | +0.27 mm | 43 °C |

- **Bond load** is the load on the bed bond at the worst edges at the end of the print: 1 means at its
  limit. A piece whose first layer has largely let go reads lower, because the bond that's left carries
  less; that's why the block's number falls from run 1 to run 4.
- **Bottom flatness** is the peak-to-valley of the bottom face against its best-fit plane, after removal.
  **Ends vs middle** is the bottom at the outer 15 % of the length minus the middle 30 %: + means the
  ends curl up.
- If the model treated the block as printed all at once instead of in 10 mm build steps, its flatness
  would be 0.17 / 0.21 / 0.14 / 0.10 mm for runs 1–4. The difference between that and the table is what
  the block's scans calibrate.

The block is predicted to lift at its ends on every plate, and it may come loose on runs 3 and 4. Watch
the first half hour and stop the print if a piece gets knocked around by the nozzle.

`npx vite-node calibration/asa-bar-h2d/predict.ts` reproduces this table from the current model (it
takes several minutes).

## Doing each run the same way

1. Start from room temperature, door closed, plate cleaned (dish soap and water, then dry).
2. Use the same plate, the same spool and the same nozzle (left or right) for all four runs.
3. At the end of the print, before touching anything:
   - note the **chamber temperature** the printer shows;
   - look along each piece at bed level: are the ends lifted? A feeler gauge or a sheet of paper
     under each end gives a number.
4. Let the bed cool to below 40 °C with the door closed, then flex the plate to take the pieces off.
   Note any piece that came off by itself.
5. Scan each piece, bottom face included (that's the face that tells the most), and name each scan by
   run and piece, e.g. `run2_block`.

Notes to send back with the scans, per run: room temperature, chamber temperature at the end, lift at
each end of each piece on the bed (or "none"), whether a piece came off by itself, plate type, nozzle,
anything odd.

`ribbed_bar_200.stl` and `block_150x20x30.stl` are the exact reference shapes (without the numbers) to
compare the scans against. `build.py` rebuilds all of this from the system presets in your Bambu
Studio install.
