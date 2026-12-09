# Run log

WarpSim's predictions in README.md assume a 25 °C room.

| Run | Date | Room | Chamber | Lift on bed | Taken off | Notes |
|---|---|---|---|---|---|---|
| 1 PC | 2026-12-08 | not logged | heater at 65 °C, no temperature log | not paper-checked; nothing seen lifting | at about a 40 °C bed | Overture PC Professional, Textured PEI with Bambu glue stick, the plate as `build.py` writes it. |
| 2 PA6-CF | | | | | | Not printed yet. |

## Scans

Scanned with the Creality Pika as before and measured in ScanRuler the earlier sets' way: planes fitted 1.5 mm
in from the edges (3-sigma cut), the part levelled on one face and turned square to a long side, then a height map
in 5 mm cells. "Ends" is the outer 10 mm at each end minus the middle 20 mm; negative means the ends sit lower than
the middle.

| Piece | What the scan holds | Measured | Project |
|---|---|---|---|
| Run 1 bar | bed face and sides; the top wasn't captured | bed face flatness 0.26 mm (plane σ 0.049); **ends -0.13 mm** (both ends alike: -0.11 against +0.02 in the middle). Flat to ±0.05 mm over the middle 150 mm, the drop is in the last 15-20 mm at each end | PC_Test_Ribbed/pc_run1_bar.scanruler |
| Run 1 block | the whole block (rescanned as one merged mesh, lying on its side) | bed face flatness 0.27 mm (plane σ 0.058, the PEI texture; the face without markers); **bed face ends +0.17 mm, ends up** (+0.12 and +0.10 against -0.06 in the middle), rising over the last 20-25 mm at each end. Top (0.6 mm marker dots left out): ends +0.06 mm (+0.09 and +0.03). Thickness 29.87 mm in the middle, 29.79 and 29.75 at the ends: **the ends 0.10 mm thinner** | PC_Test_Bar/pc_run1_block.scanruler |

`fit.ts` measures WarpSim's pieces the same way (Normal resolution, 25 °C room, with glue):

| Piece | WarpSim | Scan |
|---|---|---|
| Run 1 bar, bed face | -0.04 mm | -0.13 mm |
| Run 1 block, bed face | +0.93 mm | +0.17 mm |
| Run 1 block, top | +0.83 mm | +0.06 mm |
| Run 1 block, lift while printing (ends thinner) | 0.47 mm | 0.10 mm |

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
