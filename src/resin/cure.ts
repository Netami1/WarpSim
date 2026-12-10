// Cure: how deep each layer's light cures the resin, and what follows from it.
//
// Light from the screen is absorbed as it goes into the resin (Beer–Lambert): the dose at depth d is E·e^(−d/Dp),
// with Dp the resin's penetration depth. Resin gels where the dose passes its critical dose Ec, so one exposure
// of dose E (irradiance × time) cures to depth Cd = Dp·ln(E/Ec), the textbook working curve.
//
// - Bonding: each layer must cure through its own thickness and some way into the layer before it. A cure depth
//   under one layer leaves the layers unjoined; only a little over it gives a joint the peel can split.
// - Z-bleed: under a downward face (nothing printed below it yet) the light goes on into liquid resin. The face's
//   own layer and every later layer shine through it, each dimmed by the cured layers between; the doses add, so
//   the face grows down by Dp·ln(Σ E_j·e^(−n_j·h/Dp) / Ec), n_j counting the layers from the face to layer j's
//   film side. A gap under the face shorter than that fills in. (Doses given apart add up less than one long
//   dose; that and the resin numbers are what calibration fits.)
// - A fresh overhang strip is as thick as the well-cured part of its cure depth, which sets how far it reaches.
import type { Grid, LayerFacts } from './layerscan';
import type { At } from './issues';
import type { ResinMaterial, ResinSettings } from './types';

/** Cure depth as a multiple of the layer height: under BOND_FAIL layers do not join, under BOND_WEAK they barely do. */
export const BOND_FAIL = 1;
export const BOND_WEAK = 1.25;
/** Most layers a gap can fill in over, checked under each downward face. */
export const MAX_GAP_LAYERS = 40;
/** Below this a filled gap is mesh noise (mm²). */
export const MIN_GAP_AREA = 0.05;

/** Dose of an exposure, mJ/cm² (irradiance in mW/cm² × seconds). */
export const dose = (s: ResinSettings, t: number) => s.irradiance * t;

/** How deep (mm) a dose cures: Dp·ln(E/Ec), or 0 below the critical dose. */
export function cureDepth(m: ResinMaterial, E: number) {
  return E > m.criticalDose ? m.penetrationDepth * Math.log(E / m.criticalDose) : 0;
}

/** Layers in the transition from the bottom exposure to the normal one. */
export const transitionLayers = (s: ResinSettings) => Math.max(0, Math.round(s.transition / s.layerHeight));

/** Exposure of layer k (s): the bottom layers, then an even step-down over the transition, then the normal exposure. */
export function layerExposure(s: ResinSettings, k: number) {
  const own = s.layerExposures;
  if (own && own.length) return own[Math.min(own.length - 1, Math.max(0, k))];
  if (k < s.bottomLayers) return s.bottomExposure;
  const nT = transitionLayers(s), i = k - s.bottomLayers;
  if (i >= nT) return s.exposure;
  const from = s.secondExposure > 0 ? s.secondExposure : s.bottomExposure;
  return from + ((s.exposure - from) * i) / nT;
}

/**
 * How far (mm) a downward face at layer k grows down into the resin under it: its own layer and the ones after
 * it (taken as solid above the face) shine through it. `n` is the number of layers in the print.
 */
export function bleedDepth(s: ResinSettings, k: number, n: number) {
  const m = s.material, h = s.layerHeight, a = h / m.penetrationDepth;
  const last = Math.min(n - 1, k + Math.ceil(14 / a));
  let A = 0;
  for (let j = k; j <= last; j++) A += dose(s, layerExposure(s, j)) * Math.exp(-(j - k + 1) * a);
  return A > m.criticalDose ? m.penetrationDepth * Math.log(A / m.criticalDose) : 0;
}

/** Per layer: how many empty layers under a downward face fill in (gaps that tall or less close up). */
export function gapLayers(s: ResinSettings, n: number) {
  const out = new Uint8Array(n);
  for (let k = 0; k < n; k++) out[k] = Math.min(MAX_GAP_LAYERS, Math.floor(bleedDepth(s, k, n) / s.layerHeight + 1e-9));
  return out;
}

/**
 * Load-bearing thickness of a fresh overhang strip, mm: the depth that got at least twice the critical dose
 * (well past the gel point), but never less than the layer itself.
 */
export function strutThickness(s: ResinSettings) {
  const m = s.material;
  return Math.max(s.layerHeight, cureDepth(m, dose(s, s.exposure)) - m.penetrationDepth * Math.LN2);
}

export interface CureStep { label: string; exposure: number; dose: number; depth: number; ratio: number; layers: [number, number] }

export interface CureReport {
  /** normal layers */
  normal: CureStep;
  /** each distinct stage: bottom layers, the transition, normal layers, and supports when they get extra */
  steps: CureStep[];
  /** the weakest bond: lowest cure depth ÷ layer height of any layer */
  weakest: CureStep;
  /** how much a downward face grows, mm, on normal layers and on the bottom layers */
  bleed: number;
  bleedBottom: number;
  verdict: 'bonds' | 'weak' | 'fails';
}

export function cureReport(s: ResinSettings, n: number): CureReport {
  const m = s.material, h = s.layerHeight, steps: CureStep[] = [];
  const step = (label: string, t: number, layers: [number, number]): CureStep => {
    const E = dose(s, t), depth = cureDepth(m, E);
    return { label, exposure: t, dose: E, depth, ratio: depth / h, layers };
  };
  const nb = Math.min(n, s.bottomLayers), nT = transitionLayers(s);
  // each stage at its least exposed layer (the schedule's are even, a sliced file's layers may not be)
  const weakest = (label: string, k0: number, k1: number) => {
    let lo = step(label, layerExposure(s, k0), [k0, k1]);
    for (let k = k0 + 1; k <= k1; k++) { const t = layerExposure(s, k); if (t < lo.exposure) lo = step(label, t, [k0, k1]); }
    return lo;
  };
  if (nb > 0) steps.push(weakest('Bottom layers', 0, nb - 1));
  if (nT > 0 && nb < n) steps.push(weakest('Transition', nb, Math.min(n - 1, nb + nT - 1)));
  const k0 = Math.min(n - 1, nb + nT);
  const normal = n > 0 ? weakest('Normal layers', Math.max(0, k0), n - 1) : step('Normal layers', s.exposure, [0, 0]);
  if (nb + nT < n) steps.push(normal);
  if (s.supportExtra > 0) steps.push(step('Supports', normal.exposure + s.supportExtra, normal.layers));
  const weak = steps.filter((c) => c.label !== 'Supports').reduce((a, c) => (c.ratio < a.ratio ? c : a), normal);
  return {
    normal, steps, weakest: weak,
    bleed: bleedDepth(s, Math.min(n - 1, nb + nT), n),
    bleedBottom: nb > 0 ? bleedDepth(s, 0, n) : 0,
    verdict: weak.ratio < BOND_FAIL ? 'fails' : weak.ratio < BOND_WEAK ? 'weak' : 'bonds',
  };
}

/** A gap under a downward face that is shorter than the Z-bleed and fills in. */
export interface Gap {
  kind: 'gap';
  start: number;
  end: number;
  /** the largest area that fills in on one layer, mm², and where */
  area: number;
  peak: number;
  at: At;
  /** gaps up to this tall fill in there, mm */
  upTo: number;
}

/** Gaps that fill in: each layer's filled pixels by solid piece, joined through the layers where pieces touch. */
export function findGaps(facts: LayerFacts[], g: Grid, gaps: Uint8Array): Gap[] {
  const px2 = g.pitch * g.pitch, out = new Map<string, Gap>();
  let prev = new Map<number, Gap>();
  for (let k = 0; k < facts.length; k++) {
    const f = facts[k], cur = new Map<number, Gap>();
    for (let c = 0; c < f.solid.n; c++) {
      if (!(f.fuse[c] > 0)) continue;
      const area = f.fuse[c] * px2;
      const at: At = [g.origin[0] + (f.fsx[c] / f.fuse[c]) * g.pitch, g.origin[1] + (f.fsy[c] / f.fuse[c]) * g.pitch, g.z0 + k * g.layerHeight];
      // continue a gap found on the layer below under a piece this one touches
      let gap: Gap | undefined;
      const L = f.solidLinks;
      for (let o = 0; o < L.length && !gap; o += 3) if (L[o] === c) gap = prev.get(L[o + 1]);
      if (!gap) { gap = { kind: 'gap', start: k, end: k, area: 0, peak: k, at, upTo: gaps[k] * g.layerHeight }; out.set(`${k}:${c}`, gap); }
      gap.end = k;
      gap.upTo = Math.max(gap.upTo, gaps[k] * g.layerHeight);
      if (area > gap.area) Object.assign(gap, { area, peak: k, at });
      cur.set(c, gap);
    }
    prev = cur;
  }
  return [...new Set(out.values())].filter((x) => x.area >= MIN_GAP_AREA);
}
