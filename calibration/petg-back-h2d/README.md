# PETG helmet back on the H2D

A real part instead of a test shape: the back piece of a helmet, a curved shell about 188 x 90 mm across
and 97 mm tall that stands on its rim. It tests two things the calibration pieces could not:

- **The peel prediction.** None of the twelve scanned calibration pieces ever lifted, so WarpSim's call on
  whether a first layer lets go has not been checked against a print. Here it predicts the rim peels.
- **A curved part's shape after removal**, after the calibration's flat bars, blocks and plates.

The model is third-party, so neither it nor the project built from it is in the repo (`.gitignore`).
`python build.py <path to Back.stl>` rebuilds the project here: the part turned the way WarpSim's
auto-orient turns it (rim down: 1,295 mm² on the plate, almost no overhang), centred on the plate,
with Bambu's own presets and nothing else changed except the brim:

| File | Filament | Process | Plate | Bed | Print time |
|---|---|---|---|---|---|
| PETG_H2D_back_textured-pei_nobrim.3mf | Bambu PETG Basic @BBL H2D 0.4 nozzle | 0.20mm Standard @BBL H2D, no brim (15% grid, no supports) | Textured PEI | 70 °C | 2 h 2 min (slicer) |

No scan markers: it is a part to use.

**As printed**, the project was then switched in Bambu Studio to the process the calibration plates printed
with, "0.20mm Standard @BBL H2D - Copy": 5 bottom layers, 10% gyroid, Arachne walls, seams away from
overhangs, auto brim, and tree supports (slim, critical regions only). Sliced, that still prints **no brim and
no supports** (auto brim picks none; the supports find nothing to hold): 2 h 2 min, 40 g, bed 70 °C, chamber
heater off. `build.py` writes the file before that switch; the prediction below is for the file as printed.

## Prediction

`PROC='{"infill":0.1,"bottomLayers":5}' npx vite-node calibration/petg-back-h2d/predict.ts <path to Back.stl>`
(RES=fast for the app's default), 25 °C room, the process as printed. Without PROC (Bambu's 15% infill,
3 bottom layers) it gives peel risk 1.67 / 1.50, rim 0.21 / 0.30 mm: the process changes little.

| | Normal | Fast (the app's default) |
|---|---|---|
| Peel risk (above 1: the rim lifts) | 1.59 | 1.35 |
| First layer let go by the end of the print | 61% | 37% |
| Peel front still advancing at the end ("runaway") | yes | no |
| Comes off the plate during the print | no | no |
| Lift on the plate at the end of the print | 0.18 mm | 0.22 mm |
| Rim flatness after removal (peak to valley from its best-fit plane) | 0.21 mm | 0.26 mm |
| Rocks on a flat table | 0.013 mm | 0.022 mm |
| Most any point moves after removal | 0.59 mm | 0.66 mm |
| Chamber at the end | 36 °C | 36 °C |
| Taken off after (bed cooling) | 41 min | 41 min |

For comparison, at Normal the same part in PLA has peel risk 2.0 (68% let go) and in ASA 2.9, coming almost
entirely off the plate.

So WarpSim expects the rim to lift partway along while it prints but the part to finish on the plate, and
to come off with its rim out of flat by 0.21-0.26 mm. The things to check, in order of how much they say:

1. **During the print:** whether the rim lifts at all, roughly when, and where. A rim that stays down all
   the way means the peel model is too pessimistic for PETG on textured PEI.
2. **After removal:** the rim's flatness, from a scan (best-fit plane through the rim face, peak to
   valley) or feeler gauges with the part rim-down on a flat surface. Normal says 0.21 mm, Fast 0.26 mm.
3. **The whole shape** against the model, if it is scanned: WarpSim's most movement is 0.59 mm (Normal), 0.66 mm (Fast).

## Doing the run

Before the print:

1. Start from room temperature, door and top closed, the textured PEI plate cleaned (dish soap and water,
   then dry), no glue. Note the **room temperature**.
2. Load Bambu PETG Basic. Open the 3MF in Bambu Studio and print it as it is: don't re-orient, arrange,
   or change the brim or supports (as set, it prints neither).
3. Start the temperature log, with Bambu Studio on the Device tab (not minimised):
   `powershell -ExecutionPolicy Bypass -File calibration	emplog.ps1 -Out calibration	emplogs\<date>-petg-back -Minutes 200`

While it prints (about 2 hours):

4. Watch the first layers go down, then look at the rim every 15-20 minutes. For any lift, note **when**
   (time or layer from the printer screen), **where** along the rim (the two free ends of the curve, or
   the middle of the arc), and roughly **how much** (paper slides under: about 0.1 mm a sheet). A photo with
   the time beats a note.
5. If it lifts badly enough to be knocked loose, stopping it is fine: note the layer and that it was
   stopped. A part coming off mid-print is itself the answer to the test.

At the end of the print, before touching anything:

6. Note the **chamber temperature** the printer shows (WarpSim predicts 36 °C).
7. Run paper or a feeler gauge along the rim from both sides and note where it slides under and how far.

Taking it off:

8. Leave the door closed and let the bed cool to about **37.5 °C**, around 40 minutes after the print
   ends: the moment the prediction assumes. (WarpSim gives the same shape for any time from straight away
   to 2 hours, so this is for matching the prediction, not because it matters much.)
9. Flex the plate to take the part off. Note if it came off by itself or with no effort.

After:

10. Let it sit at room temperature for an hour before measuring.
11. Stand it rim-down on something flat (glass, a stone tile, the cooled plate turned over). Note whether
    it rocks, then measure the biggest gap under the rim with feeler gauges or stacked paper, and where it
    is. WarpSim predicts the rim 0.21 mm out of flat (Normal), 0.26 mm (Fast), and almost no rocking
    (0.013-0.022 mm).
12. If you scan it: rim face included. `_work/Run 1 back.stl` (written by build.py) is the part exactly as
    placed on the plate, the reference for a deviation comparison.
13. Fill in `runs.md`: room, chamber at the end, lift during the print (when, where, how much), whether it
    came off by itself, the rim's flatness after, anything odd.
