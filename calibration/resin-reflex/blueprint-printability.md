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
5. **Printability** (top toolbar) → **Start**. "Processing…" runs for a while (about 40 s for the Turbolaser).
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
plate, centred on 0, 0) map as Blueprint x = x + 111, y = y + 61, z ≈ z. The y direction and the exact z offset
(within a few layers; Z-compensation shifts it) are not yet confirmed. "Bottom position" looks like the lowest
point of the finding (an end of it), not its centre.

## Comparisons

### Turbolaser (supported by Blueprint, exported as STL), 2026-12-10

| Blueprint | WarpSim (Reflex RS, 50 µm) |
|---|---|
| 1 suction cup: 10.2 mm³, 0.3 mm deep, bottom at (91.69, 88.03, 39.78), i.e. (−19.3, 27.0, −2.7) in the STL's own frame | 28 cups. The largest, 86 mm² over layers 795–805 (from z −2.83, centre (−1.45, 25.8)), starts at the same height as Blueprint's: likely the same cup, if it is a long slot whose end is Blueprint's "bottom". Plus 21 raft holes (20 mm² each, layers 1–20, closed by the plate) and 6 small cups of 2–13 mm² that Blueprint doesn't list |
| 1 abrupt increase of cross-section: the raft's first layer, 4321 mm² at z −0.05 | none: WarpSim skips the first layer, which the plate holds (its plate grip check covers it). Its first layer is 4348 mm² |
| thin-walled structure (count not read) | no thin-wall check |
| "Defects detected in the model may affect the printability results. Repair is recommended" | no mesh-defect check |

To follow up: whether WarpSim should leave out raft holes and very small or shallow cups (Blueprint seems
to have a size or depth cut-off); a thin-wall check; a note on mesh defects.
