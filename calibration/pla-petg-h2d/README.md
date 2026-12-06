# PLA and PETG warp test prints for the H2D

Two plates, one per material, to test whether the refit WarpSim got from the ASA scans
(`../asa-bar-h2d/runs.md`, "Refit") carries over to other plastics. Its sharpest new prediction is that a
thin flat part comes off **domed**: a hot bed keeps the bottom soft while the part prints, then the bottom
shrinks most as it cools, so the corners end up below the middle. The model before the refit had the same
plate curling up instead. Nothing has measured that yet.

- **Bar** (front of the plate): the same ribbed bar as the ASA set, 200 × 20 mm, a 4 mm base with a 4 × 4 mm
  rib. The ASA bars arched ends down by 0.0151 mm per °C the bed sat above the chamber; this tests whether
  that rule holds for another plastic.
- **Plate** (back of the plate): a solid 150 × 150 × 3 mm plate, WarpSim's "Flat plate" sample.

Every piece carries its run number (**1 PLA, 2 PETG**), raised 0.6 mm near its **+X end** (the right-hand
end, seen from the front): on the bar, on the base beside the rib; on the plate, on its top near the middle
of the right-hand edge. The bed face is the side without the number.

The PETG pieces also carry **scan markers**, because the PLA plate was hard to scan and stitch: six different
5 × 5-pixel glyphs (triangle, cross, ring, L, arrow, T) and a few square dots stand 0.6 mm proud on the top faces
(on the bar, on the base either side of the rib, with dots and a dash on the rib top), and tabs 1 mm out from
the side walls, from the bed up, full or half height and each a different width. Nothing is on the bed face.
They are small enough to leave the warp alone (WarpSim's predictions leave them out); measure the bed face
inside the tabs.

Both files use Bambu's own **H2D 0.4 nozzle** presets and the filament's own profile, on the **Textured PEI
Plate**, with the process the ASA plates printed with (5 bottom layers, 10% gyroid infill, Arachne walls,
no brim, no supports). Nothing else is changed: the chamber heater is off (both profiles leave it off).

| File | Filament | Bed | Print time |
|---|---|---|---|
| `PLA_H2D_1_textured-pei_nobrim.3mf` | Bambu PLA Basic | 55 °C | 1 h 37 min |
| `PETG_H2D_2_textured-pei_nobrim.3mf` | Bambu PETG Basic | 70 °C | 1 h 44 min (with the scan markers) |

Both were checked with the Bambu Studio CLI: each slices, with those bed temperatures, the chamber heater
off and no brim.

Run 1 (PLA) printed with the process re-selected as "0.20mm Standard @BBL H2D - Copy", which turns auto brim
and supports for critical regions back on; sliced, the saved file prints no brim and no supports and is
identical to the one built (same layers, same time), and it is committed as printed. Its filament is mapped
to extruder 2: use the same nozzle for run 2.

Why textured PEI, not a cool plate: the doming grows with how much hotter the bed is than the chamber. On
the smooth Cool Plate (PLA at 35 °C) the refit predicts the PLA plate within 0.05 mm of flat, too little to
tell the models apart; on textured PEI it predicts 0.55 mm. If you print on another plate anyway, note it,
since the bed temperature then comes from that plate's setting in the filament profile.

## WarpSim's predictions (made before printing)

| Run | Piece | Refit (current) | Model before the refit | ASA bar rule |
|---|---|---|---|---|
| 1 PLA | bar, ends vs middle | **-0.14 mm** | +0.13 mm | -0.32 mm |
| 1 PLA | plate, corners vs middle | **-0.55 mm** | +0.31 mm | |
| 2 PETG | bar, ends vs middle | **-0.10 mm** | +0.01 mm | -0.47 mm |
| 2 PETG | plate, corners vs middle | **-0.64 mm** | +0.04 mm | |

- All are the bottom face after removal, levelled on its best-fit plane: the bar's outer 10 mm at each end
  minus its middle 20 mm (as the ASA scans were measured); the plate's four 10 × 10 mm corners minus a
  20 mm circle in its middle. **-** means domed (ends or corners down), **+** curled up.
- The ASA bar rule is 0.0151 mm per °C × (bed − chamber at the end), with the chamber WarpSim expects:
  34 °C for PLA, 39 °C for PETG.
- Nothing is predicted to lift or come loose on the plate (bond load 0.3-0.5 of its limit).

So the plate tells the refit from the old model by its sign alone, and the bar tells the refit from a
straight carry-over of the ASA rule. A single print per material can confirm the refit for that material
or show it doesn't carry over; it can't say how the warp changes with bed temperature (a second print at
another bed would).

`npx vite-node calibration/pla-petg-h2d/predict.ts` reproduces the refit column (several minutes);
`CALIB='{"creepScale":0,"bondShear":1}'` gives the old-model column, `ROOM=26` redoes it for a 26 °C room,
`PLATE=cool` or `PLATE=supertack` for another plate.

## Doing each run

1. Start from room temperature, door closed, plate cleaned (dish soap and water, then dry).
2. Use the same plate for both runs.
3. At the end of the print, before touching anything, note the **chamber temperature** the printer shows,
   and whether either piece has lifted at its ends or corners (paper or a feeler gauge gives a number).
4. Let the bed cool below 35 °C with the door closed, then flex the plate to take the pieces off. Note any
   piece that came off by itself.
5. Scan both pieces, bottom face included, named by run and piece, e.g. `run1_plate`. A large flat plate
   has little shape for the scanner to track: the PETG pieces' glyphs and side tabs are there for it to lock
   onto; stickers on the top face help too if it still loses tracking (keep the bed face clear).

No scanner time? Lay a straightedge corner to corner across the plate's bed face, both diagonals: if it
rocks on the middle with a gap at the corners, the plate is domed; if it touches at the corners with a gap
in the middle, it curled up. Feeler gauges or stacked paper (about 0.1 mm a sheet) in the gap give the size.

Notes to send back, per run: room temperature, chamber temperature at the end, any lift on the bed, whether
a piece came off by itself, plate type, anything odd.

`flat_plate_150x150x3.stl` (here) and `../asa-bar-h2d/ribbed_bar_200.stl` are the exact reference shapes,
without the numbers or markers. `build.py` rebuilds both projects from the system presets in your Bambu Studio
install, reusing the ASA set's build script; `python build.py 2` rebuilds the PETG one alone, leaving the PLA
file as it printed.
