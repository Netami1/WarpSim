# Run log

WarpSim's prediction in README.md assumes a 25 °C room. Log the room with `../templog.ps1` if you can.

| Run | Date | Room | Chamber at end | Rim lifted during the print? | Where / when | Came off by itself? | Rim flatness after | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 PETG | 2026-12-07 | 77 °F (25.0 °C) at the start, 80.6 °F (27.0 °C) at the end | 39 °C (predicted 36 °C) | No (paper test at 37%, 98% and the end) | | No, but half came free at a nudge just after the print | | | Your process ("0.20mm Standard @BBL H2D - Copy"), black PETG Basic; slices with no brim, no supports. About 10:15 (layer ~139/485, 37%): no lift by eye, paper would not go under the rim; the door was opened for the check (chamber 38 to 37 °C). About 11:30 (layer ~450/485, 98%): paper still would not go under the rim, from the angles reachable mid-print. Print ended 11:34. Just after, paper still would not go under; then a hand nudged the part by accident and one half of it came off the plate with little force, while the other half stayed down. Left on the plate to cool as planned; the bed reached 38 °C at 12:18, and the rest of the part then came off easily. Temperatures: `../templogs/2026-12-07-petg-back-cloud/temps.csv`. |
