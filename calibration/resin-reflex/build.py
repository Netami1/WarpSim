"""Build the resin calibration plates for the HeyGears Reflex RS (or any bottom-up resin printer).

Two plates, as STL, already on the plate (z = 0 is the build plate) with their own rafts and supports:
the slicer adds nothing (no supports, no raft, no hollowing, no moving).

Plate A, safe (nothing on it should fail), measured with calipers, a light and the scanner, kept to the middle
of the plate (pieces near its edges stick too hard):
  - curl plates: 40 x 20 mm at 1, 2 and 3 mm thick, tilted 45 degrees (lower end 3 mm above a raft) on
    support tips under the lower face. Their top faces, scanned after removal and again after post-cure,
    give the cure shrinkage that locks in while printing (WarpSim's LOCKED) and the post-cure shrinkage.
    (Run 1 had them lying flat, parallel to the film: all three tore off their tips onto the film on their
    first layer, 800 mm2 at once. Tilted, each layer adds a strip of at most 20 x t / sin 45 mm.)
  - walls: 40 mm long, 15 mm tall, 1 and 2 mm thick, on rafts: the same, standing up.
  - slot coupons (two): eight slots through a block, 1 to 8 layers tall (0.05 to 0.40 mm at 0.05 mm
    layers). The light of the layers above shines down through each slot's ceiling and cures resin into
    it: slots shorter than that Z-bleed close. Which ones stay open (hold to a bright light) gives the
    bleed depth to a layer, and with a second run at another exposure, both of the resin's cure constants.

Plate B, sacrificial (pads are meant to tear off: check the vat film afterwards, see README), drawn for
run 1's numbers (the film pulls 0.009 MPa; tip contacts hold about 0.7 MPa):
  - tip ladder: 4 x 7 thin pads (0.3 mm), each on one tip of 0.3, 0.45, 0.6 or 0.8 mm, sized so each column
    needs the same green strength (0.25 to 2 MPa) to hold. Which pads tear off gives the green resin's strength
    at a tip, and whether it depends on the tip's size.
  - cups: tubes of 12, 16 and 20 mm bore on solid pedestals standing on the raft, unvented and vented (a slot
    at the tube's foot). Nothing tears: each tube prints on its own layers, so the printer's force curve gives
    each cup's suction (the pull over its tube, less the pull over the layers after it, less its ring).
  - ledge wall: ledges 0.2 to 2 mm long sticking out of a wall with nothing under them. How far each
    actually prints gives the overhang reach.

Scan markers on the scanned pieces: distinct 5 x 5 glyphs, 0.3 mm proud, on top faces near the corners
and low on the walls' sides; none on any face that touches the plate or a raft. Labels (raised) on the
rafts. All heights are whole layers of 0.05 mm, so every face lands on a layer boundary.

Run: python build.py   (writes plate_A.stl, plate_B.stl, pieces/*.stl as printed, ref/*.stl bare)
"""
import math
import struct
from pathlib import Path

HERE = Path(__file__).resolve().parent
H = 0.05            # layer height the plates are drawn for, mm
RAFT = 1.0          # raft thickness, mm
MARGIN = 3.0        # raft beyond the piece, mm
MARK = 0.3          # marker / label height, mm
PIX = 0.4           # marker pixel, mm (a 5 x 5 glyph is 2 mm)

GLYPHS = {
    "triangle": ["00100", "00100", "01110", "01110", "11111"],
    "cross": ["00100", "00100", "11111", "00100", "00100"],
    "ring": ["11111", "10001", "10001", "10001", "11111"],
    "L": ["10000", "10000", "10000", "10000", "11111"],
    "arrow": ["00100", "01110", "10101", "00100", "00100"],
    "T": ["11111", "00100", "00100", "00100", "00100"],
    "Z": ["11111", "00010", "00100", "01000", "11111"],
    "H": ["10001", "10001", "11111", "10001", "10001"],
    "X": ["10001", "01010", "00100", "01010", "10001"],
    "U": ["10001", "10001", "10001", "10001", "11111"],
    "plus2": ["01010", "11111", "01010", "11111", "01010"],
    "E": ["11111", "10000", "11110", "10000", "11111"],
}
DIGITS = {  # 3 x 5
    "1": ["010", "110", "010", "010", "111"], "2": ["111", "001", "111", "100", "111"],
    "3": ["111", "001", "111", "001", "111"], "4": ["101", "101", "111", "001", "001"],
    "5": ["111", "100", "111", "001", "111"], "6": ["111", "100", "111", "101", "111"],
    "7": ["111", "001", "010", "010", "010"], "8": ["111", "101", "111", "101", "111"],
    "V": ["101", "101", "101", "101", "010"], "N": ["101", "111", "111", "111", "101"],
    "A": ["010", "101", "111", "101", "101"], "B": ["110", "101", "110", "101", "110"],
}


class Mesh:
    def __init__(self):
        self.tris = []

    def add(self, other):
        self.tris += other.tris
        return self

    def tri(self, a, b, c):
        self.tris.append((a, b, c))

    def quad(self, a, b, c, d):
        self.tri(a, b, c)
        self.tri(a, c, d)


def box(x0, y0, z0, x1, y1, z1):
    """A closed box, faces out."""
    m = Mesh()
    p = [(x0, y0, z0), (x1, y0, z0), (x1, y1, z0), (x0, y1, z0), (x0, y0, z1), (x1, y0, z1), (x1, y1, z1), (x0, y1, z1)]
    for a, b, c, d in [(0, 3, 2, 1), (4, 5, 6, 7), (0, 1, 5, 4), (1, 2, 6, 5), (2, 3, 7, 6), (3, 0, 4, 7)]:
        m.quad(p[a], p[b], p[c], p[d])
    return m


def frustum(cx, cy, z0, z1, r0, r1, n=32):
    """A closed cone frustum (radius r0 at z0, r1 at z1), faces out."""
    m = Mesh()
    ring = lambda z, r: [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n), z) for i in range(n)]
    lo, hi = ring(z0, r0), ring(z1, r1)
    for i in range(n):
        j = (i + 1) % n
        m.quad(lo[i], lo[j], hi[j], hi[i])
        m.tri((cx, cy, z0), lo[j], lo[i])
        m.tri((cx, cy, z1), hi[i], hi[j])
    return m


def annulus(cx, cy, z0, z1, ri, ro, n=64):
    """A closed tube (bore ri, outside ro), faces out: one watertight shell, no nested shells."""
    m = Mesh()
    ring = lambda z, r: [(cx + r * math.cos(2 * math.pi * i / n), cy + r * math.sin(2 * math.pi * i / n), z) for i in range(n)]
    ol, oh, il, ih = ring(z0, ro), ring(z1, ro), ring(z0, ri), ring(z1, ri)
    for i in range(n):
        j = (i + 1) % n
        m.quad(ol[i], ol[j], oh[j], oh[i])      # outside, facing out
        m.quad(il[j], il[i], ih[i], ih[j])      # bore, facing in
        m.quad(oh[i], oh[j], ih[j], ih[i])      # top
        m.quad(ol[j], ol[i], il[i], il[j])      # bottom
    return m


def pixels(rows, x, y, z, pix, height, axis="top", flip=False):
    """Raised pixel art: on a top face (rows run toward -y) or a side face (normal axis 'y+' / 'y-', rows run down)."""
    m = Mesh()
    w = len(rows[0])
    for r, row in enumerate(rows):
        c = 0
        while c < w:
            if row[c] != "1":
                c += 1
                continue
            e = c
            while e + 1 < w and row[e + 1] == "1":
                e += 1
            if axis == "top":
                m.add(box(x + c * pix, y - (r + 1) * pix, z, x + (e + 1) * pix, y - r * pix, z + height))
            else:  # on a face at y, standing out by height, rows going down from z
                cc, ee = (w - 1 - e, w - 1 - c) if flip else (c, e)
                y0, y1 = (y, y + height) if axis == "y+" else (y - height, y)
                m.add(box(x + cc * pix, y0, z - (r + 1) * pix, x + (ee + 1) * pix, y1, z - r * pix))
            c = e + 1
    return m


def label(text, x, y, z, pix=0.5):
    m, cx = Mesh(), x
    for ch in text:
        m.add(pixels(DIGITS[ch], cx, y, z, pix, MARK))
        cx += 4 * pix
    return m


def raft(x0, y0, x1, y1):
    return box(x0 - MARGIN, y0 - MARGIN, 0, x1 + MARGIN, y1 + MARGIN, RAFT)


def tip(cx, cy, z_top, d, shaft=1.0, cone=0.8):
    """A support: a shaft of `shaft` mm from the raft, narrowing over `cone` mm to a tip of diameter d that touches z_top."""
    zc = z_top - cone
    return Mesh().add(frustum(cx, cy, RAFT, zc, shaft / 2, shaft / 2, 24)).add(frustum(cx, cy, zc, z_top, shaft / 2, d / 2, 24))


def write_stl(path, mesh):
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as f:
        f.write(b"WarpSim resin calibration".ljust(80, b" "))
        f.write(struct.pack("<I", len(mesh.tris)))
        for a, b, c in mesh.tris:
            u = [b[i] - a[i] for i in range(3)]
            v = [c[i] - a[i] for i in range(3)]
            nrm = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
            ln = math.sqrt(sum(x * x for x in nrm)) or 1.0
            f.write(struct.pack("<12fH", *[x / ln for x in nrm], *a, *b, *c, 0))


def closed(mesh):
    """Every edge used once each way: closed shells, faces out consistently."""
    from collections import Counter
    key = lambda p: tuple(round(x, 5) for x in p)
    e = Counter()
    for a, b, c in mesh.tris:
        for u, v in ((a, b), (b, c), (c, a)):
            e[(key(u), key(v))] += 1
    return all(n == e.get((v, u), 0) for (u, v), n in e.items())


def signed_volume(mesh):
    s = 0.0
    for a, b, c in mesh.tris:
        s += (a[0] * (b[1] * c[2] - b[2] * c[1]) - a[1] * (b[0] * c[2] - b[2] * c[0]) + a[2] * (b[0] * c[1] - b[1] * c[0])) / 6
    return s


# ------------------------------------------------------------------ plate A (safe)

CURL_TILT = 45.0    # curl plates' tilt from the plate, degrees
CURL_Z0 = RAFT + 3.0  # their lowest edge, mm


def curl_frame(cx, t, L=40.0):
    """Where a tilted curl plate's own (a, b, c) coordinates go: a along its length L rising at CURL_TILT,
    b along its width (y), c through its thickness (c = 0 the lower face). Returns (origin x, u, w): a point is
    (ox + a u0 + c w0, cy + b, CURL_Z0 + a u2 + c w2); the plate is centred on cx along x."""
    th = math.radians(CURL_TILT)
    u, w = (math.cos(th), math.sin(th)), (-math.sin(th), math.cos(th))
    span = L * u[0] - t * w[0]             # its footprint along x: from c = t at a = 0 to c = 0 at a = L
    ox = cx - span / 2 - t * w[0]
    return ox, u, w


def curl_plate(cx, cy, t, glyphs, L=40.0, W=20.0, tag=None):
    """L x W x t plate tilted CURL_TILT, its lower end CURL_Z0 up, on 0.6 mm tips under its lower face."""
    ox, u, w = curl_frame(cx, t, L)
    to_plate = lambda p: (ox + p[0] * u[0] + p[2] * w[0], cy + p[1], CURL_Z0 + p[0] * u[1] + p[2] * w[1])
    # drawn flat in its own frame (a, b, c), then tilted
    flat = box(0, -W / 2, 0, L, W / 2, t)
    for (ga, gb), g in zip([(1.5, W / 2 - 1.5), (L - 3.5, W / 2 - 1.5), (1.5, -W / 2 + 3.5), (L - 3.5, -W / 2 + 3.5)], glyphs):
        flat.add(pixels(GLYPHS[g], ga, gb, t, PIX, MARK))
    body = Mesh()
    body.tris = [tuple(to_plate(v) for v in tri) for tri in flat.tris]
    # tips: straight up from the raft to the lower face, 0.3 mm into it; a row at its lowest edge first
    sup = Mesh()
    r = W / 2 - 2.0
    rows = [-r, -r * 3 / 8, r * 3 / 8, r]   # -8, -3, 3, 8 on a 20 mm plate
    for a in [0.6] + [4.0 * k for k in range(1, int((L - 1.0) // 4.0) + 1) if 4.0 * k < L - 1.0] + [L - 0.6]:
        for b in rows:
            x, y, z = to_plate((a, b, 0.0))
            sup.add(tip(x, y, z + 0.3, 0.6))
    xs = [v[0] for tri in body.tris for v in tri]
    printed = Mesh().add(raft(min(xs), cy - W / 2, max(xs), cy + W / 2)).add(sup).add(body).add(label(tag or str(int(t)), min(xs) - 2.5, cy + W / 2 + 2.0, RAFT))
    return printed, box(-L / 2, -W / 2, 0, L / 2, W / 2, t)


def wall(cx, cy, t, glyphs):
    """40 mm long, 15 mm tall wall of thickness t on its raft; glyphs low on both long faces."""
    L, Hw = 40.0, 15.0
    x0, y0 = cx - L / 2, cy - t / 2
    body = box(x0, y0, RAFT, x0 + L, y0 + t, RAFT + Hw)
    marks = Mesh()
    for k, xg in enumerate([x0 + 3, x0 + L / 2 - 1, x0 + L - 5]):
        marks.add(pixels(GLYPHS[glyphs[k]], xg, y0 + t, RAFT + 4.0, PIX, MARK, "y+"))
        marks.add(pixels(GLYPHS[glyphs[3 + k]], xg, y0, RAFT + 6.0, PIX, MARK, "y-", flip=True))
    printed = Mesh().add(raft(x0, y0 - MARK, x0 + L, y0 + t + MARK)).add(body).add(marks).add(label(str(int(t)), x0 - 2.5, y0 - MARK - 0.5, RAFT))
    return printed, box(-L / 2, -t / 2, 0, L / 2, t / 2, Hw)


SLOTS = list(range(1, 9))       # slot heights in layers
SLOT_W, SLOT_GAP, SLOT_Z = 1.5, 1.5, 3.0


def slot_coupon(cx, cy):
    """A block with eight slots through it (along y), 1 to 8 layers tall, all starting 2 mm above the raft."""
    n = len(SLOTS)
    L, D, top = n * (SLOT_W + SLOT_GAP) + SLOT_GAP, 8.0, RAFT + 6.0
    x0, y0 = cx - L / 2, cy - D / 2
    m = Mesh()
    x = x0
    m.add(box(x, y0, RAFT, x + SLOT_GAP, y0 + D, top))
    x += SLOT_GAP
    for k in SLOTS:
        zs = round(SLOT_Z + k * H, 4)
        m.add(box(x, y0, RAFT, x + SLOT_W, y0 + D, SLOT_Z))   # under the slot
        m.add(box(x, y0, zs, x + SLOT_W, y0 + D, top))        # over it
        x += SLOT_W
        m.add(box(x, y0, RAFT, x + SLOT_GAP, y0 + D, top))
        x += SLOT_GAP
    # slot 1 is at the triangle's end; a dot over every slot, a cross at the far end
    m.add(pixels(GLYPHS["triangle"], x0 - 0.5, y0 + D - 0.5, top, 0.3, MARK))
    m.add(pixels(GLYPHS["cross"], x0 + L - 1.0, y0 + D - 0.5, top, 0.3, MARK))
    for i in range(n):
        xc = x0 + SLOT_GAP + i * (SLOT_W + SLOT_GAP) + SLOT_W / 2
        m.add(box(xc - 0.3, y0 + 1.0, top, xc + 0.3, y0 + 1.6, top + MARK))
    return Mesh().add(raft(x0, y0, x0 + L, y0 + D)).add(m)


# ------------------------------------------------------------------ plate B (sacrificial)

# Drawn for what run 1 measured (runs.md): the film pulls PEEL = 0.009 MPa, and 0.6 mm tip contacts tore at
# under 0.77 MPa (WarpSim takes 0.7).
PEEL = 0.009
TIP_D = [0.30, 0.45, 0.60, 0.80]                   # rows
LADDER_S = [0.25, 0.35, 0.5, 0.7, 1.0, 1.4, 2.0]   # columns: the green strength (MPa) each pad needs to hold
PAD_T, PAD_Z = 0.3, RAFT + 2.0
LADDER_STEP = 12.0


def pad_side(d, strength):
    """The pad side (mm, to 0.05) whose pull, PEEL x side^2, is strength x the tip's contact area."""
    return round(math.sqrt(strength * math.pi * d * d / 4 / PEEL) * 20) / 20


def tip_ladder(cx, cy):
    """4 rows of tips (0.3 to 0.8 mm) x 7 pads, sized so that every column needs the same green strength to hold
    (0.25 to 2 MPa): the first pad of a row to tear off gives it, and the rows show whether bigger tips hold more."""
    n, step = len(LADDER_S), LADDER_STEP
    x0, y0 = cx - (n - 1) / 2 * step, cy + 1.5 * step
    m = Mesh()
    for r, d in enumerate(TIP_D):
        for c, S in enumerate(LADDER_S):
            px, py, L = x0 + c * step, y0 - r * step, pad_side(d, S)
            m.add(tip(px, py, PAD_Z, d)).add(box(px - L / 2, py - L / 2, PAD_Z, px + L / 2, py + L / 2, PAD_Z + PAD_T))
        m.add(label(str(r + 1), x0 - step / 2 - 2.0, y0 - r * step + 1.25, RAFT))
    lo_x, hi_x = x0 - step / 2 - 2.5, x0 + (n - 1) * step + step / 2
    lo_y, hi_y = y0 - 3 * step - step / 2, y0 + step / 2 + 1.0
    # column labels: 1-7 dots along the top edge
    for c in range(n):
        for k in range(c + 1):
            xd = x0 + c * step - 2.4 + k * 0.7
            m.add(box(xd, hi_y - 1.0, RAFT, xd + 0.45, hi_y - 0.4, RAFT + MARK))
    return Mesh().add(box(lo_x - MARGIN, lo_y - MARGIN, 0, hi_x + MARGIN, hi_y + MARGIN, RAFT)).add(m)


def arc_ring(cx, cy, z0, z1, ri, ro, gap, n=64):
    """A tube (bore ri, outside ro) with a slot `gap` mm wide cut through its wall at +x: a C, one closed shell."""
    half = math.asin(gap / 2 / ri) if gap / 2 < ri else math.pi / 2
    a0, a1 = half, 2 * math.pi - half
    ang = [a0 + (a1 - a0) * i / n for i in range(n + 1)]
    ring = lambda z, r: [(cx + r * math.cos(a), cy + r * math.sin(a), z) for a in ang]
    ol, oh, il, ih = ring(z0, ro), ring(z1, ro), ring(z0, ri), ring(z1, ri)
    m = Mesh()
    for i in range(n):
        j = i + 1
        m.quad(ol[i], ol[j], oh[j], oh[i])
        m.quad(il[j], il[i], ih[i], ih[j])
        m.quad(oh[i], oh[j], ih[j], ih[i])
        m.quad(ol[j], ol[i], il[i], il[j])
    m.quad(oh[0], ih[0], il[0], ol[0])
    m.quad(ol[n], il[n], ih[n], oh[n])
    return m


CUP_BORE = [12.0, 16.0, 20.0]
CUP_WALL, CUP_TUBE, CUP_Z0, CUP_STEP = 1.2, 1.5, RAFT + 5.0, 2.0
VENT_W, VENT_H = 3.0, 1.0
CUP_ORDER = [(0, False), (0, True), (1, False), (1, True), (2, False), (2, True)]   # (bore, vented) lowest first


def cup_z(bore_i, vented):
    """Where a cup's open tube starts: each cup's tube prints on its own layers, so the load cell sees each alone."""
    return CUP_Z0 + CUP_STEP * CUP_ORDER.index((bore_i, vented))


def cup(cx, cy, bore, zt, vented):
    """A solid pedestal from the raft to zt, then an open tube CUP_TUBE tall: sealed toward the plate, open to the
    film, a suction cup. Vented: a slot VENT_W x VENT_H through the tube's wall at its foot lets resin in."""
    ro = bore / 2 + CUP_WALL
    m = Mesh().add(frustum(cx, cy, RAFT, zt, ro, ro, 64))
    if vented:
        m.add(arc_ring(cx, cy, zt, zt + VENT_H, bore / 2, ro, VENT_W))
        m.add(annulus(cx, cy, zt + VENT_H, zt + CUP_TUBE, bore / 2, ro))
    else:
        m.add(annulus(cx, cy, zt, zt + CUP_TUBE, bore / 2, ro))
    return m


def cups(cx, cy):
    """Six cups standing on one raft (nothing to tear): N above, V below, bores 12, 16, 20 mm left to right.
    Read from the printer's force curve, each over its own tube's layers."""
    m = Mesh()
    xs = [cx - 23, cx, cx + 23]
    for i, b in enumerate(CUP_BORE):
        m.add(cup(xs[i], cy + 12.5, b, cup_z(i, False), False)).add(cup(xs[i], cy - 12.5, b, cup_z(i, True), True))
        m.add(label(str(i + 1), xs[i] - 0.75, cy + 26.5, RAFT))
    m.add(label("N", cx - 37.5, cy + 13.75, RAFT)).add(label("V", cx - 37.5, cy - 11.25, RAFT))
    return Mesh().add(box(cx - 38.5 - MARGIN, cy - 24 - MARGIN, 0, cx + 34.5 + MARGIN, cy + 27.5 + MARGIN, RAFT)).add(m)


LEDGES = [0.2, 0.3, 0.45, 0.6, 0.8, 1.0, 1.5, 2.0]


def ledge_wall(cx, cy):
    """A wall 2 mm thick, 4 mm tall; ledges 4 mm wide, 0.6 mm thick, from 2 mm up, out toward +y."""
    n = len(LEDGES)
    L = n * 6.0
    x0, y0 = cx - L / 2, cy - 1.0
    m = box(x0, y0, RAFT, x0 + L, y0 + 2.0, RAFT + 4.0)
    for i, e in enumerate(LEDGES):
        xl = x0 + 1.0 + 6.0 * i
        m.add(box(xl, y0 + 2.0, RAFT + 2.0, xl + 4.0, y0 + 2.0 + e, RAFT + 2.6))
        for k in range(i + 1):  # dots on the wall's top: ledge number
            m.add(box(xl - 0.6 + 0.65 * k, y0 + 0.7, RAFT + 4.0, xl - 0.2 + 0.65 * k, y0 + 1.3, RAFT + 4.0 + MARK))
    return Mesh().add(box(x0 - MARGIN, y0 - MARGIN, 0, x0 + L + MARGIN, y0 + 2.0 + MARGIN, RAFT)).add(m)


# where the pieces go (plate centre 0, 0; the Reflex RS plate is 222 x 122 mm). Plate A keeps to the middle:
# pieces near the plate's edges stick too hard to come off cleanly.
CURL_X, CURL_Y = [-40.0, 0.0, 40.0], 18.0
WALL_X, WALL_Y = [-25.0, 25.0], -8.0
SLOT_X, SLOT_Y = [-20.0, 20.0], -24.0
LADDER_AT, CUPS_AT, LEDGES_AT = (-41.0, 2.0), (50.0, 10.0), (48.0, -36.0)
# plate C: long curl strips, one row each (labelled 1, 2, 3 from the thinnest), all in the middle of the plate
STRIP_T, STRIP_L, STRIP_W, STRIP_Y = [1.0, 1.5, 2.0], 70.0, 15.0, [22.0, 0.0, -22.0]


def main():
    pieces = {}
    refs = {}
    # plate A, Reflex RS plate is 222 x 122 mm, centred on 0, 0
    for i, (t, g) in enumerate([(1, ["triangle", "cross", "ring", "L"]), (2, ["arrow", "T", "Z", "H"]), (3, ["X", "U", "plus2", "E"])]):
        p, r = curl_plate(CURL_X[i], CURL_Y, t, g)
        pieces[f"A_curl_plate_{t}mm"], refs[f"curl_plate_{t}mm"] = p, r
    for i, (t, g) in enumerate([(1, ["triangle", "cross", "ring", "L", "arrow", "T"]), (2, ["Z", "H", "X", "U", "plus2", "E"])]):
        p, r = wall(WALL_X[i], WALL_Y, t, g)
        pieces[f"A_wall_{t}mm"], refs[f"wall_{t}mm"] = p, r
    pieces["A_slots_1"] = slot_coupon(SLOT_X[0], SLOT_Y)
    pieces["A_slots_2"] = slot_coupon(SLOT_X[1], SLOT_Y)
    # plate B
    pieces["B_tip_ladder"] = tip_ladder(*LADDER_AT)
    pieces["B_cups"] = cups(*CUPS_AT)
    pieces["B_ledges"] = ledge_wall(*LEDGES_AT)
    # plate C
    for i, (t, g) in enumerate(zip(STRIP_T, [["triangle", "cross", "ring", "L"], ["arrow", "T", "Z", "H"], ["X", "U", "plus2", "E"]])):
        p, r = curl_plate(0.0, STRIP_Y[i], t, g, STRIP_L, STRIP_W, str(i + 1))
        pieces[f"C_curl_strip_{i + 1}"], refs[f"curl_strip_{i + 1}"] = p, r
    plates = {"A": Mesh(), "B": Mesh(), "C": Mesh()}
    for name, m in pieces.items():
        for a, b, c in m.tris:
            for v in (a, b, c):
                assert v[2] >= -1e-9, name
        assert signed_volume(m) > 0, name
        assert closed(m), name
        write_stl(HERE / "pieces" / f"{name}.stl", m)
        plates[name[0]].add(m)
    for name, m in refs.items():
        write_stl(HERE / "ref" / f"{name}.stl", m)
    for k, m in plates.items():
        write_stl(HERE / f"plate_{k}.stl", m)
        xs = [v[0] for t in m.tris for v in t]
        ys = [v[1] for t in m.tris for v in t]
        zs = [v[2] for t in m.tris for v in t]
        print(f"plate {k}: {len(m.tris)} triangles, x {min(xs):.1f}..{max(xs):.1f}, y {min(ys):.1f}..{max(ys):.1f}, height {max(zs):.2f} mm")


if __name__ == "__main__":
    main()
