# ASA ribbed bar on the H2D: warp calibration prints

Four prints of WarpSim's "Ribbed bar 200 mm" sample (200 × 20 mm, 4 mm base with a 4 × 4 mm rib on top),
going from a setup that should hold to one that should lift. Scan each bar, and WarpSim's predictions
below get checked against real parts.

Every file is Bambu's own **H2D 0.4 nozzle**, **0.20mm Standard @BBL H2D** and **Bambu ASA @BBL H2D 0.4
nozzle** presets, on the **Textured PEI Plate**, with only these changes:

| File | Brim | Chamber heater | Bed | Print time |
|---|---|---|---|---|
| `ASA_bar_H2D_1_heater65_nobrim.3mf` | none | 65 °C (profile) | 100 °C (profile) | 39 min (includes chamber heat-up) |
| `ASA_bar_H2D_2_heater-off_nobrim.3mf` | none | off | 100 °C | 27 min |
| `ASA_bar_H2D_3_heater-off_nobrim_bed90.3mf` | none | off | 90 °C | 27 min |
| `ASA_bar_H2D_4_heater-off_nobrim_bed85.3mf` | none | off | 85 °C | 27 min |

All four were checked with the Bambu Studio CLI: each slices, and its G-code sets those bed and chamber
temperatures with no brim. If your plate isn't the Textured PEI, switch the plate type in Bambu Studio and
note it: the bed temperature then comes from that plate's setting in the filament profile.

## WarpSim's predictions (before any print)

| Run | Peel risk | Lift on the bed | First layer let go | Bottom flatness after removal | Edge rise | Chamber air |
|---|---|---|---|---|---|---|
| 1 heater 65 | 0.91 | 0.02 mm | 0% | 0.09 mm | 0.06 mm | 65 °C |
| 2 heater off | 1.42 | 0.06 mm | 12% | 0.11 mm | 0.04 mm | 48 °C |
| 3 heater off, bed 90 | 2.03 | 0.12 mm | 32% | 0.11 mm | 0.04 mm | 45 °C |
| 4 heater off, bed 85 | 2.43 | 0.57 mm | 75% | 0.51 mm | 0.28 mm | 43 °C |

Peel risk 1 means the bed bond is at its limit at the worst edges; above 1 the ends should start to lift.
Run 4 may come loose. Watch the first minutes and stop it if the bar gets knocked around.
`npx vite-node calibration/asa-bar-h2d/predict.ts` reproduces this table from the current model.

## Doing each run the same way

1. Start from room temperature, door closed, plate cleaned (dish soap and water, then dry).
2. Use the same plate, the same spool and the same nozzle (left or right) for all four runs.
3. At the end of the print, before touching it:
   - note the **chamber temperature** the printer shows;
   - look along the bar at bed level: are the ends lifted? A feeler gauge or a sheet of paper
     under each end gives a number;
   - mark the **+X end** (the right-hand end, seen from the front) with a marker on top of the rib.
4. Let the bed cool to below 40 °C with the door closed, then flex the plate to take the bar off. Note
   if it came off by itself.
5. Scan the bar, bottom face included (that's the face that tells the most), and keep the scan with the
   run number in its name.

Notes to send back with the scans, per run: room temperature, chamber temperature at the end, lift at
each end on the bed (or "none"), whether it came off by itself, plate type, nozzle, anything odd.

`ribbed_bar_200.stl` is the exact reference shape to compare the scans against. `build.py` rebuilds all
of this from the system presets in your Bambu Studio install.
