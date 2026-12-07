"""Build the PETG helmet-back test print for a Bambu Lab H2D.

A real part rather than a test shape: the back of a helmet, a thin shell that stands on its rim. It
tests WarpSim's peel prediction (none of the calibration pieces ever lifted) and its shape after
removal on a part with curves and a narrow footprint. The model is third-party, so neither it nor the
project built from it goes into the repo; give its path:

    python build.py <path to Back.stl>

The part is turned the way WarpSim's auto-orient turns it (rim down) and centred on the plate, then
printed with Bambu's own system presets: 0.20mm Standard @BBL H2D with no brim, Bambu PETG Basic, on
textured PEI. No scan markers: it is a part to use. Writes PETG_H2D_back_textured-pei_nobrim.3mf here,
written and slice-checked by the Bambu Studio CLI. Reuses the ASA set's build.py for the CLI.
"""
import json
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE.parent / "asa-bar-h2d"))
import build as asa  # noqa: E402  (the ASA set's helpers)

PLATE = "Textured PEI Plate"
FILAMENT = "Bambu PETG Basic @BBL H2D 0.4 nozzle"
PROCESS_CHANGES = {"brim_type": "no_brim"}


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    src = Path(sys.argv[1])
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    stl = work / "Run 1 back.stl"  # the object's name in Bambu Studio
    out = subprocess.run(["npx", "vite-node", "calibration/petg-back-h2d/place.ts", str(src), str(stl)],
                         cwd=ROOT, capture_output=True, text=True, shell=True, timeout=300)
    if out.returncode != 0 or not stl.exists():
        sys.exit(f"placing the part failed:\n{out.stdout}\n{out.stderr}")
    print("placed:", out.stdout.strip().splitlines()[-1])
    paths = []
    for kind, name, changes in (("machine", asa.MACHINE, {}), ("process", asa.PROCESS, PROCESS_CHANGES), ("filament", FILAMENT, {})):
        q = work / f"back_{kind}.json"
        q.write_text(json.dumps(asa.preset(kind, name, changes), indent=1), encoding="utf-8")
        paths.append(q)
    out_dir = work / "back"
    out_dir.mkdir(exist_ok=True)
    (out_dir / "result.json").unlink(missing_ok=True)
    target = HERE / "PETG_H2D_back_textured-pei_nobrim.3mf"
    cmd = [
        str(asa.STUDIO), "--outputdir", str(out_dir),
        "--load-settings", f"{paths[0]};{paths[1]}", "--load-filaments", str(paths[2]),
        "--curr-bed-type", PLATE, "--arrange", "0", "--orient", "0",
        "--export-3mf", target.name, str(stl),
    ]
    subprocess.run(cmd, cwd=out_dir, timeout=300)
    res = out_dir / "result.json"
    info = json.loads(res.read_text(encoding="utf-8")) if res.exists() else {"return_code": "no result.json"}
    produced = out_dir / target.name
    if info.get("return_code") != 0 or not produced.exists():
        sys.exit(f"Bambu Studio CLI failed: {info}")
    produced.replace(target)
    # Without the nozzle count per extruder the H2D project loads but will not slice.
    asa.patch_project(target, {"extruder_nozzle_stats": ["Standard#1", "Standard#1"]})
    asa.name_objects(target)  # also blanks DesignerUserId
    print(f"{target.name}: written; placed {asa.placements(target)}; sliced: {asa.slice_check(target, work / 'back_slice')}")


if __name__ == "__main__":
    main()
