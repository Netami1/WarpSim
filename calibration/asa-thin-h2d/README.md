# ASA thin bars (H2D), run 5

Does WarpSim's "stays down" hold for thin ASA parts? In ASA run 1 (`../asa-bar-h2d`, chamber heater 65 °C, bed
100 °C) the 8 mm ribbed bar lifted at its ends, paper under them, while WarpSim had it holding (peel load 0.57).
It sat beside a 30 mm block, which kept it on the plate for another hour. Every thin ASA part printed so far
lifted, so nothing has tested whether WarpSim's "holds" can be trusted for thin parts, and finer build steps
or a finer grid don't make the run 1 bar lift in the model either.

This plate repeats run 1's settings with three low bars and nothing tall, and WarpSim has every bar holding:

| Bar (front to back) | Size | On the plate: lift / let go / peel load | Ends minus middle after removal | On its own: the app says |
|---|---|---|---|---|
| flat4 | 200 x 20 x 4 mm | 0.00 mm / 0% / 0.56 | -0.51 mm (arched, ends down) | holds (peel 0.34) |
| ribbed8 | 200 x 20 x 8 mm, run 1's bar | 0.00 mm / 0% / 0.56 | -0.40 mm | holds (0.60) |
| flat8 | 200 x 20 x 8 mm | 0.00 mm / 0% / 0.45 | -0.19 mm | holds (0.27) |

The whole plate: **holds** (peel risk 0.55), 69 min modelled (the slicer says 1 h 22 min), chamber 65 °C, a
24.2 °C room. `node calibration/asa-thin-h2d/predict.mjs` reproduces this table (`ROOM=26` for another room).

What it tells:
- **A bar lifts on the bed:** WarpSim's "stays down" misses thin ASA parts, the error that matters most (a
  part it calls fine that isn't). Which bar lifts, and how much, says what to fix.
- **All three hold:** WarpSim is right for thin parts printed on their own, and run 1's bar lifted because the
  block kept it on the plate. Then the open question is how WarpSim handles a part that waits for a taller one.
- **Either way the scans** check the arch after removal, which WarpSim has at 0.2-0.5 mm, ends down (the ASA
  bars so far came off arched 0.5-0.8 mm). A bottom arched that much isn't flat, even on a part that held.

## The print

`ASA_H2D_5_thin-bars_heater65_nobrim.3mf`: Bambu's own H2D, ASA and 0.20mm Standard system presets, the
process the earlier plates printed with (5 bottom layers, 10% gyroid, Arachne walls), no brim, textured PEI.
The ASA preset heats the chamber to 65 °C and the bed to 100 °C, as in run 1. Each bar carries the number 5
near its +X end (on the plate's right) and scan markers on its top, raised 0.6 mm; nothing on the bed face or
the sides. `python build.py` rebuilds it, with the reference shapes `bar_200x20x4.stl`, `bar_200x20x8.stl`
(the ribbed bar's is `../asa-bar-h2d/ribbed_bar_200.stl`).

## Doing the run

Do it the way the ASA set was done (`../asa-bar-h2d/README.md`, "Doing each run the same way"):

1. Start from room temperature, door closed, plate cleaned (dish soap and water, then dry). Note the room.
2. At the end of the print, before touching anything: note the chamber temperature, then slide paper under
   each end of each bar, and along each bar. Note which bar, which end, and how far the paper goes.
3. Let the bed cool to below 40 °C with the door closed, then flex the plate to take the bars off. Note any
   that came off by itself.
4. Scan each bar, bed face included.

## What happened

Room about 27 °C, chamber 65 °C the whole print. No bar was seen to lift, and all three
took medium-light force to take off the plate the next morning (ribbed8 the easiest). WarpSim's "holds" was
right for all three, so ASA run 1's bar lifted because of the block beside it, not because thin parts lift.

Each bar was scanned bed face up only (bed face and sides, no top), levelled on its bed face and turned
square to one side; heights on a 5 mm grid 2.5 mm in from the edges. Ends are the outer 10 mm, middle the
centre 20 mm. Negative: the ends sit below the middle (an arch).

| Bar | Ends minus middle (scan) | The two ends | Flatness | WarpSim (on the plate, room 27 °C) |
|---|---|---|---|---|
| flat4 | -0.49 mm | -0.50 / -0.47 | 0.57 mm | -0.49 mm |
| ribbed8 | -0.32 mm | -0.30 / -0.35 | 0.44 mm | -0.39 mm |
| flat8 | -0.35 mm | -0.34 / -0.35 | 0.40 mm | -0.19 mm |

All three arch ends down, as WarpSim said. flat4 is exact and ribbed8 within 0.07 mm, but the solid 8 mm
bar bows almost twice what WarpSim gives: it has the thick bar too stiff, or too little bend locked in over
its extra layers. The bars sat on the plate overnight before coming off, which if anything eases the bow.

### Why flat8 comes out flatter in WarpSim

The arch is creep: the bottom sits near 100 °C for the whole print and gives way under the cooler layers
above it, so it comes off shorter than the top. With creep off all three bars come out nearly flat (+0.08
to +0.18 mm). WarpSim's arch falls off with thickness faster than the real one does: flat8 / flat4 is 0.39 in
WarpSim and 0.71 scanned, and the shape along the bar is the same, only smaller. None of the settings moves
that ratio without breaking the earlier prints (scored with `calibration/joint-fit.ts`, which now includes
run 5):

| Change (all prints) | flat4 / ribbed8 / flat8 | rms, all 15 scanned pieces |
|---|---|---|
| none | -0.49 / -0.39 / -0.19 | 0.105 mm |
| creep falls off faster with temperature (`creepDecadeK` 14, `creepScale` 0.1) | -0.46 / -0.46 / -0.33 | 0.136 mm (ASA 2-4 bars over by up to 0.20) |
| softer infill core (2.5 %) | -0.54 / -0.41 / -0.20 | 0.105 mm |
| more heat lost from the top (`hNatural` 18) | -0.59 / -0.44 / -0.25 | 0.121 mm |
| bed grips through the cool-down (`coolGrip` 0.3) | -0.35 / -0.22 / +0.02 | |
| finer grid, build steps of 6 or 3 mm, slower or faster relaxation | flat8 -0.14 to -0.19 | |

So the model stays as it is. flat8 (0.16 mm under) and ASA run 4's block (0.28 mm under) are the pieces it
misses by more than 0.15 mm, and the miss is in how flat a part comes out, not whether it stays down.
