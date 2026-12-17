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

### Run 3c, PETG rotated 180° (2026-12-16)

[`PETG_H2D_3c_rotated-180.3mf`](PETG_H2D_3c_rotated-180.3mf) rotates the committed run 3 project
about (175, 160) mm, including the raised digits and scan markers. The digits are now on the −X edges.
The front row is 5 mm left and 4 mm right. The back row is 3 mm left and 2 mm right.
Bambu Studio 02.09.02.62 estimates 3 h 20 min and 155 g. This file is separate from the two build.py outputs.

Print finished at approximately 3:10 pm local time. Removed at 4:53 pm, about
103 minutes after printing, with the textured PEI plate at 28 °C (near room
temperature). The operator heard sounds resembling release during cooldown.
The parts were still well adhered at removal and came off easily after a quick
flex of the plate. The sounds do not establish detachment or a release time.
Scans are pending. Use cold run 3b (94 minutes) as the closer reference.
Scan the bed faces as in run 3.

Compare the signed corner-minus-middle readings for 4 mm minus 3 mm. Run 3 gave +0.07 mm and 3b +0.06 mm.
If a repeatable location effect adds to the thickness effect, the mean of the two runs' differences
estimates the thickness contrast and half their difference estimates the location contrast.
The same calculation pairs 5 mm with 2 mm. Rotation also changes marker orientation and can change
toolpath order. A position effect alone would not identify the heater as its cause.

### Building the original projects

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

## Scans

### Run 3, PETG (taken off at a 48 °C bed)

Scanned bed face only (CrealityScan, `PETG_2` … `PETG_5`), measured in ScanRuler: auto-aligned standing on the
bed face, then the mean height of the bed face (vertices facing down within 30°) in each 10 × 10 mm corner square
and within 10 mm of the middle, as the model measures it. A tilt or offset cancels out of corners minus middle,
so the alignment's plane does not change the figure. "Inset" takes the corner squares 5 mm in from the edges.
Projects: `run3_plate<t>.scanruler` beside each scan.

| | 2 mm | 3 mm | 4 mm | 5 mm |
|---|---|---|---|---|
| **Scan** | **-0.05** | **-0.37** | **-0.30** | **-0.23** |
| Scan, inset corners | -0.03 | -0.30 | -0.24 | -0.20 |
| Defaults, off at 48 °C | -0.40 | -0.70 | -0.63 | -0.28 |
| Overnight refit, off at 48 °C | -0.24 | -0.43 | -0.39 | -0.21 |
| Overnight refit b, off at 48 °C | -0.26 | -0.45 | -0.36 | -0.15 |
| Defaults, solid infill | -0.40 | -0.36 | -0.29 | -0.05 |
| Defaults, part fan off | -0.33 | -0.61 | -0.55 | -0.16 |
| Defaults, `creepScale` ×3 | -0.51 | -0.77 | -0.54 | -0.20 |
| Defaults, `creepDecadeK` 15 | -0.53 | -0.86 | -0.63 | -0.24 |
| Defaults, `hNatural` ×2 | -0.53 | -0.87 | -0.72 | -0.34 |
| Defaults, `bedCoolMin` 10 | -0.53 | -0.89 | -0.74 | -0.24 |

What it shows:

- **The 2 mm plate is flat.** Every variant curls it -0.24 to -0.53. It has no core, so the core is not what
  bends it in the model.
- **The defaults over-curl the 2, 3 and 4 mm plates by the same amount** (0.35, 0.33, 0.33 mm) **and the 5 mm
  plate hardly** (0.05). The plates print together, so the 2 mm plate is finished after 10 layers and waits on the
  hot bed, under the fans, while the rest print; the 3 and 4 mm plates wait less; the 5 mm plate does not wait.
  The model's excess follows having waited, not how long: whatever a finished plate picks up in the model while
  the print goes on around it, the real plates don't.
- **The core's share looks right.** From 3 mm up the curl falls with thickness as the defaults have it, and the
  step from 2 to 3 mm (0.32 mm) matches the defaults' (0.30).
- The overnight refit is closest from 3 mm up (within 0.09 mm) but still curls the 2 mm plate.

### What was wrong, and the fix

Two things made a finished plate pick up curl while the rest printed:

- **The part fan reached the whole plate.** Its cooling fell off only with the depth below the layer being
  printed, so a 2 mm plate finished 130 mm from the nozzle stayed under about 70% of the fan for the rest of
  the print. It now also falls off with the distance from what the current layer prints (`src/sim/thermal.ts`,
  the same 6 mm length as the depth fall-off): over a layer the nozzle visits everything in it, and nothing
  else. The 2 mm plate's top-to-bottom difference while it waits drops from 8.4 to 6.3 K.
- **PETG crept too readily at bed temperatures.** With its softening point (`tSolid`) at 80 °C, creep relaxed
  the plate's gradient in 7-16 min, so an hour's wait locked it in as a bend. At 70 °C
  (`src/data/materials.ts`) the scanned PETG pieces fit as a whole. Steeper creep fall-off for every material
  (`creepDecadeK` 15 down to 3) was tried first: it flattens the plates but takes the bars' and the ASA pieces'
  curl with it, since creep is what curls them all.

Every scanned piece, normal resolution, taken off as each was:

| | Scan | Before | Fan reach only | Fan reach + PETG `tSolid` 70 |
|---|---|---|---|---|
| PETG2 bar | -0.24 | -0.27 | -0.26 | -0.30 |
| PETG2 plate | -0.45 | -0.78 | -0.72 | -0.38 |
| PETG3 2 mm | -0.05 | -0.40 | -0.33 | -0.19 |
| PETG3 3 mm | -0.37 | -0.70 | -0.62 | -0.36 |
| PETG3 4 mm | -0.30 | -0.63 | -0.60 | -0.39 |
| PETG3 5 mm | -0.23 | -0.28 | -0.28 | -0.30 |
| rms, the 15 earlier pieces | | 0.148 | 0.140 | 0.124 |
| rms, the 4 plates | | 0.292 | 0.239 | 0.089 |
| rms, all 19 | | 0.188 | 0.166 | 0.117 |

The ASA and PLA pieces move by 0.01 mm at most. The lift verdicts (`calibration/verdict.mjs`) still catch every
lift (9 of 9 pieces, 6 of 6 plates); the PETG helmet back goes from a false alarm to holds, and the PETG block
that lifted on a 50 °C bed is called close (peel 0.83, was 1.39) rather than lifts.

Still open: the 2 mm plate keeps -0.19 against a flat scan. Taking the chamber fan's draught out (`hVent` 0)
brings it and the other plates closer still (rms 0.064 with `tSolid` 70) but costs the PETG bar its curl; it
was left as fitted.

### Run 3 again, PETG, left on the plate (prediction, made before scanning)

The same file printed a second time (16:42-20:12 by Bambu's task history, `node calibration/cloudlog.mjs tasks`)
and left on the plate until it was at room temperature, taken off 94 min after the print ended. WarpSim at the
defaults above (fan reach, PETG `tSolid` 70), normal resolution:

| | 2 mm | 3 mm | 4 mm | 5 mm |
|---|---|---|---|---|
| Taken off at a 48 °C bed (the first copy; scanned -0.05 / -0.37 / -0.30 / -0.23) | -0.19 | -0.36 | -0.39 | -0.30 |
| Left 94 min | -0.07 | -0.13 | -0.14 | -0.11 |
| Left 4 h | -0.03 | -0.04 | -0.04 | -0.03 |

In the model creep slows tenfold per 23 °C of cooling but never stops (at 25 °C it still relaxes with a time
constant near 3 h), so a plate left on the plate keeps creeping flatter. Real PETG 50 °C under its glass
transition should not. If this copy scans like the first, the model's creep-back during the cool-down is too
strong and should die off as the part cools.

Scanned (bed face only, `PETG2-2` … `PETG2-5`, measured as the first copy, each plate's regions centred on its
own bed face; projects `run3b_plate<t>.scanruler` beside each scan):

| | 2 mm | 3 mm | 4 mm | 5 mm |
|---|---|---|---|---|
| **Scan, left 94 min** | **+0.07** | **-0.28** | **-0.22** | **-0.13** |
| Scan, inset corners | +0.07 | -0.22 | -0.17 | -0.11 |
| Scan, taken off at 48 °C (the first copy) | -0.05 | -0.37 | -0.30 | -0.23 |
| Left minus taken off warm, scans | +0.12 | +0.09 | +0.08 | +0.10 |
| Left minus taken off warm, WarpSim | +0.12 | +0.23 | +0.25 | +0.19 |

- **Waiting on the plate did flatten them, by about 0.1 mm on every plate.** The 2 mm plate went just past flat
  (corners up 0.07). So creep-back on the cooling plate is real, not a model artefact.
- **WarpSim has about twice as much of it** on the 3, 4 and 5 mm plates, and the same on the 2 mm plate. Its
  creep slows tenfold per 23 °C of cooling but never stops, so in the model it goes on at room temperature (left
  4 h it has every plate nearly flat, -0.03 to -0.04), which these scans can't confirm or rule out: both copies
  came off once the change was made, one warm at 48 °C, one cold.
- The two copies are separate prints of the same file, the second started 17 min after the first ended (a warmer
  printer at its start). A copy-to-copy difference would most likely shift all four plates alike, as these did,
  so one copy each can't fully separate the wait from print-to-print scatter.

The defaults fit both copies about as well (rms 0.09 mm taken off warm, 0.11 mm left). The scans are runs
PETG3 and PETG3b in `calibration/fit-core.ts`.

#### Trying to halve the creep-back (not adopted)

Two changes were tried against all 23 scanned pieces (normal resolution); the current model stays.

| | rms, earlier 15 | rms, 8 plates | rms, all 23 | 3 mm plate: warm / left (scans -0.37 / -0.28) |
|---|---|---|---|---|
| Current model | 0.124 | 0.101 | 0.116 | -0.36 / -0.13 |
| Creep slows faster past a knee 10-25 K under `tSolid` (5 or 3 K a decade past it) | 0.145-0.386 | 0.127-0.337 | 0.139-0.369 | -0.36 to -0.60 / -0.33 to -0.70 |
| The bed holds the part through the cool-down (`coolGrip` 1e-4 to 1) | 0.168-0.202 | 0.102-0.121 | 0.149-0.178 | -0.26 to -0.32 / -0.07 to -0.10 |

- A knee steep enough to cut the creep-back cuts nearly all of it (the left copy then curls as much as the warm
  one, or more), and it changes the curl made while printing too: parts of a plate already sit 15-25 K under
  `tSolid` then (the top under the fan). The PLA plate and the ASA bars get much worse.
- Gripping the part flattens every piece alike and leaves the warm-against-left gap (about 0.2 mm, scans 0.1) as
  it was.

So the creep-back's size isn't set by one of these alone. Whether it goes on at room temperature (the model's
left-4-h copy is all but flat) would take two copies taken off at different times after the bed is cold.

### Run 4, PLA (prediction, written before it finished)

Printed 2026-12-14, 1:02-4:28 PM (Bambu cloud), in a 25 °C (77 °F) room; taken off at a 34 °C bed, about an hour
after it ended. Current model (after the fan-reach and
PETG fixes), corners minus middle, mm:

| PLA | 2 mm | 3 mm | 4 mm | 5 mm |
|---|---|---|---|---|
| Taken off at a 37.5 °C bed | -0.14 | -0.24 | -0.25 | -0.15 |
| **Taken off at a 34 °C bed (as done)** | **-0.10** | **-0.17** | **-0.18** | **-0.12** |
| Left on the plate 1.5 h | -0.03 | -0.05 | -0.05 | -0.04 |
| Left on the plate 4 h | 0.00 | 0.00 | 0.00 | 0.00 |

The PETG plates showed the model's flattening on the bed about twice too strong, so if PLA behaves alike, a
late removal should come out curlier than the left-on rows here.

#### Scanned (bed face, ScanRuler; projects `PLA-N\run4_plateN.scanruler`)

Measured as the PETG plates were: mean height of the outer 10 x 10 mm corner squares minus a 10 mm circle at the
middle, with the inset squares (5-15 mm in) as a check.

| PLA, off at a 34 °C bed | 2 mm | 3 mm | 4 mm | 5 mm |
|---|---|---|---|---|
| Scan, outer corners | -0.17 | -0.17 | -0.08 | -0.05 |
| Scan, inset corners | -0.13 | -0.13 | -0.06 | -0.04 |
| Model, off at a 34 °C bed | -0.10 | -0.17 | -0.18 | -0.12 |
| Model, left 55 min | -0.06 | -0.11 | -0.11 | -0.08 |

- rms against the scans 0.07 mm, about the 0.10 of the PETG plates. Added to the fit as run `PLA4`; the
  current model's rms over all 27 scanned pieces is 0.111 (0.116 over the 23 before).
- The 3 mm plate is twisted: two opposite corners at -0.17, the other two at -0.04 and -0.06.
- **The thick plates curl less than modelled, in both plastics.** PLA 4 / 5 mm come out 0.10 / 0.07 flatter
  than the model, PETG's (warm) 0.09 / 0.07. The real curl falls off with thickness faster than the model's,
  like the "if the core didn't matter" rows in the table near the top, which modelled the plates printed solid.
  The 10% gyroid core of a thick plate seems to pull less than the model lets it.
- Unlike PETG's, the 2 mm PLA plate curls as much as the 3 mm one (model: 0.07 less). Both 2 mm plates finish
  early and wait on the hot bed, each bed within 5 K of the plastic's `tSolid`; why only PETG's comes out flat
  is open.

#### Why the thick plates curl less than modelled: what was tried (none adopted)

Each scored against all 27 scanned pieces (normal resolution); current model rms 0.111.

| Change | PLA 2/3/4/5 mm (scans -0.17/-0.17/-0.08/-0.05) | PETG warm 3/4/5 mm (scans -0.37/-0.30/-0.23) | rms, all 27 |
|---|---|---|---|
| Current model | -0.10/-0.17/-0.18/-0.12 | -0.36/-0.39/-0.30 | 0.111 |
| Infill stiffer only as its fill to the power 1.5 / 2 / 3 (now in proportion) | 5 mm -0.12/-0.11/-0.08, rest within 0.05 | about the same | 0.115 / 0.155 / 0.163 |
| Heat crosses the infill 10% more easily (of the gap to solid) | -0.09/-0.15/-0.15/-0.10 | -0.29/-0.32/-0.25 | 0.120 |
| Heat crosses the infill as easily as solid plastic | -0.09/-0.08/-0.08/-0.05 | -0.15/-0.15/-0.11 | 0.201 |
| Plates printed solid (for comparison) | -0.10/-0.08/-0.07/-0.03 | -0.15/-0.14/-0.08 | 0.208 |
| PLA conducts heat as 0.18 / 0.25 W/mK (now 0.13) | 4 mm -0.16 / -0.14 | (PLA only) | 0.109 / 0.107 |
| PLA `tSolid` 55 °C (now 60) | -0.06/-0.09/-0.09/-0.09 | (PLA only) | 0.105 |

- **The core's stiffness doesn't matter**; the plates hardly move. It does change the ASA blocks a lot, for the
  worse.
- **Heat flow through the core sets a thick plate's curl.** The infill insulates the bottom skin from the top
  one, and the gradient across it is what curls the plate. Letting heat through matches the PLA 4 and 5 mm plates
  exactly, but it flattens the PETG plates and every bar far too much.
- **The real thickness trend differs between the plastics.** From 3 mm to 5 mm, PLA's curl falls to 30% and
  PETG's (warm) to 60%; the model has both near 70-80%. So no setting shared by both fits, and the PLA-only ones
  tried trade the thin plates against the thick.
- Next: a refit (`calibration/compute/refit.ts`) of several settings at once over all 27 pieces, rather than
  one at a time.

#### A refit over all 27 pieces (2026-12-14/15, not adopted)

`refit.ts` at normal, 12 settings (the 10 the study pins down plus PLA's and PETG's conductivity), 199 passes in
3 h on 16 threads, ASA3 and PLA1's plate held out (`results/refit-plates27.md`):

| | rms, fitted | rms, held out | rms, all 27 | same at fine |
|---|---|---|---|---|
| Current model | 0.106 | 0.141 | 0.111 | 0.112 |
| Refit | 0.099 | 0.115 | 0.101 | 0.101 |

- Fitted: shrinkScale 0.82, passiveChamberGain 0.27, creepDecadeK 21.8, **bedCoolMin 39** (20), ASA cte x1.21,
  PLA cte x0.80 and `tSolid` 66 (60), PETG cte x0.83 and `tSolid` 74 (70), conductivities a little lower.
- The thick PLA plates don't move (4 / 5 mm still 0.09 / 0.06 curlier than scanned); the PETG plates do
  (warm 4 / 5 mm within 0.02).
- The verdicts lose a caught lift: ASA2's bar (seen to lift) goes from "lifts" to "eases". PLA1's bar becomes a
  false alarm, and PA2's block stops being one. Lifts caught 8 of 9 (9 before).
- The bed's cool-down time nearly doubles, against the 18-20 min measured on the H2D: the fit is likely using it
  to make up for something else (the creep-back on the bed, most likely).
