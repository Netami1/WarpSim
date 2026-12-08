# Run log

WarpSim's prediction in README.md assumes a 25 °C room. Log the room and the printer (README, step 1).

| Run | Date | Room | Chamber at end | Lift during the print (which piece, which end, when, how far) | Came off by itself? | Block, ends minus middle | Wall, ends minus middle | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 PETG | 2026-12-07 | 80 °F (27 °C) | 40 °C (bed 70 °C, ended 15:41) | None: paper doesn't go under either end of either piece | No; taken off at a 38 °C bed (16:24). Both gripped well. Wall (front): very little force. Block: a fair bit, with the plate flexed slightly | | | |
| 2 PETG, bed 50, fans 100, door open | 2026-12-07 | | 34 °C (bed 50 °C, ended 18:02; 32 °C at the pause) | Wall: never stuck, from the first layer on (nothing of it on the plate, only strings): a first-layer failure, not lift, so it says nothing about warping. Print paused 17:25 (layer 33), the wall skipped, resumed. Block: paper under its corners already at the pause, and visibly more lift later in the print (not paper-checked) | | +0.52 mm (scan): +0.46 at the number end, +0.59 at the other; 0.98 mm flatness | (never printed) | Predicted (Normal): wall lifts 0.55 mm with 58% of its bottom let go; block 0.13 mm. Scan (README, "Run 2's block, scanned"): ends up, the bottom curled while printing (ends 0.26 / 0.53 mm thinner than the middle); the end without the number, on the plate's left, curled most. Block alone at grip 3.5: +0.40 mm, lift 0.19 mm |
