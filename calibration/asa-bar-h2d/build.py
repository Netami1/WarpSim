"""Build the ASA ribbed-bar warp test prints for a Bambu Lab H2D.

Writes ribbed_bar_200.stl (the reference shape, the same as WarpSim's "Ribbed bar 200 mm" sample) and
one Bambu Studio project per run, each from Bambu's own system presets with only the run's changes,
then has the Bambu Studio CLI write and check the 3MF.  Run: python build.py
"""
import json
import re
import struct
import subprocess
import sys
import zipfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
SYSTEM = Path.home() / "AppData/Roaming/BambuStudio/system/BBL"
STUDIO = Path("C:/Program Files/Bambu Studio/bambu-studio.exe")

MACHINE = "Bambu Lab H2D 0.4 nozzle"
PROCESS = "0.20mm Standard @BBL H2D"
FILAMENT = "Bambu ASA @BBL H2D 0.4 nozzle"
PLATE = "Textured PEI Plate"  # curr_bed_type; its bed temperature comes from textured_plate_temp

# name, what changes from the system presets (process / filament keys), WarpSim's prediction
RUNS = [
    ("1_heater65_nobrim", {"brim_type": "no_brim"}, {}),
    ("2_heater-off_nobrim", {"brim_type": "no_brim"}, {"chamber_temperatures": ["0"]}),
    ("3_heater-off_nobrim_bed90", {"brim_type": "no_brim"},
     {"chamber_temperatures": ["0"], "textured_plate_temp": ["90"], "textured_plate_temp_initial_layer": ["90"]}),
    ("4_heater-off_nobrim_bed85", {"brim_type": "no_brim"},
     {"chamber_temperatures": ["0"], "textured_plate_temp": ["85"], "textured_plate_temp_initial_layer": ["85"]}),
]


def write_bar_stl(path: Path, length=200.0, width=20.0, height=8.0, rib=4.0):
    """T profile (base width x height/2, rib rib x height/2 on top, centred) extruded along x, watertight."""
    h2 = height / 2
    w2, r2 = width / 2, rib / 2
    # profile in (y, z), counter-clockwise seen from +x
    prof = [(-w2, 0), (w2, 0), (w2, h2), (r2, h2), (r2, height), (-r2, height), (-r2, h2), (-w2, h2)]
    x0, x1 = -length / 2, length / 2
    tris = []
    n = len(prof)
    for i in range(n):  # side walls
        (ya, za), (yb, zb) = prof[i], prof[(i + 1) % n]
        a0, b0, a1, b1 = (x0, ya, za), (x0, yb, zb), (x1, ya, za), (x1, yb, zb)
        tris += [(a0, b0, b1), (a0, b1, a1)]
    # end caps: base hexagon as a fan from (-w2, 0), plus the rib rectangle
    cap = [[0, 1, 2], [0, 2, 3], [0, 3, 6], [0, 6, 7], [6, 3, 4], [6, 4, 5]]
    for x, flip in ((x1, False), (x0, True)):
        for t in cap:
            p = [(x, *prof[k]) for k in t]
            tris.append(tuple(p[::-1]) if flip else tuple(p))
    with open(path, "wb") as f:
        f.write(b"WarpSim ribbed bar 200 mm".ljust(80, b" "))
        f.write(struct.pack("<I", len(tris)))
        for t in tris:
            (ax, ay, az), (bx, by, bz), (cx, cy, cz) = t
            ux, uy, uz = bx - ax, by - ay, bz - az
            vx, vy, vz = cx - ax, cy - ay, cz - az
            nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
            ln = (nx * nx + ny * ny + nz * nz) ** 0.5 or 1
            f.write(struct.pack("<12fH", nx / ln, ny / ln, nz / ln, *t[0], *t[1], *t[2], 0))
    return len(tris)


def check_closed(path: Path):
    """Every edge used exactly twice, once each way: closed and consistently oriented."""
    data = path.read_bytes()
    n = struct.unpack_from("<I", data, 80)[0]
    edges = {}
    for i in range(n):
        v = struct.unpack_from("<9f", data, 84 + 50 * i + 12)
        pts = [tuple(round(c, 4) for c in v[3 * k:3 * k + 3]) for k in range(3)]
        for k in range(3):
            e = (pts[k], pts[(k + 1) % 3])
            edges[e] = edges.get(e, 0) + 1
    bad = [e for e, c in edges.items() if c != 1 or edges.get((e[1], e[0])) != 1]
    if bad:
        sys.exit(f"{path.name}: {len(bad)} open or doubled edges")


def load_presets(kind: str):
    """name -> preset dict for every system preset of a kind."""
    out = {}
    for p in (SYSTEM / kind).glob("*.json"):
        try:
            d = json.loads(p.read_text(encoding="utf-8"))
        except json.JSONDecodeError:
            continue
        if "name" in d:
            out[d["name"]] = d
    return out


def resolve(name: str, table: dict, seen=()):
    """Flatten inherits and include the way the slicer does: parent, then includes, then own keys."""
    if name in seen:
        sys.exit(f"inheritance loop at {name}")
    d = table[name]
    merged = resolve(d["inherits"], table, seen + (name,)) if d.get("inherits") else {}
    for inc in d.get("include", []):
        merged.update(resolve(inc, table, seen + (name,)))
    merged.update({k: v for k, v in d.items() if k not in ("inherits", "include")})
    return merged


def preset(kind: str, name: str, changes: dict):
    d = resolve(name, load_presets(kind))
    for k, v in changes.items():
        if k not in d:
            print(f"  ({kind}: {k} is not in the system preset, so it is set from the slicer default)")
        d[k] = v
    d["from"] = "system"
    d["inherits"] = ""
    return d


def patch_project(path: Path, changes: dict):
    """Rewrite Metadata/project_settings.config inside a 3MF with some keys changed."""
    tmp = path.with_suffix(".tmp")
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for it in zin.infolist():
            data = zin.read(it.filename)
            if it.filename == "Metadata/project_settings.config":
                d = json.loads(data)
                d.update(changes)
                data = json.dumps(d, indent=4).encode()
            zout.writestr(it, data)
    tmp.replace(path)


def slice_check(path: Path, work: Path):
    """Slice plate 1 with the CLI and read back what the printer will be told."""
    work.mkdir(exist_ok=True)
    (work / "result.json").unlink(missing_ok=True)
    subprocess.run([str(STUDIO), "--outputdir", str(work), "--slice", "0", "--export-3mf", "sliced.3mf", str(path)],
                   cwd=work, timeout=300)
    info = json.loads((work / "result.json").read_text(encoding="utf-8"))
    if info.get("return_code") != 0:
        sys.exit(f"{path.name}: slicing failed: {info.get('error_string')}")
    with zipfile.ZipFile(work / "sliced.3mf") as z:
        g = next(n for n in z.namelist() if n.endswith(".gcode"))
        text = z.read(g).decode(errors="replace")
    head = text[:200000]
    time = re.search(r"total estimated time: ([^;\n]+)", head)
    bed = re.findall(r"^M1[49]0 S(\d+)", text, re.M)
    chamber = re.findall(r"^M1[49]1 S(\d+)", text, re.M)
    return {
        "time": time.group(1).strip() if time else "?",
        "bed": sorted(set(bed)), "chamber": sorted(set(chamber)),
        "brim printed": "; feature: brim" in text.lower(),
    }


def main():
    stl = HERE / "ribbed_bar_200.stl"
    nt = write_bar_stl(stl)
    check_closed(stl)
    print(f"{stl.name}: {nt} triangles, closed")
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    for run, proc_changes, fil_changes in RUNS:
        m = preset("machine", MACHINE, {})
        p = preset("process", PROCESS, proc_changes)
        f = preset("filament", FILAMENT, fil_changes)
        paths = []
        for kind, d in (("machine", m), ("process", p), ("filament", f)):
            q = work / f"{run}_{kind}.json"
            q.write_text(json.dumps(d, indent=1), encoding="utf-8")
            paths.append(q)
        out_dir = work / run
        out_dir.mkdir(exist_ok=True)
        (out_dir / "result.json").unlink(missing_ok=True)
        target = HERE / f"ASA_bar_H2D_{run}.3mf"
        cmd = [
            str(STUDIO), "--outputdir", str(out_dir),
            "--load-settings", f"{paths[0]};{paths[1]}", "--load-filaments", str(paths[2]),
            "--curr-bed-type", PLATE, "--arrange", "1", "--orient", "0",
            "--export-3mf", target.name, str(stl),
        ]
        subprocess.run(cmd, cwd=out_dir, timeout=300)
        res = out_dir / "result.json"
        info = json.loads(res.read_text(encoding="utf-8")) if res.exists() else {"return_code": "no result.json"}
        produced = out_dir / target.name
        if info.get("return_code") != 0 or not produced.exists():
            sys.exit(f"{run}: Bambu Studio CLI failed: {info}")
        produced.replace(target)
        # Without the nozzle count per extruder the H2D project loads but will not slice.
        patch_project(target, {"extruder_nozzle_stats": ["Standard#1", "Standard#1"]})
        print(f"{target.name}: written; sliced: {slice_check(target, work / (run + '_slice'))}")


if __name__ == "__main__":
    main()
