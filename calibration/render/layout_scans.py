"""Fit each scanned piece's bed face with a smooth surface (its warp) and write the render layout.
python calibration/render/layout_scans.py <scans dir> <layout.json>, then
blender -b --factory-startup -P calibration/render/scene.py -- <abs>/layout.json <abs>/calibration/printed-pieces-scanned.png 256 20 "Scanned pieces, bend exaggerated 20x"

The scans dir holds, per piece (asa1_bar ... asa4_block, pla_bar, pla_plate, petg_bar, petg_plate, asa5_flat4,
asa5_ribbed8, asa5_flat8, petgw2_block, pc1_bar, pc1_block, pa2_bar, pa2_block), what ScanRuler gives from
the piece's saved, aligned project (the .scanruler next to each scan): the scan reduced to 150,000 triangles
at most within 0.03 mm (mesh_reduce, then mesh_export part "reduced", which keeps the alignment) as
<name>.stl, and the bed face's height map looking up, 5 mm cells (scan_heightmap axis +z) as <name>_bed.json.
Only the bend is scaled: the fit's plane terms are dropped, so tilt and noise stay at their real size."""
import json
import sys
from pathlib import Path

import numpy as np

scans = Path(sys.argv[1])


def warp_fit(name, long_piece):
    """Least-squares polynomial through the bed face's 5 mm cells, tilt kept out (a best-fit plane is
    taken off first), returned with the box it is valid in."""
    d = json.loads((scans / f"{name}_bed.json").read_text())
    g = np.array([[np.nan if v is None else v for v in r] for r in d["grid"]], float)
    o, c = d["origin"], d["cell"]
    xs = o[0] + (np.arange(g.shape[1]) + 0.5) * c
    ys = o[1] + (np.arange(g.shape[0]) + 0.5) * c
    X, Y = np.meshgrid(xs, ys)
    ok = ~np.isnan(g) & (np.abs(g) < 1.5)
    # drop the outermost cells, which straddle the edge and see the side walls
    ok[[0, -1], :] = False
    ok[:, [0, -1]] = False
    if g.shape[0] <= 4:  # a bar's or block's four rows across: keep them all
        ok = ~np.isnan(g) & (np.abs(g) < 1.5)
        ok[:, [0, -1]] = False
    x, y, z = X[ok], Y[ok], g[ok]
    cx, cy = (x.min() + x.max()) / 2, (y.min() + y.max()) / 2
    sx, sy = max(1e-6, (x.max() - x.min()) / 2), max(1e-6, (y.max() - y.min()) / 2)
    u, v = (x - cx) / sx, (y - cy) / sy
    terms = [(i, j) for i in range(5) for j in range(2)] if long_piece else [(i, j) for i in range(5) for j in range(5) if i + j <= 4]
    A = np.stack([u ** i * v ** j for i, j in terms], 1)
    coef = np.linalg.lstsq(A, z, rcond=None)[0]
    # take the tilt off (plane terms) so only the bend is exaggerated
    for k, (i, j) in enumerate(terms):
        if (i, j) in ((0, 0), (1, 0), (0, 1)):
            coef[k] = 0.0
    fit = A @ coef
    res = z - (np.stack([u ** i * v ** j for i, j in terms], 1) @ coef)
    return {"centre": [cx, cy], "scale": [sx, sy], "terms": terms, "coef": coef.tolist(),
            "range": [float(fit.min()), float(fit.max())]}


# four columns, 260 mm apart; back row the ASA bar-and-block runs, middle row PLA, PETG and the thin pieces,
# front row PC and nylon. Each group's pieces as printed: the bar in front, the block or plate behind.
X = (-390, -130, 130, 390)
asa_at = {1: (X[0], 150), 2: (X[1], 150), 3: (X[2], 150), 4: (X[3], 150)}
asa_label = {1: ("ASA  run 1", "chamber heater 65 C,  bed 100 C"), 2: ("ASA  run 2", "heater off,  bed 100 C"),
             3: ("ASA  run 3", "heater off,  bed 90 C"), 4: ("ASA  run 4", "heater off,  bed 85 C")}
asa_meas = {1: "bar -0.53 mm,  block +0.03 mm", 2: "bar -0.83 mm,  block +0.11 mm",
            3: "bar -0.73 mm,  block +0.37 mm", 4: "bar -0.52 mm,  block +0.70 mm"}
groups = []


def piece(name, x, y, long_piece=True):
    return {"stl": str(scans / f"{name}.stl"), "at": [x, y], "warp": warp_fit(name, long_piece)}


for run, (gx, gy) in asa_at.items():
    groups.append({"material": "ASA", "label": [*asa_label[run], asa_meas[run]], "label_at": [gx, gy - 45 - 30],
                   "pieces": [piece(f"asa{run}_bar", gx, gy - 45), piece(f"asa{run}_block", gx, gy + 45)]})
for material, run, gx, bed, meas in (("PLA", 1, X[0], 55, "bar -0.33 mm,  plate -0.15 mm"),
                                    ("PETG", 2, X[1], 70, "bar -0.24 mm,  plate -0.45 mm")):
    gy, m = -175, material.lower()
    groups.append({"material": material, "label": [f"{material}  run {run}", f"heater off,  bed {bed} C", meas], "label_at": [gx, gy - 67.5 - 30],
                   "pieces": [piece(f"{m}_bar", gx, gy - 67.5), piece(f"{m}_plate", gx, gy + 67.5, False)]})
# asa-thin-h2d run 5: the 4 mm bar in front, the ribbed 8 mm bar, the 8 mm bar behind
gx, gy = X[2], -175
groups.append({"material": "ASA", "label": ["ASA  run 5,  thin bars", "chamber heater 65 C,  bed 100 C", "4 mm -0.49,  ribbed -0.32,  8 mm -0.35 mm"],
               "label_at": [gx, gy - 60 - 30],
               "pieces": [piece("asa5_flat4", gx, gy - 60), piece("asa5_ribbed8", gx, gy), piece("asa5_flat8", gx, gy + 60)]})
# petg-wall-h2d run 2: the block only (the wall never stuck)
gx, gy = X[3], -175
groups.append({"material": "PETG", "label": ["PETG  wall plate,  run 2", "bed 50 C,  fans 100%,  door open", "block +0.52 mm"],
               "label_at": [gx, gy - 30], "pieces": [piece("petgw2_block", gx, gy)]})
# pc-pa6cf-h2d: PC run 1 and PA6-CF run 2, both on glued Textured PEI
for material, name, run, gx, heater, bed, meas in (("PC", "pc", 1, X[1], 65, 105, "bar -0.13 mm,  block +0.17 mm"),
                                                    ("PA", "pa", 2, X[2], 60, 100, "bar -0.48 mm,  block +0.10 mm")):
    gy = -500
    groups.append({"material": material, "label": [f"{'PA6-CF' if material == 'PA' else material}  run {run}",
                                                   f"chamber heater {heater} C,  bed {bed} C,  glue", meas],
                   "label_at": [gx, gy - 45 - 30],
                   "pieces": [piece(f"{name}{run}_bar", gx, gy - 45), piece(f"{name}{run}_block", gx, gy + 45)]})
for g in groups:
    for p in g["pieces"]:
        print(Path(p["stl"]).stem, "bend %+.2f..%+.2f mm" % tuple(p["warp"]["range"]))
Path(sys.argv[2]).write_text(json.dumps(groups))
