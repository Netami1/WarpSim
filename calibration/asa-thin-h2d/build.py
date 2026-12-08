"""Build the ASA thin-part warp test print for a Bambu Lab H2D (ASA run 5).

ASA run 1's settings (chamber heater 65 °C, bed 100 °C, textured PEI, no brim) with three low bars and
nothing tall, so no piece sits on the plate while something else is still printing:
  - flat4:   200 x 20 x 4 mm, the front bar;
  - ribbed8: 200 x 20 x 8 mm, run 1's ribbed bar (20 x 4 base, 4 x 4 rib), in the middle;
  - flat8:   200 x 20 x 8 mm, the back bar.
In run 1 the ribbed bar lifted at its ends (paper under them) while it sat beside the 30 mm block. WarpSim
has every thin ASA bar printed at these settings holding, so this plate tests its "stays down" call for
thin parts: if a bar lifts, WarpSim misses thin parts; if they all hold, run 1's bar lifted because the block
kept it on the plate (in the chamber, under the fans) for another hour.
Each bar carries the run number 5 near its +X end and scan markers on its top (raised 0.6 mm), none on the
bed face or the sides. Writes the reference shapes (no number or markers) and the Bambu Studio project,
from Bambu's own system presets plus the process the earlier test plates printed with, written and
slice-checked by the Bambu Studio CLI, reusing the ASA set's helpers. Run: python build.py
"""
import importlib.util
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "asa-bar-h2d"))
import build as asa  # noqa: E402  (the ASA set's helpers)

_spec = importlib.util.spec_from_file_location("petg_wall_build", HERE.parent / "petg-wall-h2d" / "build.py")
pw = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pw)  # the PETG set's marker glyphs and process

RUN = 5
asa.FONT.setdefault(5, ["111", "100", "111", "001", "111"])
FILAMENT = "Bambu ASA @BBL H2D 0.4 nozzle"  # its system preset heats the chamber to 65 °C, bed 100 °C
PLATE = "Textured PEI Plate"
CX, CY = 175.0, 160.0  # the plate's middle (350 x 320 mm)
# name, centre y from the plate's middle, height, rib (None: a plain bar), top markers (glyph, x, y)
BARS = [
    ("flat4", -80.0, 4.0, None, [("triangle", -70, 4), ("ring", -35, -4), ("Z", 0, 4), ("H", 40, -4)]),
    ("ribbed8", 0.0, 8.0, 4.0, [("cross", -75, 6), ("L", -40, -6), ("arrow", 0, 6), ("T", 45, -6)]),
    ("flat8", 80.0, 8.0, None, [("ring", -75, -4), ("T", -45, 4), ("triangle", 5, -4), ("L", 40, 4)]),
]
LENGTH, WIDTH = 200.0, 20.0
# dots: x, y, size, on top of each bar (on the base beside the rib for the ribbed one)
DOTS = {"flat4": [(-55, -5, 1.6), (20, 5, 3.0), (60, 5, 1.6)],
        "ribbed8": [(-58, -6, 3.0), (20, -6, 1.6), (65, 6, 3.0)],
        "flat8": [(-60, 5, 3.0), (-15, -5, 1.6), (60, -5, 3.0)]}


def bar_piece(name, height, rib, marks, run=None, markers=False):
    if rib:
        tris = asa.ribbed_bar(LENGTH, WIDTH, height, rib)
        top = height / 2  # the markers and number go on the base, beside the rib
    else:
        tris = asa.box(-LENGTH / 2, -WIDTH / 2, 0, LENGTH / 2, WIDTH / 2, height)
        top = height
    if run:  # near the +X end, as the ASA bars have it
        y = (rib / 2 + WIDTH / 2) / 2 if rib else 0
        tris += asa.digit(run, LENGTH / 2 - 10, y, top, 1.3, asa.NUMBER_HEIGHT)
    if markers:
        cell = 1.0 if rib else 1.2
        for g, x, y in marks:
            tris += pw.top_glyph(g, x, y, top, cell)
        for x, y, d in DOTS[name]:
            tris += pw.dot(x, y, top, d)
    return tris


def main():
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    for name, _, height, rib, marks in BARS:  # reference shapes: centred, standing on z = 0, no number or markers
        if rib:
            continue  # the ribbed bar's is ../asa-bar-h2d/ribbed_bar_200.stl
        fn = f"bar_200x20x{height:g}.stl"
        tris = bar_piece(name, height, rib, marks)
        asa.check_closed(tris, fn)
        print(f"{fn}: {asa.write_stl(HERE / fn, tris, 'WarpSim ' + fn)} triangles, closed")
    stls = []
    for name, y, height, rib, marks in BARS:
        tris = bar_piece(name, height, rib, marks, RUN, True)
        asa.check_closed(tris, f"run {RUN} {name}")
        q = work / f"Run {RUN} {name}.stl"  # the object's name in Bambu Studio
        asa.write_stl(q, asa.moved(tris, CX, CY + y), f"run {RUN} {name}")
        stls.append(q)
    tag = f"{RUN}_ASA"
    paths = []
    for kind, pname, changes in (("machine", asa.MACHINE, {}), ("process", asa.PROCESS, pw.PROCESS_CHANGES), ("filament", FILAMENT, {})):
        q = work / f"{tag}_{kind}.json"
        q.write_text(json.dumps(asa.preset(kind, pname, changes), indent=1), encoding="utf-8")
        paths.append(q)
    out_dir = work / tag
    out_dir.mkdir(exist_ok=True)
    (out_dir / "result.json").unlink(missing_ok=True)
    target = HERE / f"ASA_H2D_{RUN}_thin-bars_heater65_nobrim.3mf"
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
