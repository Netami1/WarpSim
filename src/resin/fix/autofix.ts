// Auto-fix: plans fixes for what a resin run found, checks the print again with them, and repeats for what is
// left (a support can uncover an overhang the island hid; a hole can miss), at most MAX_ROUNDS times. The
// layers come from `FixEnv`, the worker pool in the app and the same code in one thread in the tests.
import { gapLayers } from '../cure';
import type { At } from '../issues';
import { runsOp, slopeWindow, type Grid, type LayerFacts, type Runs } from '../layerscan';
import { AT_RISK } from '../peel';
import { resinRun, type ResinRun } from '../result';
import type { ResinSettings } from '../types';
import { QSTRIDE, type ColumnHits } from './columns';
import { atBase, BEND_L, BEND_L_FAR, bendQueries, buildFixes, columnQueries, layersNeeded, onPartSupports, pickBends, planRequests, RAFT_H, shortSupports, supportRafts, type Bend, type Fix, type FixFor, type PlanIn, type Skip } from './plan';
import type { Prefer } from './prefer';
import { fixLayer, noGeom, shapesBox, slabOutline, zSpan, type FixGeom, type Shape } from './shapes';

export const MAX_ROUNDS = 4;

export interface FixEnv {
  s: ResinSettings;
  /** overhang reach, mm */
  reach: number;
  /**
   * The layer facts of every layer on g, with the fixes drawn in; with `only` (ranges [k0, k1)), just those
   * layers' (the others may be left out of the array, or made too).
   */
  scan(g: Grid, fix: FixGeom, gaps: Uint8Array, onProgress: (f: number) => void, only?: [number, number][]): Promise<LayerFacts[]>;
  layers(g: Grid, fix: FixGeom, ks: Set<number>): Promise<Map<number, Runs>>;
  columns(g: Grid, fix: FixGeom, q: Float64Array): Promise<ColumnHits>;
  /** where supports are welcome (the faces marked to face the plate), in g's coordinates */
  prefer?: Prefer;
}

export type OutcomeState = 'fixed' | 'improved' | 'left' | 'new';
export interface Outcome { kind: FixFor; at: At; state: OutcomeState; text: string; /** the issue's size after fixing (before, when fixed): area, volume or load ratio */ size: number }

export interface AutoFix {
  fixes: Fix[];
  /** what could not be fixed, and why (last word per issue) */
  skips: Skip[];
  rounds: number;
  before: ResinRun;
  after: ResinRun;
  afterFacts: LayerFacts[];
  outcomes: Outcome[];
}

/** The shapes of the fixes switched on. */
export function geomOf(fixes: Fix[]): FixGeom {
  const g: FixGeom = { add: [], cut: [] };
  for (const f of fixes) if (f.on) (f.op === 'add' ? g.add : g.cut).push(...f.shapes);
  return g;
}

/** Grid g grown to hold the fixes too (a support's foot can reach past the part), on the same pixels and layers. */
export function gridWith(g: Grid, fixes: Fix[]): Grid {
  const b = shapesBox(fixes.filter((f) => f.on && f.op === 'add').flatMap((f) => f.shapes));
  if (!b) return g;
  const p = g.pitch, h = g.layerHeight;
  const left = Math.max(0, Math.ceil((g.origin[0] - b[0]) / p) + 2), down = Math.max(0, Math.ceil((g.origin[1] - b[1]) / p) + 2);
  const right = Math.max(0, Math.ceil((b[3] - (g.origin[0] + g.nx * p)) / p) + 2), up = Math.max(0, Math.ceil((b[4] - (g.origin[1] + g.ny * p)) / p) + 2);
  const below = Math.max(0, Math.min(Math.floor(g.z0 / h + 1e-6), Math.ceil((g.z0 - Math.max(0, b[2])) / h - 1e-6)));
  return {
    ...g, origin: [g.origin[0] - left * p, g.origin[1] - down * p], nx: g.nx + left + right, ny: g.ny + down + up,
    z0: g.z0 - below * h, nLayers: g.nLayers + below,
  };
}

const sameGrid = (a: Grid, b: Grid) => a.pitch === b.pitch && a.nx === b.nx && a.ny === b.ny && a.origin[0] === b.origin[0] &&
  a.origin[1] === b.origin[1] && a.z0 === b.z0 && a.layerHeight === b.layerHeight && a.nLayers === b.nLayers;

/**
 * The layers on g whose facts fixes `added` can change, as ranges [k0, k1): the layers their shapes reach into (and
 * one more each way), and above those the layers whose facts look down into them (the layer below for links,
 * the gaps that fill in, the slope window).
 */
export function changedLayers(g: Grid, added: Fix[], gaps: Uint8Array): [number, number][] {
  let reach = Math.max(1, slopeWindow(g));
  for (const m of gaps) reach = Math.max(reach, m + 1);
  const spans: [number, number][] = [];
  for (const f of added) {
    if (!f.on) continue;
    for (const s of f.shapes) {
      const [a, b] = zSpan(s);
      const k0 = Math.max(0, Math.floor((a - g.z0) / g.layerHeight - 0.5) - 1), k1 = Math.min(g.nLayers, Math.ceil((b - g.z0) / g.layerHeight - 0.5) + 2 + reach);
      if (k0 < k1) spans.push([k0, k1]);
    }
  }
  spans.sort((p, q) => p[0] - q[0]);
  const out: [number, number][] = [];
  for (const [a, b] of spans) { const last = out[out.length - 1]; if (last && a <= last[1]) last[1] = Math.max(last[1], b); else out.push([a, b]); }
  return out;
}

/**
 * The layer facts on g with `fixes`, made again only where fixes `added` change them when `prev` (the facts on
 * the same grid with the other fixes) is given; the same facts a whole scan makes.
 */
export async function scanAgain(env: FixEnv, g: Grid, fixes: Fix[], added: Fix[], gaps: Uint8Array, prev: { g: Grid; facts: LayerFacts[] } | null,
  onProgress: (f: number) => void): Promise<LayerFacts[]> {
  const geom = geomOf(fixes);
  if (!prev || !sameGrid(prev.g, g) || prev.facts.length !== g.nLayers) return env.scan(g, geom, gaps, onProgress);
  const only = changedLayers(g, added, gaps);
  if (only.length === 1 && only[0][0] === 0 && only[0][1] === g.nLayers) return env.scan(g, geom, gaps, onProgress);
  const got = only.length ? await env.scan(g, geom, gaps, onProgress, only) : [], out = prev.facts.slice();
  for (const [a, b] of only) for (let k = a; k < b; k++) out[k] = got[k];
  return out;
}

/** Room kept between a raft's top and the part over it, mm: closer, the raft is left out (it would fuse to the part). */
const RAFT_CLEAR = 0.5;

/** The rafts that keep RAFT_CLEAR below the part: the part's own layers up to there, against each raft's top outline. */
async function raftsClear(env: FixEnv, g: Grid, rafts: { shape: Shape; at: At }[]) {
  const h = g.layerHeight, k1 = Math.min(g.nLayers - 1, Math.floor((RAFT_H + RAFT_CLEAR - g.z0) / h - 0.5));
  if (k1 < 0 || !rafts.length) return rafts;
  const ks = new Set<number>();
  for (let k = Math.max(0, Math.ceil(-g.z0 / h - 0.5)); k <= k1; k++) ks.add(k);
  const model = await env.layers(g, noGeom(), ks);
  return rafts.filter((r) => {
    if (r.shape.t !== 'slab') return true;
    const top: Shape = { t: 'slab', pts: slabOutline(r.shape, r.shape.z1), z0: -1e3, z1: 1e3 }, add = { add: [top], cut: [] };
    for (const [k, R] of model) { const t = fixLayer(add, g, k).add; if (t && runsOp(R, t, 'and').x0.length) return false; }
    return true;
  });
}

/** Every issue of a run worth fixing, as (kind, place, size) for comparing runs. */
function issueList(r: ResinRun) {
  const out: { kind: FixFor; at: At; size: number; text: string }[] = [];
  for (const i of r.issues.islands) if (!i.minor) out.push({ kind: 'island', at: i.at, size: i.area, text: `island ${i.area.toFixed(1)} mm²` });
  for (const o of r.issues.overhangs) if (!o.minor) out.push({ kind: 'overhang', at: o.at, size: o.area, text: `overhang ${o.area.toFixed(1)} mm²` });
  for (const w of r.loads.weak) if (w.ratio >= AT_RISK) out.push({ kind: 'weak', at: w.at, size: w.ratio, text: `weak spot at ${Math.round(w.ratio * 100)}%` });
  for (const p of r.loads.grip) if (p.ratio >= AT_RISK) out.push({ kind: 'grip', at: p.at, size: p.ratio, text: `plate grip at ${Math.round(p.ratio * 100)}%` });
  for (const c of r.issues.cups) if (!c.minor) out.push({ kind: 'cup', at: c.at, size: c.area, text: `suction cup ${c.area.toFixed(0)} mm²` });
  for (const t of r.issues.traps) out.push({ kind: 'trap', at: t.at, size: t.volume, text: `resin trap ${t.volume.toFixed(0)} mm³` });
  return out;
}

/** How many issues of a run auto-fix would try. */
export const fixableCount = (r: ResinRun) => issueList(r).length;

/** Is b the same issue as a, after fixing (same kind, near the same place)? */
const sameIssue = (a: { kind: FixFor; at: At }, b: { kind: FixFor; at: At }) => {
  if (a.kind !== b.kind) return false;
  const dxy = Math.hypot(a.at[0] - b.at[0], a.at[1] - b.at[1]), dz = Math.abs(a.at[2] - b.at[2]);
  // a weak spot's place is the centre of the piece pulled, which moves when supports are added under it
  // so does a body's grip (the centre of its bottom) when a raft is added
  return a.kind === 'weak' ? dxy < 8 && dz < 3 : a.kind === 'grip' ? dxy < 30 : dxy < 3 && dz < 1.5;
};

/** How each issue of the first check fared in the last, and what is new. */
export function compareRuns(before: ResinRun, after: ResinRun): Outcome[] {
  const A = issueList(before), B = issueList(after), used = new Set<number>(), out: Outcome[] = [];
  for (const a of A) {
    let m = -1;
    B.forEach((b, i) => { if (m < 0 && !used.has(i) && sameIssue(a, b)) m = i; });
    if (m < 0) { out.push({ kind: a.kind, at: a.at, state: 'fixed', text: a.text, size: a.size }); continue; }
    used.add(m);
    const b = B[m];
    out.push({ kind: a.kind, at: a.at, state: b.size < a.size * 0.8 ? 'improved' : 'left', text: b.size < a.size * 0.8 ? `${a.text} → ${b.text}` : b.text, size: b.size });
  }
  B.forEach((b, i) => { if (!used.has(i)) out.push({ kind: b.kind, at: b.at, state: 'new', text: b.text, size: b.size }); });
  return out;
}

/**
 * Fixes what `first` found on grid g (`facts` its layer facts) and checks the print again, up to MAX_ROUNDS
 * rounds. `onProgress(text, fraction)` reports each step.
 */
export async function autoFix(env: FixEnv, g0: Grid, first: ResinRun, firstFacts: LayerFacts[], onProgress: (text: string, f: number) => void = () => {}): Promise<AutoFix> {
  const fixes: Fix[] = [];
  let run = first, facts = firstFacts, g = g0, rounds = 0;
  const skipOf = new Map<string, Skip>();
  // the rafts under the supports, made again each round for all the supports on the plate so far
  const raftIds = new Set<number>();
  const nextId = () => fixes.reduce((m, f) => Math.max(m, f.id), 0) + 1;
  const key = (f: Skip['for']) => `${f.kind}:${f.at.map((v) => v.toFixed(1)).join(',')}`;
  for (let round = 1; round <= MAX_ROUNDS; round++) {
    // rounds that tried the issue (a round adds many supports for one issue)
    const tries = (kind: FixFor, at: At) => new Set(fixes.filter((f) => sameIssue(f.for, { kind, at })).map((f) => f.round)).size;
    const p: PlanIn = { run, facts, g, s: env.s, tries, prefer: env.prefer };
    const step = (t: string, f: number) => onProgress(`Round ${round}: ${t}`, ((round - 1) + f) / MAX_ROUNDS);
    step('reading the layers to fix', 0);
    const geom = geomOf(fixes);
    // supports are probed without the rafts: one that would land on a raft stands on the plate, and the raft is
    // made again round it
    const probeGeom = geomOf(fixes.filter((f) => f.what !== 'raft'));
    const layers = await env.layers(g, geom, layersNeeded(p));
    const plan = planRequests(p, layers);
    // issues already tried twice are left: a third identical answer would not do better
    const fresh = <T extends { for: Skip['for'] }>(list: T[]) => list.filter((r) => {
      const n = tries(r.for.kind, r.for.at);
      if (n < 2) return true;
      skipOf.set(key(r.for), { for: r.for, why: 'still there after two tries' });
      return false;
    });
    plan.supports = fresh(plan.supports); plan.holes = fresh(plan.holes); plan.side = fresh(plan.side); plan.pads = fresh(plan.pads);
    // a cup is filled once: a fill closes it whatever round it comes in
    plan.fills = plan.fills.filter((r) => !fixes.some((f) => f.what === 'fill' && sameIssue(f.for, r.for)));
    if (!plan.supports.length && !plan.holes.length && !plan.side.length && !plan.pads.length && !plan.fills.length) { for (const s of plan.skips) skipOf.set(key(s.for), s); break; }
    step('finding where supports land', 0.25);
    // the tilted tips any support might take are probed in the same pass through the layers as the supports
    // themselves (which ones want one is only known from that probe)
    const main = columnQueries(plan.supports, plan.holes), allBends = bendQueries(g, plan, plan.supports.map((_, i) => i));
    const q = new Float64Array(main.length + allBends.q.length);
    q.set(main); q.set(allBends.q, main.length);
    const probed = await env.columns(g, probeGeom, q), nMain = main.length / QSTRIDE;
    const part = (a: number, b: number): ColumnHits => ({ solidBelow: probed.solidBelow.subarray(a, b), emptyBelow: probed.emptyBelow.subarray(a, b), emptyAbove: probed.emptyAbove.subarray(a, b) });
    const hits = part(0, nMain);
    // faces too close above the part for a support straight down, and supports that would stand on the part:
    // a tilted tip from beside, where one fits (for the second, only one standing on the plate)
    const short = shortSupports(g, plan, hits), onPart = onPartSupports(g, plan, hits);
    let bends: Map<number, Bend> | undefined;
    if (short.length || onPart.length) {
      const want = new Set([...short, ...onPart]), bq = { cands: allBends.cands.filter((c) => want.has(c.i)), q: allBends.q };
      if (bq.cands.length) bends = pickBends(g, bq, part(nMain, probed.solidBelow.length), new Set(onPart), env.prefer);
    }
    // supports still standing on the part, straight or on a short tilted tip, and short ones with no tip yet: a
    // second pass through the layers, only for those, with longer tilted tips too, reaching farther out past the
    // part, and the face's own slope near the contact not counted as in the way (what is under the contact, now
    // known, still is). One that lands on the plate (or a raft on it) replaces a tip landing on the part
    const offPlate = (i: number) => { const b = bends?.get(i); return !b || !atBase(g, b.L); };
    const stuck = [...new Set([...onPart, ...short])].filter(offPlate);
    if (stuck.length) {
      const floor = (i: number) => (hits.solidBelow[i] < 0 ? 0 : g.z0 + (hits.solidBelow[i] + 1) * g.layerHeight);
      const far = bendQueries(g, plan, stuck, [...BEND_L, ...BEND_L_FAR], floor);
      if (far.cands.length) {
        step('finding a way to the plate', 0.32);
        const got = pickBends(g, far, await env.columns(g, probeGeom, far.q), new Set(onPart), env.prefer);
        for (const [i, b] of got) {
          const old = bends?.get(i);
          if (!old || (atBase(g, b.L) && !atBase(g, old.L))) (bends ??= new Map()).set(i, b);
        }
      }
    }
    const built = buildFixes(g, plan, hits, nextId(), round, env.s, bends);
    for (const s of built.skips) skipOf.set(key(s.for), s);
    if (!built.fixes.length) break;
    fixes.push(...built.fixes);
    const added = [...built.fixes];
    if (env.s.raft !== false) {
      const old = fixes.filter((f) => raftIds.has(f.id));
      const rafts = await raftsClear(env, gridWith(g0, fixes), supportRafts(fixes));
      for (let i = fixes.length - 1; i >= 0; i--) if (raftIds.has(fixes[i].id)) fixes.splice(i, 1);
      raftIds.clear();
      for (const r of rafts) {
        const f: Fix = { id: nextId(), op: 'add', what: 'raft', shapes: [r.shape], for: { kind: 'grip', at: r.at, layer: 0 }, round, on: true };
        fixes.push(f); raftIds.add(f.id); added.push(f);
      }
      added.push(...old);
    }
    rounds = round;
    const before = { g, facts };
    g = gridWith(g0, fixes);
    step('checking the print again', 0.4);
    const gaps = gapLayers(env.s, g.nLayers);
    // only the layers the new fixes change are checked again, while the grid stays the same
    facts = await scanAgain(env, g, fixes, added, gaps, before, (f) => step('checking the print again', 0.4 + 0.6 * f));
    run = resinRun(facts, g, env.s, env.reach, gaps);
    if (!issueList(run).length) break;
  }
  // skips for issues that ended up fixed anyway are dropped
  const left = issueList(run);
  const skips = [...skipOf.values()].filter((s) => left.some((i) => sameIssue(i, s.for)));
  return { fixes, skips, rounds, before: first, after: run, afterFacts: facts, outcomes: compareRuns(first, run) };
}

/** Re-checks with the fixes switched on now (after the user turns some off). */
export async function recheck(env: FixEnv, g0: Grid, fix: AutoFix, onProgress: (f: number) => void = () => {}): Promise<AutoFix> {
  const g = gridWith(g0, fix.fixes), gaps = gapLayers(env.s, g.nLayers);
  const facts = await env.scan(g, geomOf(fix.fixes), gaps, onProgress);
  const after = resinRun(facts, g, env.s, env.reach, gaps);
  return { ...fix, after, afterFacts: facts, outcomes: compareRuns(fix.before, after) };
}
