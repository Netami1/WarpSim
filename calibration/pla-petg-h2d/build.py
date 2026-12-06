"""Build the PLA and PETG warp test prints for a Bambu Lab H2D.

One plate per material, two pieces each, marked with the run number (1 PLA, 2 PETG; raised 0.6 mm,
near the +X end, so the bed face is the side without it):
  - the ribbed bar, 200 x 20 x 8 mm, the same as the ASA set (calibration/asa-bar-h2d): it tests
    whether the bar's arch still follows the bed's temperature over the chamber's in another plastic;
  - a flat plate, 150 x 150 x 3 mm (WarpSim's "Flat plate" sample): it tests the refit's prediction
    that a thin plate comes off domed (corners down), not curled up.
Both on textured PEI, from Bambu's own system presets plus the process the ASA plates printed with
(5 bottom layers, 10% gyroid, Arachne walls, no brim). Writes the reference shapes (no numbers) for
comparing scans, and one Bambu Studio project per run, written and slice-checked by the Bambu
Studio CLI. Reuses the ASA set's build.py for the meshes and the CLI. Run: python build.py, or
python build.py 2 to rebuild run 2 alone (run 1's file is kept as it printed).
Run 2 also carries scan markers (glyphs on the top faces, tabs on the side walls, none on the bed face).
"""
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "asa-bar-h2d"))
import build as asa  # noqa: E402  (the ASA set's helpers)

MACHINE = asa.MACHINE
PROCESS = asa.PROCESS
PLATE = "Textured PEI Plate"

# where each piece's centre goes on the H2D plate (350 x 320 mm)
BAR = dict(asa.BAR, centre=(175.0, 70.0))
FLAT = {"centre": (175.0, 205.0), "size": (150.0, 150.0, 3.0)}

# the process the ASA plates printed with ("0.20mm Standard @BBL H2D - Copy"), minus its supports
PROCESS_CHANGES = {
    "brim_type": "no_brim",
    "bottom_shell_layers": "5",
    "sparse_infill_density": "10%", "skin_infill_density": "10%", "skeleton_infill_density": "10%",
    "sparse_infill_pattern": "gyroid",
    "wall_generator": "arachne",
}

# run, material, filament preset, scan markers (run 1 printed without them)
RUNS = [
    (1, "PLA", "Bambu PLA Basic @BBL H2D", False),
    (2, "PETG", "Bambu PETG Basic @BBL H2D 0.4 nozzle", True),
]

# Scan markers: distinct shapes so the scanner can stitch its passes together; none on the bed face.
# Glyphs stand 0.6 mm proud on the top faces (5 x 5 pixels, top row towards +y); tabs stand 1 mm out
# from the side walls, from the bed up, full or half height, each a different width.
MARK_HEIGHT = 0.6
TAB_OUT = 1.0
GLYPHS = {
    "triangle": ["00100", "00100", "01110", "01110", "11111"],
    "cross": ["00100", "00100", "11111", "00100", "00100"],
    "ring": ["11111", "10001", "10001", "10001", "11111"],
    "L": ["10000", "10000", "10000", "10000", "11111"],
    "arrow": ["00100", "01110", "10101", "00100", "00100"],
    "T": ["11111", "00100", "00100", "00100", "00100"],
}


def glyph(name, cx, cy, z, cell):
    """A glyph raised MARK_HEIGHT from z: one box per run of filled pixels in a row (they only touch)."""
    tris = []
    rows = GLYPHS[name]
    n = len(rows[0])
    for r, row in enumerate(rows):
        y1 = cy + len(rows) / 2 * cell - r * cell
        c = 0
        while c < n:
            if row[c] == "1":
                e = c
                while e + 1 < n and row[e + 1] == "1":
                    e += 1
                tris += asa.box(cx - n / 2 * cell + c * cell, y1 - cell, z, cx - n / 2 * cell + (e + 1) * cell, y1, z + MARK_HEIGHT)
                c = e + 1
            else:
                c += 1
    return tris


def tabs(spec, half_x, half_y):
    """Side tabs: (wall, position along it, width, height) with wall one of +x -x +y -y."""
    tris = []
    for wall, at, w, h in spec:
        if wall in ("+x", "-x"):
            x0 = half_x if wall == "+x" else -half_x - TAB_OUT
            tris += asa.box(x0, at - w / 2, 0, x0 + TAB_OUT, at + w / 2, h)
        else:
            y0 = half_y if wall == "+y" else -half_y - TAB_OUT
            tris += asa.box(at - w / 2, y0, 0, at + w / 2, y0 + TAB_OUT, h)
    return tris


def bar_markers():
    b = BAR
    hb, top = b["height"] / 2, b["height"]
    tris = []
    for name, x, y in (("triangle", -70, 6), ("ring", -15, 6), ("cross", 40, 6), ("L", -45, -6), ("arrow", 10, -6), ("T", 65, -6)):
        tris += glyph(name, x, y, hb, 1.2)
    for x, lx in ((-85, 1.6), (-30, 1.6), (25, 1.6), (70, 3.2)):  # dots and a dash on the rib top
        tris += asa.box(x - lx / 2, -0.8, top, x + lx / 2, 0.8, top + MARK_HEIGHT)
    tris += tabs([("+y", -60, 3, hb), ("+y", 5, 6, hb / 2), ("+y", 75, 2, hb),
                  ("-y", -80, 5, hb), ("-y", -20, 2, hb / 2), ("-y", 50, 4, hb),
                  ("+x", 4, 3, hb), ("-x", -5, 5, hb / 2)], b["length"] / 2, b["width"] / 2)
    return tris


def flat_markers():
    lx, ly, lz = FLAT["size"]
    tris = []
    for name, x, y in (("triangle", -50, 45), ("cross", 20, 55), ("ring", -35, -40), ("L", 40, -50), ("arrow", -10, 10), ("T", 40, 30)):
        tris += glyph(name, x, y, lz, 2.0)
    for x, y, d in ((-60, -10, 2), (5, -25, 2), (-20, 60, 2), (25, -10, 4)):  # dots of two sizes
        tris += asa.box(x - d / 2, y - d / 2, lz, x + d / 2, y + d / 2, lz + MARK_HEIGHT)
    tris += tabs([("+x", -40, 3, lz), ("+x", 20, 6, lz / 2), ("+x", 50, 2, lz),
                  ("-x", -55, 5, lz), ("-x", 10, 2, lz / 2), ("-x", 35, 4, lz),
                  ("+y", -45, 4, lz / 2), ("+y", 0, 2, lz), ("+y", 50, 6, lz),
                  ("-y", -30, 3, lz), ("-y", 25, 5, lz / 2), ("-y", 60, 2, lz)], lx / 2, ly / 2)
    return tris


def bar_piece(run=None, markers=False):
    b = BAR
    tris = asa.ribbed_bar(b["length"], b["width"], b["height"], b["rib"])
    if run:  # on the base, behind the rib, near the +X end
        tris += asa.digit(run, b["length"] / 2 - 10, (b["rib"] / 2 + b["width"] / 2) / 2, b["height"] / 2, 1.3, asa.NUMBER_HEIGHT)
    if markers:
        tris += bar_markers()
    return tris


def flat_piece(run=None, markers=False):
    lx, ly, lz = FLAT["size"]
    tris = asa.box(-lx / 2, -ly / 2, 0, lx / 2, ly / 2, lz)
    if run:  # on top, near the middle of the +X edge
        tris += asa.digit(run, lx / 2 - 12, 0, lz, 2.4, asa.NUMBER_HEIGHT)
    if markers:
        tris += flat_markers()
    return tris


def main():
    for name, tris in (("flat_plate_150x150x3.stl", flat_piece()),):
        asa.check_closed(tris, name)
        print(f"{name}: {asa.write_stl(HERE / name, tris, 'WarpSim ' + name)} triangles, closed (bar: ../asa-bar-h2d/ribbed_bar_200.stl)")
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    only = {int(a) for a in sys.argv[1:]}  # python build.py 2: rebuild run 2 alone
    for run, material, filament, markers in RUNS:
        if only and run not in only:
            continue
        tag = f"{run}_{material}"
        stls = []
        for piece, tris, (cx, cy) in (("bar", bar_piece(run, markers), BAR["centre"]), ("plate", flat_piece(run, markers), FLAT["centre"])):
            asa.check_closed(tris, f"{tag} {piece}")
            q = work / f"Run {run} {piece}.stl"  # the object's name in Bambu Studio
            asa.write_stl(q, asa.moved(tris, cx, cy), f"run {run} {piece}")
            stls.append(q)
        paths = []
        for kind, name, changes in (("machine", MACHINE, {}), ("process", PROCESS, PROCESS_CHANGES), ("filament", filament, {})):
            q = work / f"{tag}_{kind}.json"
            q.write_text(json.dumps(asa.preset(kind, name, changes), indent=1), encoding="utf-8")
            paths.append(q)
        out_dir = work / tag
        out_dir.mkdir(exist_ok=True)
        (out_dir / "result.json").unlink(missing_ok=True)
        target = HERE / f"{material}_H2D_{run}_textured-pei_nobrim.3mf"
        cmd = [
            str(asa.STUDIO), "--outputdir", str(out_dir),
            "--load-settings", f"{paths[0]};{paths[1]}", "--load-filaments", str(paths[2]),
            "--curr-bed-type", PLATE, "--arrange", "0", "--orient", "0",
            "--export-3mf", target.name, *map(str, stls),
        ]
        asa.subprocess.run(cmd, cwd=out_dir, timeout=300)
        res = out_dir / "result.json"
        info = json.loads(res.read_text(encoding="utf-8")) if res.exists() else {"return_code": "no result.json"}
        produced = out_dir / target.name
        if info.get("return_code") != 0 or not produced.exists():
            sys.exit(f"{tag}: Bambu Studio CLI failed: {info}")
        produced.replace(target)
        # Without the nozzle count per extruder the H2D project loads but will not slice.
        asa.patch_project(target, {"extruder_nozzle_stats": ["Standard#1", "Standard#1"]})
        asa.name_objects(target)  # also blanks DesignerUserId
        print(f"{target.name}: written; placed {asa.placements(target)}; sliced: {asa.slice_check(target, work / (tag + '_slice'))}")


if __name__ == "__main__":
    main()
