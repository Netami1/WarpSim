"""Write every printed calibration piece (with its run number) as triangles, placed for the group render.
Run from the repo root, then render with Blender:
  python calibration/render/pieces.py calibration/render/pieces.json
  blender -b --factory-startup -P calibration/render/scene.py -- <abs path>/pieces.json <abs path>/calibration/printed-pieces.png 256
(Blender wants absolute paths.) The labels carry each piece's scanned result from the runs.md files."""
import importlib.util, json, sys
from pathlib import Path
CAL = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(CAL / "asa-bar-h2d"))
import build as asa
spec = importlib.util.spec_from_file_location("plabuild", CAL / "pla-petg-h2d" / "build.py")
pla = importlib.util.module_from_spec(spec); spec.loader.exec_module(pla)

def place(tris, dx, dy):
    return [[list(p) for p in t] for t in asa.moved(tris, dx, dy)]

groups = []
# ASA plates as printed: bar in front (y -45), block behind (y +45); grid: three at the back, three in front
asa_at = {1: (-260, 150), 2: (0, 150), 3: (260, 150), 4: (-260, -175)}
asa_label = {1: ("ASA  run 1", "chamber heater 65 C,  bed 100 C"), 2: ("ASA  run 2", "heater off,  bed 100 C"),
             3: ("ASA  run 3", "heater off,  bed 90 C"), 4: ("ASA  run 4", "heater off,  bed 85 C")}
asa_meas = {1: "bar -0.53 mm,  block +0.03 mm", 2: "bar -0.83 mm,  block +0.11 mm",
            3: "bar -0.73 mm,  block +0.37 mm", 4: "bar -0.52 mm,  block +0.70 mm"}
for run, (gx, gy) in asa_at.items():
    groups.append({"material": "ASA", "pieces": [place(asa.bar_piece(run), gx, gy - 45), place(asa.block_piece(run), gx, gy + 45)],
                   "label": [*asa_label[run], asa_meas[run]], "label_at": [gx, gy - 45 - 30]})
# PLA run 1 and PETG run 2 (with its scan markers): bar in front, flat plate behind, as printed
for material, run, markers, gx, bed, meas in (("PLA", 1, False, 0, 55, "bar -0.33 mm,  plate -0.15 mm"),
                                              ("PETG", 2, True, 260, 70, "bar -0.24 mm,  plate -0.45 mm")):
    gy = -175
    groups.append({"material": material, "pieces": [place(pla.bar_piece(run, markers), gx, gy - 67.5), place(pla.flat_piece(run, markers), gx, gy + 67.5)],
                   "label": [f"{material}  run {run}", f"heater off,  bed {bed} C", meas], "label_at": [gx, gy - 67.5 - 30]})
out = Path(sys.argv[1])
out.write_text(json.dumps(groups))
print("groups", len(groups), "triangles", sum(len(p) for g in groups for p in g["pieces"]))
