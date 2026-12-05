# Run log

WarpSim's predictions in README.md assume a 25 °C room.

| Run | Date | Room | Chamber at end | Lift on the bed at the end | Came off by itself? | Plate | Notes |
|---|---|---|---|---|---|---|---|
| 1 PLA | 2026-12-05 | 78 °F (25.6 °C) | 32 °C (predicted 34 °C) | | | Textured PEI | Printed with the process re-selected as "0.20mm Standard @BBL H2D - Copy"; it prints the same as the file built (README). |
| 2 PETG | | | (predicted 39 °C) | | | Textured PEI | |

Run 1 re-predicted for the 25.6 °C room: bar -0.14 mm, plate corners -0.53 mm (README: -0.14 / -0.55), chamber
still 34 °C, so the model runs the chamber 2 °C warm here. At the real 32 °C the ASA bar rule (0.0151 mm per °C ×
(bed − chamber)) gives the bar -0.35 mm, against -0.32 mm at 34 °C.
