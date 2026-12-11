// Peel force on every layer, and whether what holds each piece can take it.
//
// Each lift tears the fresh layer off the film. Every solid piece of the layer is pulled by the film's peel
// stress over its area, plus the suction of any open cup it rings. For every lift, that pull is followed down
// through what is already printed to the plate: where a piece stands on several below it the pull splits in
// proportion to what each branch can hold on its way to the plate (limited by how much it touches), which is
// how a rigid part shares its pull among its supports when they are all loaded to the same share of their
// strength; where paths join the pulls add up, so a support carrying several pieces carries all of them. Every section passed is checked:
// pull ÷ (area × the green resin's strength). Separately, each body's bottom layers must grip the plate
// against its worst layer's total pull.
//
// To keep that fast, runs of layers where a piece simply continues (one piece on one piece: a support column,
// a plain stretch of the part) are collapsed into one segment that remembers its narrowest layer.
import { iota, type Grid, type LayerFacts } from './layerscan';
import type { At, ResinIssues } from './issues';
import { RELEASE } from './resins';
import type { ResinSettings } from './types';

/**
 * Peel-stress scaling with how fast the plate lifts and how thick the resin is: faster lifts and thicker
 * resin let the film pull harder before it lets go. Mild power law about a typical 60 mm/min lift; the
 * exponent is an estimate until the calibration prints.
 */
const SPEED_REF = 60, RATE_EXPONENT = 0.25;
/**
 * Suction in an open cup as the plate lifts, MPa. Calibration plate B (Reflex RS, heated tank): cups of 12, 16 and
 * 20 mm bore, 1.5 mm deep, unvented and vented, pulled no more than each other on the printer's load cell, to
 * about 0.001 MPa (the 20 mm pair: 0.00006 ± 0.0003). That bound is used; deeper cups and other films are untested.
 * (It had been 0.05, half an atmosphere, an estimate.)
 */
export const CUP_PRESSURE = 0.001;
/**
 * The share of the film's peel stress on area that was solid in the layer before too. Plate B's load cell: a
 * piece's first layer pulls about 0.009–0.010 MPa (the tip ladder's pads, run 1's flat curl plates), the same
 * piece's later layers 0.0039 (the cups' pedestals, tubes and the ledge wall, layers 73–350). New area is what
 * pulls hard.
 */
export const HELD_PEEL = 0.43;
/**
 * Green strength by size: a section of equivalent diameter d holds strengthGreen × (d / GREEN_REF_D)^−GREEN_SIZE_EXP
 * MPa, d kept within GREEN_D_RANGE. Plate B's tip ladder: 0.3 and 0.45 mm tips held 0.5 MPa and tore at 0.7, 0.6 and
 * 0.8 mm tips held 0.35 and tore at 0.5; exponents from about 0.1 to 0.7 fit, 0.5 in the middle (capacity ∝ d^1.5).
 * Sections outside the tested tips are taken as the nearest end.
 */
export const GREEN_REF_D = 0.5, GREEN_SIZE_EXP = 0.5, GREEN_D_RANGE: [number, number] = [0.3, 0.8];
/** What a section of `area` mm² holds (N), for a green strength S (MPa at GREEN_REF_D). */
export function greenHolds(area: number, S: number) {
  const d = Math.min(GREEN_D_RANGE[1], Math.max(GREEN_D_RANGE[0], 2 * Math.sqrt(area / Math.PI)));
  return area * S * (d / GREEN_REF_D) ** -GREEN_SIZE_EXP;
}
/** What the bottom layers hold on the plate, MPa. An estimate to be fitted. */
export const PLATE_GRIP = 0.2;
/** Load ratio bands, as in FDM mode: holding below 0.7, at risk to 1, failing above. */
export const AT_RISK = 0.7;

/** The film's effective peel stress for these settings, MPa. */
export function peelStress(s: ResinSettings) {
  const m = s.material;
  const visc = (1 - m.viscosityPerC) ** (s.resinTemp - 25); // relative to 25 °C
  return RELEASE[s.release].peelStress * (visc * Math.max(1, s.liftSpeed) / SPEED_REF) ** RATE_EXPONENT;
}

/** A place where the peel pulls harder than the section holding it can take. */
export interface WeakSpot {
  kind: 'weak';
  start: number;
  end: number;
  /** the worst layer, its load ratio, the pull there (N) and what holds it (N) */
  peak: number;
  ratio: number;
  force: number;
  capacity: number;
  /** where the load pulls, and the narrowest section holding it (its layer, area mm² and place) */
  at: At;
  /** sections at risk side by side under the same piece (e.g. its support tips) */
  count: number;
  neckLayer: number;
  neckArea: number;
  neckAt: At;
}

/** One body's grip on the plate against its worst layer. */
export interface PlateGrip {
  ratio: number;
  /** worst layer and its total pull, N; the grip, N; the bottom area, mm² */
  layer: number;
  force: number;
  capacity: number;
  area: number;
  /** the centre of its bottom, and its pieces on the first layer */
  at: At;
  comps: number[];
}

export interface ResinLoads {
  /** effective peel stress, MPa */
  peelStress: number;
  /** per layer, per solid component: load ratio (NaN for floating pieces) */
  ratio: Float32Array[];
  /** per layer: total peel pull (N) and the worst ratio */
  force: Float64Array;
  worstRatio: Float64Array;
  weak: WeakSpot[];
  /** worst first */
  grip: PlateGrip[];
  /** the worst section anywhere: its ratio, the lift (layer) that loads it hardest, the pull through it, its strength and place */
  worst: { ratio: number; layer: number; force: number; capacity: number; at: At } | null;
  /** how many segments the layers collapsed into (for the notes) */
  segments: number;
}

class DSU {
  par: Int32Array;
  constructor(n: number) { this.par = iota(n); }
  find(a: number) { const p = this.par; while (p[a] !== a) { p[a] = p[p[a]]; a = p[a]; } return a; }
  union(a: number, b: number) { const ra = this.find(a), rb = this.find(b); if (ra !== rb) this.par[Math.max(ra, rb)] = Math.min(ra, rb); }
}

export function findLoads(facts: LayerFacts[], issues: ResinIssues, g: Grid, s: ResinSettings): ResinLoads {
  const n = facts.length, px2 = g.pitch * g.pitch, sig = peelStress(s), S = s.material.strengthGreen;
  const holds = (a: number) => greenHolds(a, S);
  const base = new Int32Array(n + 1);
  for (let k = 0; k < n; k++) base[k + 1] = base[k] + facts[k].solid.n;
  const N = base[n];
  const layerOf = new Int32Array(N);
  for (let k = 0; k < n; k++) layerOf.fill(k, base[k], base[k + 1]);
  const area = (gc: number) => facts[layerOf[gc]].solid.area[gc - base[layerOf[gc]]] * px2;
  const centre = (gc: number): At => {
    const k = layerOf[gc], c = gc - base[k], f = facts[k].solid;
    return [g.origin[0] + (f.sx[c] / f.area[c]) * g.pitch, g.origin[1] + (f.sy[c] / f.area[c]) * g.pitch, g.z0 + (k + 0.5) * g.layerHeight];
  };
  const floating = (gc: number) => issues.solidFlags[layerOf[gc]][gc - base[layerOf[gc]]] === 1;

  // ---- pull on each piece of each layer
  const pull: Float64Array[] = [];
  for (let k = 0; k < n; k++) {
    const f = facts[k], F = new Float64Array(f.solid.n), held = new Float64Array(f.solid.n);
    // area that was solid in the layer before pulls less than new area
    if (k > 0) { const L = f.solidLinks; for (let o = 0; o < L.length; o += 3) held[L[o]] += L[o + 2]; }
    for (let c = 0; c < f.solid.n; c++) {
      const a = f.solid.area[c], h = Math.min(a, held[c]);
      F[c] = sig * (a - h + HELD_PEEL * h) * px2;
    }
    for (let h = 0; h < f.hole.n; h++) {
      const o = f.holeOwner[h];
      if (o >= 0 && issues.holeFlags[k][h] & 1) F[o] += CUP_PRESSURE * issues.cupPull[k][h];
    }
    pull.push(F);
  }

  // ---- joins through gaps that fill in, used only by a piece the layers don't join to the plate (else held by
  // nothing): elsewhere they are mostly a pixel or two of a sloped wall's steps, and sharing pulls through those
  // would load branches the layers never join. Ignoring them there errs on the side of failing.
  const reach = new Uint8Array(N), viaGap = new Uint8Array(N);
  for (let k = 0; k < n; k++) {
    if (k === 0) { reach.fill(1, base[0], base[1]); continue; }
    const L = facts[k].solidLinks, FL = facts[k].fuseLinks;
    for (let o = 0; o < L.length; o += 3) if (reach[base[k - 1] + L[o + 1]]) reach[base[k] + L[o]] = 1;
    if (FL) for (let o = 0; o < FL.length; o += 4) {
      const c = base[k] + FL[o];
      if (k - FL[o + 1] >= 0 && (!reach[c] || viaGap[c]) && reach[base[k - FL[o + 1]] + FL[o + 2]]) { reach[c] = 1; viaGap[c] = 1; }
    }
  }
  const gapLinks = (k: number, fn: (c: number, t: number, w: number) => void) => {
    const FL = facts[k].fuseLinks;
    if (FL) for (let o = 0; o < FL.length; o += 4) if (viaGap[base[k] + FL[o]]) fn(FL[o], base[k - FL[o + 1]] + FL[o + 2], FL[o + 3]);
  };

  // ---- segments: chains of one piece standing on one piece
  const above = new Int32Array(N), belowN = new Int32Array(N), belowOne = new Int32Array(N).fill(-1);
  for (let k = 1; k < n; k++) {
    const L = facts[k].solidLinks;
    for (let o = 0; o < L.length; o += 3) { const c = base[k] + L[o], b = base[k - 1] + L[o + 1]; above[b]++; belowN[c]++; belowOne[c] = b; }
    // joined through a gap: the piece starts a segment, and the one it cures onto (a few layers down, often partway
    // up a taller piece) ends one, so the pull enters there
    gapLinks(k, (c, t) => { belowN[base[k] + c] += 2; above[t] += 2; });
  }
  const segOf = new Int32Array(N), chainPrev = new Int32Array(N).fill(-1);
  const minA = new Float64Array(N), minAt = new Int32Array(N); // narrowest section from the segment's bottom up to here
  const segBottom: number[] = [], segTop: number[] = [];
  for (let gc = 0; gc < N; gc++) {
    const b = belowOne[gc], a = area(gc);
    if (belowN[gc] === 1 && above[b] === 1) {
      const sg = segOf[b];
      segOf[gc] = sg; chainPrev[gc] = b; segTop[sg] = gc;
      if (a < minA[b]) { minA[gc] = a; minAt[gc] = gc; } else { minA[gc] = minA[b]; minAt[gc] = minAt[b]; }
    } else {
      segOf[gc] = segBottom.length; segBottom.push(gc); segTop.push(gc);
      minA[gc] = a; minAt[gc] = gc;
    }
  }
  const nSeg = segBottom.length;
  // what each segment stands on: the segments below its bottom piece (always their top pieces), and how much it touches each
  const tStart = new Int32Array(nSeg + 1), grounded = new Uint8Array(nSeg);
  const tSegL: number[] = [], tWL: number[] = [];
  for (let sg = 0; sg < nSeg; sg++) {
    tStart[sg] = tSegL.length;
    const bot = segBottom[sg], k = layerOf[bot];
    if (k === 0) { grounded[sg] = 1; continue; }
    const L = facts[k].solidLinks, c = bot - base[k];
    for (let o = 0; o < L.length; o += 3) if (L[o] === c) {
      const t = segOf[base[k - 1] + L[o + 1]];
      if (!grounded[t]) continue; // a branch that never reaches the plate holds nothing
      tSegL.push(t); tWL.push(Math.max(1, L[o + 2])); grounded[sg] = 1;
    }
    // and through gaps that fill in, the cured contact holding like the layers' own
    gapLinks(k, (cc, tg, w) => {
      const t = segOf[tg];
      if (cc !== c || !grounded[t]) return;
      tSegL.push(t); tWL.push(Math.max(1, w)); grounded[sg] = 1;
    });
  }
  tStart[nSeg] = tSegL.length;
  const tSeg = Int32Array.from(tSegL), tW = Float64Array.from(tWL);
  // what each segment can hold down to the plate: its narrowest layer, or what it stands on (each branch
  // limited by its contact). Used to share a pull among branches; the check itself adds the shared pulls up.
  const capDown = new Float64Array(nSeg), tWsum = new Float64Array(nSeg);
  for (let sg = 0; sg < nSeg; sg++) {
    const own = minA[segTop[sg]];
    if (layerOf[segBottom[sg]] === 0) { capDown[sg] = own; continue; }
    let sum = 0;
    for (let q = tStart[sg]; q < tStart[sg + 1]; q++) { tW[q] = Math.min(capDown[tSeg[q]], tW[q] * px2); sum += tW[q]; }
    tWsum[sg] = sum;
    capDown[sg] = Math.min(own, sum);
  }

  // ---- every lift: follow the pull down
  const ratio: Float32Array[] = [], force = new Float64Array(n), worstRatio = new Float64Array(n);
  const load = new Float64Array(nSeg), segR = new Float64Array(nSeg), worstBelow = new Float64Array(nSeg);
  const feeder = new Int32Array(nSeg), feedLoad = new Float64Array(nSeg), queued = new Int32Array(nSeg).fill(-1);
  // the segments reached in a lift, waiting at the layer of their top: a first-in, first-out list per layer
  const bHead = new Int32Array(n).fill(-1), bTail = new Int32Array(n), bNext = new Int32Array(nSeg), visited = new Int32Array(nSeg);
  const topLayer = new Int32Array(nSeg), standsOnPlate = new Uint8Array(nSeg), cap = new Float64Array(nSeg);
  for (let sg = 0; sg < nSeg; sg++) { topLayer[sg] = layerOf[segTop[sg]]; standsOnPlate[sg] = layerOf[segBottom[sg]] === 0 ? 1 : 0; cap[sg] = holds(minA[segTop[sg]]); }
  // per segment: its worst moment
  const hitR = new Float64Array(nSeg), hitK = new Int32Array(nSeg).fill(-1), hitLoad = new Float64Array(nSeg), hitNeck = new Int32Array(nSeg), hitFeed = new Int32Array(nSeg);
  const hitFirst = new Int32Array(nSeg).fill(-1), hitLast = new Int32Array(nSeg).fill(-1);
  let worst: ResinLoads['worst'] = null;
  const note = (sg: number, k: number, r: number, F: number, neck: number, feed: number) => {
    if (r >= AT_RISK) { if (hitFirst[sg] < 0) hitFirst[sg] = k; hitLast[sg] = k; }
    if (r > hitR[sg]) { hitR[sg] = r; hitK[sg] = k; hitLoad[sg] = F; hitNeck[sg] = neck; hitFeed[sg] = feed; }
    if (!worst || r > worst.ratio) worst = { ratio: r, layer: k, force: F, capacity: holds(area(neck)), at: centre(neck) };
  };
  const push = (from: number, F: number, k: number) => {
    const ws = tWsum[from];
    for (let q = tStart[from]; q < tStart[from + 1]; q++) {
      const t = tSeg[q], part = (F * tW[q]) / ws;
      if (queued[t] !== k) {
        queued[t] = k; load[t] = 0; feedLoad[t] = 0;
        const L = topLayer[t];
        bNext[t] = -1;
        if (bHead[L] < 0) bHead[L] = t; else bNext[bTail[L]] = t;
        bTail[L] = t;
      }
      load[t] += part;
      if (part > feedLoad[t]) { feedLoad[t] = part; feeder[t] = from; }
    }
  };
  for (let k = 0; k < n; k++) {
    const f = facts[k], R = new Float32Array(f.solid.n).fill(NaN), entry = new Float64Array(f.solid.n);
    for (let c = 0; c < f.solid.n; c++) {
      const gc = base[k] + c, F = pull[k][c];
      if (floating(gc) || !grounded[segOf[gc]]) continue;
      force[k] += F;
      const prev = chainPrev[gc], sg = segOf[gc];
      if (prev >= 0) { // through this segment's layers below k
        const r = F / holds(minA[prev]);
        entry[c] = r;
        note(sg, k, r, F, minAt[prev], sg);
      }
      if (k > 0) push(sg, F, k);
    }
    // down the layers: each segment reached passes its whole length, then splits onto what it stands on
    let nVisited = 0;
    for (let L = k - 1; L >= 0; L--) {
      for (let sg = bHead[L]; sg >= 0; sg = bNext[sg]) {
        visited[nVisited++] = sg;
        const r = load[sg] / cap[sg];
        segR[sg] = r;
        const wst = worst as ResinLoads['worst'];
        if (r >= AT_RISK || r > hitR[sg] || !wst || r > wst.ratio) note(sg, k, r, load[sg], minAt[segTop[sg]], feeder[sg]);
        if (!standsOnPlate[sg]) push(sg, load[sg], k);
      }
      bHead[L] = -1;
    }
    // each piece of this layer: the worst section its pull passes
    for (let v = nVisited - 1; v >= 0; v--) {
      const sg = visited[v];
      let w = segR[sg];
      for (let q = tStart[sg]; q < tStart[sg + 1]; q++) if (queued[tSeg[q]] === k && worstBelow[tSeg[q]] > w) w = worstBelow[tSeg[q]];
      worstBelow[sg] = w;
    }
    for (let c = 0; c < f.solid.n; c++) {
      const gc = base[k] + c, sg = segOf[gc];
      if (floating(gc) || !grounded[sg]) continue;
      let w = entry[c];
      if (k > 0) for (let q = tStart[sg]; q < tStart[sg + 1]; q++) if (worstBelow[tSeg[q]] > w) w = worstBelow[tSeg[q]];
      R[c] = w;
      if (w > worstRatio[k]) worstRatio[k] = w;
    }
    ratio.push(R);
  }

  // ---- weak spots: segments at risk, side-by-side ones under the same piece grouped
  const groups = new Map<number, WeakSpot>();
  for (let sg = 0; sg < nSeg; sg++) {
    if (hitR[sg] < AT_RISK) continue;
    const key = hitFeed[sg], neck = hitNeck[sg];
    let w = groups.get(key);
    if (!w) {
      groups.set(key, (w = { kind: 'weak', start: hitFirst[sg], end: hitLast[sg], peak: hitK[sg], ratio: 0, force: 0, capacity: 0, at: [0, 0, 0], count: 0, neckLayer: 0, neckArea: 0, neckAt: [0, 0, 0] }));
    }
    w.count++;
    w.start = Math.min(w.start, hitFirst[sg]); w.end = Math.max(w.end, hitLast[sg]);
    if (hitR[sg] > w.ratio) {
      const fd = key === sg ? segTop[sg] : segBottom[key];
      Object.assign(w, { peak: hitK[sg], ratio: hitR[sg], force: hitLoad[sg], capacity: holds(area(neck)), at: centre(fd), neckLayer: layerOf[neck], neckArea: area(neck), neckAt: centre(neck) });
    }
  }
  const weak = [...groups.values()].sort((a, b) => b.ratio - a.ratio);

  // ---- plate grip, per body (everything joined through the layers; a raft makes it one)
  const body = new DSU(N);
  for (let k = 1; k < n; k++) {
    const L = facts[k].solidLinks;
    for (let o = 0; o < L.length; o += 3) body.union(base[k] + L[o], base[k - 1] + L[o + 1]);
    gapLinks(k, (c, t) => body.union(base[k] + c, t));
  }
  const bottom = new Map<number, number>(), comps = new Map<number, number[]>(), sxy = new Map<number, [number, number, number]>();
  if (n) for (let c = 0; c < facts[0].solid.n; c++) {
    const r = body.find(c), f = facts[0].solid;
    bottom.set(r, (bottom.get(r) ?? 0) + f.area[c] * px2);
    (comps.get(r) ?? comps.set(r, []).get(r)!).push(c);
    const m = sxy.get(r) ?? [0, 0, 0];
    sxy.set(r, [m[0] + f.sx[c], m[1] + f.sy[c], m[2] + f.area[c]]);
  }
  const bottomAt = (r: number): At => { const m = sxy.get(r)!; return [g.origin[0] + (m[0] / Math.max(1, m[2])) * g.pitch, g.origin[1] + (m[1] / Math.max(1, m[2])) * g.pitch, g.z0 + 0.5 * g.layerHeight]; };
  const gripOf = new Map<number, PlateGrip>();
  for (let k = 0; k < n; k++) {
    const sums = new Map<number, number>();
    for (let c = 0; c < facts[k].solid.n; c++) {
      const r = body.find(base[k] + c);
      if (bottom.has(r)) sums.set(r, (sums.get(r) ?? 0) + pull[k][c]);
    }
    for (const [r, F] of sums) {
      const A = bottom.get(r)!, cap = PLATE_GRIP * A;
      const cur = gripOf.get(r);
      if (!cur || F / cap > cur.ratio) gripOf.set(r, { ratio: F / cap, layer: k, force: F, capacity: cap, area: A, at: cur?.at ?? bottomAt(r), comps: comps.get(r)! });
    }
  }
  const grip = [...gripOf.values()].sort((a, b) => b.ratio - a.ratio);

  return { peelStress: sig, ratio, force, worstRatio, weak, grip, worst, segments: nSeg };
}
