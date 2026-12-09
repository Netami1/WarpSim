# Run log

WarpSim's predictions in README.md assume a 25 °C room.

| Run | Date | Room | Chamber | Lift on bed | Taken off | Notes |
|---|---|---|---|---|---|---|
| 1 PC | 2026-12-08 | not logged | heater at 65 °C, no temperature log | not paper-checked; nothing seen lifting | at about a 40 °C bed | Overture PC Professional, Textured PEI with Bambu glue stick, the plate as `build.py` writes it. |
| 2 PA6-CF | 2026-12-08 | not logged | heater at 60 °C (the plate's setting), no temperature log | none: paper wouldn't go under either end of either piece (not tried at the middle); no warp visible | at about a 46 °C bed | Bambu PA6-CF, Textured PEI with Bambu glue stick. The AMS slot had to be set to Generic PA-CF to take it, so it printed on that profile with Bambu PA6-CF's nozzle 275 °C, flow 0.96 and retraction 1.5 mm set by hand; bed 100 °C and chamber 60 °C as Bambu's. |

## Scans

Scanned with the Creality Pika as before and measured in ScanRuler the earlier sets' way: planes fitted 1.5 mm
in from the edges (3-sigma cut), the part levelled on one face and turned square to a long side, then a height map
in 5 mm cells. "Ends" is the outer 10 mm at each end minus the middle 20 mm; negative means the ends sit lower than
the middle.

| Piece | What the scan holds | Measured | Project |
|---|---|---|---|
| Run 1 bar | bed face and sides; the top wasn't captured | bed face flatness 0.26 mm (plane σ 0.049); **ends -0.13 mm** (both ends alike: -0.11 against +0.02 in the middle). Flat to ±0.05 mm over the middle 150 mm, the drop is in the last 15-20 mm at each end | PC_Test_Ribbed/pc_run1_bar.scanruler |
| Run 2 bar | the whole bar | bed face flatness 0.62 mm (plane σ 0.16, mostly the bow); **ends -0.48 mm: arched, ends down**, even at both ends (-0.30 and -0.33 against +0.16 in the middle), a smooth curve end to end. Base top (beside the rib) the same shape, -0.47 mm; 3.90-3.96 mm thick at the ends and 3.93 in the middle, so the whole bar bent after removal | PA_Test_Ribbed/pa_run2_bar.scanruler |
| Run 2 block | the whole block (one merged mesh, lying on its side) | bed face flatness 0.15 mm (plane σ 0.033); **ends +0.10 mm, ends up** (+0.08 and +0.12 against -0.04 in the middle). Top (marker dots left out) ends +0.09 mm, the same shape. Thickness 29.74 mm in the middle, 29.76 and 29.69 at the ends: **no thinner at the ends** (0.01 mm on average, within the noise), so it didn't lift while printing and bent this little after removal | PA_Test_Block/pa_run2_block.scanruler |
| Run 1 block | the whole block (rescanned as one merged mesh, lying on its side) | bed face flatness 0.27 mm (plane σ 0.058, the PEI texture; the face without markers); **bed face ends +0.17 mm, ends up** (+0.12 and +0.10 against -0.06 in the middle), rising over the last 20-25 mm at each end. Top (0.6 mm marker dots left out): ends +0.06 mm (+0.09 and +0.03). Thickness 29.87 mm in the middle, 29.79 and 29.75 at the ends: **the ends 0.10 mm thinner** | PC_Test_Bar/pc_run1_block.scanruler |

`fit.ts` measures WarpSim's pieces the same way (Normal resolution, 25 °C room, with glue):

| Piece | WarpSim | Scan |
|---|---|---|
| Run 1 bar, bed face | -0.04 mm | -0.13 mm |
| Run 1 block, bed face | +0.93 mm | +0.17 mm |
| Run 1 block, top | +0.83 mm | +0.06 mm |
| Run 1 block, lift while printing (ends thinner) | 0.47 mm | 0.10 mm |
| Run 2 bar, bed face | -0.22 mm | -0.48 mm |
| Run 2 block, bed face | +0.28 mm | +0.10 mm |
| Run 2 block, top | +0.23 mm | +0.09 mm |
| Run 2 block, lift while printing (ends thinner) | 0.18 mm | 0.01 mm |

The bar: the same shape as the ASA bars (ends down) but a quarter of their size. The ASA bars followed
0.0151 mm per °C of bed minus chamber, which would give -0.60 mm here (105 - 65 °C). The explanation in
`../asa-bar-h2d/runs.md` was a bottom that creeps flat at a bed near the glass transition and then locks in; PC's
glass transition is about 145 °C, so a 105 °C bed leaves it stiff and there is little to lock in. WarpSim's -0.04 mm
is close.

The block: curled ends up, the way WarpSim has it, but 0.17 mm against its 0.93 mm, and WarpSim has it coming off
the plate (peel 11.3) where nothing was seen lifting (not paper-checked). About 0.10 mm of the curl happened while
printing (the ends came out that much thinner, so they sat that far off the plate while the top went on) and the
rest, about 0.06 mm, after removal (the top came out ends up by that much). WarpSim is about five times too high on
both: 0.47 mm while printing, and the top 0.83 mm ends up after removal. Like the ASA blocks at a 100 °C bed (+0.03 to +0.11 mm), the
block came out far flatter than predicted.

The PA6-CF bar: arched ends down like the ASA and PC bars, 0.48 mm, close to what the ASA bars' rule gives for
the same 40 °C between bed and chamber (0.60 mm) and nearly four times the PC bar. That fits the explanation above:
nylon's glass transition sits well below a 100 °C bed, so its bottom creeps flat on the bed and locks in, as
ASA's does at about its own glass transition; PC's sits well above, and its bar barely arched. WarpSim's -0.22 mm
is about half the scan.

The PA6-CF block: stayed down (no paper under its ends, the same thickness end to end) and bent 0.10 mm ends up
after removal, top and bed face alike. WarpSim has 0.18 mm of lift while printing and 0.28 mm in all, and the
plate as "lifts" (block peel 7.1, bar 2.9). Nothing lifted.

Both plates point the same way: with glue on Textured PEI, PC and PA6-CF held far better than WarpSim's guessed
grip (peel 11.3 and 7.1 on the blocks, where over 1 means lifting). Even the PC block's 0.10 mm of lift while
printing was small. The grip for both on glued Textured PEI has to come up a long way; how far is set by the PC
block, the one piece that lifted at all.

## Refit

`fit.ts` with `SET` overrides, swept in parallel, then the fitted values written into `src/data/materials.ts`.
Error is the rms over each plate's scanned figures (bar, block bed face, block top, block lift while printing).

| Material | Changed | Bar: model / scan | Block bed face | Block top | Block lift while printing | Error |
|---|---|---|---|---|---|---|
| PC, before | | -0.04 / -0.13 | +0.93 / +0.17 | +0.83 / +0.06 | 0.47 / 0.10 | 0.58 mm |
| PC, after | glue grip 1.5 → 5.1, stress-free 145 → 115 °C, creep time 100 → 2000 s | -0.14 / -0.13 | +0.21 / +0.17 | +0.21 / +0.06 | 0.01 / 0.10 | 0.09 mm |
| PA6-CF, before | | -0.22 / -0.48 | +0.28 / +0.10 | +0.23 / +0.09 | 0.18 / 0.01 | 0.19 mm |
| PA6-CF, after | glue grip 2.5 → 40 | -0.39 / -0.48 | +0.10 / +0.10 | +0.10 / +0.09 | 0.00 / 0.01 | 0.05 mm |

- **PC's grip alone couldn't do it.** Even at 16× the grip the block still curled 0.46 mm: the curl comes
  from how much the layers shrink between where their stress sets in and the 65 °C chamber. Setting it in at
  115 °C, not the 145 °C glass transition, brings the block down; on its own that makes the bar arch 0.7 mm (its
  bottom creeps flat on the 105 °C bed and locks in), so creep is slowed 20× to keep the arch at the 0.13 mm
  scanned. The model still puts the block's curl after removal, where the scan has most of it while printing.
- **Nylon needed the grip only.** Its stress-free point stays at 120 °C.
- **Glue carries the grip.** These prints only show PC and nylon with glue, so the fitted gain is all in the
  glue factor: without glue both keep the old handbook grip, which errs to lifting (an X1C printing a 150 mm
  PC plate without glue still reads 1.13, lifting). Bambu Lab lists glue as required for both on Textured PEI.

The verdicts (`../verdict.mjs`, cases PC1 and PA2): the PC bar holds (peel 0.39), the PC block lifts slightly
(1.07; its ends sat 0.1 mm off the plate), the PA6-CF bar and block hold (0.18 and 0.45). All four right; before,
both plates read as lifting or coming off.

