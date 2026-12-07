"""Build the PETG block-and-wall warp test print for a Bambu Lab H2D.

One plate, two pieces, both 150 mm long and 30 mm tall, marked with the run number (raised 0.6 mm,
near the +X end, on top):
  - the block, 150 x 20 x 30 mm, the same as the ASA set's (calibration/asa-bar-h2d), whose bowed
    bottoms are what WarpSim's layer-on-layer mismatch was fitted to;
  - a wall, 150 x 5 x 30 mm: as thick as the PETG helmet back's shell (calibration/petg-back-h2d),
    which came off flat where WarpSim had it bow.
Side by side in one print they tell apart why the helmet came off flat: if the wall stays flat while
the block bows, thin walls lock in less; if both stay flat, PETG does; if both bow as WarpSim says, it
is something about tall curved shells.
Textured PEI, Bambu's own system presets plus the process the earlier test plates printed with (5 bottom
layers, 10% gyroid, Arachne walls, no brim). Scan markers on the top and side faces, none on the bed
face. Writes the wall's reference shape (no number or markers; the block's is ../asa-bar-h2d/
block_150x20x30.stl) and the Bambu Studio project, written and slice-checked by the Bambu Studio CLI,
reusing the ASA set's helpers. Run: python build.py [run], run 1 (default) or 2.

Run 2 is the same plate pushed to warp: the bed at 50 °C, the part fan and aux fan at 100% from layer 4,
printed with the door open. WarpSim has the wall's ends lifting there and the block borderline, where run
1 held. (The H2D preset has no air filtration, so the slicer can't set the exhaust fan: the printer's own
chamber auto-cooling runs it, as in run 1.)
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
RUN = int(sys.argv[1]) if len(sys.argv) > 1 else 1
MATERIAL = "PETG"
# each run's name in the file, and its changes to the filament preset
RUNS = {
    1: ("textured-pei_nobrim", {}),
    2: ("textured-pei_nobrim_bed50-fans100-door-open", {
        "textured_plate_temp": ["50"], "textured_plate_temp_initial_layer": ["50"],
        "fan_min_speed": ["100"], "fan_max_speed": ["100"], "additional_cooling_fan_speed": ["100"],
    }),
}
SUFFIX, FILAMENT_CHANGES = RUNS[RUN]
FILAMENT = "Bambu PETG Basic @BBL H2D 0.4 nozzle"

# where each piece's centre goes on the H2D plate (350 x 320 mm): the ASA set's block place, the wall
# 90 mm in front of it where the ASA bar was
BLOCK = {"centre": (175.0, 205.0), "size": (150.0, 20.0, 30.0)}
WALL = {"centre": (175.0, 115.0), "size": (150.0, 5.0, 30.0)}

# the process the earlier test plates printed with ("0.20mm Standard @BBL H2D - Copy"), minus supports
PROCESS_CHANGES = {
    "brim_type": "no_brim",
    "bottom_shell_layers": "5",
    "sparse_infill_density": "10%", "skin_infill_density": "10%", "skeleton_infill_density": "10%",
    "sparse_infill_pattern": "gyroid",
    "wall_generator": "arachne",
}

# Scan markers: distinct 5 x 5 pixel glyphs, 0.6 mm proud, on the top and the two long side faces, and
# dots on the top; nothing on the bed face, nothing within 4 mm of it.
MARK = 0.6
GLYPHS = {
    "triangle": ["00100", "00100", "01110", "01110", "11111"],
    "cross": ["00100", "00100", "11111", "00100", "00100"],
    "ring": ["11111", "10001", "10001", "10001", "11111"],
    "L": ["10000", "10000", "10000", "10000", "11111"],
    "arrow": ["00100", "01110", "10101", "00100", "00100"],
    "T": ["11111", "00100", "00100", "00100", "00100"],
    "Z": ["11111", "00010", "00100", "01000", "11111"],
    "H": ["10001", "10001", "11111", "10001", "10001"],
}


def runs(row):
    """(first, last) of each run of filled pixels in a row."""
    out, c, n = [], 0, len(row)
    while c < n:
        if row[c] == "1":
            e = c
            while e + 1 < n and row[e + 1] == "1":
                e += 1
            out.append((c, e))
            c = e + 1
        else:
            c += 1
    return out


def top_glyph(name, cx, cy, z, cell):
    """A glyph on a top face at height z, read from the front (top row towards +y)."""
    rows, tris = GLYPHS[name], []
    n = len(rows[0])
    for r, row in enumerate(rows):
        y1 = cy + len(rows) / 2 * cell - r * cell
        for c, e in runs(row):
            tris += asa.box(cx - n / 2 * cell + c * cell, y1 - cell, z, cx - n / 2 * cell + (e + 1) * cell, y1, z + MARK)
    return tris


def side_glyph(name, cx, cz, y_face, out, cell):
    """A glyph on a side face at y = y_face, standing MARK out towards out (+1 or -1), top row up."""
    rows, tris = GLYPHS[name], []
    n = len(rows[0])
    y0, y1 = (y_face, y_face + MARK) if out > 0 else (y_face - MARK, y_face)
    for r, row in enumerate(rows):
        z1 = cz + len(rows) / 2 * cell - r * cell
        for c, e in runs(row):
            # seen from outside the face, so the glyph reads the right way round on both sides
            a, b = (c, e + 1) if out < 0 else (n - e - 1, n - c)
            tris += asa.box(cx - n / 2 * cell + a * cell, y0, z1 - cell, cx - n / 2 * cell + b * cell, y1, z1)
    return tris


def dot(x, y, z, d):
    return asa.box(x - d / 2, y - d / 2, z, x + d / 2, y + d / 2, z + MARK)


def block_piece(run=None, markers=False):
    lx, ly, lz = BLOCK["size"]
    tris = asa.box(-lx / 2, -ly / 2, 0, lx / 2, ly / 2, lz)
    if run:  # on top, near the +X end, as the ASA blocks have it
        tris += asa.digit(run, lx / 2 - 12, 0, lz, 2.4, asa.NUMBER_HEIGHT)
    if markers:
        for name, x, y in (("triangle", -55, 4), ("ring", -20, -4), ("cross", 15, 4), ("L", 45, -4)):
            tris += top_glyph(name, x, y, lz, 1.4)
        for x, y, d in ((-40, -6, 1.6), (0, 6, 1.6), (30, -6, 3.0), (-65, -6, 3.0)):
            tris += dot(x, y, lz, d)
        for name, x, z in (("arrow", -50, 18), ("T", 5, 12), ("Z", 50, 20)):
            tris += side_glyph(name, x, z, -ly / 2, -1, 2.0)
        for name, x, z in (("H", -45, 14), ("ring", 0, 21), ("cross", 45, 13)):
            tris += side_glyph(name, x, z, ly / 2, 1, 2.0)
    return tris


def wall_piece(run=None, markers=False):
    lx, ly, lz = WALL["size"]
    tris = asa.box(-lx / 2, -ly / 2, 0, lx / 2, ly / 2, lz)
    if run:  # on top, near the +X end: small, the top is only 5 mm across
        tris += asa.digit(run, lx / 2 - 8, 0, lz, 0.9, asa.NUMBER_HEIGHT)
    if markers:
        for x, d in ((-60, 1.6), (-25, 3.0), (10, 1.6), (40, 3.0)):  # dots and dashes along the top
            tris += asa.box(x - d / 2, -0.8, lz, x + d / 2, 0.8, lz + MARK)
        for name, x, z in (("triangle", -50, 20), ("L", -5, 13), ("H", 45, 19)):
            tris += side_glyph(name, x, z, -ly / 2, -1, 2.0)
        for name, x, z in (("Z", -40, 13), ("arrow", 10, 20), ("T", 55, 14)):
            tris += side_glyph(name, x, z, ly / 2, 1, 2.0)
    return tris


def main():
    name = "wall_150x5x30.stl"
    tris = wall_piece()
    asa.check_closed(tris, name)
    print(f"{name}: {asa.write_stl(HERE / name, tris, 'WarpSim ' + name)} triangles, closed (block: ../asa-bar-h2d/block_150x20x30.stl)")
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    tag = f"{RUN}_{MATERIAL}"
    stls = []
    for piece, tris, (cx, cy) in (("wall", wall_piece(RUN, True), WALL["centre"]), ("block", block_piece(RUN, True), BLOCK["centre"])):
        asa.check_closed(tris, f"{tag} {piece}")
        q = work / f"Run {RUN} {piece}.stl"  # the object's name in Bambu Studio
        asa.write_stl(q, asa.moved(tris, cx, cy), f"run {RUN} {piece}")
        stls.append(q)
    paths = []
    for kind, pname, changes in (("machine", MACHINE, {}), ("process", PROCESS, PROCESS_CHANGES), ("filament", FILAMENT, FILAMENT_CHANGES)):
        q = work / f"{tag}_{kind}.json"
        q.write_text(json.dumps(asa.preset(kind, pname, changes), indent=1), encoding="utf-8")
        paths.append(q)
    out_dir = work / tag
    out_dir.mkdir(exist_ok=True)
    (out_dir / "result.json").unlink(missing_ok=True)
    target = HERE / f"{MATERIAL}_H2D_{RUN}_block-wall_{SUFFIX}.3mf"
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
