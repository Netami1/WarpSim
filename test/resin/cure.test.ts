import { describe, expect, it } from 'vitest';
import { bleedDepth, cureDepth, cureReport, findGaps, gapLayers, layerExposure } from '../../src/resin/cure';
import { findIssues, overhangReach } from '../../src/resin/issues';
import { findLoads } from '../../src/resin/peel';
import { gridFor, scanStack, type Tris } from '../../src/resin/layerscan';
import { findResinPrinter } from '../../src/resin/printers';
import { findResin } from '../../src/resin/resins';
import { defaultResinSettings } from '../../src/resin/settings';
import type { ResinSettings } from '../../src/resin/types';
import type { MeshData } from '../../src/sim/types';
import { boxes } from './shapes';

const generic = (): ResinSettings => ({ ...defaultResinSettings(), material: findResin('standard')!, irradiance: 4, exposure: 2.5, bottomLayers: 4, bottomExposure: 25, secondExposure: 0, transition: 0, supportExtra: 0 });

describe('cure model', () => {
  it('cure depth follows the working curve, and nothing cures below the critical dose', () => {
    const m = findResin('standard')!;
    expect(cureDepth(m, m.criticalDose * Math.E)).toBeCloseTo(m.penetrationDepth, 9);
    expect(cureDepth(m, m.criticalDose * Math.E ** 2)).toBeCloseTo(2 * m.penetrationDepth, 9);
    expect(cureDepth(m, m.criticalDose * 0.9)).toBe(0);
  });

  it('the Reflex RS profile: first layer, second layer, an even step-down, then the normal exposure', () => {
    const s = defaultResinSettings(findResinPrinter('heygears-reflex-rs')!);
    expect(s.material.id).toBe('sunlu-abs-like');
    expect(layerExposure(s, 0)).toBe(10);
    expect(layerExposure(s, 1)).toBe(8);
    const nT = Math.round(1.2 / 0.05);
    expect(layerExposure(s, 1 + nT / 2)).toBeCloseTo((8 + 1.9) / 2, 9);
    expect(layerExposure(s, 1 + nT)).toBe(1.9);
    expect(layerExposure(s, 500)).toBe(1.9);
    // the resin's numbers are set so that this profile cures 2.5 layers
    const r = cureReport(s, 1000);
    expect(r.normal.ratio).toBeCloseTo(2.5, 1);
    expect(r.verdict).toBe('bonds');
    expect(r.steps.find((c) => c.label === 'Supports')!.depth).toBeGreaterThan(r.normal.depth);
  });

  it('too little exposure leaves layers unjoined, a little more bonds weakly', () => {
    const s = generic(), m = s.material;
    // dose for exactly one layer of cure, and for 1.1 layers
    const tFor = (layers: number) => (m.criticalDose * Math.exp((layers * s.layerHeight) / m.penetrationDepth)) / s.irradiance;
    expect(cureReport({ ...s, exposure: tFor(0.9) }, 100).verdict).toBe('fails');
    expect(cureReport({ ...s, exposure: tFor(1.1) }, 100).verdict).toBe('weak');
    expect(cureReport({ ...s, exposure: tFor(2) }, 100).verdict).toBe('bonds');
    // a weak transition shows up even when the normal layers bond
    const r = cureReport({ ...s, exposure: tFor(2), secondExposure: tFor(0.5), transition: 0.5 }, 100);
    expect(r.weakest.label).toBe('Transition');
    expect(r.verdict).toBe('fails');
  });

  it('Z-bleed under a thick part adds up the shine-through of every later layer', () => {
    const s = generic(), m = s.material, a = s.layerHeight / m.penetrationDepth, E = s.irradiance * s.exposure;
    const closed = m.penetrationDepth * Math.log((E * Math.exp(-a)) / (1 - Math.exp(-a)) / m.criticalDose);
    expect(bleedDepth(s, 100, 1000)).toBeCloseTo(closed, 6);
    // more than one layer's own over-cure, which is Cd − h
    expect(bleedDepth(s, 100, 1000)).toBeGreaterThan(cureDepth(m, E) - s.layerHeight);
    // near the top of the print fewer layers shine through
    expect(bleedDepth(s, 999, 1000)).toBeCloseTo(cureDepth(m, E) - s.layerHeight, 9);
    // the bottom layers' long exposures bleed more
    expect(bleedDepth(s, 0, 1000)).toBeGreaterThan(bleedDepth(s, 100, 1000));
  });

  it('the overhang reach grows with a thick cure, not with a normal one', () => {
    const s = generic();
    const base = overhangReach(s);
    expect(overhangReach({ ...s, exposure: 3 })).toBeCloseTo(base, 9);
    expect(overhangReach({ ...s, exposure: 30 })).toBeGreaterThan(base * 2);
  });
});

describe('gaps that fill in', () => {
  const H = 0.05, P = 0.1;
  /** a 10 × 10 slab on the plate, a second slab `gap` mm above it, joined by a wall along one side */
  const slot = (gap: number): MeshData => boxes([[0, 0, 0, 10, 10, 1], [0, 0, 1 + gap, 10, 10, 2 + gap], [0, 0, 0, 1, 10, 2 + gap]]);
  function scan(m: MeshData, s: ResinSettings, split?: number) {
    const t: Tris = { P: m.positions, I: m.indices }, g = gridFor(t, P, H);
    const gaps = gapLayers(s, g.nLayers);
    const facts = split ? [...scanStack(t, g, 7, 0, split, gaps), ...scanStack(t, g, 7, split, g.nLayers, gaps)] : scanStack(t, g, 7, 0, g.nLayers, gaps);
    return { g, gaps, facts, found: findGaps(facts, g, gaps) };
  }

  it('a piece over a gap that fills in is joined, not an island; over a taller gap it floats', () => {
    // a 10 � 10 slab on the plate and a second one `gap` above it, nothing else joining them
    const two = (gap: number) => boxes([[0, 0, 0, 10, 10, 1], [0, 0, 1 + gap, 10, 10, 2 + gap]]);
    const s = generic();
    expect(findIssues(scan(two(0.1), s).facts, scan(two(0.1), s).g).islands.length).toBe(0);
    // split across two scans (as the workers do), the link still holds
    const sp = scan(two(0.1), s, 21);
    expect(findIssues(sp.facts, sp.g).islands.length).toBe(0);
    const far = scan(two(0.5), s);
    expect(findIssues(far.facts, far.g).islands.length).toBe(1);
    // the peel load goes down through the cured gap too: the upper slab's layers have a load ratio
    const near = scan(two(0.1), s), L = findLoads(near.facts, findIssues(near.facts, near.g), near.g, s);
    const top = near.g.nLayers - 1;
    expect(Number.isFinite(L.ratio[top][0])).toBe(true);
  });

  it('a slot shorter than the bleed closes, a taller one stays open', () => {
    const s = generic();
    const bleed = bleedDepth(s, 30, 60);
    expect(bleed).toBeGreaterThan(0.1);
    const closes = scan(slot(0.1), s).found;
    expect(closes.length).toBe(1);
    expect(closes[0].area).toBeGreaterThan(80); // the slab's 9 × 10 mm overhang
    expect(closes[0].at[2]).toBeCloseTo(1.1, 6);
    expect(scan(slot(0.5), s).found.length).toBe(0);
    // a 3-layer slot closes at these settings; with less exposure (1.2 layers of cure) the bleed is under 3 layers
    // and it stays open. (Any exposure that bonds the layers fills a 2-layer gap with this resin.)
    expect(scan(slot(0.15), s).found.length).toBe(1);
    const m = s.material, weak = { ...s, exposure: (m.criticalDose * Math.exp((1.2 * H) / m.penetrationDepth)) / s.irradiance };
    expect(gapLayers(weak, 60)[30]).toBe(2);
    expect(scan(slot(0.15), weak).found.length).toBe(0);
    expect(scan(slot(0.1), weak).found.length).toBe(1);
  });

  it('splitting the layers across workers finds the same thing', () => {
    const s = generic(), m = slot(0.1);
    const whole = scan(m, s), split = scan(m, s, 22); // the slot's roof is layer 22
    expect(split.found).toEqual(whole.found);
    whole.facts.forEach((f, k) => expect(Array.from(split.facts[k].fuse)).toEqual(Array.from(f.fuse)));
  });
});
