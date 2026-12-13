"""Build the plate-thickness warp test print for a Bambu Lab H2D.

Four flat plates, 120 x 120 mm, 2, 3, 4 and 5 mm thick, on one textured PEI plate, with the process the
earlier PLA / PETG prints used (5 bottom layers, 5 top layers, 10% gyroid, Arachne walls, no brim). At those
shells the 2 mm plate is solid shell all through, and the 3, 4 and 5 mm plates have 1, 2 and 3 mm of sparse
infill between a 1 mm bottom and a 1 mm top shell. WarpSim puts most of a thin plate's curl down to that
sparse core (a 2 mm plate barely curls, a 3 mm one four to seven times as much); the scans test it.

Each plate carries its thickness as a digit, raised 0.6 mm near its +X edge (so the bed face is the side
without it), and the same kind of scan markers as the PETG run (glyphs on top, tabs on the side walls, none on
the bed face). Writes one Bambu Studio project per material, written and slice-checked by the Bambu Studio CLI,
and the reference shapes (no digits or markers). Reuses ../asa-bar-h2d/build.py and ../pla-petg-h2d/build.py.
Run: python build.py, or python build.py 3 to build run 3 alone.
"""
import importlib.util
import json
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent / "asa-bar-h2d"))
import build as asa  # noqa: E402  (the ASA set's helpers)

_spec = importlib.util.spec_from_file_location("plapetg", HERE.parent / "pla-petg-h2d" / "build.py")
pp = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(pp)  # the PLA / PETG set's markers and process

asa.FONT.setdefault(5, ["111", "100", "111", "001", "111"])

SIZE = 120.0
# (thickness, centre on the H2D plate): 10 mm apart, x 50-300, y 35-285, inside both nozzles' reach
PLATES = [(2, (110.0, 95.0)), (3, (240.0, 95.0)), (4, (110.0, 225.0)), (5, (240.0, 225.0))]

# run, material, filament preset (runs 1 and 2 are the PLA / PETG bar + plate prints)
RUNS = [
    (3, "PETG", "Bambu PETG Basic @BBL H2D 0.4 nozzle"),
    (4, "PLA", "Bambu PLA Basic @BBL H2D"),
]
# glyph names in a different order on each plate, so no two plates look alike to the scanner
ORDER = ["triangle", "cross", "ring", "L", "arrow", "T"]


def markers(t, k):
    h = SIZE / 2
    names = ORDER[k:] + ORDER[:k]
    tris = []
    for name, (x, y) in zip(names, ((-40, 36), (16, 44), (-28, -32), (32, -40), (-8, 8), (32, 24))):
        tris += pp.glyph(name, x, y, t, 1.6)
    for x, y in ((-48, -8), (4, -20), (-16, 48)):
        tris += asa.box(x - 1, y - 1, t, x + 1, y + 1, t + pp.MARK_HEIGHT)
    tris += asa.box(20 - 2, -8 - 2, t, 20 + 2, -8 + 2, t + pp.MARK_HEIGHT)
    tris += pp.tabs([("+x", -32, 3, t), ("+x", 16, 6, t / 2), ("+x", 40, 2, t),
                     ("-x", -44, 5, t), ("-x", 8, 2, t / 2), ("-x", 28, 4, t),
                     ("+y", -36, 4, t / 2), ("+y", 0, 2, t), ("+y", 40, 6, t),
                     ("-y", -24, 3, t), ("-y", 20, 5, t / 2), ("-y", 48, 2, t)], h, h)
    return tris


def plate_piece(t, k=0, marked=True):
    h = SIZE / 2
    tris = asa.box(-h, -h, 0, h, h, t)
    if marked:
        tris += asa.digit(t, h - 10, 0, t, 2.0, asa.NUMBER_HEIGHT)  # its thickness, near the +X edge
        tris += markers(t, k)
    return tris


def main():
    for t, _ in PLATES:
        name = f"flat_plate_120x120x{t}.stl"
        tris = plate_piece(t, marked=False)
        asa.check_closed(tris, name)
        asa.write_stl(HERE / name, tris, "WarpSim " + name)
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    only = {int(a) for a in sys.argv[1:]}
    for run, material, filament in RUNS:
        if only and run not in only:
            continue
        tag = f"{run}_{material}"
        stls = []
        for k, (t, (cx, cy)) in enumerate(PLATES):
            tris = plate_piece(t, k)
            asa.check_closed(tris, f"{tag} {t} mm")
            q = work / f"Run {run} plate {t} mm.stl"  # the object's name in Bambu Studio
            asa.write_stl(q, asa.moved(tris, cx, cy), f"run {run} plate {t} mm")
            stls.append(q)
        paths = []
        for kind, name, changes in (("machine", asa.MACHINE, {}), ("process", asa.PROCESS, pp.PROCESS_CHANGES), ("filament", filament, {})):
            q = work / f"{tag}_{kind}.json"
            q.write_text(json.dumps(asa.preset(kind, name, changes), indent=1), encoding="utf-8")
            paths.append(q)
        out_dir = work / tag
        out_dir.mkdir(exist_ok=True)
        (out_dir / "result.json").unlink(missing_ok=True)
        target = HERE / f"{material}_H2D_{run}_plates-2-5mm_textured-pei_nobrim.3mf"
        cmd = [
            str(asa.STUDIO), "--outputdir", str(out_dir),
            "--load-settings", f"{paths[0]};{paths[1]}", "--load-filaments", str(paths[2]),
            "--curr-bed-type", pp.PLATE, "--arrange", "0", "--orient", "0",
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
