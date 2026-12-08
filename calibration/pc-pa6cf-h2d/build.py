"""Build the PC and PA6-CF warp test prints for a Bambu Lab H2D.

One plate per material, the ASA set's two pieces on each (calibration/asa-bar-h2d), marked with the run
number (1 PC, 2 PA6-CF; raised 0.6 mm near the +X end, so the bed face is the side without it):
  - the ribbed bar, 200 x 20 x 8 mm, in front: the bed bond and the arch after removal;
  - the block, 150 x 20 x 30 mm, behind: tall enough to reach a second build step, so it tests the
    layer-on-layer mismatch, and the likelier of the two to lift.
Both on the Textured PEI plate with Bambu glue stick (Bambu lists glue as required for PC and PA on
Textured PEI), the chamber heated, no brim, and the process the earlier test plates printed with
(5 bottom layers, 10% gyroid, Arachne walls).
  - PC: Overture PC Professional on Bambu's "Generic PC @BBL H2D", brought inside Overture's figures
    (nozzle 250-270 °C, bed 90-106 °C): nozzle 270 °C, bed 105 °C, chamber heater 65 °C.
  - PA6-CF: Bambu PA6-CF on its own preset, unchanged (nozzle 275 °C, bed 100 °C, chamber 60 °C).
Scan markers on every piece (glyphs on the top faces, tabs or glyphs on the sides; none on the bed face).
Writes one Bambu Studio project per run, written and slice-checked by the Bambu Studio CLI; the reference
shapes are the ASA set's (../asa-bar-h2d/ribbed_bar_200.stl, block_150x20x30.stl).
Run: python build.py, or python build.py 2 for run 2 alone.
"""
import importlib.util
import json
import re
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
CAL = HERE.parent


def load(name, path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


sys.path.insert(0, str(CAL / "asa-bar-h2d"))
asa = load("asa_build", CAL / "asa-bar-h2d" / "build.py")  # meshes, presets, the CLI
bars = load("plapetg_build", CAL / "pla-petg-h2d" / "build.py")  # the bar's scan markers
blocks = load("petgwall_build", CAL / "petg-wall-h2d" / "build.py")  # the block's scan markers

MACHINE = asa.MACHINE
PROCESS = asa.PROCESS
PLATE = "Textured PEI Plate"
# Both near the plate's centre (175, 160), 20 mm apart, so the glue goes on one small patch: the bar in front
# (y 130-150), the block behind (y 170-190). (The earlier plates had them 70-115 mm apart.)
BAR = dict(bars.BAR, centre=(175.0, 140.0))
BLOCK = dict(blocks.BLOCK, centre=(175.0, 180.0))

# the process the earlier test plates printed with ("0.20mm Standard @BBL H2D - Copy"), minus supports
PROCESS_CHANGES = {
    "brim_type": "no_brim",
    "bottom_shell_layers": "5",
    "sparse_infill_density": "10%", "skin_infill_density": "10%", "skeleton_infill_density": "10%",
    "sparse_infill_pattern": "gyroid",
    "wall_generator": "arachne",
}

# run, material (file name), filament preset, changes to it
RUNS = [
    (1, "PC", "Generic PC @BBL H2D", {
        # Overture PC Professional: nozzle 250-270 °C, bed 90-106 °C (Overture); the H2D's heater tops out at 65 °C
        "nozzle_temperature": ["270", "270", "270"], "nozzle_temperature_initial_layer": ["270", "270", "270"],
        "textured_plate_temp": ["105"], "textured_plate_temp_initial_layer": ["105"],
        "chamber_temperatures": ["65"],
        "filament_vendor": ["Overture"],
    }),
    (2, "PA6-CF", "Bambu PA6-CF @BBL H2D", {}),
]


def bar_piece(run):
    b = BAR
    tris = asa.ribbed_bar(b["length"], b["width"], b["height"], b["rib"])
    # on the base, behind the rib, near the +X end, as on the ASA and PLA / PETG bars
    tris += asa.digit(run, b["length"] / 2 - 10, (b["rib"] / 2 + b["width"] / 2) / 2, b["height"] / 2, 1.3, asa.NUMBER_HEIGHT)
    return tris + bars.bar_markers()


def differs(kind: str, name: str, changes: dict):
    """The changed keys whose values differ from the system preset, as Bambu Studio lists them."""
    base = asa.resolve(name, asa.load_presets(kind))
    return ";".join(sorted(k for k, v in changes.items() if base.get(k) != v))


def nozzle_temps(work: Path):
    """The nozzle temperatures the sliced G-code sets (slice_check reads the bed and chamber)."""
    with zipfile.ZipFile(work / "sliced.3mf") as z:
        g = next(n for n in z.namelist() if n.endswith(".gcode"))
        text = z.read(g).decode(errors="replace")
    return sorted({int(t) for t in re.findall(r"^M10[49] S(\d+)", text, re.M) if int(t) > 150})


def main():
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    only = {int(a) for a in sys.argv[1:]}
    for run, material, filament, changes in RUNS:
        if only and run not in only:
            continue
        tag = f"{run}_{material}"
        stls = []
        for piece, tris, (cx, cy) in (("bar", bar_piece(run), BAR["centre"]), ("block", blocks.block_piece(run, True), BLOCK["centre"])):
            asa.check_closed(tris, f"{tag} {piece}")
            q = work / f"Run {run} {piece}.stl"  # the object's name in Bambu Studio
            asa.write_stl(q, asa.moved(tris, cx, cy), f"run {run} {piece}")
            stls.append(q)
        paths = []
        for kind, name, ch in (("machine", MACHINE, {}), ("process", PROCESS, PROCESS_CHANGES), ("filament", filament, changes)):
            q = work / f"{tag}_{kind}.json"
            q.write_text(json.dumps(asa.preset(kind, name, ch), indent=1), encoding="utf-8")
            paths.append(q)
        out_dir = work / tag
        out_dir.mkdir(exist_ok=True)
        (out_dir / "result.json").unlink(missing_ok=True)
        target = HERE / f"{material}_H2D_{run}_textured-pei-glue_nobrim.3mf"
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
        # Without the nozzle count per extruder the H2D project loads but will not slice. And list what differs
        # from the system presets, as Bambu Studio does when it saves a project: the CLI leaves the list empty,
        # and then Bambu Studio, opening the file, loads the system presets of the same names over these values.
        asa.patch_project(target, {
            "extruder_nozzle_stats": ["Standard#1", "Standard#1"],
            "different_settings_to_system": [differs("process", PROCESS, PROCESS_CHANGES), differs("filament", filament, changes), ""],
            "inherits_group": ["", "", ""],
        })
        asa.name_objects(target)  # also blanks DesignerUserId
        sl = work / (tag + "_slice")
        checked = asa.slice_check(target, sl)
        print(f"{target.name}: written; placed {asa.placements(target)}; sliced: {checked}, nozzle {nozzle_temps(sl)}")


if __name__ == "__main__":
    main()
