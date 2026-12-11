# Resin calibration (HeyGears Reflex RS, Sunlu ABS-Like)

WarpSim's resin mode stands on estimates: the film's peel stress, the green (uncured-in-the-vat) resin's
strength, the suction of an open cup, how far an unsupported ledge prints, how deep the light bleeds down
through a layer, and how the cure shrinkage curls a part. Three plates measure them:

| Plate | Piece | What it measures | WarpSim's number it fits |
|---|---|---|---|
| A (safe) | slot coupons | which slots the light from above closes | Z-bleed, so the resin's penetration depth Dp and critical dose Ec (with run 2's exposure) |
| A | curl plates, 1 / 2 / 3 mm | flatness of the top face, after removal and after post-cure | the less-cured skin's shrinkage (`SKIN_GREEN`, `SKIN_POST`) and the share of print shrinkage that locks in (`LOCKED`): fitted on run 1b |
| A | walls, 1 / 2 mm | the same, standing up | the same, and whether thin walls bow at all |
| B (sacrificial) | tip ladder | which pads tear off their one support tip, for four tip sizes | green strength at a tip (`strengthGreen`), and whether it depends on the tip's size |
| B | cups, vented and unvented | the printer's force curve over each cup's own layers | cup suction (`CUP_PRESSURE`) |
| B | ledge wall | how far each ledge really prints | overhang reach |
| C (safe) | curl strips, 70 mm long, 1 / 1.5 / 2 mm | the same as plate A's curl plates, with bows three times as large | checks run 1b's fit: how curl grows with length and falls with thickness |

The plate grip (`PLATE_GRIP`) isn't tested: a part that lets go of the plate takes the rest of the print with it.

## The print

`build.py` writes `plate_A.stl`, `plate_B.stl` and `plate_C.stl` (and each piece on its own in `pieces/`). All are drawn on the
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
| Curl plates | 40 × 20 mm, 1, 2 and 3 mm thick, tilted 45°, lower end 3 mm above the raft, on 44 tips of 0.6 mm under the lower face | back row, x = −40, 0, 40 | raft number 1 / 2 / 3 (the thickness) |
| Walls | 40 mm long, 15 mm tall, 1 and 2 mm thick | middle row, x = −25 and 25 | raft number 1 / 2 |
| Slot coupons (two, the same) | 25.5 × 8 × 6 mm block, slots 1.5 mm wide through it (front to back), 1 to 8 layers tall, all 2 mm above the raft | front row, x = −20 and 20 | triangle at slot 1's end, cross at slot 8's, a dot over each slot |

Everything sits within 58 mm of the plate's centre across and 31 mm front to back: pieces near the edges of
the plate stick too hard to come off cleanly.

**Scan markers**: 5 × 5-pixel glyphs (triangle, cross, ring, L, arrow, T, Z, H, X, U, double plus, E), 0.3 mm
proud. Four on each curl plate's top face, one near each corner, all different across the three plates. Three on
each long face of each wall, 2 to 6 mm above its raft, all different across the two walls. None on a face that
touches a raft or the plate. Reference shapes for the scans (bare, no markers, centred on x and y, standing on
z = 0): `ref/curl_plate_1mm.stl` … `ref/wall_2mm.stl`.

### Plate B: sacrificial, 17.5 mm tall

Drawn for what run 1 measured: the film pulls 0.009 MPa, and tip contacts hold about 0.7 MPa.

Pads on the tip ladder are **meant** to tear off. A torn-off pad stays stuck to the film and the next few layers
cure onto it. The pads are only 0.3 mm (6 layers) thick and at most 10.6 mm across, and nothing prints over
them afterwards, so the crust stays thin, but **after this plate: drain the vat, feel the film with a plastic
scraper or run the printer's vat-clean exposure, and take off every bit before the next print.** Print it on
its own. The cups and the ledge wall stand on their rafts and are not meant to come off.

| Piece | Size | Where | Marked |
|---|---|---|---|
| Tip ladder | 4 × 7 pads, 0.3 mm thick, 2 mm above the raft, each on **one** tip: rows 1–4 tip 0.3, 0.45, 0.6, 0.8 mm. Each pad is sized so that its pull (0.009 MPa × its area) needs, in columns 1–7, a green strength of 0.25, 0.35, 0.5, 0.7, 1.0, 1.4 and 2.0 MPa at its tip: from 1.4 mm square (row 1, column 1) to 10.55 mm (row 4, column 7) | left | row number at the left of each row; 1–7 dots along the top edge for the column |
| Cups | 1.5 mm deep tubes of 12, 16 and 20 mm bore, 1.2 mm wall, each on a solid pedestal standing on the raft: unvented (back row, **N**), and with a 3 × 1 mm slot through the wall at the tube's foot (front row, **V**). Each tube starts 2 mm higher than the one before (1N at 6 mm, 1V 8, 2N 10, 2V 12, 3N 14, 3V 16), so each prints on its own 30 layers | right, back | number 1–3 above each pair |
| Ledge wall | 48 mm long, 2 mm thick, 4 mm tall wall; ledges 4 mm wide, 0.6 mm thick, 2 mm above the raft, 0.2, 0.3, 0.45, 0.6, 0.8, 1, 1.5 and 2 mm long, nothing under them | right, front | 1–8 dots on the wall's top above each ledge |

### Plate C: safe, 55 mm tall

Plate A's curl plates, longer: run 1b found only the 1 mm plate's curl clearly above what the scanner resolves
(0.01–0.03 mm). Curl grows with the length squared, so these 70 mm strips bow about three times as much.

| Piece | Size | Where | Marked |
|---|---|---|---|
| Curl strips | 70 × 15 mm, 1, 1.5 and 2 mm thick, tilted 45°, lower end 3 mm above the raft, on 76 tips of 0.6 mm under the lower face | rows at y = 22, 0, −22 (thinnest at the back), centred on x = 0 | raft number 1 / 2 / 3 (thinnest first); glyphs on each top face near its corners, as plate A's plates |

Bare strips for the scans: `ref/curl_strip_1.stl` … `ref/curl_strip_3.stl`. About 2 h 50 min (WarpSim's estimate).

## WarpSim's prediction

`npx vite-node calibration/resin-reflex/predict.ts` (about 3 min; `CURL=0` skips the curl, about 3 s). Every
piece checked on its own at the Reflex's 29.7 µm pixel, with the Reflex RS profile and the estimates of the
day the plates were drawn: cure depth 0.125 mm, Z-bleed 0.204 mm, overhang reach 0.72 mm, peel stress 0.0188 MPa,
green strength 25 MPa, suction 0.05 MPa.

**Since run 1, WarpSim uses the measured peel stress (0.009 MPa on the Reflex's heated tank) and green strength (0.7 MPa
at tip contacts), and its overhang reach is 0.27 mm.** With those, plate A's tilted curl plates hold (37% at
worst) and run 1's flat ones fail (107%).

**Since 2026-12-10 the overhang reach uses a fresh layer's own bending strength (25 MPa, an estimate), not the tip
contacts' 0.7 MPa, and is 0.87 mm, set by how far the strip sags; faces count as overhangs below 35° (was 40°).**

**Since plate B (2026-12-11, `runs.md`): new area pulls 0.009 MPa and area that was solid in the layer before 43% of
that; the green strength is 0.47 MPa at a 0.5 mm tip contact, more per mm² on thinner ones (∝ 1/√d over 0.3–0.8
mm); cup suction 0.001 MPa; overhang reach 2.03 mm. The tables below are as drawn, before these; plate B's tip ladder
now comes out right on all 28 pads.**
Both from Blueprint's supports on the Turbolaser, taken to be enough: at 0.27 mm and 40° WarpSim flagged 18
overhangs on it and auto-fix added 254 supports for them; now 3 overhangs and 11 supports. The ledge wall
measures the reach: WarpSim now says the ledges print clean to about 0.87 mm (0.8 mm yes, 1 mm no).

**Tip ladder**: the load ratio of each pad on its tip (above 1 it tears off), and in brackets the green strength
(MPa) it needs. Each column needs the same in every row, so in each row the first pad to tear off brackets the
strength of that tip size; if the rows tear off at different columns, strength depends on the tip's size.

| tip \ column | 1: 0.25 | 2: 0.35 | 3: 0.5 | 4: 0.7 | 5: 1 | 6: 1.4 | 7: 2 |
|---|---|---|---|---|---|---|---|
| 1: 0.3 mm | 0.31 (0.22) | 0.45 (0.31) | 0.65 (0.45) | 0.88 (0.61) | 1.26 (0.88) | 1.72 (1.20) | 2.46 (1.72) |
| 2: 0.45 mm | 0.33 (0.23) | 0.47 (0.33) | 0.66 (0.46) | 0.92 (0.65) | 1.33 (0.93) | 1.84 (1.29) | 2.70 (1.89) |
| 3: 0.6 mm | 0.35 (0.24) | 0.48 (0.34) | 0.69 (0.48) | 0.97 (0.68) | 1.39 (0.97) | 1.94 (1.36) | 2.78 (1.94) |
| 4: 0.8 mm | 0.36 (0.25) | 0.49 (0.35) | 0.71 (0.50) | 0.99 (0.69) | 1.40 (0.98) | 1.98 (1.39) | 2.82 (1.97) |

So WarpSim says columns 1–4 hold (column 4 only just) and 5–7 tear off, in every row.

**Cups**: nothing tears; the printer's load cell reads them. Each tube prints on its own 30 layers, then 10 layers
with no tube follow. Over a tube the plate pulls the pedestals still printing, the tube's ring and, if it is a
cup, its suction; over the gap after it, the same pedestals alone. So a cup's suction is the pull over its tube
− the pull over the gap after it − the ring, and the vented one beside it should show none. The ladder and the
ledge wall are done by layer 106, so from layer 121 on only the cups print.

| cup | tube: layers | pull over the tube | gap after: layers | pull over the gap | ring | suction at 0.05 MPa |
|---|---|---|---|---|---|---|
| 1N: 12 mm | 121–150 | 19.4 N | 151–160 | 13.3 N | 0.4 N | 5.7 N |
| 1V: 12 mm | 161–190 | 12.2 N | 191–200 | 11.8 N | 0.4 N | - |
| 2N: 16 mm | 201–230 | 20.1 N | 231–240 | 9.4 N | 0.6 N | 10.1 N |
| 2V: 16 mm | 241–270 | 7.6 N | 271–280 | 7.1 N | 0.6 N | - |
| 3N: 20 mm | 281–310 | 19.9 N | 311–320 | 3.5 N | 0.7 N | 15.7 N |
| 3V: 20 mm | 321–350 | 0.7 N | 351–360 | 0 N | 0.7 N | - |

The suction of 0.05 MPa is an estimate: the force curve gives it.

**Ledges**: past the reach, a ledge's first layer has nothing under it to hold it.

| ledge | length | unsupported on its first layer |
|---|---|---|
| 1 | 0.2 mm | none: prints |
| 2 | 0.3 mm | 0.03 mm of it |
| 3 | 0.45 mm | 0.21 mm |
| 4 | 0.6 mm | 0.35 mm |
| 5 | 0.8 mm | 0.53 mm |
| 6 | 1 mm | 0.74 mm |
| 7 | 1.5 mm | 1.24 mm |
| 8 | 2 mm | 1.76 mm |

Measure each ledge's printed length with calipers, and look for droop or a torn, ragged end: the length that
prints clean is the reach. (Before run 1 WarpSim's reach was 0.72 mm: ledges 5 and 6 sit either side of it.)

**Slots**: the light of the layers over each slot cures down into it; slots no taller than that close.

| Normal exposure | Z-bleed | Closed | Open |
|---|---|---|---|
| 1.9 s (run 1) | 0.204 mm | 1–4 | 5–8 |
| 1.3 s | 0.159 mm | 1–3 | 4–8 |
| 3.5 s (run 2) | 0.277 mm | 1–5 | 6–8 |

Hold each coupon against a bright light (or poke a 0.1 mm feeler through). A slot partly open counts as open.

**Curl**: flatness (peak to valley, best-fit plane removed; on the tilted plates, of the movement through
the face) of the top face of the plates and strips (cut off their tips, 1.5 mm in from the edges, as scanned)
and the outer long face of the walls (above the markers), washed and dry and after post-cure; for the plates and
strips also the bow along the length (+ with the top face concave). Since run 1b (2026-12-11) WarpSim curls
these mostly through the less-cured skin under the top face (`SKIN_GREEN` 0.05%, `SKIN_POST` 0.08%), which bends
a plate by about its thickness squared; `LOCKED` is 0.01. Drawn predictions were 0.029 / 0.070 / 0.094 mm for
plate A's plates, the wrong way round.

| piece | after removal | after post-cure | measured (run 1b) |
|---|---|---|---|
| curl plate 1 mm | 0.050 mm (bow 45 µm) | 0.100 mm (bow 87 µm) | 0.050 / 0.099 mm |
| curl plate 2 mm | 0.020 mm (bow 18 µm) | 0.034 mm (bow 30 µm) | 0.039 / 0.049 mm |
| curl plate 3 mm | 0.019 mm (bow 17 µm) | 0.026 mm (bow 22 µm) | 0.042 / 0.034 mm |
| wall 1 mm | 0.000 mm | 0.004 mm | under 0.03 / 0.009–0.018 mm |
| wall 2 mm | 0.000 mm | 0.007 mm | under 0.03 / 0.021–0.029 mm |
| curl strip 1 (1 mm) | 0.150 mm (bow 144 µm) | 0.290 mm (bow 281 µm) | |
| curl strip 2 (1.5 mm) | 0.090 mm (bow 87 µm) | 0.157 mm (bow 151 µm) | |
| curl strip 3 (2 mm) | 0.055 mm (bow 52 µm) | 0.093 mm (bow 89 µm) | |

The scanner reads a flat face as 0.01–0.03 mm (the walls), so the 2 and 3 mm plates are at its floor. The strips
are the test: the thinnest should bow about three times what plate A's 1 mm plate did, and the thickest a third
of the thinnest.

## Doing the run

1. Note the room and resin temperature, the resin's age (shaken? how long since?), and the film's age.
2. Plate A, Blueprint as above. When it's done, let it drip, take the pieces off their rafts **by cutting the
   tips** (flush cutters, not prying: prying bends the plates), wash as you normally do, and dry.
3. Before post-cure: scan the three curl plates (top face up) and both walls, and check the slot coupons
   against a light. Log it in `runs.md`.
4. Post-cure as you normally do (log the time and temperature), then scan the plates and walls again.
5. Plate B on its own. Leave the pads on the plate. Note which pads are still there (row-column, e.g. 2-3 for
   row 2, column 3) and whether any part of one is left (a torn pad sometimes leaves its first layers on the
   tip), and measure the ledges. From Blueprint's job review, open the force curve and read the peel peak over
   layers 121–360 (each tube and the gap after it; a screenshot of each stretch, zoomed in, will do). **Then clean
   the film** (above).
6. Run 2: plate A again at 3.5 s normal exposure (only the slot coupons are needed); log the slots.
7. Plate C on its own, at the normal 1.9 s, handled like plate A's curl plates: cut the tips, wash, dry, scan
   the three strips top face up, post-cure the same way as run 1b (3 min, flipped halfway), scan again.
8. Fit: `CAL='{"strengthGreen":…}' npx vite-node calibration/resin-reflex/predict.ts` with trial numbers until
   the predicted ratios cross 1 between the pads that held and those that tore off (the same for the cups with
   `cupPressure`, the slots with `penetrationDepth` / `criticalDose`).
