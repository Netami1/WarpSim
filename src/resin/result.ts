// What a resin run gives the UI, and the Layers view's picture of one layer.
import { cureReport, findGaps, layerExposure, type CureReport, type Gap } from './cure';
import { findIssues, type ResinIssues } from './issues';
import { AT_RISK, findLoads, type ResinLoads } from './peel';
import { fuseSpans, gapMargin, layerParts, needSpans, runsOp, SLOPE_DEG, slopeReach, slopeWindow, type Grid, type LayerFacts, type Runs } from './layerscan';
import type { ResinSettings } from './types';

/**
 * A sudden jump in a layer's area: a piece that adds at least JUMP_MM2 in one layer, over twice the area it sits on
 * (a large flat face parallel to the film, on a few supports or a thin stem). The film pulls on all of it at its
 * first lift, through what holds it. Calibration run 1 tore three 800 mm² plates off 32 tips this way, where the
 * load path called them safe: until the peel and tip strength are calibrated, this flags the shape itself.
 */
export interface Jump {
  kind: 'jump';
  start: number;
  end: number;
  /** the area added in that layer, the piece's whole area there, and what it sits on, mm² */
  area: number;
  total: number;
  under: number;
  at: [number, number, number];
}
export const JUMP_MM2 = 25;
export const JUMP_RATIO = 2;

/** The jumps in area: per layer (above the first, which the plate holds), each piece's area not over the layer below. */
export function findJumps(facts: LayerFacts[], g: Grid): Jump[] {
  const px2 = g.pitch * g.pitch, out: Jump[] = [];
  for (let k = 1; k < facts.length; k++) {
    const f = facts[k], S = f.solid, under = new Float64Array(S.n), L = f.solidLinks;
    for (let o = 0; o < L.length; o += 3) under[L[o]] += L[o + 2];
    for (let c = 0; c < S.n; c++) {
      const a = S.area[c], add = (a - under[c]) * px2;
      if (add >= JUMP_MM2 && add >= JUMP_RATIO * under[c] * px2)
        out.push({ kind: 'jump', start: k, end: k, area: add, total: a * px2, under: under[c] * px2,
          at: [g.origin[0] + (S.sx[c] / a) * g.pitch, g.origin[1] + (S.sy[c] / a) * g.pitch, g.z0 + (k + 0.5) * g.layerHeight] });
    }
  }
  return out;
}

export interface ResinRun {
  grid: Grid;
  issues: ResinIssues;
  loads: ResinLoads;
  /** overhang reach, mm */
  reach: number;
  /** the layer with the largest cured area */
  peakLayer: number;
  printTime: number;
  cure: CureReport;
  /** gap heights (layers) that fill in under each layer's downward faces, and the gaps found */
  gapLayers: Uint8Array;
  gaps: Gap[];
  /** sudden jumps in a layer's area */
  jumps: Jump[];
}

/** Seconds per layer: settle, expose, lift and come back down. */
export function layerTime(s: ResinSettings, k: number) {
  const travel = s.liftDistance > 0 ? (s.liftDistance / Math.max(1, s.liftSpeed) + s.liftDistance / Math.max(1, s.retractSpeed)) * 60 : 2;
  return s.waitBefore + layerExposure(s, k) + travel;
}

/** The layer facts each run was made from (their overhang and gap pixels are drawn as they are, not found again). */
const factsOfRun = new WeakMap<ResinRun, LayerFacts[]>();

export function resinRun(facts: LayerFacts[], g: Grid, s: ResinSettings, reach: number, gapLayers: Uint8Array): ResinRun {
  const issues = findIssues(facts, g);
  const loads = findLoads(facts, issues, g, s);
  const area = issues.perLayer.area;
  let peakLayer = 0, printTime = 0;
  for (let k = 0; k < area.length; k++) {
    if (area[k] > area[peakLayer]) peakLayer = k;
    printTime += layerTime(s, k);
  }
  const run: ResinRun = { grid: g, issues, loads, reach, peakLayer, printTime, cure: cureReport(s, g.nLayers), gapLayers, gaps: findGaps(facts, g, gapLayers), jumps: findJumps(facts, g) };
  factsOfRun.set(run, facts);
  return run;
}

export const LAYER_COLORS = {
  solid: [79, 195, 247],
  overhang: [251, 179, 21],
  island: [220, 60, 61],
  cup: [155, 108, 240],
  trap: [232, 90, 173],
  gap: [240, 240, 240],
  added: [47, 191, 113],
  /** holes cut through the part (drain holes placed by hand, Auto-fix's vents and drains): a blue no issue uses */
  cut: [61, 123, 255],
} as const;
const hex = (c: readonly number[]) => `#${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
export const LAYER_LEGEND = {
  title: 'Layer', kind: 'status' as const,
  items: [
    { color: hex(LAYER_COLORS.solid), label: 'Cured, held from below' },
    { color: hex(LAYER_COLORS.overhang), label: `Overhang: farther than the reach from the layer below, or a face flatter than ${SLOPE_DEG}°` },
    { color: hex(LAYER_COLORS.island), label: 'Island: not joined to the plate yet' },
    { color: hex(LAYER_COLORS.cup), label: 'Suction cup: sealed toward the plate, open to the film' },
    { color: hex(LAYER_COLORS.trap), label: 'Resin trap: a void that stays sealed' },
    { color: hex(LAYER_COLORS.gap), label: 'Gap fills in: light shining through cures the short gap under this face' },
  ],
};
/** Holes cut through the part, by hand or by Auto-fix. */
export const HOLES_LEGEND_ITEM = { color: hex(LAYER_COLORS.cut), label: 'Hole: drain holes you placed, and Auto-fix\'s vents and drains' };
/** The Layers legend with auto-fix's colours added. */
export const FIX_LAYER_LEGEND = {
  ...LAYER_LEGEND,
  items: [...LAYER_LEGEND.items, { color: hex(LAYER_COLORS.added), label: 'Added by auto-fix (supports, raft, cups filled in)' }, HOLES_LEGEND_ITEM],
};

export const PEEL_COLORS = { good: [10, 172, 35], warning: [251, 179, 21], critical: [220, 60, 61], floating: [120, 124, 130] } as const;
export const PEEL_LEGEND = {
  title: 'Peel load on each piece', kind: 'status' as const,
  items: [
    { color: hex(PEEL_COLORS.good), label: `Holds (pull under ${AT_RISK * 100}% of what holds it)` },
    { color: hex(PEEL_COLORS.warning), label: `At risk (${AT_RISK * 100}–100%)` },
    { color: hex(PEEL_COLORS.critical), label: 'Breaks: the pull beats the narrowest section below' },
    { color: hex(PEEL_COLORS.floating), label: 'Floating: nothing holds it yet' },
  ],
};

/** What a layer's pixel is, as the Layers view colours it and the painted part takes it (later classes win). */
export const PX = { solid: 1, island: 2, cup: 3, trap: 4, overhang: 5, gap: 6 } as const;
export type PxClass = (typeof PX)[keyof typeof PX];

/**
 * The spans of layer k by class: cured (or floating), a cup's or trap's opening, the pixels hanging past the reach
 * or on a face too flat, and the downward face over a gap that fills in. `C` is the layer (from `at`); `all`:
 * minor issues' pieces and holes too, else they stay plain. Spans come in drawing order, later ones over earlier.
 * `want` skips the overhang or gap pixels (the overhang check is most of the time) on layers known to have none.
 */
export function layerClassSpans(at: (k: number) => Runs, C: Runs, run: ResinRun, k: number, all: boolean,
  emit: (cls: PxClass, j: number, x0: number, x1: number) => void, want = { overhang: true, gap: true }) {
  const g = run.grid, parts = layerParts(C, g.nx);
  const qs = all ? null : run.issues.quietSolid[k], qh = all ? null : run.issues.quietHole[k];
  const sFlags = run.issues.solidFlags[k], hFlags = run.issues.holeFlags[k];
  for (let j = 0; j < g.ny; j++) {
    for (let q = C.start[j]; q < C.start[j + 1]; q++)
      emit(sFlags?.[parts.sl.label[q]] && !qs?.[parts.sl.label[q]] ? PX.island : PX.solid, j, C.x0[q], C.x1[q]);
    const E = parts.E;
    for (let q = E.start[j]; q < E.start[j + 1]; q++) {
      const hl = parts.hl[q];
      if (hl < 0 || !hFlags?.[hl] || qh?.[hl]) continue;
      emit(hFlags[hl] & 2 ? PX.trap : PX.cup, j, E.x0[q], E.x1[q]);
    }
  }
  if (k === 0) return;
  // the overhang and gap pixels as the scan found them, when it kept them
  const f = factsOfRun.get(run)?.[k];
  if (f?.need && f.fused) {
    const u = f.need;
    if (want.overhang) for (let s = 0; s < u.length; s += 4) if (!sFlags?.[u[s + 3]] && !qs?.[u[s + 3]]) emit(PX.overhang, u[s], u[s + 1], u[s + 2]);
    if (want.gap) for (let s = 0; s < f.fused.length; s += 3) emit(PX.gap, f.fused[s], f.fused[s + 1], f.fused[s + 2]);
    return;
  }
  const B = at(k - 1);
  if (want.overhang) {
    const win = slopeWindow(g), far = k - win >= 0 ? { runs: at(k - win), reach: slopeReach(g) } : null;
    const u = needSpans(C, parts.sl.label, B, run.reach / g.pitch, g.nx, g.pitch, far);
    for (let s = 0; s < u.row.length; s++) if (!sFlags?.[u.comp[s]] && !qs?.[u.comp[s]]) emit(PX.overhang, u.row[s], u.x0[s], u.x1[s]);
  }
  if (!want.gap) return;
  // the downward face over a gap that fills in (as the scan found it)
  let under: Runs | null = null;
  for (let i = 2; i <= run.gapLayers[k] + 1 && k - i >= 0; i++) { const r = at(k - i); under = under ? runsOp(under, r, 'or') : r; }
  if (under) {
    const F = fuseSpans(C, B, under, gapMargin(g, run.gapLayers[k]));
    for (let j = 0; j < g.ny; j++) for (let q = F.start[j]; q < F.start[j + 1]; q++) emit(PX.gap, j, F.x0[q], F.x1[q]);
  }
}
const PX_PAINT: Record<PxClass, [readonly number[], number]> = {
  1: [LAYER_COLORS.solid, 235], 2: [LAYER_COLORS.island, 235], 3: [LAYER_COLORS.cup, 150], 4: [LAYER_COLORS.trap, 150], 5: [LAYER_COLORS.overhang, 245], 6: [LAYER_COLORS.gap, 250],
};

/** Largest texture side drawn; finer grids are drawn at a whole-number fraction of their resolution. */
const MAX_SIDE = 4096;

/**
 * Layer k drawn by class: slices it (and the layer below) again at the analysis pixel and colours each span
 * with the run's verdicts. Row 0 is the lowest y.
 */
export function layerImage(at: (k: number) => Runs, run: ResinRun, k: number, mode: 'issues' | 'peel' = 'issues', fix: { add: Runs | null; cut: Runs | null } | null = null, all = true) {
  const g = run.grid, f = Math.max(1, Math.ceil(Math.max(g.nx, g.ny) / MAX_SIDE));
  const w = Math.ceil(g.nx / f), h = Math.ceil(g.ny / f);
  const rgba = new Uint8Array(w * h * 4);
  const paint = (j: number, x0: number, x1: number, c: readonly number[], alpha: number) => {
    const row = Math.floor(j / f) * w;
    for (let i = Math.floor(x0 / f); i <= Math.floor(x1 / f); i++) {
      const o = 4 * (row + i);
      rgba[o] = c[0]; rgba[o + 1] = c[1]; rgba[o + 2] = c[2]; rgba[o + 3] = alpha;
    }
  };
  const C = at(k);
  // auto-fix: what it added (where cured) and what it cut away, over the verdict colours
  const paintFix = () => {
    if (!fix) return;
    if (fix.add) { const A = runsOp(fix.add, C, 'and'); for (let j = 0; j < g.ny; j++) for (let q = A.start[j]; q < A.start[j + 1]; q++) paint(j, A.x0[q], A.x1[q], LAYER_COLORS.added, 245); }
    if (fix.cut) for (let j = 0; j < g.ny; j++) for (let q = fix.cut.start[j]; q < fix.cut.start[j + 1]; q++) paint(j, fix.cut.x0[q], fix.cut.x1[q], LAYER_COLORS.cut, 230);
  };
  if (mode === 'peel') {
    const R = run.loads.ratio[k], parts = layerParts(C, g.nx);
    for (let j = 0; j < g.ny; j++)
      for (let q = C.start[j]; q < C.start[j + 1]; q++) {
        const r = R?.[parts.sl.label[q]] ?? NaN;
        paint(j, C.x0[q], C.x1[q], Number.isNaN(r) ? PEEL_COLORS.floating : r >= 1 ? PEEL_COLORS.critical : r >= AT_RISK ? PEEL_COLORS.warning : PEEL_COLORS.good, 235);
      }
    paintFix();
    return { rgba, w, h, size: [w * f * g.pitch, h * f * g.pitch] as [number, number] };
  }
  layerClassSpans(at, C, run, k, all, (cls, j, x0, x1) => { const [c, a] = PX_PAINT[cls]; paint(j, x0, x1, c, a); });
  paintFix();
  /** plate mm the picture covers (a whole number of analysis pixels per picture pixel) */
  const size: [number, number] = [w * f * g.pitch, h * f * g.pitch];
  return { rgba, w, h, size };
}
