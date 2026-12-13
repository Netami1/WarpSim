# Plate-thickness warp test print for the H2D

Four flat plates on one print, **120 × 120 mm, 2, 3, 4 and 5 mm thick**, to find out why WarpSim's thin plates
curl about twice what was scanned once its grids were made to agree (commit 95a19c1: PETG plate -0.78 mm against
a scan of -0.45, PLA -0.36 against -0.15), while its bars don't (PLA bar -0.20 against -0.33).

## What the model says makes a plate curl

In WarpSim a thin part's curl comes from creep on the hot bed, and only from that: with creep switched off the
3 mm PETG plate comes out flat (+0.02 mm). The bottom sits near the bed's temperature and relaxes; the top, cooled
by the air and fans above it, relaxes less, so after removal the top ends up shorter. The locked-in strain from
the thermal model is the same in every layer of the plate (-3,730 µε), so it plays no part. Three things set the
curl, all about the temperature gradient through the plate and how long the plate sits on the bed:

- **The sparse core.** With 5 bottom and 5 top layers a 3 mm plate is a 1 mm shell, 1 mm of 10% gyroid and a 1 mm
  shell. The core is a heat barrier: at the print's end the model has the bottom shell at 67 °C and the top
  shell at 53 °C. Printed solid, the same lone 150 mm plate curls half as much (PETG -0.61 to -0.30, PLA -0.35 to
  -0.18). A 2 mm plate has no core, and alone it barely curls (-0.08 / -0.09).
- **The bed's temperature against the plastic's softening point.** PETG on a 55 °C bed instead of 70: -0.61 to
  -0.22.
- **When it comes off.** The longer the plate waits on the cooling bed, the more the bend creeps back out. Lone
  3 mm plate, taken off at once / at the usual 37.5 °C bed / after 4 h: PETG -0.90 / -0.61 / -0.38, PLA -0.99 /
  -0.35 / 0.00. The scans so far suggest real parts keep their bend through the wait
  (`../pla-petg-h2d/runs.md`, "Model-only checks").

None of those can be told apart with one plate per material, and the overnight refits show what happens then: they
bend material settings instead (PETG's expansion to its search limit, PLA's softening point from 60 to 41 °C)
and the held-out pieces get worse. These plates separate them: the 2 mm plate has no core, the 3, 4 and 5 mm
plates have 1, 2 and 3 mm of it, and all four see the same bed, chamber and removal.

## The print

- Bambu's own **H2D 0.4 nozzle** presets, the filament's own profile, the **Textured PEI Plate**, and the process
  the PLA / PETG plates printed with: 5 bottom layers, 5 top layers, 10% gyroid, Arachne walls, no brim, no
  supports, chamber heater off.
- Each plate carries **its thickness** as a digit raised 0.6 mm near its **+X edge** (the right-hand edge, seen
  from the front). The bed face is the side without it.
- **Scan markers** as on the PETG run: six 8 mm glyphs (a different order on each plate) and four dots on the
  top, and 1 mm tabs on the side walls, none on the bed face. Measure the bed face inside the tabs.
- Plates 10 mm apart at x 49-301, y 34-286, inside both nozzles' reach. Use the same nozzle as runs 1 and 2
  (extruder 2).

| File | Run | Filament | Bed | Print time |
|---|---|---|---|---|
| `PETG_H2D_3_plates-2-5mm_textured-pei_nobrim.3mf` | 3 | Bambu PETG Basic | 70 °C | 3 h 21 min |
| `PLA_H2D_4_plates-2-5mm_textured-pei_nobrim.3mf` | 4 | Bambu PLA Basic | 55 °C | 3 h 17 min |

Both were written and slice-checked with the Bambu Studio CLI (`python build.py`). `flat_plate_120x120x<t>.stl`
are the reference shapes, without the digits and markers.

**Print PETG first:** it curls most, so its signals are largest. PLA second: the two overnight refits disagree
most about it (3 mm: -0.31 against -0.12).
**Take the PETG plates off when the bed reads 55 °C**, all four together, and note the time since the print
ended. The scoring below says that removal teaches the model most (1.72 against 1.04 when left until 37.5 °C),
because it tests the removal timing and the core at once. If you print PETG a second time, leave that copy on the
plate for 4 h (1.57). Take PLA off at the usual 37.5 °C. Whatever you do, **note when each plate comes off**
(the bed temperature on the screen, or the minutes after the print ended).

## WarpSim's predictions (made before printing)

Corners minus middle of the bed face after removal, levelled; the four 10 × 10 mm corner squares minus a 20 mm
circle in the middle, as the earlier plates were measured. **-** means domed (corners down). Normal resolution,
commit 95a19c1.

| | 2 mm | 3 mm | 4 mm | 5 mm |
|---|---|---|---|---|
| PETG, defaults | -0.33 | -0.59 | -0.54 | -0.24 |
| PETG, if the core didn't matter (printed solid) | -0.34 | -0.30 | -0.24 | -0.04 |
| PETG, overnight refit | -0.19 | -0.34 | -0.32 | -0.18 |
| PETG, overnight refit b | -0.21 | -0.36 | -0.30 | -0.12 |
| PETG, defaults, taken off at a 55 °C bed | -0.47 | -0.81 | -0.71 | -0.29 |
| PETG, defaults, left on the plate 4 h | -0.20 | -0.34 | -0.30 | -0.12 |
| PLA, defaults | -0.15 | -0.25 | -0.25 | -0.15 |
| PLA, if the core didn't matter | -0.15 | -0.13 | -0.12 | -0.04 |
| PLA, overnight refit | -0.17 | -0.31 | -0.32 | -0.28 |
| PLA, overnight refit b | -0.07 | -0.12 | -0.12 | -0.12 |
| PLA, defaults, taken off at once (55 °C bed) | -0.84 | -1.04 | -0.80 | -0.07 |
| PLA, defaults, left on the plate 4 h | 0.00 | 0.00 | 0.00 | 0.00 |

How to read the scans against it:

- **3 mm curls well past 2 mm** (PETG about 1.8×): the sparse core matters, as modelled. **3 mm about the same as
  2 mm or less, falling steadily with thickness**: the core matters much less than modelled, and the plates'
  excess curl is the core's heat barrier or its stiffness in the model.
- **All four about the same fraction of the defaults' figures**: the core is right and something shared is off
  (the bed's grip, creep, the fan), and then the refits' level is the better guide.
- The 2 mm plate finishes after 10 layers and then sits on the hot bed while the others print; alone it would
  curl about a quarter as much. That wait is part of what this print tests.

## How much each print would teach the model

From `calibration/compute/sensitivity.ts` with `DESIGN=1` at normal resolution (commit 95a19c1 plus this
layout). Information gain is in nats: how much the uncertainty in WarpSim's 34 settings would shrink if the
print's pieces were scanned too, on top of the 15 pieces already scanned.

| Print | Gain |
|---|---|
| Bars 3 / 6 / 12 mm tall, ASA, heater off | 2.63 |
| PLA bar + plate, taken off hot (bed 50 °C) | 2.09 |
| Bars 3 / 6 / 12 mm tall, PETG | 1.87 |
| **Plates 2 / 3 / 4 / 5 mm, PETG, taken off at a 55 °C bed** | **1.72** |
| PETG bar + plate, taken off hot (bed 60 °C) | 1.67 |
| **Plates 2 / 3 / 4 / 5 mm, PETG, left on the plate 4 h** | **1.57** |
| **Plates 2 / 3 / 4 / 5 mm, PETG, taken off at 37.5 °C** | **1.04** |
| **Plates 2 / 3 / 4 / 5 mm, PLA** | **0.66** |
| PLA bar + plate, left on the plate 4 h | 0.18 |

No print on its own pins any of the settings the scans leave free (the relaxation times, stiffness and grip
other than ASA's) below half their prior spread. Those barely move any piece, so they matter little for the
predictions either. What the plates do is separate the settings the refits traded against each other: PETG's
expansion, `shrinkScale`, `creepDecadeK`, PLA's softening point and the chamber's warmth.
