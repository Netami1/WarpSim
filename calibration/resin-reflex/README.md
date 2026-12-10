# Resin calibration (HeyGears Reflex RS, Sunlu ABS-Like)

WarpSim's resin mode stands on estimates: the film's peel stress, the green (uncured-in-the-vat) resin's
strength, the suction of an open cup, how far an unsupported ledge prints, how deep the light bleeds down
through a layer, and how much of the cure shrinkage locks in while printing. Two plates measure them:

| Plate | Piece | What it measures | WarpSim's number it fits |
|---|---|---|---|
| A (safe) | slot coupons | which slots the light from above closes | Z-bleed, so the resin's penetration depth Dp and critical dose Ec (with run 2's exposure) |
| A | curl plates, 1 / 2 / 3 mm | flatness of the top face, after removal and after post-cure | the share of print shrinkage that locks in (`LOCKED`), post-cure shrinkage |
| A | walls, 1 / 2 mm | the same, standing up | the same, and whether thin walls bow at all |
| B (sacrificial) | tip ladder | which pads tear off their one support tip | peel stress ÷ green strength (`strengthGreen`) |
| B | cups, vented and unvented | which cups tear off, with and without suction | cup suction (`CUP_PRESSURE`) |
| B | ledge wall | how far each ledge really prints | overhang reach |

The plate grip (`PLATE_GRIP`) isn't tested: a part that lets go of the plate takes the rest of the print with it.

## The print

`build.py` writes `plate_A.stl` and `plate_B.stl` (and each piece on its own in `pieces/`). Both are drawn on the
plate: z = 0 is the build plate, and every piece brings its own 1 mm raft and supports. All heights are whole
0.05 mm layers.

**In Blueprint**: import the plate's STL as one part, with **no** auto-orient, auto-support, raft, hollowing or
drain holes; leave it lying flat as it comes in (it fits the 222 × 122 mm plate, centred). The Reflex RS profile
for Sunlu ABS-Like: 0.05 mm layers, normal 1.9 s, first layer 10 s, second 8 s, 1.2 mm transition. Blueprint
doesn't know the built-in tips are supports, so they get the normal 1.9 s, not the extra 0.8 s it gives its own
supports; the predictions below assume that.

### Plate A: safe, 34 mm tall

Run 1 had the curl plates lying flat, parallel to the film, on 32 tips: all three tore off their tips and
stayed on the film, on their first layer (800 mm² at once). WarpSim had them holding easily, so its pull on
a large flat layer, or what a tip holds, is far off (see `runs.md`). Tilted 45°, each layer adds a strip
instead: the largest layer is now 61 mm² (1 mm plate) to 116 mm² (3 mm plate), tips included.

| Piece | Size | Where (plate centre 0, 0) | Marked |
|---|---|---|---|
| Curl plates | 40 × 20 mm, 1, 2 and 3 mm thick, tilted 45°, lower end 3 mm above the raft, on 44 tips of 0.6 mm under the lower face | back row, x = −70, −20, 30 | raft number 1 / 2 / 3 (the thickness) |
| Walls | 40 mm long, 15 mm tall, 1 and 2 mm thick | front, x = −60 and −5 | raft number 1 / 2 |
| Slot coupons (two, the same) | 25.5 × 8 × 6 mm block, slots 1.5 mm wide through it (front to back), 1 to 8 layers tall, all 2 mm above the raft | right, y = −10 and −35 | triangle at slot 1's end, cross at slot 8's, a dot over each slot |

**Scan markers**: 5 × 5-pixel glyphs (triangle, cross, ring, L, arrow, T, Z, H, X, U, double plus, E), 0.3 mm
proud. Four on each curl plate's top face, one near each corner, all different across the three plates. Three on
each long face of each wall, 2 to 6 mm above its raft, all different across the two walls. None on a face that
touches a raft or the plate. Reference shapes for the scans (bare, no markers, centred on x and y, standing on
z = 0): `ref/curl_plate_1mm.stl` … `ref/wall_2mm.stl`.

### Plate B: sacrificial, 5.3 mm tall

Pieces on this plate are **meant** to tear off. A torn-off pad stays stuck to the film and the next few layers
cure onto it. All the pads are only 0.3 mm (6 layers) thick, and nothing prints over them afterwards, so the
crust stays thin, but **after this plate: drain the vat, feel the film with a plastic scraper or run the
printer's vat-clean exposure, and take off every bit before the next print.** Print it on its own.

| Piece | Size | Where | Marked |
|---|---|---|---|
| Tip ladder | 4 × 4 pads, 0.3 mm thick, 2 mm above the raft, each on **one** tip: rows 1–4 tip 0.2, 0.3, 0.45, 0.6 mm; columns pad 4, 6, 8, 11 mm square | left, centred x = −60 | row number at the left of each row; 1–4 dots along the top edge for the column |
| Cups | 1 mm deep cups of 8, 12 and 16 mm bore, 1 mm wall, 0.4 mm floor, each on three 0.45 mm tips: unvented (back row, **N**) and with a 2 mm hole in the floor (front row, **V**) | right, back | number 1–3 above each pair |
| Ledge wall | 36 mm long, 2 mm thick, 4 mm tall wall; ledges 4 mm wide, 0.6 mm thick, 2 mm above the raft, 0.5, 1, 1.5, 2, 3 and 4 mm long, nothing under them | right, front | 1–6 dots on the wall's top above each ledge |

## WarpSim's prediction

`npx vite-node calibration/resin-reflex/predict.ts` (about 25 s; `CURL=0` skips the curl, about 3 s). Every
piece checked on its own at the Reflex's 29.7 µm pixel, with the Reflex RS profile and the estimates of the
day the plates were drawn: cure depth 0.125 mm, Z-bleed 0.204 mm, overhang reach 0.72 mm, peel stress 0.0188 MPa,
green strength 25 MPa, suction 0.05 MPa.

**Since run 1, WarpSim uses the measured peel stress (0.009 MPa on the pulsing tank) and green strength (0.7 MPa
at tip contacts), and its overhang reach is 0.27 mm.** With those, plate A's tilted curl plates hold (37% at
worst) and run 1's flat ones fail (107%). Plate B, as drawn, now mostly tears off: on the tip ladder only the
0.6 mm tip under the 4 mm pad holds (0.71), all six cups tear off vented or not, and every ledge is flagged.
The tables below are its predictions with the old estimates; rerun `predict.ts` for today's.

**Tip ladder**: the load ratio of each pad on its tip (above 1 it tears off). In brackets the green strength
(MPa) it would take to hold it, at this peel stress: the first pad that holds and the last one that tears off
bracket the resin's real green strength ÷ peel stress.

| tip \ pad | 4 mm | 6 mm | 8 mm | 11 mm |
|---|---|---|---|---|
| 1: 0.2 mm | 0.29 (7.2) | 0.70 (17.4) | 1.16 (29.1) | 2.15 (53.7) |
| 2: 0.3 mm | 0.15 (3.7) | 0.33 (8.3) | 0.60 (15.0) | 1.14 (28.4) |
| 3: 0.45 mm | 0.07 (1.8) | 0.16 (4.0) | 0.28 (7.0) | 0.53 (13.3) |
| 4: 0.6 mm | 0.04 (1.0) | 0.09 (2.3) | 0.17 (4.1) | 0.31 (7.8) |

So WarpSim says 1-8, 1-11 and 2-11 tear off. Support tips are expected to fail well below the bulk 25 MPa; the
ladder reads anything from about 1 to 54 MPa.

**Cups**: load ratio unvented (N) and vented (V). Suction only adds to N, so with the green strength from the
ladder, a pair that tears off unvented but holds vented puts the suction above the last column.

| bore | N | V | tears off unvented if suction is above |
|---|---|---|---|
| 1: 8 mm | 0.24 | 0.11 | 0.347 MPa |
| 2: 12 mm | 0.50 | 0.22 | 0.139 MPa |
| 3: 16 mm | 0.87 | 0.37 | 0.063 MPa |

WarpSim says all six hold (3N is close). The columns move with the green strength: at 10 MPa the 16 mm vented cup
nearly tears too (0.92) and 12N and 16N tear off.

**Ledges**: past the reach, a ledge's first layer has nothing under it to hold it.

| ledge | length | unsupported on its first layer |
|---|---|---|
| 1 | 0.5 mm | none: prints |
| 2 | 1 mm | 0.30 mm of it |
| 3 | 1.5 mm | 0.80 mm |
| 4 | 2 mm | 1.30 mm |
| 5 | 3 mm | 2.28 mm |
| 6 | 4 mm | 3.28 mm |

Measure each ledge's printed length with calipers, and look for droop or a torn, ragged end: the length that
prints clean is the reach.

**Slots**: the light of the layers over each slot cures down into it; slots no taller than that close.

| Normal exposure | Z-bleed | Closed | Open |
|---|---|---|---|
| 1.9 s (run 1) | 0.204 mm | 1–4 | 5–8 |
| 1.3 s | 0.159 mm | 1–3 | 4–8 |
| 3.5 s (run 2) | 0.277 mm | 1–5 | 6–8 |

Hold each coupon against a bright light (or poke a 0.1 mm feeler through). A slot partly open counts as open.

**Curl**: flatness (peak to valley, best-fit plane removed; on the tilted plates, of the movement through
the face) of the top face of the plates and the outer long
face of the walls (above the markers), as printed and after post-cure. Curl grows in step with `LOCKED`
(0.15 today), so the scans give it directly: `LOCKED` = 0.15 × measured ÷ predicted.

| piece | after removal | after post-cure |
|---|---|---|
| curl plate 1 mm | 0.029 mm | 0.030 mm |
| curl plate 2 mm | 0.070 mm | 0.066 mm |
| curl plate 3 mm | 0.094 mm | 0.088 mm |
| wall 1 mm | 0.004 mm | 0.004 mm |
| wall 2 mm | 0.004 mm | 0.006 mm |

These are small, near what the scanner resolves: a curl plate that comes off visibly bowed says `LOCKED` is far
higher. The walls are a check: WarpSim says they stay flat.

## Doing the run

1. Note the room and resin temperature, the resin's age (shaken? how long since?), and the film's age.
2. Plate A, Blueprint as above. When it's done, let it drip, take the pieces off their rafts **by cutting the
   tips** (flush cutters, not prying: prying bends the plates), wash as you normally do, and dry.
3. Before post-cure: scan the three curl plates (top face up) and both walls, and check the slot coupons
   against a light. Log it in `runs.md`.
4. Post-cure as you normally do (log the time and temperature), then scan the plates and walls again.
5. Plate B on its own. Leave the pads and cups on the plate. Note which pads and cups are still there (tip ladder:
   row-column, e.g. 2-3 for row 2, column 3; cups 1N … 3V), whether any part of one is left (a torn pad sometimes
   leaves its first layers on the tip), and measure the ledges. **Then clean the film** (above).
6. Run 2: plate A again at 3.5 s normal exposure (only the slot coupons are needed); log the slots.
7. Fit: `CAL='{"strengthGreen":…}' npx vite-node calibration/resin-reflex/predict.ts` with trial numbers until
   the predicted ratios cross 1 between the pads that held and those that tore off (the same for the cups with
   `cupPressure`, the slots with `penetrationDepth` / `criticalDose`).
