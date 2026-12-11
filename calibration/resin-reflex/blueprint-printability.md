# Checking WarpSim's findings against Blueprint Studio's Printability

HeyGears Blueprint Studio has a **Printability** analyser that flags suction cups, abrupt increases of
cross-section and thin walls on a model as it will print. It's a second opinion from the slicer the Reflex RS
actually prints from. Its findings are a reference for which issues WarpSim should report and roughly where,
never a source of code, formulas or numbers (the same rule as UVtools), and Blueprint's encrypted files
(.ultx, .bpsx) are never opened outside Blueprint.

## The workflow (computer use on the Windows PC)

1. **New project.** Blueprint Studio → Home → **New Project**. In Project Setup choose:
   - Device type: **UltraCraft Reflex RS / RS Turbo**
   - Add-on module: **None**
   - Application: **General Purpose**
   - Material: **Open Material** (an orange warning about third-party resins appears; it's expected)
   - Layer thickness: **Standard (50 µm)**

   then **Apply**. The project opens with an empty Plate 01 and a "Drag & Drop file(s)… or click to import"
   box.
2. **Import.** Click the import box. In the Open dialog, browse to the model (an STL with its supports and
   raft already in it, e.g. `plate_A.stl`) and **Open**. Wait for the "Importing" bar to finish: the model
   appears on Plate 01 and in the Model List.
3. **Slice tab.** Click **Slice** in the top bar. Leave the slice settings as they are; nothing is sliced.
4. **Select the model**: click it in the view (or in the Model List). Without a selection, Printability says
   "No model is selected".
5. **Printability** (top toolbar) → **Start**. "Processing…" runs for a while (about 40 s for the Turbolaser,
   under 30 s for the calibration plates). When it is done, an orange square icon sits on the model in the
   view: **click it** to open the results (nothing else opens them).
6. The **Printability** dialog lists the kinds found (e.g. "Cups structure detected", "Abrupt increase of
   cross-sections was detected", "Thin-walled structure has been detected"), sometimes with a note that
   defects in the mesh may affect the results and Repair is recommended. Note that note too. Click
   **Optimize** to see the details (**Ignore All** closes them).
7. **Printability Results** panel (top right). Expand each category and read every row:
   - Suction Cup Processing: Volume (mm³), Depth (mm), Bottom Position (XYZ)
   - Abrupt increase of cross-sections: Area (mm²), Bottom Position (XYZ)
   - Thin-walled structure: its rows

   Selecting a row highlights it on the model (yellow). Screenshot the panel and the highlight.
8. **Leave the model unchanged**: click **Discard Changes** (left), never **Apply**. Close the project tab
   without saving.

**Coordinates.** Blueprint gives positions on the plate, from its corner: the Reflex RS plate is 222 ×
122 mm, so a model centred on the plate has its centre near (111, 61). The calibration plates (z = 0 on the
plate, centred on 0, 0) map as Blueprint x = x + 111, y = y + 61, z = z (confirmed on plates A and B: same y
direction, positions agree within 0.5 mm, heights within one layer; Blueprint puts a first layer at z −0.05).
"Bottom position" is the finding's lowest layer at its centre in x and y.

**Several models.** Select the model in the Model List and press Delete to clear the plate, then import the next
one with the import icon at the top left (it opens the same Open dialog); the project setup stays.

## Comparisons

### Turbolaser (supported by Blueprint, exported as STL), 2026-12-10

| Blueprint | WarpSim (Reflex RS, 50 µm) |
|---|---|
| 1 suction cup: 10.2 mm³, 0.3 mm deep, bottom at (91.69, 88.03, 39.78), i.e. (−19.3, 27.0, −2.7) in the STL's own frame | 28 cups. The largest, 86 mm² over layers 795–805 (from z −2.83, centre (−1.45, 25.8)), starts at the same height as Blueprint's: likely the same cup, if it is a long slot whose end is Blueprint's "bottom". Plus 21 raft holes (20 mm² each, layers 1–20, closed by the plate) and 6 small cups of 2–13 mm² that Blueprint doesn't list |
| 1 abrupt increase of cross-section: the raft's first layer, 4321 mm² at z −0.05 | none: WarpSim skips the first layer, which the plate holds (its plate grip check covers it). Its first layer is 4348 mm² |
| thin-walled structure (count not read) | no thin-wall check |
| "Defects detected in the model may affect the printability results. Repair is recommended" | no mesh-defect check |

Followed up: WarpSim now counts a cup as minor when its suction pulls on the part over less than 15 mm²
(`MINOR_CUP_AREA`). The plate takes the suction over a cup's floor on the plate, so a hole through a raft pulls
only by however much it widens above the plate. On the Turbolaser that leaves one cup, the 86 mm² one, as
Blueprint does: the 21 raft holes (7 mm² at the plate, 20 mm² at the top, so 13 mm² on the part) and the 6
small cups are minor. Minor cups stay in the peel loads, are listed last and are left by auto-fix. Still open:
a thin-wall check and a note on mesh defects.

### Calibration plates A and B (redrawn, `33ff17b`), 2026-12-10

Blueprint's positions below are converted to plate coordinates (x − 111, y − 61) only where it helps; WarpSim
numbers are from the measured-values build at 0.05 mm pitch, first-layer areas and growth read from the layer
scan. Both plates also got the mesh-defects note (the pieces are separate overlapping shells, e.g. tips
pushed into the plates; `build.py` checks each piece is closed, not that the whole is one shell).

**Plate A** ("Abrupt increase" and "Thin-walled"; no cups)

| Blueprint | WarpSim |
|---|---|
| Suction cups: none | none |
| 7 abrupt increases, all at z −0.05: 936.55, 917.12, 897.69 mm² at (150.7, 79.2), (110.7, 79.2), (70.7, 79.2); 434.88 × 2 at (130.7, 37.2), (90.7, 37.2); 386.88 at (135.7, 53.2); 345.43 at (85.7, 53.2) | the same 7 first layers (curl plate pads 946, 928, 910; wall pads 441 × 2; slot pads 396, 350 mm², same places). Not flagged: the plate holds the first layer. 0 jumps above it |
| Thin-walled: a thickness map, yellow ≥ 1 mm to red at 0.05 mm (the two fields set the range). The support tips show orange; everything else yellow. No rows to read | no thin-wall check |

**Plate B** (cups, abrupt increase, thin-walled)

| Blueprint | WarpSim |
|---|---|
| 3 suction cups, depth 1.39 mm each: 470.26 mm³ at (184.47, 83.37, 14.12), 300.61 at (161.56, 83.37, 10.04), 169.66 at (138.41, 83.37, 6.07) | 3 cups, the unvented ones, at (184.0, 83.5, 14.03), (161.0, 83.5, 10.03), (138.0, 83.5, 6.03): 313.7, 200.7, 112.9 mm², each 30 layers (1.5 mm) until it opens. Blueprint's volume ÷ 1.5 mm gives 313.5, 200.4, 113.1 mm². The 3 vented cups: neither flags them |
| 4 abrupt increases: 5062.24 mm² at (69.3, 63.3, −0.05) (ladder raft), 4520 at (159.5, 72.6, −0.05) (cup raft), 418.15 at (159.5, 24.9, −0.05) (ledge base), and **105.35 mm² at (106.44, 44.96, 2.95)**: the ladder's largest pad (0.80 mm tips, S 2.0) | first layers 5088, 4543, 432 mm² (not flagged). 9 jumps at layer 61 (z 3.03), all ladder pads ≥ 25 mm² over ≥ 2× what they sit on: 110.3 at (106.0, 45.0) (Blueprint's one), then 77.8, 62.9, 55.4, 43.6, 38.5, 34.9, 31.1, 27.6 |
| Thin-walled: map as on plate A; the pads and tips show yellow to orange | no thin-wall check |

What this says:
- **Cups agree** on count, place, height and opening area. Blueprint's "depth" (1.39) is a little under the
  1.5 mm the cup stays closed; its volume is the opening area × 1.5 mm. It leaves out vented cups, as WarpSim does.
- **Abrupt increase:** Blueprint flags every piece's first layer (WarpSim leaves those to the plate-grip check)
  and, above it, only the 105 mm² pad, not the 78 mm² one beside it. Its cut-off sits between about 78 and
  105 mm² added in one layer (or is relative to something else); WarpSim's is 25 mm² and 2× the area under it,
  set from run 1's torn plates. Run 2 (plate B) will show which pads actually tear off, and so which cut-off is
  nearer the truth.
- **Thin walls** in Blueprint are a thickness map with an adjustable range rather than a list; it may be worth a
  WarpSim view, but it does not say what fails.
