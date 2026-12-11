# Run log

Log the room and resin temperature, the resin's age and the film's age with each run (README, step 1).

## Plate A (slots, curl)

| Run | Date | Room / resin | Normal exposure | Slots open, coupon 1 | Slots open, coupon 2 | Post-cure | Notes |
|---|---|---|---|---|---|---|---|
| 1 | 2026-12-10 | cabinet 19 °C / resin 18.6 °C, heated by the printer (set 22 °C), 23.8 °C at its sensor when the print started (the vat may vary) | 1.9 s | (predicted 5–8) | (predicted 5–8) | | Blueprint: Z-compensation 0, anti-aliasing on, contour compensation off, fuzzing 0, suction-cup processing off. Film about halfway through its life. Resin a few months old, mixed thoroughly just before. |
| 1b | 2026-12-10 | room 20.3 °C / resin heated by the printer again | 1.9 s | 8 only (predicted 5–8) | none (predicted 5–8) | 3 min, no heat, flipped halfway (Elegoo cure station, turntable) | Redrawn plate A (`33ff17b`: curl plates tilted 45°, pieces nearer the middle). Tank cleaned after run 1's failure. Blueprint Z-compensation 0 (as in run 1). Predicted worst peel 37% at layer 123 (the 3 mm plate); the curl plates start at layer 81 (4 mm). |
| 2 | | | 3.5 s | (predicted 6–8) | (predicted 6–8) | | |

**Run 1 (2026-12-10): the three curl plates, then flat (parallel to the film) on 32 tips of 0.6 mm, tore off
their tips on their first layer and stayed on the film.** Their tips stood intact on the rafts. WarpSim said
they hold easily: 800 mm² pulling on 32 tips (9.0 mm² of tip) at its peel stress of 0.0188 MPa is 15 N, 1.7 MPa
in the tips, against its 25 MPa green strength (a load ratio near 0.07). So at the tips, the green strength ÷
peel stress is under about 88 where WarpSim has 1,330: the tips hold far less, or a large flat layer pulls far
harder (suction under the film), or both. Plate B's tip ladder and cups will split the two. Plate A is now
redrawn with the curl plates tilted 45°: its reprint at 1.9 s is run 1b (the walls and slot coupons of run 1
still count).

**Run 1, the printer's own record (Blueprint's job review, 320 layers, 1 h 13 min).** Resin tank: HeyGears'
Pulsing Release Resin Tank (WarpSim had the Reflex as FEP film). The heated tank does pulsing release only with
HeyGears' separate pulsing module, which this printer doesn't have, so everything measured here is the heated
tank's without it (the record names the tank the same either way). Resin heating on; at the start the job
logged ambient 19.03 °C and resin 18.55 °C (the printer's screen showed 23.8 °C as printing began). The
Reflex has a load cell, and its force curve settles the run:
- Peel force on the raft layers (1–16, 10 s / 8 s exposure): peaks 45–48 N over 5,215 mm² of raft (layers 1–20),
  about 0.009 MPa. Pressing force on layers 1–4: about −260 N.
- Layers 24–92 (tips, walls and slot coupons, about 600 mm²): a few N, the same 0.008–0.01 MPa.
- Layers 99–106: the curl plates start at layer 101 (5.0 mm). The force jumps from about 5 N to 25–28 N for
  about 2,930 mm², again about 0.009 MPa, then falls back to the walls' and coupons' level after layer 106:
  the plates let go after about six lifts.
- So the film pulls about 0.009 MPa, half WarpSim's 0.0188, and each plate's 7 N through its 32 tip
  contacts (9.05 mm²) tore them at about 0.8 MPa, against WarpSim's 25 MPa green strength. The tips (one
  layer of contact, at the normal 1.9 s exposure) hold some 30 times less than WarpSim assumes; the bulk
  green resin may not.
- WarpSim now uses both: the HeyGears heated tank as its own release type (base 0.0081 MPa, 0.009 at these
  settings) and green strength 0.7 MPa (at most 0.77, since they broke). Run 1's flat plates then read 107%,
  the tilted reprint 37%.

**Run 1b slots (checked 2026-12-11, washed and dried overnight, not post-cured).** Coupon 1: daylight through
slot 8 only; coupon 2: through none. Several of the others show as openings in the side faces but no light
comes through. WarpSim predicted slots 1–4 close (Z-bleed 0.20 mm) and 5–8 stay open: taken at face value the
bleed closes up to 7–8 layers (0.35–0.40 mm), about twice the prediction. But slits 0.05–0.40 mm tall and 8 mm
long hold resin by capillarity that a wash may not clear, and it cures in daylight while drying, so some of
these may be plugged rather than cured shut. Run 2 (3.5 s) and a coupon cut open across its slots would tell
the two apart. Not fitted yet.

**Run 1b scan, before post-cure (2026-12-11), pieces still on their supports and rafts.** Creality scan at
0.1 mm, no smoothing. Planes fitted to each large face (3-sigma cut-off): curl plate top faces scatter
0.009–0.020 mm with a bow (fitted sagitta) of 0.019–0.035 mm; the wall faces 0.008–0.015 mm and 0.012–0.029 mm.
The walls are predicted flat to 0.004 mm, so about 0.01–0.03 mm is this scan's floor for a bow, and the plates
show no bow above it while their tips hold them. The predictions are for pieces cut off their tips.

**Run 1b curl plates cut off their tips, rescanned before post-cure (2026-12-11).** Creality scan at 0.1 mm, no
smoothing, plates lying top face up. Method: a plane fitted to each top face, the height off it sampled in 1 mm
cells (about 100 points each) at least 1.5 mm in from the edges, cells on the corner markers dropped, then a
quadratic surface fitted through the cells; flatness is that surface's peak to valley (table above). The cells
also show 0.01-0.02 mm RMS of finer waviness (surface texture or scan stripes), left out by the smooth fit.
The thin plates bow along their length with the ends up on the top face; the 3 mm plate barely bows. WarpSim has
curl growing with thickness (0.029 / 0.070 / 0.094 mm) where the scans show about the same 0.04-0.05 mm for all
three, the 1 mm the most: `LOCKED` = 0.15 x measured / predicted would read 0.26 / 0.08 / 0.07, so one number
doesn't fit all three. With the scan's floor for a bow near 0.01-0.03 mm, the 1 mm plate's bow is clear and the
others only just above it. Not fitted yet: the post-cure scans come next.

**Run 1b after post-cure (2026-12-11).** Post-cure: all five together in an Elegoo cure station on its
turntable, no heat, 3 min in all: 1:30 top face up, then the plates flipped onto their top faces and the walls
turned 180°, then 1:30 more. So both faces got the same light, the top face first. Top-side scan of all five pieces, plates top face up, walls standing on their rafts;
the plates told apart by how deep their side faces go (0.9 / 2.0 / 3.1 mm). Measured as before (1 mm cells, 1.2
where the map widened them, smooth quadratic fit). The 1 mm plate's bow along its length doubled, 0.044 -> 0.085
mm (flatness 0.050 -> 0.099); the 2 mm plate went 0.039 -> 0.049 and the 3 mm 0.042 -> 0.034, both within the
scan's floor of each other. The walls read 0.009-0.029 mm on each face by the same method (predicted 0.004 /
0.006), which puts this method's floor near 0.01-0.03 mm. WarpSim says post-cure barely changes curl; here it
doubled the thinnest plate's, and its top face (cured first) came out more concave, so the extra bow isn't one
face simply getting more light. Taken together, curl is about the same or less as plates get thicker, the
opposite of the model's trend, and post-cure adds a lot to a thin plate. Only the 1 mm plate stands clearly
above the floor, so these say more about the model's shape than its scale: no `LOCKED` fit from this run.

**Model fitted to run 1b (2026-12-11).** The post-cure change goes as the thickness squared (+0.041 / +0.010 /
+0.007 mm of bow, where 1/t² from the 1 mm plate gives 0.010 and 0.005): the mark of a thin, less-cured skin
under the top face, which got only its own layer's light where resin deeper in got the layers above it too. It
was already pulling before post-cure (the 1 mm plate's bow). WarpSim now has that skin (`SKIN_GREEN` 0.05%
shrink by the time the part is washed and dry, `SKIN_POST` 0.08% more in post-cure, linear, for resin that got
its own layer's light only), and `LOCKED` fitted with it at 0.012 (0 to about 0.03 fits; set to 0.01, from
0.15). Along the way two faults in the curl solve came out: the weak springs that keep a free body from drifting
added up to a bed that held a 1 mm plate flat over about 22 mm, and thin parts were one voxel thick; the springs
are now 10⁵ times weaker and a thin part gets a finer grid for the skin. Predicted now 0.050 / 0.020 / 0.019 mm
washed and dry and 0.100 / 0.034 / 0.026 mm after post-cure (the 2 and 3 mm at the scan's floor), walls under
0.01 mm. Plate C's strips test it.

| Run | Piece | Flatness after removal | Flatness after post-cure | Predicted (removal / post-cure) | Notes |
|---|---|---|---|---|---|
| 1 | curl plate 1 mm (flat) | tore off | | | onto the film, first layer |
| 1 | curl plate 2 mm (flat) | tore off | | | onto the film, first layer |
| 1 | curl plate 3 mm (flat) | tore off | | | onto the film, first layer |
| 1b | curl plate 1 mm (45°) | 0.050 mm | 0.099 mm | 0.029 / 0.030 mm | bow along its length 0.044 mm, ends up on the top face; after post-cure 0.085 mm |
| 1b | curl plate 2 mm (45°) | 0.039 mm | 0.049 mm | 0.070 / 0.066 mm | bow along its length 0.035 mm, ends up on the top face |
| 1b | curl plate 3 mm (45°) | 0.042 mm | 0.034 mm | 0.094 / 0.088 mm | little bow (−0.018 mm), a slight twist (0.022 mm) |
| 1b | wall 1 mm | under 0.03 mm | 0.009 / 0.018 mm | 0.004 / 0.004 mm | on its raft (as designed); below the scan's floor |
| 1b | wall 2 mm | under 0.03 mm | 0.021 / 0.029 mm | 0.004 / 0.006 mm | on its raft (as designed); below the scan's floor |

## Plate C (long curl strips)

Flatness of the top face (bow along the length in brackets, + with the top face concave), cut off the tips.

| Run | Date | Piece | Washed and dry | After post-cure | Predicted (washed / post-cured) | Notes |
|---|---|---|---|---|---|---|
| C1 | | strip 1 (1 mm) | | | 0.150 / 0.290 mm (bow 144 / 281 µm) | |
| C1 | | strip 2 (1.5 mm) | | | 0.090 / 0.157 mm (bow 87 / 151 µm) | |
| C1 | | strip 3 (2 mm) | | | 0.055 / 0.093 mm (bow 52 / 89 µm) | |

## Plate B (tips, cups, ledges)

Drawn for run 1's numbers (0.009 MPa, 0.7 MPa). The first plate B drawn (4 × 4 pads of 4–11 mm, cups on tips)
was never printed: with those numbers nearly all of it would have torn off.

Tip ladder: H = held, T = tore off, P = part of the pad left on the tip. Columns need 0.25, 0.35, 0.5, 0.7, 1.0,
1.4, 2.0 MPa. Predicted: columns 1–4 hold, 5–7 tear off, in every row.

| Run | Date | Room / resin | 0.3 mm: 1–7 | 0.45 mm | 0.6 mm | 0.8 mm | Notes |
|---|---|---|---|---|---|---|---|
| 1 | 2026-12-11 | chamber 19.6 °C / resin heated by the printer to about 23 °C | H H H T T T T | H H H T T T T | H H T T T T T | H H T T T T T | Blueprint as run 1b: Z-compensation 0, suction-cup processing off. No pad left part of itself on its tip. Read from photos of the plate before removal. So 0.5–0.7 MPa at 0.3 and 0.45 mm tips, 0.35–0.5 MPa at 0.6 and 0.8 mm (predicted columns 1–4 hold). |

Cups, from the force curve: the peel peak over each tube's layers and over the gap after it (N).

| Run | 1N 12 mm (121–150 / 151–160) | 1V (161–190 / 191–200) | 2N 16 mm (201–230 / 231–240) | 2V (241–270 / 271–280) | 3N 20 mm (281–310 / 311–320) | 3V (321–350 / 351–360) | Notes |
|---|---|---|---|---|---|---|---|
| 1 | 7.2 / 5.9 (mean 5.1 / 4.7) | 6.3 / 5.9 (4.9 / 5.1) | 5.4 / 5.9 (4.4 / 4.7) | 4.5 / 4.1 (3.7 / 3.2) | 2.7 / 1.8 (1.6 / 0.8) | 1.8 / - (0.2) | predicted 19.4/13.3, 12.2/11.8, 20.1/9.4, 7.6/7.1, 19.9/3.5, 0.7/0 at 0.05 MPa of suction. Read off the whole-print force curve (Blueprint's job review, one screenshot): highest peak over each stretch, means in brackets. No unvented cup pulled more than its vented twin. The cups were thrown away before their slots could be checked (their raft shattered coming off), so the slots are taken as open. |

**Plate B run 1, the force curve and the fit (2026-12-11).** Blueprint's job review, the whole print (350 layers,
1 h 38 min) in one screenshot, read off its pixels: the highest peel peak of each lift, set against WarpSim's
area of each layer of `plate_B.stl`.
- Raft layers (1–20, 10,065 mm²): 35–51 N, where run 1 read 45–48 N on 5,215 mm². Twice the raft, no more pull:
  big bottom layers don't pull in step with their area (perhaps the printer slows its lift).
- Layers 73–350 (the cups' pedestals and tubes, the ledge wall; 1,740 down to 80 mm²): pull = 0.0039 MPa ×
  area, offset −0.2 N, scatter 1.1 N. These are layers on layers: the same area was solid in the layer before.
- Layers 61–66, the pads' first layers (699 mm² over 28 single tips): 6.9 N above the layers either side,
  0.0099 MPa, like run 1's flat curl plates on their first layers (0.009). New area pulls about twice as hard:
  `HELD_PEEL` 0.43 of the film's 0.009 MPa on area that was solid in the layer before.
- Layers 21–45, just after the raft and its exposure transition: 15–25 N falling to 9 N, two to three times
  WarpSim's. Not modelled (no piece is at risk there on these plates).
- Cups: unvented minus vented, over the tubes' layers, −0.4, −0.3 and −0.1 N for the 12, 16 and 20 mm bores
  (each ± 0.2–0.3): no suction to see. `CUP_PRESSURE` 0.001 MPa (the bound), from 0.05.
- Tip ladder, with the pads' pull at 0.009 MPa on their first layer: the strength falls with the tip's size,
  as 1/√d fits (from about d^−0.1 to d^−0.7 would). `strengthGreen` 0.47 MPa at a 0.5 mm contact (0.44–0.49 puts
  all 28 pads on the right side of 1 on the sliced contacts), sections outside 0.3–0.8 mm taken as the nearest
  end. Run 1's flat plates then read 1.80 (they tore), run 1b's tilted ones 0.31 (they held), the Turbolaser
  (printed fine) 0.47 with no weak spots (30 before).
- Ledges: the overhang reach is set to 2.03 mm (the 2 mm ledge clears); no further ledge tests. The sag check
  is gone.

| Run | Ledge 0.2 | 0.3 | 0.45 | 0.6 | 0.8 | 1 | 1.5 | 2 mm | Notes |
|---|---|---|---|---|---|---|---|---|---|
| 1 | 0.13 | 0.19 | 0.31 | 0.45 | 0.64 | 0.87 | 1.50 | 1.96 mm | printed length; predicted clean to about 0.27 mm (reach from the tip strength), then to about 0.87 mm (layer strength, 2026-12-10). **All eight printed.** From a scan (2026-12-11) fitted to the drawn wall, numbered by the dots on the wall's top: how far each ledge's top face reaches from the wall face, 0.04–0.16 mm short of drawn (the scan rounds the tip's edges). Tops flat to within the scan's noise: no droop over the 2 mm ledge (under about 0.05 mm). The scan can't see under the ledges, so no thickness. So the reach is over 2 mm, past both predictions; the next ledge wall needs longer ledges. |
