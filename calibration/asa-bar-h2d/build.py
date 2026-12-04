"""Build the ASA warp test prints for a Bambu Lab H2D.

Each plate carries two pieces, both marked with the run number (raised 0.6 mm, near the +X end):
  - the ribbed bar, 200 x 20 x 8 mm (WarpSim's "Ribbed bar 200 mm" sample): long and low, it tests
    bed adhesion and the bed / chamber temperatures;
  - a block, 150 x 20 x 30 mm: tall enough to be built up in several of WarpSim's build steps, it
    tests the layer-on-layer mismatch that bows a tall part's bottom face.
Writes the reference shapes (no numbers) for comparing scans, and one Bambu Studio project per run,
each from Bambu's own system presets with only the run's changes, written and slice-checked by the
Bambu Studio CLI.  Run: python build.py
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

# where each piece's centre goes on the H2D plate (350 x 320 mm), and its size
BAR = {"centre": (175.0, 115.0), "length": 200.0, "width": 20.0, "height": 8.0, "rib": 4.0}
BLOCK = {"centre": (175.0, 205.0), "size": (150.0, 20.0, 30.0)}
NUMBER_HEIGHT = 0.6  # mm the run numbers stand proud

# name, what changes from the system presets (process / filament keys)
RUNS = [
    (1, "heater65_nobrim", {"brim_type": "no_brim"}, {}),
    (2, "heater-off_nobrim", {"brim_type": "no_brim"}, {"chamber_temperatures": ["0"]}),
    (3, "heater-off_nobrim_bed90", {"brim_type": "no_brim"},
     {"chamber_temperatures": ["0"], "textured_plate_temp": ["90"], "textured_plate_temp_initial_layer": ["90"]}),
    (4, "heater-off_nobrim_bed85", {"brim_type": "no_brim"},
     {"chamber_temperatures": ["0"], "textured_plate_temp": ["85"], "textured_plate_temp_initial_layer": ["85"]}),
]

# --- meshes: lists of triangles, each a tuple of three (x, y, z)

BOX_FACES = [(0, 2, 1), (0, 3, 2), (4, 5, 6), (4, 6, 7), (0, 1, 5), (0, 5, 4), (1, 2, 6), (1, 6, 5), (2, 3, 7), (2, 7, 6), (3, 0, 4), (3, 4, 7)]


def box(x0, y0, z0, x1, y1, z1):
    v = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    return [(v[a], v[b], v[c]) for a, b, c in BOX_FACES]


def ribbed_bar(length, width, height, rib):
    """T profile (base width x height/2, rib x height/2 on top, centred) along x: one closed shell."""
    h2, w2, r2 = height / 2, width / 2, rib / 2
    prof = [(-w2, 0), (w2, 0), (w2, h2), (r2, h2), (r2, height), (-r2, height), (-r2, h2), (-w2, h2)]  # CCW from +x
    x0, x1 = -length / 2, length / 2
    tris = []
    for i in range(len(prof)):
        (ya, za), (yb, zb) = prof[i], prof[(i + 1) % len(prof)]
        tris += [((x0, ya, za), (x0, yb, zb), (x1, yb, zb)), ((x0, ya, za), (x1, yb, zb), (x1, ya, za))]
    cap = [[0, 1, 2], [0, 2, 3], [0, 3, 6], [0, 6, 7], [6, 3, 4], [6, 4, 5]]
    for x, flip in ((x1, False), (x0, True)):
        for t in cap:
            p = [(x, *prof[k]) for k in t]
            tris.append(tuple(p[::-1]) if flip else tuple(p))
    return tris


# 3 x 5 pixel digits, top row first
FONT = {
    1: ["010", "110", "010", "010", "111"],
    2: ["111", "001", "111", "100", "111"],
    3: ["111", "001", "111", "001", "111"],
    4: ["101", "101", "111", "001", "001"],
}


def digit(n, cx, cy, z, cell, height):
    """Raised digit, read from the front (top of the digit towards +y): one box per run of filled
    pixels in a row, so boxes only touch and never overlap."""
    tris = []
    for r, row in enumerate(FONT[n]):
        y1 = cy + 2.5 * cell - r * cell
        c = 0
        while c < 3:
            if row[c] == "1":
                e = c
                while e + 1 < 3 and row[e + 1] == "1":
                    e += 1
                tris += box(cx - 1.5 * cell + c * cell, y1 - cell, z, cx - 1.5 * cell + (e + 1) * cell, y1, z + height)
                c = e + 1
            else:
                c += 1
    return tris


def moved(tris, dx, dy):
    return [tuple((x + dx, y + dy, z) for x, y, z in t) for t in tris]


def bar_piece(run=None):
    b = BAR
    tris = ribbed_bar(b["length"], b["width"], b["height"], b["rib"])
    if run:  # on the base, behind the rib, near the +X end
        tris += digit(run, b["length"] / 2 - 10, (b["rib"] / 2 + b["width"] / 2) / 2, b["height"] / 2, 1.3, NUMBER_HEIGHT)
    return tris


def block_piece(run=None):
    lx, ly, lz = BLOCK["size"]
    tris = box(-lx / 2, -ly / 2, 0, lx / 2, ly / 2, lz)
    if run:  # on top, near the +X end
        tris += digit(run, lx / 2 - 12, 0, lz, 2.4, NUMBER_HEIGHT)
    return tris


def write_stl(path: Path, tris, label: str):
    with open(path, "wb") as f:
        f.write(label.encode()[:80].ljust(80, b" "))
        f.write(struct.pack("<I", len(tris)))
        for t in tris:
            (ax, ay, az), (bx, by, bz), (cx, cy, cz) = t
            ux, uy, uz = bx - ax, by - ay, bz - az
            vx, vy, vz = cx - ax, cy - ay, cz - az
            nx, ny, nz = uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx
            ln = (nx * nx + ny * ny + nz * nz) ** 0.5 or 1
            f.write(struct.pack("<12fH", nx / ln, ny / ln, nz / ln, *t[0], *t[1], *t[2], 0))
    return len(tris)


def check_closed(tris, name):
    """Every directed edge matched by as many reverse ones: closed, consistently oriented shells
    (separate shells, like the boxes of a digit, may share edges)."""
    edges = {}
    for t in tris:
        pts = [tuple(round(c, 4) for c in p) for p in t]
        for k in range(3):
            e = (pts[k], pts[(k + 1) % 3])
            edges[e] = edges.get(e, 0) + 1
    bad = [e for e, c in edges.items() if edges.get((e[1], e[0])) != c]
    if bad:
        sys.exit(f"{name}: {len(bad)} open or doubled edges")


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


def name_objects(path: Path):
    """Bambu Studio names an object after its file ("1 bar.stl"): drop the extension. It also stamps
    the signed-in Bambu account's user id into the model as DesignerUserId: blank it, these files are
    shared."""
    tmp = path.with_suffix(".tmp")
    with zipfile.ZipFile(path) as zin, zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zout:
        for it in zin.infolist():
            data = zin.read(it.filename)
            if it.filename == "Metadata/model_settings.config":
                data = re.sub(rb'(key="name" value="Run [^"]+?)\.stl"', lambda m: m.group(1) + b'"', data)
            if it.filename == "3D/3dmodel.model":
                data = re.sub(rb'(<metadata name="DesignerUserId">)[^<]*', lambda m: m.group(1), data)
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
    # reference shapes for the scans: centred on x, y, standing on z = 0, no numbers
    for name, tris in (("ribbed_bar_200.stl", bar_piece()), ("block_150x20x30.stl", block_piece())):
        check_closed(tris, name)
        print(f"{name}: {write_stl(HERE / name, tris, 'WarpSim ' + name)} triangles, closed")
    work = HERE / "_work"
    work.mkdir(exist_ok=True)
    for old in HERE.glob("ASA_*.3mf"):
        old.unlink()
    for run, label, proc_changes, fil_changes in RUNS:
        tag = f"{run}_{label}"
        stls = []
        for piece, tris, (cx, cy) in (("bar", bar_piece(run), BAR["centre"]), ("block", block_piece(run), BLOCK["centre"])):
            check_closed(tris, f"{tag} {piece}")
            q = work / f"Run {run} {piece}.stl"  # the object's name in Bambu Studio
            write_stl(q, moved(tris, cx, cy), f"run {run} {piece}")
            stls.append(q)
        paths = []
        for kind, name, changes in (("machine", MACHINE, {}), ("process", PROCESS, proc_changes), ("filament", FILAMENT, fil_changes)):
            q = work / f"{tag}_{kind}.json"
            q.write_text(json.dumps(preset(kind, name, changes), indent=1), encoding="utf-8")
            paths.append(q)
        out_dir = work / tag
        out_dir.mkdir(exist_ok=True)
        (out_dir / "result.json").unlink(missing_ok=True)
        target = HERE / f"ASA_H2D_{tag}.3mf"
        cmd = [
            str(STUDIO), "--outputdir", str(out_dir),
            "--load-settings", f"{paths[0]};{paths[1]}", "--load-filaments", str(paths[2]),
            "--curr-bed-type", PLATE, "--arrange", "0", "--orient", "0",
            "--export-3mf", target.name, *map(str, stls),
        ]
        subprocess.run(cmd, cwd=out_dir, timeout=300)
        res = out_dir / "result.json"
        info = json.loads(res.read_text(encoding="utf-8")) if res.exists() else {"return_code": "no result.json"}
        produced = out_dir / target.name
        if info.get("return_code") != 0 or not produced.exists():
            sys.exit(f"{tag}: Bambu Studio CLI failed: {info}")
        produced.replace(target)
        # Without the nozzle count per extruder the H2D project loads but will not slice.
        patch_project(target, {"extruder_nozzle_stats": ["Standard#1", "Standard#1"]})
        name_objects(target)
        print(f"{target.name}: written; placed {placements(target)}; sliced: {slice_check(target, work / (tag + '_slice'))}")


def placements(path: Path):
    """Each object's footprint on the plate as the project has it (mesh bounds moved by the build item)."""
    out = {}
    with zipfile.ZipFile(path) as z:
        model = z.read("3D/3dmodel.model").decode()
        names = dict(re.findall(r'<object id="(\d+)">\s*<metadata key="name" value="([^"]+)"', z.read("Metadata/model_settings.config").decode()))
        for oid, tf in re.findall(r'<item objectid="(\d+)"[^>]*transform="([^"]+)"', model):
            t = [float(v) for v in tf.split()]
            comp = re.search(rf'<object id="{oid}"[^>]*>\s*<components>\s*<component p:path="([^"]+)"[^>]*transform="([^"]+)"', model)
            sub = z.read(comp.group(1).lstrip("/")).decode()
            c = [float(v) for v in comp.group(2).split()]
            xs, ys = [], []
            for x, y, _ in re.findall(r'<vertex x="([^"]+)" y="([^"]+)" z="([^"]+)"', sub):
                X, Y = float(x) + c[9], float(y) + c[10]
                xs.append(X + t[9]); ys.append(Y + t[10])
            out[names.get(oid, oid)] = f"x {min(xs):.0f}-{max(xs):.0f} y {min(ys):.0f}-{max(ys):.0f}"
    return out


if __name__ == "__main__":
    main()
