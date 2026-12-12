// What to add or cut for each issue a resin run found. Designed from WarpSim's own checks, so that the
// re-check accepts what it makes:
// - a pixel needs holding when nothing cured on the layer below lies within the overhang reach, or when it is on a
//   downward face flatter than SLOPE_DEG (layerscan.ts). A support tip
//   under a face holds the pixels within reach + its own radius, so tips go on a square lattice of that radius
//   × √2 over the pixels that need holding (islands: their whole first layer; overhangs: the unsupported part),
//   and any pixel the lattice leaves uncovered gets a tip of its own. A face too flat to build alone gets one grid
//   over all its layers (seen from below), each tip where the face is at that spot;
// - a weak spot passes more peel pull than its narrowest section holds. Tips under the piece being pulled, on
//   its downward faces, share the pull (WarpSim splits a pull among the branches below by what each holds),
//   enough of them to bring the ratio under TARGET_RATIO;
// - a suction cup is an empty region closed toward the plate: a hole straight down through its floor, at the
//   floor's roomiest point, lets resin in. Where the floor reaches the plate or is too thick to drill, the hole
//   goes sideways through the thinnest wall at the bottom instead;
//   Where neither can be drilled, the cup is filled in (fix/fill.ts), when the settings allow it. Minor cups (a
//   hole through a raft, a cup under MINOR_CUP_AREA) are left: their pull is small, and in the peel loads;
// - a resin trap gets the same drain at its bottom and a vent straight up through its ceiling;
// - a body whose bottom grips the plate too weakly for its worst layer (a part raised on supports stands on a few
//   small feet) gets a thin raft: the convex outline of its feet, grown until the grip holds the pull.
// Supports go straight down to whatever is under them (or the plate); where they land is found by probing the
// layers (fix/columns.ts), so planning happens in two steps: requests, then fixes once the probe is back. A face
// too close above the part for a support straight down (MIN_SUPPORT_L) gets one standing beside it instead, its
// tip tilted to reach the face, where a third probe finds a clear path for the tip; so does a support that would
// stand on the part, where a tilted tip lets it stand on the plate (its foot then marks nothing). Every tip ends in a ball
// half sunk into the face: the contact is a round neck of the tip's diameter, whichever way the tip comes in.
import { complement, labelRuns, layerParts, overhangSpans, runsOp, SLOPE_DEG, slopeReach, slopeSpans, slopeWindow, type Grid, type LayerFacts, type Runs } from '../layerscan';
import type { ResinRun } from '../result';
import type { ResinSettings } from '../types';
import type { At } from '../issues';
import { AT_RISK, PLATE_GRIP, greenHolds } from '../peel';
import { bleedDepth } from '../cure';
import { solidAt, packQueries, type ColumnHits } from './columns';
import type { Shape, Vec3 } from './shapes';
import { cupFill, MAX_FILL_LAYERS, memberLayers } from './fill';
import type { Prefer } from './prefer';

/** Contact diameter of a support tip, and of the thicker tips added for weak spots, mm. */
export const TIP_D = 0.4;
/** Widest support grid spacing (mm): the layer bridges between supports this far apart (see BRIDGE_MM). */
export const SUPPORT_GAP = 2.8;
/** How far in from a face's edge its outer supports stand (mm): the rim hangs past them within the reach. */
const EDGE_IN = 0.25;
export const WEAK_TIP_D = 0.6;
/** Shaft and foot of a support, mm. */
export const SHAFT_D = 0.9;
export const CONE_L = 1.0;
export const FOOT_D = 2.4;
export const FOOT_H = 0.4;
/**
 * Shortest support auto-fix makes, mm: about what a tip needs to taper so it snaps off at the part. A face closer
 * than this to the part below (or the plate) gets none: a stub that short fuses both faces and cannot be removed.
 */
export const MIN_SUPPORT_L = 1.0;
/**
 * Tilted tips, for faces too close above the part for a support straight down: the tilts tried (degrees from
 * vertical; no more than 45, so the tip's own underside stays steeper than SLOPE_DEG), the tip lengths tried
 * (mm), and the directions around the face tried.
 */
export const BEND_DEG = [30, 45];
export const BEND_L = [1.5, 2.5];
/**
 * Longer tilted tips, tried in a second probe for supports that would still stand on the part: they reach up to
 * about 4 mm past the part's edge below, so the shaft stands on the plate instead (mm).
 */
export const BEND_L_FAR = [4, 6];
const BEND_DIRS = 12;
/** Room kept between a tilted tip and the part, beyond the tip's own radius, mm. */
const BEND_CLEAR = 0.1;
/** How far a face that needs support can drop per mm sideways (its slope is at most SLOPE_DEG). */
const FACE_DROP = Math.tan((SLOPE_DEG * Math.PI) / 180);
/** Drilled holes: diameter (at most), smallest worth drilling, deepest drill, thickest wall drilled sideways, mm. */
export const HOLE_D = 1.6;
export const HOLE_MIN_D = 0.8;
export const MAX_DRILL = 8;
export const MAX_SIDE_WALL = 6;
/** Weak spots are fixed down to this load ratio (under AT_RISK, with room for the tips' own spread). */
export const TARGET_RATIO = 0.6;
/** At most this many tips added for one weak spot in one round. */
const MAX_WEAK_TIPS = 40;
/**
 * Rafts, shaped like Blueprint Studio's (measured from its supported export): 1 mm thick, reaching RAFT_EDGE past the
 * supports' axes at the plate and growing 1 mm more to its top (a 45° edge, narrower at the plate, so a scraper gets
 * under it), with round holes in the gaps between supports, 3 mm across at the plate and 5 mm at the top, which
 * loosen its hold on the plate and let resin through. Thickness, edge, growth per mm of height (mm).
 */
export const RAFT_H = 1;
export const RAFT_EDGE = 2;
export const RAFT_GROW = 1;
/** Raft holes: radius at the plate and at the top, least room to a support's axis, least spacing (mm). */
const RAFT_HOLE_R0 = 1.5, RAFT_HOLE_R1 = 2.5, RAFT_HOLE_CLEAR = 3.3, RAFT_HOLE_GAP = 6;
/** Supports' feet farther apart than this stand on rafts of their own (mm). */
const RAFT_JOIN = 10;
/** A raft under a part's own feet (the grip fix): least margin around them, and widest worth adding, mm. */
const RAFT_MARGIN = 1;
const RAFT_MAX_MARGIN = 15;

export type FixFor = 'island' | 'overhang' | 'weak' | 'grip' | 'cup' | 'trap';
export interface Fix {
  id: number;
  op: 'add' | 'cut';
  what: 'support' | 'raft' | 'vent' | 'drain' | 'fill';
  shapes: Shape[];
  /** the issue it answers: kind, where, and its layer */
  for: { kind: FixFor; at: At; layer: number };
  /** the round of fixing that made it (1 = from the first check) */
  round: number;
  on: boolean;
}

export interface SupportReq { x: number; y: number; k: number; d: number; for: Fix['for'] }
export interface HoleReq { x: number; y: number; k: number; up: boolean; d: number; for: Fix['for']; what: 'vent' | 'drain'; /** sideways instead, if this one can't be drilled */ alt?: Shape | null; /** else the cup filled in */ fill?: Shape[] | null; /** why it is not, as a note on the skip */ fillWhy?: string }
/** Something that could not be fixed, and why. */
export interface Skip { for: Fix['for']; why: string }

export interface PlanIn {
  run: ResinRun;
  facts: LayerFacts[];
  g: Grid;
  s: ResinSettings;
  /** how many times each issue (by kind and place) was answered already: a second miss changes approach */
  tries: (kind: FixFor, at: At) => number;
  /**
   * Where supports are welcome (the faces marked to face the plate): where the planner has a choice, it puts them
   * there first. It never keeps a support from where one is needed.
   */
  prefer?: Prefer;
}

const xOf = (g: Grid, i: number) => g.origin[0] + (i + 0.5) * g.pitch;
const yOf = (g: Grid, j: number) => g.origin[1] + (j + 0.5) * g.pitch;

/** The layers the planner looks at: each issue's first layers and the one under, for the weak spots a few more. */
export function layersNeeded(p: PlanIn): Set<number> {
  const { run, g } = p, ks = new Set<number>();
  const both = (k: number) => { ks.add(k); if (k > 0) ks.add(k - 1); };
  for (const i of run.issues.islands) if (!i.minor) for (let o = 0; o < i.seeds.length; o += 2) both(i.seeds[o]);
  const win = slopeWindow(g);
  for (const ov of run.issues.overhangs) if (!ov.minor) for (let o = 0; o < ov.members.length; o += 2) { both(ov.members[o]); if (ov.members[o] >= win) ks.add(ov.members[o] - win); }
  for (const w of weakToFix(run)) for (const k of weakLayers(w, g)) both(k);
  if (run.loads.grip.some((p) => p.ratio >= AT_RISK)) ks.add(0);
  const side = (k: number) => k + Math.ceil((HOLE_D / 2 + 0.15) / g.layerHeight);
  for (const c of fixCups(run)) {
    for (let o = 0; o < c.seeds.length; o += 2) { both(c.seeds[o]); ks.add(Math.min(g.nLayers - 1, side(c.seeds[o]))); }
    if (p.s.fillCups !== false && memberLayers(c.members) <= MAX_FILL_LAYERS) for (let o = 0; o < c.members.length; o += 2) ks.add(c.members[o]);
  }
  for (const t of run.issues.traps) {
    for (let o = 0; o < t.seeds.length; o += 2) { both(t.seeds[o]); ks.add(Math.min(g.nLayers - 1, side(t.seeds[o]))); }
    for (let o = 0; o < t.tops.length; o += 2) ks.add(t.tops[o]);
  }
  return ks;
}

/** The cups auto-fix vents: not minor, and not ending as a trap (the trap's drain answers those). */
export const fixCups = (run: ResinRun) => run.issues.cups.filter((c) => !c.minor && !c.sealed);

/** Most layers of a pulled piece searched for downward faces to put tips under (spread evenly over its height). */
const WEAK_SAMPLES = 80;
/** The layers of a weak spot's pulled piece searched for downward faces: from just above its neck up to its worst layer. */
function weakLayers(w: { neckLayer: number; peak: number }, g: Grid): number[] {
  const k0 = Math.max(1, Math.min(g.nLayers - 1, w.neckLayer + 1)), k1 = Math.max(k0, Math.min(g.nLayers - 1, w.peak));
  const step = Math.max(1, Math.ceil((k1 - k0 + 1) / WEAK_SAMPLES)), out: number[] = [];
  for (let k = k0; k <= k1; k += step) out.push(k);
  return out;
}
/** The solid component of a layer whose centre is nearest plate point `at`, or -1. */
function nearestSolid(F: LayerFacts, g: Grid, at: At): number {
  const cx = (at[0] - g.origin[0]) / g.pitch, cy = (at[1] - g.origin[1]) / g.pitch;
  let pc = -1, pd = Infinity;
  for (let c = 0; c < F.solid.n; c++) {
    if (!F.solid.area[c]) continue;
    const d = Math.hypot(F.solid.sx[c] / F.solid.area[c] - cx, F.solid.sy[c] / F.solid.area[c] - cy);
    if (d < pd) { pd = d; pc = c; }
  }
  return pc;
}
export const weakToFix = (run: ResinRun) => run.loads.weak.filter((w) => w.ratio >= AT_RISK);

// ------------------------------------------------------------------ pixel sets

interface SpanSet { row: number[]; x0: number[]; x1: number[] }
const spanSet = (): SpanSet => ({ row: [], x0: [], x1: [] });
const emptyRuns = (ny: number): Runs => ({ start: new Int32Array(ny + 1), x0: new Int32Array(0), x1: new Int32Array(0) });

/** The runs of R labelled c. */
function compSpans(R: Runs, label: Int32Array, c: number): SpanSet {
  const out = spanSet();
  for (let j = 0; j < R.start.length - 1; j++) for (let q = R.start[j]; q < R.start[j + 1]; q++) if (label[q] === c) { out.row.push(j); out.x0.push(R.x0[q]); out.x1.push(R.x1[q]); }
  return out;
}

/** A coarse bitmap of a span set: cells of f × f pixels, set where any pixel is. */
class Cells {
  i0 = 0; j0 = 0; w = 0; h = 0; bits = new Uint8Array(0);
  constructor(readonly sp: SpanSet, readonly f: number) {
    if (!sp.row.length) return;
    let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
    for (let s = 0; s < sp.row.length; s++) { i0 = Math.min(i0, sp.x0[s]); i1 = Math.max(i1, sp.x1[s]); j0 = Math.min(j0, sp.row[s]); j1 = Math.max(j1, sp.row[s]); }
    this.i0 = Math.floor(i0 / f); this.j0 = Math.floor(j0 / f);
    this.w = Math.floor(i1 / f) - this.i0 + 1; this.h = Math.floor(j1 / f) - this.j0 + 1;
    this.bits = new Uint8Array(this.w * this.h);
    for (let s = 0; s < sp.row.length; s++) {
      const cj = Math.floor(sp.row[s] / f) - this.j0;
      for (let ci = Math.floor(sp.x0[s] / f); ci <= Math.floor(sp.x1[s] / f); ci++) this.bits[cj * this.w + ci - this.i0] = 1;
    }
  }
  /** a pixel of the set inside cell (ci, cj) (local), nearest its centre */
  pixelIn(ci: number, cj: number): [number, number] | null {
    const f = this.f, gi = (ci + this.i0) * f, gj = (cj + this.j0) * f, mid = gi + (f - 1) / 2;
    let best: [number, number] | null = null, bd = Infinity;
    for (let s = 0; s < this.sp.row.length; s++) {
      const j = this.sp.row[s];
      if (j < gj || j >= gj + f) continue;
      const a = Math.max(gi, this.sp.x0[s]), b = Math.min(gi + f - 1, this.sp.x1[s]);
      if (a > b) continue;
      const i = Math.min(b, Math.max(a, Math.round(mid))), d = Math.abs(i - mid) + Math.abs(j - (gj + (f - 1) / 2));
      if (d < bd) { bd = d; best = [i, j]; }
    }
    return best;
  }
}

const has = (sp: SpanSet, i: number, j: number) => {
  for (let s = 0; s < sp.row.length; s++) if (sp.row[s] === j && sp.x0[s] <= i && i <= sp.x1[s]) return true;
  return false;
};

/** Planning cell: about 0.1 mm, a whole number of pixels. */
const cellPx = (g: Grid) => Math.max(1, Math.round(0.1 / g.pitch));

/**
 * Support points covering a pixel set: lattice nodes (spacing `a` mm, fixed in plate coordinates so tips line up
 * from layer to layer) that fall on the set, then a tip at every cell still farther than `R` mm from all tips.
 */
export function coverPoints(sp: SpanSet, g: Grid, R: number, a: number): [number, number][] {
  const f = cellPx(g), C = new Cells(sp, f), cell = f * g.pitch;
  if (!C.w) return [];
  const covered = new Uint8Array(C.w * C.h), pts: [number, number][] = [];
  const rc = R / cell;
  const stamp = (x: number, y: number) => {
    const cx = (x - g.origin[0]) / cell - C.i0 - 0.5, cy = (y - g.origin[1]) / cell - C.j0 - 0.5;
    for (let cj = Math.max(0, Math.floor(cy - rc)); cj <= Math.min(C.h - 1, Math.ceil(cy + rc)); cj++)
      for (let ci = Math.max(0, Math.floor(cx - rc)); ci <= Math.min(C.w - 1, Math.ceil(cx + rc)); ci++)
        if ((ci - cx) ** 2 + (cj - cy) ** 2 <= rc * rc) covered[cj * C.w + ci] = 1;
  };
  const place = (i: number, j: number) => { const x = xOf(g, i), y = yOf(g, j); pts.push([x, y]); stamp(x, y); };
  // lattice nodes over the set's box (none when a is 0)
  const x0 = g.origin[0] + C.i0 * cell, y0 = g.origin[1] + C.j0 * cell, x1 = x0 + C.w * cell, y1 = y0 + C.h * cell;
  if (a > 0) for (let ny = Math.ceil(y0 / a); ny * a <= y1; ny++)
    for (let nx = Math.ceil(x0 / a); nx * a <= x1; nx++) {
      const i = Math.floor((nx * a - g.origin[0]) / g.pitch), j = Math.floor((ny * a - g.origin[1]) / g.pitch);
      const ci = Math.floor(i / f) - C.i0, cj = Math.floor(j / f) - C.j0;
      if (ci < 0 || cj < 0 || ci >= C.w || cj >= C.h || !C.bits[cj * C.w + ci]) continue;
      if (has(sp, i, j)) place(i, j);
    }
  // whatever the lattice missed (none when R is 0)
  if (R > 0) for (let cj = 0; cj < C.h; cj++)
    for (let ci = 0; ci < C.w; ci++) {
      const c = cj * C.w + ci;
      if (!C.bits[c] || covered[c]) continue;
      const px = C.pixelIn(ci, cj);
      if (px) place(px[0], px[1]);
    }
  return pts;
}

/**
 * `n` points of a pixel set spread out (each the farthest from those picked so far), at least `gap` mm apart;
 * cells within `keep` (mm) of `avoid` points are left out.
 */
function spreadPoints(sp: SpanSet, g: Grid, n: number, gap: number, avoid: [number, number][] = [], keep = 0): [number, number][] {
  const f = cellPx(g), C = new Cells(sp, f), cand: [number, number][] = [];
  for (let cj = 0; cj < C.h; cj++) for (let ci = 0; ci < C.w; ci++) {
    if (!C.bits[cj * C.w + ci]) continue;
    const px = C.pixelIn(ci, cj);
    if (!px) continue;
    const x = xOf(g, px[0]), y = yOf(g, px[1]);
    if (avoid.some(([ax, ay]) => Math.hypot(ax - x, ay - y) < keep)) continue;
    cand.push([x, y]);
  }
  const out: [number, number][] = [];
  if (!cand.length) return out;
  const d = new Float64Array(cand.length).fill(Infinity);
  // start from the point farthest from the set's centre
  let cx = 0, cy = 0;
  for (const [x, y] of cand) { cx += x; cy += y; }
  cx /= cand.length; cy /= cand.length;
  let pick = 0, far = -1;
  cand.forEach(([x, y], i) => { const r = Math.hypot(x - cx, y - cy); if (r > far) { far = r; pick = i; } });
  while (out.length < n) {
    const [px, py] = cand[pick];
    out.push([px, py]);
    let best = -1;
    for (let i = 0; i < cand.length; i++) {
      d[i] = Math.min(d[i], Math.hypot(cand[i][0] - px, cand[i][1] - py));
      if (best < 0 || d[i] > d[best]) best = i;
    }
    if (best < 0 || d[best] < gap) break;
    pick = best;
  }
  return out;
}

/**
 * The pixels of `sp` (span s on layer ks[s]) that `prefer` takes, at the face (the layer's bottom), tested in blocks
 * of about 0.3 mm.
 */
function spansWhere(sp: SpanSet, ks: number[], g: Grid, prefer: Prefer): SpanSet {
  const out = spanSet(), b = Math.max(1, Math.round(0.3 / g.pitch));
  for (let s = 0; s < sp.row.length; s++) {
    const j = sp.row[s], z = g.z0 + ks[s] * g.layerHeight;
    let run = -1;
    for (let i0 = sp.x0[s]; i0 <= sp.x1[s]; i0 += b) {
      const i1 = Math.min(sp.x1[s], i0 + b - 1), on = prefer(xOf(g, (i0 + i1) / 2), yOf(g, j), z);
      if (on && run < 0) run = i0;
      if (!on && run >= 0) { out.row.push(j); out.x0.push(run); out.x1.push(i0 - 1); run = -1; }
    }
    if (run >= 0) { out.row.push(j); out.x0.push(run); out.x1.push(sp.x1[s]); }
  }
  return out;
}

/** The point of a region farthest inside it (coarse chamfer distance), and that distance, mm. */
function innermost(sp: SpanSet, g: Grid): { x: number; y: number; r: number } | null {
  const f = cellPx(g), C = new Cells(sp, f), cell = f * g.pitch;
  if (!C.w) return null;
  const W = C.w + 2, H = C.h + 2, D = new Float32Array(W * H);
  for (let cj = 0; cj < C.h; cj++) for (let ci = 0; ci < C.w; ci++) D[(cj + 1) * W + ci + 1] = C.bits[cj * C.w + ci] ? 1e9 : 0;
  const s2 = Math.SQRT2;
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const o = y * W + x;
    if (!D[o]) continue;
    D[o] = Math.min(D[o], D[o - 1] + 1, D[o - W] + 1, D[o - W - 1] + s2, D[o - W + 1] + s2);
  }
  for (let y = H - 2; y >= 1; y--) for (let x = W - 2; x >= 1; x--) {
    const o = y * W + x;
    if (!D[o]) continue;
    D[o] = Math.min(D[o], D[o + 1] + 1, D[o + W] + 1, D[o + W + 1] + s2, D[o + W - 1] + s2);
  }
  let best = -1, bd = 0;
  for (let o = 0; o < D.length; o++) if (D[o] > bd) { bd = D[o]; best = o; }
  if (best < 0) return null;
  const ci = (best % W) - 1, cj = Math.floor(best / W) - 1, px = C.pixelIn(ci, cj);
  if (!px) return null;
  return { x: xOf(g, px[0]), y: yOf(g, px[1]), r: (bd - 0.5) * cell };
}

/** The empty region `h` (hole numbering of layerParts) of layer R. */
function holeSpans(R: Runs, nx: number, h: number): SpanSet {
  const P = layerParts(R, nx);
  return compSpans(P.E, P.hl, h);
}

// ------------------------------------------------------------------ requests

/** A span set as runs on grid g. */
function spanRuns(sp: SpanSet, ny: number): Runs {
  const order = sp.row.map((_, i) => i).sort((p, q) => sp.row[p] - sp.row[q] || sp.x0[p] - sp.x0[q]);
  const start = new Int32Array(ny + 1), x0 = new Int32Array(order.length), x1 = new Int32Array(order.length);
  let o = 0;
  for (let j = 0; j < ny; j++) {
    start[j] = o;
    while (o < order.length && sp.row[order[o]] === j) { x0[o] = sp.x0[order[o]]; x1[o] = sp.x1[order[o]]; o++; }
  }
  start[ny] = o;
  return { start, x0, x1 };
}
/** Tip discs of diameter d (at least the pixel under each) as runs on g. */
function tipRuns(pts: [number, number][], d: number, g: Grid): Runs {
  const sp = spanSet(), r = d / 2;
  for (const [x, y] of pts) {
    const ci = (x - g.origin[0]) / g.pitch - 0.5, cj = (y - g.origin[1]) / g.pitch - 0.5, rp = r / g.pitch;
    let any = false;
    for (let j = Math.max(0, Math.ceil(cj - rp)); j <= Math.min(g.ny - 1, Math.floor(cj + rp)); j++) {
      const w = Math.sqrt(Math.max(0, rp * rp - (j - cj) ** 2)), a = Math.max(0, Math.ceil(ci - w)), b = Math.min(g.nx - 1, Math.floor(ci + w));
      if (b >= a) { sp.row.push(j); sp.x0.push(a); sp.x1.push(b); any = true; }
    }
    if (!any) { const i = Math.round(ci), j = Math.round(cj); if (i >= 0 && j >= 0 && i < g.nx && j < g.ny) { sp.row.push(j); sp.x0.push(i); sp.x1.push(i); } }
  }
  // overlapping discs: merged row by row
  const R = spanRuns(sp, g.ny), start = new Int32Array(g.ny + 1), x0: number[] = [], x1: number[] = [];
  for (let j = 0; j < g.ny; j++) {
    start[j] = x0.length;
    for (let q = R.start[j]; q < R.start[j + 1]; q++) {
      if (x0.length > start[j] && R.x0[q] <= x1[x1.length - 1] + 1) x1[x1.length - 1] = Math.max(x1[x1.length - 1], R.x1[q]);
      else { x0.push(R.x0[q]); x1.push(R.x1[q]); }
    }
  }
  start[g.ny] = x0.length;
  return { start, x0: Int32Array.from(x0), x1: Int32Array.from(x1) };
}

/**
 * An even grid of points over a pixel set's box, at most `gap` mm apart and `inset` mm in from the box's edges:
 * the nodes that fall on the set.
 */
function fittedGrid(sp: SpanSet, g: Grid, gap: number, inset: number): [number, number][] {
  if (!sp.row.length) return [];
  let i0 = Infinity, i1 = -1, j0 = Infinity, j1 = -1;
  for (let s = 0; s < sp.row.length; s++) { i0 = Math.min(i0, sp.x0[s]); i1 = Math.max(i1, sp.x1[s]); j0 = Math.min(j0, sp.row[s]); j1 = Math.max(j1, sp.row[s]); }
  const axis = (a: number, b: number, o: number) => {
    const lo = o + a * g.pitch + inset, hi = o + (b + 1) * g.pitch - inset;
    if (hi <= lo) return [(o + (a + b + 1) * g.pitch / 2)];
    const n = Math.ceil((hi - lo) / gap - 1e-9);
    return Array.from({ length: n + 1 }, (_, q) => lo + ((hi - lo) * q) / n);
  };
  const xs = axis(i0, i1, g.origin[0]), ys = axis(j0, j1, g.origin[1]), out: [number, number][] = [];
  for (const y of ys) for (const x of xs) {
    const i = Math.floor((x - g.origin[0]) / g.pitch), j = Math.floor((y - g.origin[1]) / g.pitch);
    if (has(sp, i, j)) out.push([xOf(g, i), yOf(g, j)]);
  }
  return out;
}

/**
 * Supports for the pixels `sp` of face layer k, over layer `below`: a grid at most SUPPORT_GAP apart, then, checked as the
 * overhang check sees it (bridging between supports), tips where the face still hangs free (mostly its rim), a
 * few times; the last time close enough that every pixel is within reach of a tip.
 */
function supportsFor(sp: SpanSet, g: Grid, reachMm: number, k: number, d: number, f: Fix['for'], below: Runs): SupportReq[] {
  const C = spanRuns(sp, g.ny), lc = new Int32Array(C.x0.length), reach = reachMm / g.pitch;
  const pts = fittedGrid(sp, g, SUPPORT_GAP, Math.min(EDGE_IN, Math.max(0.1, 0.85 * reachMm - 0.2)));
  for (let it = 0; it < 4; it++) {
    const left = overhangSpans(C, lc, pts.length ? runsOp(below, tipRuns(pts, d, g), 'or') : below, reach, g.nx, g.pitch);
    if (!left.row.length) break;
    const ls: SpanSet = { row: Array.from(left.row), x0: Array.from(left.x0), x1: Array.from(left.x1) };
    // held within reach + the tip's radius; spaced a little closer, as pixels make every distance a little longer
    pts.push(...coverPoints(ls, g, it < 3 ? SUPPORT_GAP / 2 : 0.85 * reachMm + 0.5 * d, 0));
  }
  return pts.map(([x, y]) => ({ x, y, k, d, for: f }));
}

/**
 * A hole sideways through the thinnest wall of the empty region `cav` of layer R, from inside it to the empty
 * space outside the part: a rod at that layer's height, or null when every wall is thicker than MAX_SIDE_WALL.
 */
function sideHole(R: Runs, cav: SpanSet, g: Grid, k: number, d: number, zc: number): Shape | null {
  const P = layerParts(R, g.nx);
  const outsideAt = (i: number, j: number) => {
    if (j < 0 || j >= g.ny || i < 0 || i >= g.nx) return true;
    for (let q = P.E.start[j]; q < P.E.start[j + 1]; q++) if (P.E.x0[q] <= i && i <= P.E.x1[q]) return P.hl[q] < 0;
    return false;
  };
  // edge pixels of the region, at most ~200 of them
  const edge: [number, number][] = [];
  for (let s = 0; s < cav.row.length; s++) { edge.push([cav.x0[s], cav.row[s]], [cav.x1[s], cav.row[s]]); }
  const step = Math.max(1, Math.floor(edge.length / 200));
  let best: { t: number; a: [number, number]; b: [number, number] } | null = null;
  const maxPx = MAX_SIDE_WALL / g.pitch;
  for (let e = 0; e < edge.length; e += step) {
    const [i0, j0] = edge[e];
    for (let a = 0; a < 16; a++) {
      const dx = Math.cos((a * Math.PI) / 8), dy = Math.sin((a * Math.PI) / 8);
      // out of the cavity, through the wall, to empty space; the wall must be the outside's
      let t = 1, inWall = -1, exit = -1;
      for (; t <= maxPx + 2; t++) {
        const i = Math.round(i0 + dx * t), j = Math.round(j0 + dy * t), sol = solidAt(R, i, j);
        if (inWall < 0) { if (sol) inWall = t; else if (t > 3) break; }
        else if (!sol) { exit = t; break; }
      }
      if (inWall < 0 || exit < 0) continue;
      const ie = Math.round(i0 + dx * exit), je = Math.round(j0 + dy * exit);
      if (!outsideAt(ie, je)) continue;
      const w = exit - inWall;
      if (w > maxPx) continue;
      if (!best || w < best.t) best = { t: w, a: [xOf(g, i0) - dx * (d / 2 + 0.3), yOf(g, j0) - dy * (d / 2 + 0.3)], b: [xOf(g, ie) + dx * 0.4, yOf(g, je) + dy * 0.4] };
    }
  }
  if (!best) return null;
  void k;
  return { t: 'rod', a: [best.a[0], best.a[1], zc], b: [best.b[0], best.b[1], zc], r: d / 2 };
}

/**
 * Step 1 of planning: supports and vertical holes to probe for, and the sideways holes (and refusals) that the
 * layers settle on their own. `layers` must hold every layer of layersNeeded.
 */
export function planRequests(p: PlanIn, layers: Map<number, Runs>) {
  const { run, facts, g, s } = p, reachMm = run.reach;
  const supports: SupportReq[] = [], holes: HoleReq[] = [], side: { shape: Shape; what: 'vent' | 'drain'; for: Fix['for'] }[] = [], skips: Skip[] = [];
  const pads: { shape: Shape; for: Fix['for'] }[] = [], fills: { shapes: Shape[]; volume: number; for: Fix['for'] }[] = [];
  const layer = (k: number) => {
    const R = layers.get(k);
    if (!R) throw new Error(`auto-fix: layer ${k} was not fetched`);
    return R;
  };
  const label = new Map<number, Int32Array>();
  const labels = (k: number) => { let l = label.get(k); if (!l) label.set(k, (l = labelRuns(layer(k), 1).label)); return l; };

  // islands: every piece of them that has nothing under it
  for (const isl of run.issues.islands) {
    if (isl.minor) continue;
    const f: Fix['for'] = { kind: 'island', at: isl.at, layer: isl.start };
    let n = 0;
    for (let o = 0; o < isl.seeds.length; o += 2) {
      const k = isl.seeds[o], c = isl.seeds[o + 1];
      const r = supportsFor(compSpans(layer(k), labels(k), c), g, reachMm, k, TIP_D, f, k > 0 ? layer(k - 1) : emptyRuns(g.ny));
      supports.push(...r); n += r.length;
    }
    if (!n) skips.push({ for: f, why: 'no place found for a support under it' });
  }
  // overhangs: the unsupported pixels of each overhanging piece; faces too flat to build alone are gathered from
  // every overhang (seen from below) and covered together, so neighbouring pieces of one face share their supports
  const slope = spanSet(), slopeK: number[] = [], slopeFor: Fix['for'][] = [], win = slopeWindow(g);
  // each layer's overhanging and too-flat pixels, worked out once for all the pieces on it
  const overOf = new Map<number, ReturnType<typeof overhangSpans>>(), flatOf = new Map<number, ReturnType<typeof slopeSpans>>();
  const over = (k: number) => { let u = overOf.get(k); if (!u) overOf.set(k, (u = overhangSpans(layer(k), labels(k), layer(k - 1), reachMm / g.pitch, g.nx, g.pitch))); return u; };
  const flat = (k: number) => { let v = flatOf.get(k); if (!v) flatOf.set(k, (v = slopeSpans(layer(k), labels(k), layer(k - 1), layer(k - win), slopeReach(g), g.nx, g.pitch))); return v; };
  for (const ov of run.issues.overhangs) {
    if (ov.minor) continue;
    const f: Fix['for'] = { kind: 'overhang', at: ov.at, layer: ov.start };
    for (let o = 0; o < ov.members.length; o += 2) {
      const k = ov.members[o], c = ov.members[o + 1];
      if (k === 0) continue;
      const u = over(k), sp = spanSet();
      for (let q = 0; q < u.row.length; q++) if (u.comp[q] === c) { sp.row.push(u.row[q]); sp.x0.push(u.x0[q]); sp.x1.push(u.x1[q]); }
      supports.push(...supportsFor(sp, g, reachMm, k, TIP_D, f, layer(k - 1)));
      // the face too flat to build alone, less what the reach already leaves hanging
      if (k < win) continue;
      const v = flat(k), vs = spanSet();
      for (let q = 0; q < v.row.length; q++) if (v.comp[q] === c) { vs.row.push(v.row[q]); vs.x0.push(v.x0[q]); vs.x1.push(v.x1[q]); }
      if (!vs.row.length) continue;
      const rest = runsOp(spanRuns(vs, g.ny), spanRuns(sp, g.ny), 'sub');
      for (let j = 0; j < g.ny; j++) for (let q = rest.start[j]; q < rest.start[j + 1]; q++) { slope.row.push(j); slope.x0.push(rest.x0[q]); slope.x1.push(rest.x1[q]); slopeK.push(k); slopeFor.push(f); }
    }
  }
  // a lattice SUPPORT_GAP apart (the face bridges between its nodes), then a tip wherever the face is still farther
  // than the lattice's half-diagonal from one (thin bands, rims); each tip at the layer where the face is at that
  // spot, the nearest face pixel to it
  for (const [x, y] of coverPoints(slope, g, SUPPORT_GAP / Math.SQRT2, SUPPORT_GAP)) {
    const i = (x - g.origin[0]) / g.pitch - 0.5, j = (y - g.origin[1]) / g.pitch - 0.5;
    let best = -1, bd = Infinity, bi = 0;
    for (let s2 = 0; s2 < slope.row.length; s2++) {
      const dy = slope.row[s2] - j, xi = Math.max(slope.x0[s2], Math.min(slope.x1[s2], Math.round(i))), d = Math.hypot(xi - i, dy);
      if (d < bd) { bd = d; best = s2; bi = xi; }
    }
    if (best < 0 || slopeK[best] < 1) continue;
    supports.push({ x: g.origin[0] + (bi + 0.5) * g.pitch, y: g.origin[1] + (slope.row[best] + 0.5) * g.pitch, k: slopeK[best], d: TIP_D, for: slopeFor[best] });
  }
  // weak spots: thicker tips under the downward faces of the piece being pulled
  const S = s.material.strengthGreen, aTip = Math.PI * (WEAK_TIP_D / 2) ** 2;
  for (const w of weakToFix(run)) {
    const f: Fix['for'] = { kind: 'weak', at: w.at, layer: w.peak };
    const need = w.force / TARGET_RATIO - greenHolds(w.neckArea, S) * Math.max(1, w.count);
    const n = Math.max(1, Math.min(MAX_WEAK_TIPS, Math.ceil(need / greenHolds(aTip, S))));
    const ks = weakLayers(w, g);
    // the piece being pulled: from the layer above its neck (the component nearest the neck) up, linked layer to layer
    const kn = ks[0];
    if (kn === undefined) { skips.push({ for: f, why: 'could not find the piece being pulled' }); continue; }
    const pc = nearestSolid(facts[kn], g, w.neckAt);
    if (pc < 0) { skips.push({ for: f, why: 'could not find the piece being pulled' }); continue; }
    const piece = new Map<number, Set<number>>([[kn, new Set([pc])]]);
    for (let k = kn + 1, cur = piece.get(kn)!; k <= ks[ks.length - 1]; k++) {
      const L = facts[k].solidLinks, next = new Set<number>();
      for (let o = 0; o < L.length; o += 3) if (cur.has(L[o + 1])) next.add(L[o]);
      if (!next.size) break;
      piece.set(k, next); cur = next;
    }
    // its downward faces (pixels with nothing directly under them) on the sampled layers, lowest first, until there
    // is room for the tips SUPPORT_GAP apart: short supports, near where the pull goes down
    const down = spanSet(), downK: number[] = [], cells = new Set<number>(), cpx = SUPPORT_GAP / g.pitch;
    for (const k of ks) {
      const own = piece.get(k);
      if (!own || k < 1 || !layers.has(k) || !layers.has(k - 1)) continue;
      const C = layer(k), lab = labels(k), E = complement(layer(k - 1), g.nx);
      for (let j = 0; j < g.ny; j++)
        for (let q = C.start[j], e = E.start[j]; q < C.start[j + 1]; q++) {
          if (!own.has(lab[q])) continue;
          while (e < E.start[j + 1] && E.x1[e] < C.x0[q]) e++;
          for (let e2 = e; e2 < E.start[j + 1] && E.x0[e2] <= C.x1[q]; e2++) {
            const a = Math.max(C.x0[q], E.x0[e2]), z = Math.min(C.x1[q], E.x1[e2]);
            if (a <= z) {
              down.row.push(j); down.x0.push(a); down.x1.push(z); downK.push(k);
              for (let x = a; x <= z; x += Math.max(1, Math.floor(cpx / 2))) cells.add(Math.floor(j / cpx) * 1e6 + Math.floor(x / cpx));
            }
          }
        }
      if (cells.size >= 2 * n || down.row.length > 20000) break;
    }
    if (!down.row.length) { skips.push({ for: f, why: 'the piece being pulled has no downward face to put a support under' }); continue; }
    // points spread over those faces, on the faces marked to face the plate first; each support starts at the layer
    // its point came from
    const fav = p.prefer ? spansWhere(down, downK, g, p.prefer) : null;
    const pts = fav?.row.length ? spreadPoints(fav, g, n, SHAFT_D) : [];
    if (pts.length < n) pts.push(...spreadPoints(down, g, n - pts.length, SHAFT_D, pts, SHAFT_D));
    for (const [x, y] of pts) {
      const i = Math.floor((x - g.origin[0]) / g.pitch), j = Math.floor((y - g.origin[1]) / g.pitch);
      let k = downK[0];
      for (let s2 = 0; s2 < down.row.length; s2++) if (down.row[s2] === j && down.x0[s2] <= i && i <= down.x1[s2]) { k = downK[s2]; break; }
      supports.push({ x, y, k, d: WEAK_TIP_D, for: f });
    }
  }
  // cups and traps: a hole through the floor (or sideways) at the bottom; traps also a vent up through the top
  const bottomHole = (kind: 'cup' | 'trap', at: At, start: number, seeds: number[], what: 'vent' | 'drain', members?: number[]) => {
    const f: Fix['for'] = { kind, at, layer: start };
    const sideways = p.tries(kind, at) > 0;
    // the cup filled in, for when no hole can be drilled
    const fl = members && s.fillCups !== false ? cupFill(g, members, layer, (k, hh) => holeSpans(layer(k), g.nx, hh)) : null;
    const fillShapes = fl && 'shapes' in fl ? fl.shapes : null;
    const fillWhy = fl && 'why' in fl ? `; not filled in: ${fl.why}` : members && s.fillCups === false ? ' (filling cups in is off in Analysis)' : '';
    for (let o = 0; o < seeds.length; o += 2) {
      const k = seeds[o], cav = holeSpans(layer(k), g.nx, seeds[o + 1]), c = innermost(cav, g);
      if (!c) continue;
      const d = Math.min(HOLE_D, 2 * c.r * 0.8);
      // sideways, a little above the floor: the region there that holds the bottom's innermost point
      const ks = Math.min(g.nLayers - 1, k + Math.ceil((HOLE_D / 2 + 0.15) / g.layerHeight));
      const R = layer(ks), P = layerParts(R, g.nx);
      const i = Math.floor((c.x - g.origin[0]) / g.pitch), j = Math.floor((c.y - g.origin[1]) / g.pitch);
      let hh = -2;
      for (let q = P.E.start[j]; q < P.E.start[j + 1]; q++) if (P.E.x0[q] <= i && i <= P.E.x1[q]) hh = P.hl[q];
      // level with the floor: the hole must open the cup's very first layer, so it dips 0.3 r into the floor
      const ds = Math.max(HOLE_MIN_D, Math.min(HOLE_D, d)), zc = g.z0 + (k + 0.5) * g.layerHeight + 0.7 * ds / 2;
      const sh = hh >= 0 ? sideHole(R, compSpans(P.E, P.hl, hh), g, ks, ds, zc) : null;
      if (!sideways && d >= HOLE_MIN_D) { holes.push({ x: c.x, y: c.y, k, up: false, d, for: f, what, alt: sh, fill: fillShapes, fillWhy }); return; }
      if (sh) { side.push({ shape: sh, what, for: f }); return; }
    }
    if (fl && 'shapes' in fl) { fills.push({ shapes: fl.shapes, volume: fl.volume, for: f }); return; }
    skips.push({ for: f, why: (sideways ? 'the hole through its floor did not open it, and no wall is thin enough to drill sideways' : 'no room for a hole and no wall thin enough to drill')
      + fillWhy });
  };
  // a cup that ends as a trap gets the trap's drain; minor cups are left
  for (const c of fixCups(run)) bottomHole('cup', c.at, c.start, c.seeds, 'vent', c.members);
  for (const t of run.issues.traps) {
    bottomHole('trap', t.at, t.start, t.seeds, 'drain');
    for (let o = 0; o < t.tops.length; o += 2) {
      const k = t.tops[o], c = innermost(holeSpans(layer(k), g.nx, t.tops[o + 1]), g);
      if (c && 2 * c.r * 0.8 >= HOLE_MIN_D) { holes.push({ x: c.x, y: c.y, k, up: true, d: Math.min(HOLE_D, 2 * c.r * 0.8), for: { kind: 'trap', at: t.at, layer: t.start }, what: 'vent' }); break; }
    }
  }
  // plate grip: a raft under the body's feet, big enough that the grip holds its worst layer
  for (const p of run.loads.grip) {
    if (p.ratio < AT_RISK) continue;
    const f: Fix['for'] = { kind: 'grip', at: p.at, layer: p.layer };
    const need = p.force / (PLATE_GRIP * TARGET_RATIO), own = new Set(p.comps), C = layer(0), lab = labels(0), pts: number[] = [];
    for (let j = 0; j < g.ny; j++)
      for (let q = C.start[j]; q < C.start[j + 1]; q++)
        if (own.has(lab[q])) for (const i of [C.x0[q], C.x1[q]]) for (const dy of [0, 1]) pts.push(g.origin[0] + (i + (i === C.x1[q] ? 1 : 0)) * g.pitch, g.origin[1] + (j + dy) * g.pitch);
    const hull0 = convexHull(pts);
    if (hull0.length < 6) { skips.push({ for: f, why: 'could not find where the part meets the plate' }); continue; }
    let m = RAFT_MARGIN;
    while (m <= RAFT_MAX_MARGIN && polyArea(grownHull(hull0, m)) < need) m += 0.5;
    if (m > RAFT_MAX_MARGIN) { skips.push({ for: f, why: `it would need a raft over ${mm2(need)} mm²: lift slower, or print it on the plate` }); continue; }
    // its holes kept clear of the feet (a sample of their outline points)
    const feet: [number, number][] = [];
    for (let i = 0; i < pts.length; i += 2 * Math.max(1, Math.floor(pts.length / 4000))) feet.push([pts[i], pts[i + 1]]);
    pads.push({ shape: raftShape(grownHull(hull0, m), feet), for: f });
  }
  return { supports, holes, side, pads, fills, skips };
}

/** Step 2: the column probe for the requests (support footprints below, holes' floors and ceilings). */
export function columnQueries(supports: SupportReq[], holes: HoleReq[]) {
  return packQueries([
    // a support lands where its own axis meets something (a shaft brushing a neighbour just joins it)
    ...supports.map((r) => ({ x: r.x, y: r.y, r: 0, k: r.k })),
    ...holes.map((h) => ({ x: h.x, y: h.y, r: 0, k: h.k })),
  ]);
}

/**
 * A support from face layer k down to layer L (−1: the plate): a tip of diameter d touching the face, a shaft,
 * and a foot on the plate or a tip into the part below. With `ball`, the tip ends at the face in a ball of its
 * own diameter, half sunk into the part; without, it reaches a little into the face's layer. Its bottom reaches
 * into layer L, so the slicer joins both.
 */
export function supportShapes(g: Grid, x: number, y: number, k: number, L: number, d: number, ball = false): Shape[] {
  const h = g.layerHeight, top = g.z0 + (ball ? k : k + 0.3) * h, onPlate = L < 0;
  const bot = onPlate ? 0 : g.z0 + (L + 0.4) * h, H = top - bot, rt = d / 2, rs = Math.max(rt, SHAFT_D / 2);
  if (H <= 0) return [];
  const shapes: Shape[] = ball ? [{ t: 'ball', c: [x, y, top], r: rt }] : [];
  if (H < 2 * h || rs === rt) return [...shapes, { t: 'cone', x, y, z0: bot, z1: top, r0: rs, r1: rt }];
  const cone = Math.min(CONE_L, H * 0.4);
  shapes.push({ t: 'cone', x, y, z0: top - cone, z1: top, r0: rs, r1: rt });
  let shaftBot = bot;
  if (onPlate) {
    const fh = Math.min(FOOT_H, H * 0.2);
    shapes.push({ t: 'cone', x, y, z0: 0, z1: fh, r0: FOOT_D / 2, r1: rs });
    shaftBot = fh;
  } else {
    const c2 = Math.min(CONE_L, H * 0.4);
    shapes.push({ t: 'cone', x, y, z0: bot, z1: bot + c2, r0: rt, r1: rs });
    shaftBot = bot + c2;
  }
  if (top - cone > shaftBot) shapes.push({ t: 'cone', x, y, z0: shaftBot, z1: top - cone, r0: rs, r1: rs });
  return shapes;
}

/** The empty height under support request i's face, mm: down to the part, or to the plate. */
const gapUnder = (g: Grid, r: SupportReq, L: number) => (L < 0 ? g.z0 + r.k * g.layerHeight : (r.k - L - 1) * g.layerHeight);
/** Can request i's tip end in a ball? The part over the contact must be thicker than the ball reaches into it. */
const ballFits = (g: Grid, r: SupportReq, hits: ColumnHits, i: number) => (hits.emptyAbove[i] - r.k) * g.layerHeight >= r.d / 2 + g.layerHeight;

/** The supports whose face is too close above the part (or plate) for one straight down. */
export const shortSupports = (g: Grid, plan: { supports: SupportReq[] }, hits: ColumnHits) =>
  plan.supports.flatMap((r, i) => (gapUnder(g, r, hits.solidBelow[i]) < MIN_SUPPORT_L ? [i] : []));
/**
 * Landing this low counts as standing on the plate (mm): a raft the model came with (a pre-supported download, 1–2 mm
 * thick), or another support's foot.
 */
export const BASE_Z = 2;
/** Does a support landing at layer L (−1: the plate) stand on the plate, or on what lies flat on it? */
export const atBase = (g: Grid, L: number) => L < 0 || g.z0 + (L + 1) * g.layerHeight <= BASE_Z + 1e-6;

/** The supports that would stand on the part (with room for one straight down): worth tilting to the plate. */
export const onPartSupports = (g: Grid, plan: { supports: SupportReq[] }, hits: ColumnHits) =>
  plan.supports.flatMap((r, i) => (!atBase(g, hits.solidBelow[i]) && gapUnder(g, r, hits.solidBelow[i]) >= MIN_SUPPORT_L ? [i] : []));

/** A tilted tip: from joint j (on top of a shaft) up to contact c at the face, landing at layer L (−1: plate). */
export interface Bend { j: Vec3; c: Vec3; L: number; deg: number; len: number }
interface BendCand { i: number; j: Vec3; c: Vec3; deg: number; len: number; q0: number; nq: number }

/**
 * Step 2b: for each short support, tilted tips from every direction, tilt and length, as column queries: the tip's
 * path in short stretches (each must be clear of the part, its radius plus BEND_CLEAR around it, over its own
 * layers), then the shaft straight down from the joint (where anything within the shaft's radius stops it).
 */
export function bendQueries(g: Grid, plan: { supports: SupportReq[] }, short: number[], lengths = BEND_L, floor?: (i: number) => number) {
  const h = g.layerHeight, list: { x: number; y: number; r: number; k: number; kMin: number }[] = [], cands: BendCand[] = [];
  const layerOf = (z: number) => Math.floor((z - g.z0) / h);
  for (const i of short) {
    const r = plan.supports[i], rt = r.d / 2, rs = Math.max(rt, SHAFT_D / 2), c: Vec3 = [r.x, r.y, g.z0 + r.k * h];
    for (const deg of BEND_DEG)
      for (const len of lengths)
        for (let a = 0; a < BEND_DIRS; a++) {
          const th = (deg * Math.PI) / 180, ph = (2 * Math.PI * a) / BEND_DIRS;
          const u: Vec3 = [Math.sin(th) * Math.cos(ph), Math.sin(th) * Math.sin(ph), Math.cos(th)];
          const j: Vec3 = [c[0] - len * u[0], c[1] - len * u[1], c[2] - len * u[2]];
          // the shaft needs room for its foot, and the tip must stay on the screen
          if (j[2] < FOOT_H + rs) continue;
          const q0 = list.length, n = Math.max(2, Math.ceil((len * u[2]) / 0.15));
          for (let m = 0; m < n; m++) {
            const t0 = (len * m) / n, t1 = (len * (m + 1)) / n, tm = (t0 + t1) / 2;
            const rad = rt + ((rs - rt) * t1) / len + ((t1 - t0) * Math.sin(th)) / 2 + BEND_CLEAR;
            const zTop = c[2] - t0 * u[2], zBot = c[2] - t1 * u[2] - (m === n - 1 ? rs : 0);
            // with `floor` (the top of what lies straight under the contact, mm): near the contact the face itself is
            // within reach. A face that needs support slopes at most SLOPE_DEG, so anything no lower than that slope
            // allows, out to this stretch's far side, may be the face, and only what lies below it counts (further
            // out the tip has dropped below the face, and all of it counts); but never what is under the contact
            const face = floor ? Math.max(c[2] - FACE_DROP * (tm * Math.sin(th) + rad), floor(i) + rt + BEND_CLEAR) : Infinity;
            list.push({ x: c[0] - tm * u[0], y: c[1] - tm * u[1], r: rad, k: Math.min(r.k, layerOf(zTop) + 1, layerOf(face) + 1), kMin: Math.max(0, layerOf(zBot)) });
          }
          list.push({ x: j[0], y: j[1], r: rs, k: layerOf(j[2] - rs), kMin: 0 });
          cands.push({ i, j, c, deg, len, q0, nq: list.length - q0 });
        }
  }
  return { cands, q: packQueries(list) };
}

/**
 * The tilted tip chosen for each support (by index), from the probe of bendQueries: a clear path whose shaft
 * lands on the plate (or on a raft on it, atBase) before one landing on the part (support marks stay off the
 * part), and of those on the part one landing on a face marked to face the plate (`prefer`), then the least tilt,
 * then the shortest tip. Supports in `plateOnly` take a tilted tip only to reach the plate.
 */
export function pickBends(g: Grid, b: ReturnType<typeof bendQueries>, hits: ColumnHits, plateOnly: Set<number> = new Set(), prefer?: Prefer): Map<number, Bend> {
  const best = new Map<number, { s: number; bend: Bend }>();
  for (const cd of b.cands) {
    let clear = true;
    for (let q = cd.q0; q < cd.q0 + cd.nq - 1 && clear; q++) clear = hits.solidBelow[q] < 0;
    if (!clear) continue;
    const L = hits.solidBelow[cd.q0 + cd.nq - 1], base = atBase(g, L);
    if (!base && plateOnly.has(cd.i)) continue;
    const s = (base ? 0 : prefer?.(cd.j[0], cd.j[1], g.z0 + (L + 1) * g.layerHeight) ? 500 : 1000) + cd.deg + cd.len;
    const o = best.get(cd.i);
    if (!o || s < o.s) best.set(cd.i, { s, bend: { j: cd.j, c: cd.c, L, deg: cd.deg, len: cd.len } });
  }
  return new Map([...best].map(([i, o]) => [i, o.bend]));
}

/** A support standing beside the face, its tip tilted up to it: shaft and foot (or base), joint, tip, ball. */
export function bentShapes(g: Grid, b: Bend, d: number, ball: boolean): Shape[] {
  const h = g.layerHeight, rt = d / 2, rs = Math.max(rt, SHAFT_D / 2), [x, y, zj] = b.j;
  const bot = b.L < 0 ? 0 : g.z0 + (b.L + 0.4) * h, H = zj - bot, out: Shape[] = [];
  if (H > 0) {
    if (b.L < 0) {
      const fh = Math.min(FOOT_H, H * 0.5);
      out.push({ t: 'cone', x, y, z0: 0, z1: fh, r0: FOOT_D / 2, r1: rs });
      if (zj > fh) out.push({ t: 'cone', x, y, z0: fh, z1: zj, r0: rs, r1: rs });
    } else {
      const c2 = Math.min(CONE_L, H * 0.6);
      out.push({ t: 'cone', x, y, z0: bot, z1: bot + c2, r0: rt, r1: rs });
      if (zj > bot + c2) out.push({ t: 'cone', x, y, z0: bot + c2, z1: zj, r0: rs, r1: rs });
    }
  }
  out.push({ t: 'ball', c: b.j, r: rs });
  // without a ball the tip runs on a little into the face's layer
  const u = [b.c[0] - b.j[0], b.c[1] - b.j[1], b.c[2] - b.j[2]], ext = ball ? 0 : (0.3 * h) / (u[2] / b.len);
  const end: Vec3 = [b.c[0] + (u[0] / b.len) * ext, b.c[1] + (u[1] / b.len) * ext, b.c[2] + (u[2] / b.len) * ext];
  out.push({ t: 'rod', a: b.j, b: end, r: rs, r1: rt });
  if (ball) out.push({ t: 'ball', c: b.c, r: rt });
  return out;
}

/** Step 3: fixes from the requests and what the probe found (and the tilted tips found for short supports). */
export function buildFixes(g: Grid, plan: ReturnType<typeof planRequests>, hits: ColumnHits, nextId: number, round: number, s?: ResinSettings, bends?: Map<number, Bend>): { fixes: Fix[]; skips: Skip[] } {
  const fixes: Fix[] = [], skips = [...plan.skips], h = g.layerHeight, short = new Set<string>();
  plan.supports.forEach((r, i) => {
    const L = hits.solidBelow[i], ball = ballFits(g, r, hits, i);
    const gap = gapUnder(g, r, L);
    if (gap < MIN_SUPPORT_L) {
      const b = bends?.get(i);
      if (b) { fixes.push({ id: nextId++, op: 'add', what: 'support', shapes: bentShapes(g, b, r.d, ball), for: r.for, round, on: true }); return; }
      const key = `${r.for.kind}|${r.for.layer}|${r.for.at.join(',')}`;
      if (short.has(key)) return;
      short.add(key);
      const fills = s && L >= 0 && gap <= bleedDepth(s, r.k, g.nLayers);
      skips.push({ for: r.for, why: `the gap under it is only ${gap.toFixed(2)} mm, too short for a support (auto-fix makes none under ${MIN_SUPPORT_L} mm), and a tilted tip finds no room to reach it from the side${
        fills ? ': light bleeding through fills a gap this thin, so it fuses to the part below instead'
          : L < 0 ? ': raise the part further off the plate' : ': close the gap in the model, or leave it to hang'}` });
      return;
    }
    const b = L >= 0 ? bends?.get(i) : undefined;
    const shapes = b ? bentShapes(g, b, r.d, ball) : supportShapes(g, r.x, r.y, r.k, L, r.d, ball);
    if (shapes.length) fixes.push({ id: nextId++, op: 'add', what: 'support', shapes, for: r.for, round, on: true });
  });
  const off = plan.supports.length;
  plan.holes.forEach((r, i) => {
    const zFrom = g.z0 + (r.k + 0.5) * h;
    // down: to the first empty layer under the floor; up: to the first empty layer over the ceiling
    const to = r.up ? hits.emptyAbove[off + i] : hits.emptyBelow[off + i];
    const ok = r.up || to >= 0;
    // up through the print's top layer: out past it
    const zTo = r.up && to >= g.nLayers ? g.z0 + g.nLayers * h + 0.3 : g.z0 + (to + 0.5) * h;
    if (!ok || Math.abs(zTo - zFrom) > MAX_DRILL) {
      if (r.alt) { fixes.push({ id: nextId++, op: 'cut', what: r.what, shapes: [r.alt], for: r.for, round, on: true }); return; }
      if (r.fill) { fixes.push({ id: nextId++, op: 'add', what: 'fill', shapes: r.fill, for: r.for, round, on: true }); return; }
      skips.push({ for: r.for, why: (r.up ? 'its ceiling is too thick to drill' : ok ? 'its floor is too thick to drill, and no wall is thin enough to drill sideways'
        : `its floor sits on the plate, and every wall is thicker than ${MAX_SIDE_WALL} mm to drill sideways`) + (r.fillWhy ?? '') });
      return;
    }
    fixes.push({ id: nextId++, op: 'cut', what: r.what, shapes: [{ t: 'rod', a: [r.x, r.y, Math.min(zFrom, zTo)], b: [r.x, r.y, Math.max(zFrom, zTo)], r: r.d / 2 }], for: r.for, round, on: true });
  });
  for (const sd of plan.side) fixes.push({ id: nextId++, op: 'cut', what: sd.what, shapes: [sd.shape], for: sd.for, round, on: true });
  for (const pd of plan.pads) fixes.push({ id: nextId++, op: 'add', what: 'raft', shapes: [pd.shape], for: pd.for, round, on: true });
  for (const fl of plan.fills) fixes.push({ id: nextId++, op: 'add', what: 'fill', shapes: fl.shapes, for: fl.for, round, on: true });
  return { fixes, skips };
}

/**
 * A raft whose outline at the plate is the convex polygon `base`: flaring out to its top, with holes where they keep
 * RAFT_HOLE_CLEAR from every point of `feet` and the edge, at least RAFT_HOLE_GAP apart, roomiest spots first.
 */
export function raftShape(base: number[], feet: [number, number][]): Shape {
  const P = convexHull(base), n = P.length / 2, holes: [number, number, number, number][] = [];
  // inside the outline by at least the hole's radius at the plate and a wall: distance to each edge, the outline anticlockwise
  const inset = (x: number, y: number) => {
    let d = Infinity;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n, ex = P[2 * j] - P[2 * i], ey = P[2 * j + 1] - P[2 * i + 1], l = Math.hypot(ex, ey) || 1;
      d = Math.min(d, ((x - P[2 * i]) * ey - (y - P[2 * i + 1]) * ex) / -l);
    }
    return d;
  };
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < P.length; i += 2) { x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); }
  const cand: [number, number, number][] = [], step = 0.5;
  // feet bucketed, for the nearest-foot distance
  const B = new Map<number, [number, number][]>(), bk = (x: number, y: number) => Math.floor(x / 4) * 100003 + Math.floor(y / 4);
  for (const f of feet) { const k = bk(f[0], f[1]); (B.get(k) ?? B.set(k, []).get(k)!).push(f); }
  const nearFoot = (x: number, y: number) => {
    let d = Infinity;
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++) for (const f of B.get(bk(x + 4 * a, y + 4 * b)) ?? []) d = Math.min(d, Math.hypot(f[0] - x, f[1] - y));
    return d;
  };
  for (let y = y0; y <= y1; y += step) for (let x = x0; x <= x1; x += step) {
    if (inset(x, y) < RAFT_HOLE_R0 + 0.8) continue;
    const d = nearFoot(x, y);
    if (d >= RAFT_HOLE_CLEAR) cand.push([x, y, Math.min(d, 8)]);
  }
  cand.sort((a, b) => b[2] - a[2]);
  for (const [x, y] of cand) if (holes.every((h) => Math.hypot(h[0] - x, h[1] - y) >= RAFT_HOLE_GAP)) holes.push([x, y, RAFT_HOLE_R0, RAFT_HOLE_R1]);
  return { t: 'slab', pts: P, z0: 0, z1: RAFT_H, grow: RAFT_GROW, holes };
}

/** Where a support stands on the plate: the centre of its foot, or null when it stands on the part. */
export function footOf(f: Fix): [number, number] | null {
  if (f.what !== 'support' || !f.on) return null;
  for (const s of f.shapes) if (s.t === 'cone' && s.z0 <= 0 && s.r0 > s.r1) return [s.x, s.y];
  return null;
}

/**
 * Rafts under the supports standing on the plate: feet within RAFT_JOIN of each other share one, the convex outline
 * of their feet grown by RAFT_EDGE at the plate.
 */
export function supportRafts(fixes: Fix[]): { shape: Shape; at: At }[] {
  const feet = fixes.map(footOf).filter((p): p is [number, number] => !!p);
  if (!feet.length) return [];
  // single-linkage groups, through a grid of RAFT_JOIN cells
  const par = feet.map((_, i) => i), find = (i: number): number => (par[i] === i ? i : (par[i] = find(par[i])));
  const cell = new Map<string, number[]>(), ck = (x: number, y: number) => `${Math.floor(x / RAFT_JOIN)},${Math.floor(y / RAFT_JOIN)}`;
  feet.forEach(([x, y], i) => (cell.get(ck(x, y)) ?? cell.set(ck(x, y), []).get(ck(x, y))!).push(i));
  feet.forEach(([x, y], i) => {
    for (let a = -1; a <= 1; a++) for (let b = -1; b <= 1; b++)
      for (const j of cell.get(ck(x + a * RAFT_JOIN, y + b * RAFT_JOIN)) ?? []) if (j < i && Math.hypot(feet[j][0] - x, feet[j][1] - y) <= RAFT_JOIN) par[find(i)] = find(j);
  });
  const groups = new Map<number, [number, number][]>();
  feet.forEach((p, i) => (groups.get(find(i)) ?? groups.set(find(i), []).get(find(i))!).push(p));
  return [...groups.values()].map((g) => {
    const cx = g.reduce((a, p) => a + p[0], 0) / g.length, cy = g.reduce((a, p) => a + p[1], 0) / g.length;
    return { shape: raftShape(grownHull(g.flat(), RAFT_EDGE), g), at: [cx, cy, 0] as At };
  });
}

const mm2 = (a: number) => Math.round(a).toLocaleString('en-US');
/** Convex hull of points (x, y pairs), anticlockwise, as x, y pairs. */
export function convexHull(pts: number[]): number[] {
  const P: [number, number][] = [];
  for (let i = 0; i < pts.length; i += 2) P.push([pts[i], pts[i + 1]]);
  P.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (P.length < 3) return P.flat();
  const cr = (o: number[], a: number[], b: number[]) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]);
  const lo: [number, number][] = [], hi: [number, number][] = [];
  for (const p of P) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], p) <= 0) lo.pop(); lo.push(p); }
  for (let i = P.length - 1; i >= 0; i--) { const p = P[i]; while (hi.length >= 2 && cr(hi[hi.length - 2], hi[hi.length - 1], p) <= 0) hi.pop(); hi.push(p); }
  return [...lo.slice(0, -1), ...hi.slice(0, -1)].flat();
}
/** Area of a polygon (x, y pairs). */
export function polyArea(P: number[]): number {
  let a = 0;
  for (let i = 0; i < P.length; i += 2) { const j = (i + 2) % P.length; a += P[i] * P[j + 1] - P[j] * P[i + 1]; }
  return Math.abs(a) / 2;
}
/** A convex hull grown by m all round (its corners rounded with 8 points each). */
function grownHull(H: number[], m: number): number[] {
  const pts: number[] = [];
  for (let i = 0; i < H.length; i += 2) for (let q = 0; q < 8; q++) pts.push(H[i] + m * Math.cos((q * Math.PI) / 4), H[i + 1] + m * Math.sin((q * Math.PI) / 4));
  return convexHull(pts);
}
