"""Blender: render the printed calibration pieces. 1 unit = 1 mm.
blender -b --factory-startup -P scene.py -- layout.json out.png [samples] [exaggerate] [footer]
A piece is either a list of triangles (the designed model) or {stl, at, warp}: a scan, its bed face's
bend (warp, a polynomial) scaled by `exaggerate`, moved to `at`."""
import json
import math
import sys

import bpy
from mathutils import Vector

argv = sys.argv[sys.argv.index("--") + 1:]
src, out = argv[0], argv[1]
samples = int(argv[2]) if len(argv) > 2 else 128
exaggerate = float(argv[3]) if len(argv) > 3 else 1.0
footer = argv[4] if len(argv) > 4 else ""
groups = json.load(open(src))

bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene


def material(name, rgb, rough=0.45, spec=0.4):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    b = m.node_tree.nodes["Principled BSDF"]
    b.inputs["Base Color"].default_value = (*rgb, 1)
    b.inputs["Roughness"].default_value = rough
    if "Specular IOR Level" in b.inputs:
        b.inputs["Specular IOR Level"].default_value = spec
    return m


def srgb(h):
    c = [int(h[i:i + 2], 16) / 255 for i in (1, 3, 5)]
    return tuple(((v + 0.055) / 1.055) ** 2.4 if v > 0.04045 else v / 12.92 for v in c)


MATS = {"ASA": material("ASA", srgb("#1F2023"), 0.45, 0.5), "PLA": material("PLA", srgb("#00AE42"), 0.4),
        "PETG": material("PETG", srgb("#1F2023"), 0.3, 0.5),  # printed in black too, a little glossier
        "PC": material("PC", srgb("#1F2023"), 0.3, 0.5),  # black, glossy
        "PA": material("PA", srgb("#26282B"), 0.75, 0.2)}  # black carbon-fibre nylon, matte
ink = material("ink", srgb("#2B2F36"), 0.8, 0.1)
ink_soft = material("ink soft", srgb("#5F6670"), 0.8, 0.1)

LABEL_TURN = math.radians(-22)  # labels turned to face the camera's azimuth
lo = Vector((1e9, 1e9, 0)); hi = Vector((-1e9, -1e9, 0))


def add_scan(name, piece, mat):
    """Import a scanned piece, scale its bed face's bend by `exaggerate`, centre it on piece['at']."""
    import numpy as np
    global lo, hi
    bpy.ops.wm.stl_import(filepath=piece["stl"])
    ob = bpy.context.selected_objects[0]
    ob.name = name
    me = ob.data
    co = np.empty(len(me.vertices) * 3)
    me.vertices.foreach_get("co", co)
    co = co.reshape(-1, 3)
    w = piece["warp"]
    u = np.clip((co[:, 0] - w["centre"][0]) / w["scale"][0], -1.15, 1.15)
    v = np.clip((co[:, 1] - w["centre"][1]) / w["scale"][1], -1.15, 1.15)
    bend = sum(c * u ** i * v ** j for (i, j), c in zip(w["terms"], w["coef"]))
    co[:, 2] += (exaggerate - 1.0) * bend
    mid = (co[:, :2].min(0) + co[:, :2].max(0)) / 2
    co[:, 0] += piece["at"][0] - mid[0]
    co[:, 1] += piece["at"][1] - mid[1]
    co[:, 2] -= co[:, 2].min()  # rest it on the ground
    me.vertices.foreach_set("co", co.ravel())
    me.update()
    ob.data.materials.clear(); ob.data.materials.append(mat)
    bpy.context.view_layer.objects.active = ob
    try:
        bpy.ops.object.shade_auto_smooth(angle=math.radians(40))
    except Exception:
        bpy.ops.object.shade_smooth()
    lo.x, lo.y = min(lo.x, co[:, 0].min()), min(lo.y, co[:, 1].min())
    hi.x, hi.y = max(hi.x, co[:, 0].max()), max(hi.y, co[:, 1].max())
for gi, g in enumerate(groups):
    for pi, tris in enumerate(g["pieces"]):
        if isinstance(tris, dict):
            add_scan(f"g{gi}p{pi}", tris, MATS[g["material"]])
            continue
        verts, faces, index = [], [], {}
        for t in tris:
            f = []
            for p in t:
                k = tuple(round(c, 4) for c in p)
                if k not in index:
                    index[k] = len(verts); verts.append(k)
                    lo.x, lo.y = min(lo.x, k[0]), min(lo.y, k[1]); hi.x, hi.y = max(hi.x, k[0]), max(hi.y, k[1])
                f.append(index[k])
            faces.append(f)
        me = bpy.data.meshes.new(f"g{gi}p{pi}")
        me.from_pydata(verts, [], faces)
        me.validate(); me.update()
        ob = bpy.data.objects.new(f"g{gi}p{pi}", me)
        scene.collection.objects.link(ob)
        ob.data.materials.append(MATS[g["material"]])
        bev = ob.modifiers.new("bevel", "BEVEL")
        bev.width = 0.25; bev.segments = 2; bev.limit_method = "ANGLE"; bev.harden_normals = False
    # label lying on the ground in front of the group: title, conditions, measured result
    x, y = g["label_at"]
    for li, (text, size, mat) in enumerate(((g["label"][0], 11, ink), (g["label"][1], 7.5, ink_soft), (g["label"][2], 7.5, ink))):
        cu = bpy.data.curves.new(f"t{gi}{li}", "FONT")
        cu.body = text.replace(" C", "°C").replace("-", "−")
        cu.align_x = "CENTER"; cu.align_y = "TOP"; cu.size = size; cu.extrude = 0.05
        to = bpy.data.objects.new(f"t{gi}{li}", cu)
        to.location = (x, y - [0, 15, 26][li], 0.05)
        to.rotation_euler = (0, 0, LABEL_TURN)
        to.data.materials.append(mat)
        scene.collection.objects.link(to)
        lo.y = min(lo.y, to.location.y - 10)

if footer:
    cu = bpy.data.curves.new("footer", "FONT")
    import re
    cu.body = re.sub(r"(\d+)x\b", lambda m: m.group(1) + "×", footer)
    cu.align_x = "CENTER"; cu.align_y = "TOP"; cu.size = 9; cu.extrude = 0.05
    fo = bpy.data.objects.new("footer", cu)
    fo.location = ((lo.x + hi.x) / 2, lo.y - 40, 0.05)
    fo.rotation_euler = (0, 0, LABEL_TURN)
    fo.data.materials.append(ink_soft)
    scene.collection.objects.link(fo)

# ground
bpy.ops.mesh.primitive_plane_add(size=4000, location=(0, 0, 0))
ground = bpy.context.active_object
ground.data.materials.append(material("ground", srgb("#B9C0CA"), 0.9, 0.05))

# camera: orthographic, from the front and a little left, looking down 50 degrees
centre = (lo + hi) / 2
cam = bpy.data.objects.new("cam", bpy.data.cameras.new("cam"))
scene.collection.objects.link(cam); scene.camera = cam
cam.data.type = "ORTHO"
el, az = math.radians(42), math.radians(-22)
d = 2000
direction = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
cam.location = centre + direction * d
cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
cam.data.clip_end = 10000
# fit: every object's box corners in the camera's frame, then centre and scale on them
bpy.context.view_layer.update()
inv = cam.matrix_world.inverted()
cs = [inv @ (o.matrix_world @ Vector(c)) for o in scene.collection.objects if o.type in ("MESH", "FONT") and o is not ground for c in o.bound_box]
x0, x1 = min(c.x for c in cs), max(c.x for c in cs); y0, y1 = min(c.y for c in cs), max(c.y for c in cs)
cam.location = cam.matrix_world @ Vector(((x0 + x1) / 2, (y0 + y1) / 2, 0))
aspect = 2400 / 1500
cam.data.ortho_scale = max(x1 - x0, (y1 - y0) * aspect) * 1.06

# light: a big soft key from the upper left, a weak fill, a pale sky
key = bpy.data.objects.new("key", bpy.data.lights.new("key", "AREA"))
key.data.size = 1500; key.data.energy = 2.5e7
key.location = centre + Vector((-900, -700, 1400))
key.rotation_euler = (-(key.location - centre).normalized()).to_track_quat("-Z", "Y").to_euler()
scene.collection.objects.link(key)
sun = bpy.data.objects.new("sun", bpy.data.lights.new("sun", "SUN"))
sun.data.energy = 2.5; sun.data.angle = math.radians(6)
sun.rotation_euler = (math.radians(40), 0, math.radians(-35))
scene.collection.objects.link(sun)
world = bpy.data.worlds.new("w"); scene.world = world
world.use_nodes = True
world.node_tree.nodes["Background"].inputs["Color"].default_value = (*srgb("#DDE3EA"), 1)
world.node_tree.nodes["Background"].inputs["Strength"].default_value = 0.25

scene.render.engine = "CYCLES"
scene.cycles.samples = samples
scene.cycles.use_denoising = True
try:
    prefs = bpy.context.preferences.addons["cycles"].preferences
    for backend in ("OPTIX", "CUDA", "HIP", "ONEAPI", "METAL"):
        try:
            prefs.compute_device_type = backend
            prefs.get_devices()
            if any(dv.type != "CPU" for dv in prefs.devices):
                for dv in prefs.devices:
                    dv.use = True
                scene.cycles.device = "GPU"
                break
        except Exception:
            continue
except Exception:
    pass
scene.view_settings.view_transform = "AgX" if "AgX" in [i.identifier for i in scene.view_settings.bl_rna.properties["view_transform"].enum_items] else "Filmic"
scene.view_settings.look = "None"
scene.render.resolution_x, scene.render.resolution_y = 2400, 1500
scene.render.film_transparent = False
scene.render.filepath = out
bpy.ops.render.render(write_still=True)
print("device", scene.cycles.device, "wrote", out)
