// What the layers say together: islands, overhangs, suction cups and resin traps.
//
// Each check links the per-layer components across layers (union-find), walking up from the plate the way the
// print grows, so every verdict uses only what has been printed by then:
// - a solid component is floating when nothing printed so far joins it to the plate (an island: it is held only
//   by the film until something reaches it);
// - a cured pixel overhangs when no pixel of the layer below lies within the overhang reach;
// - an enclosed empty region is a suction cup at a layer when the empty space printed so far does not join it to
//   the open vat: closed toward the plate, open toward the film;
// - an enclosed void that is still sealed when the print ends is a resin trap.
import { strutThickness } from './cure';
import type { Grid, LayerFacts } from './layerscan';
import { RELEASE } from './resins';
import type { ResinSettings } from './types';

/**
 * How far (mm) a fresh layer may reach out past the layer below without support. The overhanging strip is a
 * cantilever of thickness t, loaded by the film's peel stress σ as it lifts. Nothing is under it, so it is as
 * thick as the well-cured part of the cure depth, but at least the layer (see strutThickness). It fails when its
 * root bending stress, 3σL²/t², reaches the layer's bending strength S (strengthLayer, not a tip contact's), and it sags more than a layer when its tip
 * deflection, 1.5σL⁴/(E t³), passes t. The reach is the shorter of those two lengths.
 */
export function overhangReach(s: ResinSettings) {
  const t = strutThickness(s), sig = RELEASE[s.release].peelStress, m = s.material;
  return t * Math.min(Math.sqrt((m.strengthLayer ?? m.strengthGreen) / (3 * sig)), (m.eGreen / (1.5 * sig)) ** 0.25);
}

/** Below these sizes a finding is mesh noise or too small to matter (mm², mm³). */
export const MIN_ISLAND_AREA = 0.04;
/** Islands reached within this many layers usually get pulled into the next layer, at most leaving a blemish. */
export const MINOR_ISLAND_LAYERS = 2;
/**
 * An island that the part reaches, with less than this floating (mm³, about a 1 mm cube), is minor too: the tip of
 * a pin or a fine detail that may come out a little short or rough. Judged by volume, not area, so a thin spike
 * that floats for millimetres (and is lost) still counts.
 */
export const MINOR_ISLAND_VOLUME = 1;
export const MIN_OVERHANG_AREA = 0.05;
/**
 * An overhang whose hanging area, summed over its layers, is under this (mm²) is minor: a fringe of a few pixels
 * (about 1 × 1 mm in all) that sags or roughens a little, no more. Summed, not per layer, so a wide face
 * that builds a thin strip at a time still counts in full. Minor overhangs are listed last and left by auto-fix.
 */
export const MINOR_OVERHANG_AREA = 1;
export const MIN_CUP_AREA = 2;
/**
 * A cup whose suction pulls on the part over less than this (mm²) is minor: at CUP_PRESSURE that is under 1 N, and
 * its pull still goes into the peel loads, so a piece it would break shows there as a weak spot. Blueprint's
 * Printability, on the same models, passed over cups of 2–13 mm² and listed one of about 20–30 mm² and up.
 * A cup that starts on the plate (a hole through a raft) is minor at any size: everything under it is the plate or
 * stands on it (the raft's walls, a support's foot), so its suction loads the plate grip, which the peel check
 * covers, and can tear nothing off. Its size would only measure how its walls taper and what stands in it.
 */
export const MINOR_CUP_AREA = 15;
export const MIN_TRAP_VOLUME = 1;

/** A place in plate mm. */
export type At = [number, number, number];

export interface Island {
  kind: 'island';
  /** first and last layer it floats on */
  start: number;
  end: number;
  /** the layer where it joins the part, or null when it never does */
  attached: number | null;
  /** largest cross-section while floating, mm² */
  area: number;
  /** what floats before the part reaches it (all of it, if never), mm³ */
  volume: number;
  /** reached within MINOR_ISLAND_LAYERS layers, or with less than MINOR_ISLAND_VOLUME floating */
  minor: boolean;
  at: At;
  /** (layer, component) of each piece of it with nothing under it: where it needs holding */
  seeds: number[];
}
export interface Overhang {
  kind: 'overhang';
  start: number;
  end: number;
  /** the layer with the most unsupported area, and that area, mm² */
  peak: number;
  area: number;
  /** unsupported area summed over its layers, mm² */
  total: number;
  at: At;
  /** (layer, component) of each overhanging piece */
  members: number[];
  /** total under MINOR_OVERHANG_AREA */
  minor: boolean;
}
export interface Cup {
  kind: 'cup';
  start: number;
  end: number;
  /** largest opening against the film, mm² */
  area: number;
  /** the layer where it opens to the vat, or null */
  vented: number | null;
  /** closed over at the top and never vented: it ends as a resin trap */
  sealed: boolean;
  at: At;
  /** (layer, hole) of its bottom: its first layer's empty regions */
  seeds: number[];
  /** (layer, hole) of every layer while it is closed toward the plate */
  members: number[];
  /**
   * Its floor on the plate, mm² (0 when the part is its floor). The plate takes the suction over that floor: a
   * hole through a raft pulls the film toward the plate, not on the part.
   */
  plateFloor: number;
  /** the most area its suction pulls the part by, in any layer, mm² (its opening less the floor on the plate) */
  pull: number;
  /** starts on the plate (a raft hole), or pulls on the part over less than MINOR_CUP_AREA */
  minor: boolean;
}
export interface Trap {
  kind: 'trap';
  start: number;
  end: number;
  /** mm³ */
  volume: number;
  at: At;
  /** (layer, hole) of its bottom and of its top */
  seeds: number[];
  tops: number[];
}
export type Issue = Island | Overhang | Cup | Trap;

export interface ResinIssues {
  islands: Island[];
  overhangs: Overhang[];
  cups: Cup[];
  traps: Trap[];
  /** per layer, mm²: cured, overhanging, floating, open suction-cup area */
  perLayer: { area: Float64Array; unsupported: Float64Array; floating: Float64Array; cupArea: Float64Array };
  /**
   * Per layer, per component (numbered as layerscan numbers them): 1 if the solid floats; for holes 1 a suction
   * cup at that layer, 2 part of a resin trap (3 both). For colouring the Layers view.
   */
  solidFlags: Uint8Array[];
  holeFlags: Uint8Array[];
  /**
   * Per layer, per component, 1 where it belongs only to minor issues (or ones too small to list): a minor island's
   * pieces, a minor overhang's, a minor cup's holes. The Layers view leaves them uncoloured unless asked for all.
   */
  quietSolid: Uint8Array[];
  quietHole: Uint8Array[];
  /** per layer, per hole: the area (mm²) a cup's suction pulls the part by there (0 for holes open to the vat) */
  cupPull: Float32Array[];
}

/**
 * The solid of layer 0 standing inside hole h (a support's foot in a hole through a raft), pixels: pieces other
 * than the one around it whose box lies within the hole's box. They stand on the plate, so they are floor the
 * plate holds. (A piece touching the ring is part of the ring, and the hole is that much smaller.)
 */
function enclosedOnPlate(f: LayerFacts, h: number) {
  const B = f.hole.box, S = f.solid.box, own = f.holeOwner[h];
  let a = 0;
  for (let s = 0; s < f.solid.n; s++)
    if (s !== own && S[4 * s] > B[4 * h] && S[4 * s + 1] > B[4 * h + 1] && S[4 * s + 2] < B[4 * h + 2] && S[4 * s + 3] < B[4 * h + 3]) a += f.solid.area[s];
  return a;
}

class DSU {
  par: Int32Array;
  constructor(n: number) { this.par = Int32Array.from({ length: n }, (_, i) => i); }
  find(a: number) { const p = this.par; while (p[a] !== a) { p[a] = p[p[a]]; a = p[a]; } return a; }
  union(a: number, b: number) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.par[Math.max(ra, rb)] = Math.min(ra, rb); }
}

export function findIssues(facts: LayerFacts[], g: Grid): ResinIssues {
  const n = facts.length, px2 = g.pitch * g.pitch, h = g.layerHeight;
  const at = (sx: number, sy: number, a: number, k: number): At =>
    [g.origin[0] + (sx / a) * g.pitch, g.origin[1] + (sy / a) * g.pitch, g.z0 + (k + 0.5) * h];
  // global node numbers: solids, then holes
  const sBase = new Int32Array(n + 1), hBase = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) { sBase[k + 1] = sBase[k] + facts[k].solid.n; hBase[k + 1] = hBase[k] + facts[k].hole.n; }
  const nS = sBase[n], nH = hBase[n];
  const perLayer = { area: new Float64Array(n), unsupported: new Float64Array(n), floating: new Float64Array(n), cupArea: new Float64Array(n) };
  const solidFlags = facts.map((f) => new Uint8Array(f.solid.n));
  const holeFlags = facts.map((f) => new Uint8Array(f.hole.n));

  // ---- islands: joined to the plate by what is printed so far?
  const PLATE = nS, toPlate = new DSU(nS + 1), floatSet = new DSU(nS);
  for (let k = 0; k < n; k++) {
    const f = facts[k];
    perLayer.area[k] = f.px * px2;
    if (k === 0) for (let c = 0; c < f.solid.n; c++) toPlate.union(sBase[0] + c, PLATE);
    const L = f.solidLinks;
    for (let o = 0; o < L.length; o += 3) toPlate.union(sBase[k] + L[o], sBase[k - 1] + L[o + 1]);
    // joined through a gap that fills in: the cure-through bonds it to the piece a few layers down
    const FL = f.fuseLinks;
    if (FL) for (let o = 0; o < FL.length; o += 4) if (k - FL[o + 1] >= 0) toPlate.union(sBase[k] + FL[o], sBase[k - FL[o + 1]] + FL[o + 2]);
    const plateRoot = toPlate.find(PLATE);
    for (let c = 0; c < f.solid.n; c++) if (toPlate.find(sBase[k] + c) !== plateRoot) { solidFlags[k][c] = 1; perLayer.floating[k] += f.solid.area[c] * px2; }
    for (let o = 0; o < L.length; o += 3)
      if (solidFlags[k][L[o]] && solidFlags[k - 1][L[o + 1]]) floatSet.union(sBase[k] + L[o], sBase[k - 1] + L[o + 1]);
  }
  const islandOf = new Map<number, Island>();
  for (let k = 0; k < n; k++) {
    const f = facts[k], linked = new Uint8Array(f.solid.n);
    for (let o = 0; o < f.solidLinks.length; o += 3) linked[f.solidLinks[o]] = 1;
    for (let c = 0; c < f.solid.n; c++) {
      if (!solidFlags[k][c]) continue;
      const root = floatSet.find(sBase[k] + c), a = f.solid.area[c] * px2;
      let isl = islandOf.get(root);
      if (!isl) islandOf.set(root, (isl = { kind: 'island', start: k, end: k, attached: null, area: 0, volume: 0, minor: false, at: at(f.solid.sx[c], f.solid.sy[c], f.solid.area[c], k), seeds: [] }));
      isl.end = Math.max(isl.end, k);
      isl.area = Math.max(isl.area, a);
      isl.volume += a * h;
      if (!linked[c]) isl.seeds.push(k, c);
    }
    // a grounded component sitting on a floating one: the island is reached here
    const L = f.solidLinks;
    for (let o = 0; o < L.length; o += 3)
      if (!solidFlags[k][L[o]] && solidFlags[k - 1][L[o + 1]]) {
        const isl = islandOf.get(floatSet.find(sBase[k - 1] + L[o + 1]));
        if (isl && isl.attached === null) isl.attached = k;
      }
  }
  const islands = [...islandOf.values()].filter((i) => i.area >= MIN_ISLAND_AREA);
  for (const i of islands) i.minor = i.attached !== null && (i.attached - i.start <= MINOR_ISLAND_LAYERS || i.volume < MINOR_ISLAND_VOLUME);
  const quietSolid = facts.map((f) => new Uint8Array(f.solid.n)), quietHole = facts.map((f) => new Uint8Array(f.hole.n));
  for (let k = 0; k < n; k++)
    for (let c = 0; c < facts[k].solid.n; c++) {
      if (!solidFlags[k][c]) continue;
      const isl = islandOf.get(floatSet.find(sBase[k] + c))!;
      if (isl.minor || isl.area < MIN_ISLAND_AREA) quietSolid[k][c] = 1;
    }

  // ---- overhangs: unsupported pixels on grounded components, grouped through the layers
  const minOver = MIN_OVERHANG_AREA / px2;
  const hit = (k: number, c: number) => !solidFlags[k][c] && facts[k].unsup[c] >= minOver;
  const overSet = new DSU(nS);
  for (let k = 1; k < n; k++) {
    const f = facts[k];
    for (let c = 0; c < f.solid.n; c++) if (!solidFlags[k][c]) perLayer.unsupported[k] += f.unsup[c] * px2;
    const L = f.solidLinks;
    for (let o = 0; o < L.length; o += 3) if (hit(k, L[o]) && hit(k - 1, L[o + 1])) overSet.union(sBase[k] + L[o], sBase[k - 1] + L[o + 1]);
  }
  const overOf = new Map<number, Overhang>();
  for (let k = 1; k < n; k++) {
    const f = facts[k];
    for (let c = 0; c < f.solid.n; c++) {
      if (!hit(k, c)) continue;
      const root = overSet.find(sBase[k] + c), a = f.unsup[c] * px2;
      let ov = overOf.get(root);
      if (!ov) overOf.set(root, (ov = { kind: 'overhang', start: k, end: k, peak: k, area: 0, total: 0, at: [0, 0, 0], members: [], minor: false }));
      ov.end = Math.max(ov.end, k);
      ov.members.push(k, c);
      ov.total += a;
      if (a > ov.area) { ov.area = a; ov.peak = k; ov.at = at(f.usx[c], f.usy[c], f.unsup[c], k); }
    }
  }
  const overhangs = [...overOf.values()];
  for (const o of overhangs) {
    o.minor = o.total < MINOR_OVERHANG_AREA;
    if (o.minor) for (let m = 0; m < o.members.length; m += 2) quietSolid[o.members[m]][o.members[m + 1]] = 1;
  }

  // ---- suction cups and traps: is an enclosed empty region joined to the open vat yet?
  const OUT = nH, toOut = new DSU(nH + 1), voids = new DSU(nH), cupSet = new DSU(nH);
  const hNode = (k: number, c: number) => (c < 0 ? OUT : hBase[k] + c);
  for (let k = 0; k < n; k++) {
    const f = facts[k], L = f.holeLinks;
    for (let o = 0; o < L.length; o += 3) {
      toOut.union(hNode(k, L[o]), hNode(k - 1, L[o + 1]));
      if (L[o] >= 0 && L[o + 1] >= 0) voids.union(hNode(k, L[o]), hNode(k - 1, L[o + 1]));
    }
    const outRoot = toOut.find(OUT);
    for (let c = 0; c < f.hole.n; c++) if (toOut.find(hBase[k] + c) !== outRoot) { holeFlags[k][c] |= 1; perLayer.cupArea[k] += f.hole.area[c] * px2; }
    for (let o = 0; o < L.length; o += 3)
      if (L[o] >= 0 && L[o + 1] >= 0 && holeFlags[k][L[o]] & 1 && holeFlags[k - 1][L[o + 1]] & 1) cupSet.union(hNode(k, L[o]), hNode(k - 1, L[o + 1]));
  }
  // after the last layer the top is open: whatever reaches it drains
  if (n) for (let c = 0; c < facts[n - 1].hole.n; c++) toOut.union(hBase[n - 1] + c, OUT);
  const outRoot = toOut.find(OUT);
  const trapOf = new Map<number, Trap>();
  for (let k = 0; k < n; k++) {
    const f = facts[k];
    for (let c = 0; c < f.hole.n; c++) {
      const node = hBase[k] + c;
      if (toOut.find(node) === outRoot) continue;
      holeFlags[k][c] |= 2;
      const root = voids.find(node);
      let t = trapOf.get(root);
      if (!t) trapOf.set(root, (t = { kind: 'trap', start: k, end: k, volume: 0, at: at(f.hole.sx[c], f.hole.sy[c], f.hole.area[c], k), seeds: [], tops: [] }));
      if (k === t.start) t.seeds.push(k, c);
      if (k > t.end) t.tops = [];
      t.end = Math.max(t.end, k);
      if (k === t.end) t.tops.push(k, c);
      t.volume += f.hole.area[c] * px2 * h;
    }
  }
  const cupOf = new Map<number, Cup>();
  for (let k = 0; k < n; k++) {
    const f = facts[k];
    for (let c = 0; c < f.hole.n; c++) {
      if (!(holeFlags[k][c] & 1)) continue;
      const root = cupSet.find(hBase[k] + c), a = f.hole.area[c] * px2;
      let cup = cupOf.get(root);
      if (!cup) cupOf.set(root, (cup = { kind: 'cup', start: k, end: k, area: 0, vented: null, sealed: false, at: [0, 0, 0], seeds: [], members: [], plateFloor: 0, pull: 0, minor: false }));
      if (k === cup.start) cup.seeds.push(k, c);
      cup.members.push(k, c);
      if (k === 0) cup.plateFloor += a + enclosedOnPlate(f, c) * px2;
      cup.end = Math.max(cup.end, k);
      if (holeFlags[k][c] & 2) cup.sealed = true;
      if (a > cup.area) { cup.area = a; cup.at = at(f.hole.sx[c], f.hole.sy[c], f.hole.area[c], k); }
    }
    // an empty region joined to the vat sitting on a cup: the cup opens here
    const L = f.holeLinks;
    for (let o = 0; o < L.length; o += 3) {
      const b = L[o + 1];
      if (b < 0 || !(holeFlags[k - 1][b] & 1) || (L[o] >= 0 && holeFlags[k][L[o]] & 1)) continue;
      const cup = cupOf.get(cupSet.find(hBase[k - 1] + b));
      if (cup && cup.vented === null) cup.vented = k;
    }
  }
  // what each cup's suction pulls the part by, layer by layer: its opening less its floor on the plate, shared
  // among its holes of that layer by area
  const cupPull = facts.map((f) => new Float32Array(f.hole.n));
  for (const cup of cupOf.values()) {
    const M = cup.members, byK = new Map<number, number>();
    for (let o = 0; o < M.length; o += 2) byK.set(M[o], (byK.get(M[o]) ?? 0) + facts[M[o]].hole.area[M[o + 1]] * px2);
    for (const [, a] of byK) cup.pull = Math.max(cup.pull, a - cup.plateFloor);
    for (let o = 0; o < M.length; o += 2) {
      const k = M[o], c = M[o + 1], A = byK.get(k)!, a = facts[k].hole.area[c] * px2;
      cupPull[k][c] = A > 0 ? (a * Math.max(0, A - cup.plateFloor)) / A : 0;
    }
    cup.minor = cup.start === 0 || cup.pull < MINOR_CUP_AREA;
    if ((cup.minor && !cup.sealed) || cup.area < MIN_CUP_AREA) for (let m = 0; m < M.length; m += 2) quietHole[M[m]][M[m + 1]] = 1;
  }
  const cups = [...cupOf.values()].filter((c) => c.area >= MIN_CUP_AREA);
  const traps = [...trapOf.values()].filter((t) => t.volume >= MIN_TRAP_VOLUME);

  return { islands, overhangs, cups, traps, perLayer, solidFlags, holeFlags, quietSolid, quietHole, cupPull };
}
