# Run log

WarpSim's predictions in README.md assume a 25 °C room.

All four plates print with the user's process "0.20mm Standard @BBL H2D - Copy": 5 bottom layers, 10% gyroid
infill, arachne walls, supports on (critical regions only, none generated) and auto brim (none generated on these
pieces). Run 1 printed with it; runs 2-4 were given the same settings, and each slice was checked for its bed and
chamber temperatures and for no brim or supports.

| Run | Date | Room | Chamber at end | Lift on bed (bar ends / block ends) | Came off by itself | Plate | Nozzle | Notes |
|---|---|---|---|---|---|---|---|---|
| 1 heater 65 | 2026-12-04 | 75.5 °F (24.2 °C) | 65 °C | bar: paper fits under the ends (~0.1 mm) / block: flatter than the bar, no gap noted | no, held on | Textured PEI | | Slight warp, an acceptable print. Predicted lift: bar 0.02 mm, block 0.23 mm, so the bar lifted more and the block less than predicted. Taken off at 40 °C bed, door kept shut. |
| 2 heater off | 2026-12-04 | about 79 °F (26 °C) during the print | 48 °C (predicted 48 °C) | | | Textured PEI | | Re-predicted for a 26.1 °C room: bar unchanged, block lift 0.33 mm instead of 0.35. |
| 3 heater off, bed 90 | | | | | | | | |
| 4 heater off, bed 85 | | | | | | | | |
