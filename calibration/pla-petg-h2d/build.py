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
Studio CLI. Reuses the ASA set's build.py for the meshes and the CLI. Run: python build.py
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

# run, material, filament preset
RUNS = [
    (1, "PLA", "Bambu PLA Basic @BBL H2D"),
    (2, "PETG", "Bambu PETG Basic @BBL H2D 0.4 nozzle"),
]


def bar_piece(run=None):
    b = BAR
    tris = asa.ribbed_bar(b["length"], b["width"], b["height"], b["rib"])
    if run:  # on the base, behind the rib, near the +X end
        tris += asa.digit(run, b["length"] / 2 - 10, (b["rib"] / 2 + b["width"] / 2) / 2, b["height"] / 2, 1.3, asa.NUMBER_HEIGHT)
    return tris


def flat_piece(run=None):
    lx, ly, lz = FLAT["size"]
    tris = asa.box(-lx / 2, -ly / 2, 0, lx / 2, ly / 2, lz)
    if run:  # on top, near the middle of the +X edge
        tris += asa.digit(run, lx / 2 - 12, 0, lz, 2.4, asa.NUMBER_HEIGHT)
    return tris


def main():
    for name, tris in (("flat_plate_150x150x3.stl", flat_piece()),):
        asa.check_closed(tris, name)
        print(f"{name}: {asa.write_stl(HERE / name, tris, 'WarpSim ' + name)} triangles, closed (bar: ../asa-bar-h2d/ribbed_bar_200.stl)")
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    for run, material, filament in RUNS:
        tag = f"{run}_{material}"
        stls = []
        for piece, tris, (cx, cy) in (("bar", bar_piece(run), BAR["centre"]), ("plate", flat_piece(run), FLAT["centre"])):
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
