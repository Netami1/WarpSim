# Run log

WarpSim's predictions in README.md assume a 25 °C room.

All four plates print with the user's process "0.20mm Standard @BBL H2D - Copy": 5 bottom layers, 10% gyroid
infill, arachne walls, supports on (critical regions only, none generated) and auto brim (none generated on these
pieces). Run 1 printed with it; runs 2-4 were given the same settings, and each slice was checked for its bed and
chamber temperatures and for no brim or supports.

| Run | Date | Room | Chamber at end | Lift on bed (bar ends / block ends) | Came off by itself | Plate | Nozzle | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 heater 65 | 2026-12-04 | 75.5 °F (24.2 °C) | 65 °C | bar: paper fits under the ends (~0.1 mm) / block: flatter than the bar, no gap noted | no, held on | Textured PEI | | Slight warp, an acceptable print. Predicted lift: bar 0.02 mm, block 0.23 mm, so the bar lifted more and the block less than predicted. Taken off at 40 °C bed, door kept shut. |
| 2 heater off | 2026-12-04 | about 79 °F (26 °C) during the print | 48 °C (predicted 48 °C) | bar: more than run 1, worst on the right (away from the aux fan); paper fits under most of the length that was still attached / block: barely holding, came loose at a light touch before it could be paper-tested | block: almost (loose at a light touch); bar: no | Textured PEI | | Taken off the same way as run 1. Neither piece is flat; both will be scanned. Re-predicted for a 26.1 °C room: bar unchanged (0.08 mm lift, 8% let go), block lift 0.33 mm instead of 0.35, about 70% let go. The block matches the prediction; the bar lifted more than predicted again, as in run 1. |
| 3 heater off, bed 90 | 2026-12-04 | about 78 °F (25.6 °C) | 45 °C (predicted 45 °C) | both pieces: paper fits under a good part of their bed face; not measured further (the scans carry it) | no, both held; came off the plate easily | Textured PEI | | Printed just before run 4, in the same room. Re-predicted for 25.6 °C: unchanged from the README (bar 0.48 mm lift, 52% let go; block 0.28 mm, 85%). |
| 4 heater off, bed 85 | 2026-12-05 | about 78 °F (25.6 °C), straight after run 3 | not read; taken as the predicted 43 °C | both pieces: paper fits under a good part of their bed face; not measured further (the scans carry it) | no, both held; came off the plate easily | Textured PEI | | Printed to the end. The chamber wasn't read when it finished, so the arch rules use WarpSim's 43 °C (it predicted runs 2 and 3 exactly). Re-predicted for 25.6 °C: block unchanged (0.24 mm, 92%), but the bar tips over its bond limit (bond load 5.6 instead of 1.5): 0.79 mm lift, sure to let go, against 0.73 mm and 75% in the README. |

Letting go: the README's "first layer let go" column is the share of each piece's first layer that has come
off the plate, not a chance of the piece coming loose. For runs 3 and 4 it was 52-100% per piece, and paper fitted
under a good part of every piece, which agrees. None of the pieces came off whole, and WarpSim doesn't predict
that directly. (Corrected 2026-12-05: this paragraph first read the column as a chance of coming loose.)

## Scans

Scanned with a Creality Pika at 0.1 mm resolution (its finest; CrealityScan 4.3.4): blue laser lines, about three turntable scans with global markers on the turntable, the bed face seen in all of them, aligned and meshed as one. Meshed with smoothing None (smoothing would flatten a bow),
spikes and boundary smoothing Medium, no hole filling. Measured in ScanRuler, the same way for every piece:

1. Auto-align, then fit planes to the bed face (the side without the number) and one long side face, each away
   from the edges (1.5 mm in), 3-sigma cut.
2. Align on them: bed face to z = 0 facing down, side face along X.
3. Height map of the bed face looking up (+z), 5 mm cells across the whole face: ends minus middle is the bow,
   max minus min the flatness. Same for the top face as a cross-check (it can sag on its own from the infill).

Noise: the top face fits to σ 0.019 mm, the bed face (PEI texture) to 0.035 mm, so a bow under about 0.05 mm
can't be told from noise. A long scan can also pick up a slight bend from the scanner's own stitching; a second
scan of the same piece would show how much.

| Piece | Bed face flatness (5 mm cells) | Ends minus middle | Top face | Predicted (flatness / ends) | Project |
|---|---|---|---|---|---|
| Run 1 block | 0.16 mm (σ 0.035, mostly texture) | +0.03 mm, at the noise | 0.08 mm lower in the middle than the -X end, 0.03 at the +X end; height 29.86-29.98 | 0.31 / +0.25 mm (0.18 without build steps) | Warp_test_1/run1_block.scanruler |
| Run 1 bar | 0.58 mm | **-0.53 mm: arched, ends down**; smooth and even end to end, peak near the middle, no twist | rib top the same shape (-0.47 mm), so the bar is 7.9 mm thick all along | 0.23 / +0.17 mm (ends up) | Warp_test_1_bar/run1_bar.scanruler |
| Run 2 block | 0.21 mm (σ 0.047) | **+0.11 mm, ends up**, even at both ends | flat (ends +0.03 against the middle): the block is about 0.1 mm thinner at the ends, so the bottom curled while printing and the layers above were laid level on it | 0.47 / +0.37 mm (0.33 mm lift on the bed, about 70% let go) | Warp_test_2_block/run2_block.scanruler |
| Run 2 bar | 0.89 mm | **-0.83 mm: arched, ends down**, the same at both ends (-0.54 / -0.55), no twist | rib top the same shape (-0.77 mm); 7.9-8.0 mm thick all along, so the whole bar bent | 0.22 / +0.14 mm (ends up) | Warp_test_2_bar/run2_bar.scanruler |
| Run 3 bar | 0.86 mm | **-0.73 mm: arched, ends down**, the same at both ends (-0.73 / -0.74 against the middle), no twist | rib top the same shape (-0.73 mm); 8.0 mm thick at the ends and the middle, so the whole bar bent | 0.47 / +0.32 mm (ends up); rule -0.70, chamber only -0.88 | Warp_test_3_bar/run3_bar.scanruler |
| Run 3 block | 0.59 mm (σ 0.09 on the plane fit) | **+0.37 mm, ends up**; the number end +0.45, the other +0.29 | flat (ends +0.03 against the middle): the block is 0.3-0.4 mm thinner at the ends, so the bottom curled while printing, as in run 2 | 0.41 / +0.32 mm (0.28 mm lift on the bed, about 85% let go) | Warp_test_3_block/run3_block.scanruler |
| Run 4 bar | 0.64 mm | **-0.52 mm: arched, ends down**, -0.49 / -0.54 at the two ends, no twist | rib top -0.58 mm; 7.9-8.0 mm thick all along, so the whole bar bent | 0.79 / +0.61 mm (ends up, re-predicted for 25.6 °C); rule -0.65, chamber only -0.92 | Warp_test_4_bar/run4_bar.scanruler |
| Run 4 block | 0.86 mm | **+0.70 mm, ends up**, the same at both ends (+0.71 / +0.69) | straight but tilted 0.42 mm end to end: 29.95 mm thick in the middle, 29.44 at the number end, 29.03 at the other, so the bottom curled while printing, one end more than the other | 0.38 / +0.28 mm (0.24 mm lift on the bed, about 92% let go) | Warp_test_4_block/run4_block.scanruler |

Run 1 block: flat to within the scan's noise. WarpSim over-predicted it by about 0.2 mm, as the paper check
suggested ("flatter than the bar").

Run 1 bar: bowed the opposite way to the prediction (checked by hand: on a flat surface it rests on its ends with a gap under the middle). Laid bed face down on a flat table it would rest on its ends
with the middle about 0.5 mm up, although on the plate its ends were the part that lifted (paper under them). A
likely cause: the bottom layers sat at the 100 °C bed (about ASA's glass transition), so they settled stress-free
there and then shrank about 75 °C to room, while the upper layers settled near the 65 °C chamber and shrank about
40 °C. The bottom ends up shorter, which arches the bar. The 30 mm block is too stiff to show the same thing.
WarpSim's removal step has this mechanism (creep relaxation by layer), but in the wrong balance for the bar. Runs
3 and 4 (bed 90 and 85) test it: if this is the cause, their bars arch less.

Run 2 block: the right shape and the right cause (it nearly came off, as predicted, and the curl from printing
stayed in the bottom), but a third of the predicted size: ends +0.11 mm against +0.37.

Run 2 bar: arched more than run 1 (-0.83 against -0.53 mm), as the bed explanation expects. In both runs the bed
was 100 °C; the chamber ended at 65 °C in run 1 and 48 °C in run 2. The arch follows the gap between them: 0.53 /
35 °C = 0.015 mm per °C, 0.83 / 52 °C = 0.016 mm per °C. Although the right end lifted more on the plate, the bar
came out even end to end, so that lift didn't stay in the part.

Prediction from this rule, written down before the run 3 and 4 bars are scanned (bed minus chamber at the end,
WarpSim's chamber figures, 0.0155 mm per °C):

| Bar | Bed | Chamber at end (predicted) | Arch, rule of thumb | Arch, chamber only | WarpSim (ends) |
|---|---|---|---|---|---|
| Run 3 | 90 °C | 45 °C | -0.70 mm | -0.88 mm | +0.32 mm |
| Run 4 | 85 °C | 43 °C | -0.65 mm | -0.92 mm | +0.55 mm |

Runs 1 and 2 both had the bed at 100 °C, so they can't tell whether the bed matters at all. A rule with no bed term,
arch = 0.0176 mm per °C × (95 °C − chamber at end), fits them just as well; that is the "chamber only" column. Runs 3 and
4 are the first to lower the bed. Run 4 separates the two rules more (0.27 mm apart, against 0.18 mm for run 3), and
the pair also shows how much two near-identical runs scatter.

If they come out arched about this much, the cure in WarpSim is in its removal step: how stress settles in the
bottom layers at bed temperature against the upper layers at chamber temperature.

Run 3 bar: arched -0.73 mm, 0.03 mm from the bed-minus-chamber rule's -0.70 and 0.15 mm from the chamber-only
rule's -0.88. So the bed temperature matters, as the rule says: 0.73 / 45 °C = 0.016 mm per °C, the same as runs 1
and 2. WarpSim predicted +0.32 mm (ends up), the wrong sign for the third bar in a row. Run 4 (rule -0.65,
chamber only -0.92) is the second check.

Run 3 block: ends up +0.37 mm, within 0.05 mm of WarpSim's +0.32. That's three times run 2's +0.11, with the bed
10 °C cooler. As in run 2, the top is flat and the ends are thinner, so the curl happened during printing and the
layers above were laid level on it. The end with the number (+X on the plate) curled more, 0.45 against 0.29 mm:
if +X is the right of the plate, that's the same side as the bar's worse lift in run 2, away from the aux fan. So the block isn't over-predicted
everywhere: run 1 (bed 100, chamber 65) and run 2 (bed 100, chamber 48) came out far smaller than predicted, run 3
(bed 90) about right. The model seems to under-rate how much the hotter bed holds the bottom down.

Run 4 bar: arched -0.52 mm (-0.58 on the rib top), 0.13 mm short of the bed-minus-chamber rule's -0.65 and 0.40
from the chamber-only rule's -0.92. Both lower-bed bars sided with the bed rule, so the bed term is settled. Run 4
arched less than the rule (0.012 mm per °C if the chamber really ended at 43 °C; it wasn't read), so runs 3 and 4,
3 °C apart on the rule, came out 0.21 mm apart: that is about the run-to-run scatter. Fitted through all four bars
(through zero): 0.0151 mm per °C × (bed − chamber at end), each bar within 0.11 mm.

| Bar | Bed − chamber | Measured | Rule at 0.0151 |
|---|---|---|---|
| Run 1 | 35 °C | -0.53 mm | -0.53 mm |
| Run 2 | 52 °C | -0.83 mm | -0.79 mm |
| Run 3 | 45 °C | -0.73 mm | -0.68 mm |
| Run 4 | 42 °C (chamber assumed) | -0.52 mm | -0.63 mm |

WarpSim predicted ends up on all four bars (+0.14 to +0.61 mm); the bars all arched the other way.

Run 4 block: ends up +0.70 mm, the most of the four, against WarpSim's +0.28. The bed face curled evenly, but
the block is 0.5 mm thinner at the number end and 0.9 mm thinner at the other: while the top layers went on, those
ends sat that far off the plate (the nozzle laid the layers level), and the top came out straight but tilted.

All four blocks:

| Block | Bed | Chamber at end | Ends up (bed face) | Ends thinner than the middle (lift while printing) | WarpSim ends / lift |
|---|---|---|---|---|---|
| Run 1 | 100 °C | 65 °C | +0.03 mm | none (within 0.05 mm) | +0.25 / 0.23 mm |
| Run 2 | 100 °C | 48 °C | +0.11 mm | about 0.1 mm | +0.37 / 0.33 mm |
| Run 3 | 90 °C | 45 °C | +0.37 mm | 0.3-0.4 mm | +0.32 / 0.28 mm |
| Run 4 | 85 °C | 43 °C | +0.70 mm | 0.5-0.9 mm | +0.28 / 0.24 mm |

The block's curl follows the bed, and steeply: almost none at 100 °C, about ASA's glass transition, then roughly
0.035-0.045 mm more per °C the bed sits below that. WarpSim's curl hardly moves with the bed (0.25-0.37 mm) and
even falls as the bed cools, so it is 3× too high at 100 °C and 2.5× too low at 85 °C. The thinning gives the lift
while printing directly, and it tells the same story: WarpSim's on-bed lift is far too low at the cool beds.

Bar and block point the same way. A bed at or above the glass transition keeps the bottom soft: it creeps flat
while the part prints (the block barely curls) and then sets with the bed's temperature locked in (the bar arches
on cooling, more the hotter the bed). A cooler bed sets the bottom early, so the block curls during the print and
the bar arches less. WarpSim's relaxation by layer has to depend on how close the bed is to the glass transition,
which is the main thing the refit has to add.

## Refit

`fit.ts` (next to this file) prints the eight pieces the way they were scanned: bed face after removal, levelled
on its best-fit plane, the outer 10 mm at each end minus the middle 20 mm. At normal resolution the old model
missed by 0.70 mm rms; the refit misses by 0.14 mm.

| Piece | Scan | Old model | Refit | Block lift while printing: scan / refit |
|---|---|---|---|---|
| Run 1 bar | -0.53 mm | ends up | -0.62 mm | |
| Run 2 bar | -0.83 mm | ends up | -0.82 mm | |
| Run 3 bar | -0.73 mm | ends up | -0.59 mm | |
| Run 4 bar | -0.52 mm | ends up | -0.44 mm | |
| Run 1 block | +0.03 mm | +0.25 mm | +0.18 mm | 0 / 0.10 mm |
| Run 2 block | +0.11 mm | +0.37 mm | +0.36 mm | 0.1 / 0.24 mm |
| Run 3 block | +0.37 mm | +0.32 mm | +0.49 mm | 0.35 / 0.28 mm |
| Run 4 block | +0.70 mm | +0.28 mm | +0.54 mm | 0.7 / 0.29 mm |

What changed in the model:

- **Creep while printing.** Each printed voxel's in-plane stress relaxes as it prints and cools, at a rate set by
  how far it sits below the material's solid temperature: a time constant of 100 s × 5 (Creep scale), ten times
  longer for every 30 °C cooler (Creep slow-down). A bed near ASA's glass transition keeps the bottom creeping;
  that is what makes the bar arch ends down and keeps the block flat at bed 100.
- **The plate holds the part down but lets it slide while it prints** (Bed grip in shear ≈ 0). Holding it against
  sliding as well turned the cool-bed bars ends up. The end-of-print check for lift and letting go still uses a
  fresh bond that grips in shear.
- **A 30-minute cool-down on the plate** after the last layer: fans off, the bed falling toward the chamber
  (10-minute time constant) and the chamber toward the room (30 minutes). Creep continues through it.
- **Sparse infill conducts through the air between its lines**, not through plastic alone.
- **ASA's expansion coefficient is 64e-6 per °C**, down from 95e-6.

Where it is still off:

- The block's trend with the bed is compressed: 0.15 mm too high at bed 100 and 0.16 mm too low at bed 85, and the
  lift while printing at bed 85 is under half the scan's.
- The cooler-bed bars arch 0.08-0.14 mm less than scanned.
- Only ASA was measured. ABS keeps its old expansion coefficient, and the same mechanism now has every thin plate
  come off domed (ends down) by 1-2 mm: a 150 × 150 × 3 mm plate gives 1.0 mm in PLA on an X1C, 2.0 mm in PLA on
  an A1, 1.7 mm in ABS on an X1C. That is roughly what the bar rule above gives when scaled to a plate, but no
  plate has been scanned. A PLA plate checked with a straightedge would test it.
- Peel risks barely moved (calibrate.ts), so the peel-risk judgements still stand.

**Joint refit (2026-12-06):** refitted with the PLA and PETG scans against all twelve pieces
(`../pla-petg-h2d/runs.md`, "Joint refit"): creep spread over two solves per step, creep slow-down 50 °C per
decade. ASA's rms went from 0.14 to 0.13 mm; the bars got closer, and the blocks' compressed trend with the bed
got a little worse.

**Creep settled and the bed cool-down measured (2026-12-06):** creep is now solved with its relaxation built
into each slice, 32 slices per step for the fit (16 by default), and the bed's cool-down after the print is
the measured 20 min instead of 10 (`../pla-petg-h2d/runs.md`, "Creep settled in time"). ASA's rms went from
0.130 to 0.126 mm: the bars within 0.09 mm, the blocks as before (ASA 4's curl still 0.27 mm under).
