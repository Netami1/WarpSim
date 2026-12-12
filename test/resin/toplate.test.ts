import { describe, expect, it } from 'vitest';
import { meanNormal, resinOrient, SELF_SUPPORT_DEG, sliceScore } from '../../src/resin/orient';
import { autoOrient, axisRotation, rotateMesh } from '../../src/io/orient';
import { orientObject, plateMarks, plateMesh, scaleObject, toObject } from '../../src/io/plates';
import { gapLayers } from '../../src/resin/cure';
import { overhangReach } from '../../src/resin/issues';
import { gridFor, LayerSweep, scanLayers, sliceOne, zRanges, type Grid, type LayerFacts, type Tris } from '../../src/resin/layerscan';
import { findResinPrinter } from '../../src/resin/printers';
import { resinRun } from '../../src/resin/result';
import { defaultResinSettings } from '../../src/resin/settings';
import { autoFix, type FixEnv } from '../../src/resin/fix/autofix';
import { probeColumns } from '../../src/resin/fix/columns';
import { markedSpots, type Prefer } from '../../src/resin/fix/prefer';
import { cupFill, MAX_FILL_LAYERS } from '../../src/resin/fix/fill';
import { fixedSource, withFixes, type FixGeom } from '../../src/resin/fix/shapes';
import { boxes } from './shapes';
import type { MeshData } from '../../src/sim/types';

// a 40 × 20 × 6 slab with a 10 mm post on top; box 0's triangles: 0–1 bottom, 2–3 top, 4–5 −y, 6–7 +x, 8–9 +y, 10–11 −x
const part = () => boxes([[0, 0, 0, 40, 20, 6], [5, 5, 6, 15, 15, 16]]);
const PLUS_X = [6, 7];
/** The marked triangles' mean normal's height once the part is turned by R. */
const nzAfter = (m: MeshData, R: number[], tris: number[]) => meanNormal(rotateMesh(m, R), tris)![2];
const cosSelf = Math.cos((SELF_SUPPORT_DEG * Math.PI) / 180);

describe('faces marked to face the plate', () => {
  it('resin Auto-orient turns a marked side down onto the supports, where unmarked another pose wins', () => {
    const m = part();
    const plain = resinOrient(m), marked = resinOrient(m, undefined, 0, undefined, PLUS_X);
    expect(nzAfter(m, plain.rot, PLUS_X)).toBeGreaterThan(0); // unmarked, the side ends up facing up
    expect(nzAfter(m, marked.rot, PLUS_X)).toBeLessThan(-cosSelf); // marked, flatter than the resin builds alone: supported
    expect(marked.best.face).toBe(0);
    expect(marked.best.faceMiss).toBe(0);
    // the unmarked winner, scored with the mark, ranks below the chosen pose
    const missed = marked.candidates.find((c) => c.down.every((v, i) => Math.abs(v - plain.best.down[i]) < 1e-6));
    if (missed) expect(missed.score).toBeGreaterThan(marked.best.score);
  });

  it('counts both marks: the side kept clean stays off the plate while the marked side faces it', () => {
    const m = part(), clean = [8, 9]; // +y kept clean
    const r = resinOrient(m, undefined, 0, clean, PLUS_X);
    expect(nzAfter(m, r.rot, PLUS_X)).toBeLessThan(-cosSelf);
    expect(r.best.clean).toBe(0);
  });

  it('FDM Auto-orient lays the marked side on the bed', () => {
    const m = part();
    expect(nzAfter(m, autoOrient(m).rot, PLUS_X)).toBeGreaterThan(-0.5);
    const r = autoOrient(m, 80, PLUS_X);
    expect(nzAfter(m, r.rot, PLUS_X)).toBeLessThan(-0.99);
    expect(r.best.face).toBe(0);
  });

  it('marks follow the part through turning and scaling, and onto its plate', () => {
    const L = { n: 1, w: 200, d: 200 };
    const o = { ...toObject(part(), 1, 'p'), toPlate: PLUS_X.slice() };
    o.x = 100; o.y = 100;
    orientObject(o, axisRotation('y', 90), L);
    scaleObject(o, 1.5, L);
    expect(o.toPlate).toEqual(PLUS_X);
    // +x turned 90° about y faces −z; the marks are the same triangles of the turned, scaled mesh
    expect(meanNormal(o.mesh, o.toPlate)![2]).toBeLessThan(-0.99);
    // Auto-orient of the part as it now stands keeps the marked side down
    expect(nzAfter(o.mesh, resinOrient(o.mesh, undefined, 0, undefined, o.toPlate).rot, o.toPlate)).toBeLessThan(-cosSelf);
    // on a plate after another part, the marks move with its triangles
    const other = { ...toObject(boxes([[0, 0, 0, 5, 5, 5]]), 2, 'q'), x: 20, y: 20 };
    const objs = [other, o], pm = plateMesh(objs, 0, L)!, tris = plateMarks(objs, 0, L, pm.parts, (q) => q.toPlate);
    expect(tris).toEqual(PLUS_X.map((t) => t + 12));
    expect(meanNormal(pm, tris)![2]).toBeLessThan(-0.99);
    // and back as in the file, still marked
    orientObject(o, [1, 0, 0, 0, 1, 0, 0, 0, 1], L);
    expect(meanNormal(o.mesh, o.toPlate)![0]).toBeGreaterThan(0.99);
  });
});

// ------------------------------------------------------------------ auto-fix

const P = 0.1;
const settings = () => ({ ...defaultResinSettings(findResinPrinter('heygears-reflex-rs')!), pitch: P });
function env(t: Tris, prefer?: Prefer): FixEnv {
  const s = settings(), zr = zRanges(t);
  const sweep = (g: Grid, fix: FixGeom) => { const sw = new LayerSweep(t, g); return fixedSource((k) => sw.at(k), fix, g); };
  return {
    s, reach: overhangReach(s), prefer,
    scan: async (g, fix, gaps, _p, only) => {
      const out: LayerFacts[] = new Array(g.nLayers);
      for (const [a, b] of only ?? [[0, g.nLayers]]) scanLayers(sweep(g, fix), g, overhangReach(s) / g.pitch, a, b, gaps).forEach((f, i) => { out[a + i] = f; });
      return out;
    },
    layers: async (g, fix, ks) => new Map([...ks].sort((a, b) => a - b).map((k) => [k, withFixes(sliceOne(t, zr, g, k), fix, g, k)])),
    columns: async (g, fix, q) => probeColumns(sweep(g, fix), g, 0, g.nLayers, q),
  };
}
async function fix(m: MeshData, prefer?: Prefer) {
  const t: Tris = { P: m.positions, I: m.indices }, e = env(t, prefer);
  const g = gridFor(t, P, e.s.layerHeight), gaps = gapLayers(e.s, g.nLayers);
  const facts = await e.scan(g, { add: [], cut: [] }, gaps, () => {});
  return autoFix(e, g, resinRun(facts, g, e.s, e.reach, gaps), facts);
}
const left = (r: Awaited<ReturnType<typeof fix>>) => ({
  islands: r.after.issues.islands.filter((i) => !i.minor).length,
  overhangs: r.after.issues.overhangs.filter((o) => !o.minor).length,
  weak: r.after.loads.weak.filter((w) => w.ratio >= 0.7).length,
});

describe('auto-fix with faces marked to face the plate', () => {
  // a 3 × 3 mm stem with a 12 × 12 mm cap; a raft with a 12 mm pad on one 0.3 mm pin (box 4: its bottom, triangle 48,
  // is the half of the pad's underside where x − 24 > y − 4)
  const mush = () => boxes([[0, 0, 0, 3, 3, 4], [-4.5, -4.5, 4, 7.5, 7.5, 5], [20, 0, 0, 40, 20, 1], [29.85, 9.85, 1, 30.15, 10.15, 3], [24, 4, 3, 36, 16, 3.5]]);

  it('never skips or drops a support because of the marks, still supports unmarked faces as needed, and puts the pad\'s tips on its marked half', async () => {
    const m = mush(), prefer = markedSpots(m, [48])!;
    const plain = await fix(m), marked = await fix(m, prefer), everywhere = await fix(m, () => true);
    for (const r of [marked, everywhere]) {
      expect(left(r)).toEqual(left(plain));
      expect(r.skips.length).toBeLessThanOrEqual(plain.skips.length);
      expect(r.fixes.filter((f) => f.what === 'support').length).toBeGreaterThanOrEqual(plain.fixes.filter((f) => f.what === 'support').length);
    }
    expect(left(marked)).toEqual({ islands: 0, overhangs: 0, weak: 0 });
    // supports still go wherever else they are needed: the cap, which is not marked, is held as without marks
    const onCap = (r: typeof plain) => r.fixes.filter((f) => f.what === 'support' && f.shapes.some((q) => q.t === 'cone' && q.x < 10)).length;
    expect(onCap(plain)).toBeGreaterThan(0);
    expect(onCap(marked)).toBe(onCap(plain));
    // the pad's thick tips start on its marked half (or within the marked spots' slack, under 2 mm, of its edge)
    const weak = marked.fixes.filter((f) => f.what === 'support' && f.for.kind === 'weak' && !f.shapes.some((s) => s.t === 'rod'));
    expect(weak.length).toBeGreaterThan(0);
    for (const f of weak) {
      const c = f.shapes.find((s) => s.t === 'cone') as { x: number; y: number };
      expect((c.x - 24 - (c.y - 4)) / Math.SQRT2).toBeGreaterThan(-2);
    }
  }, 120_000);
});

describe('cup filling', () => {
  it('turns down a cup too deep to fill before reading its layers (they were never fetched)', () => {
    const g: Grid = { pitch: 0.1, nx: 10, ny: 10, origin: [0, 0], z0: 0, layerHeight: 0.05, nLayers: 1000 };
    const members: number[] = [];
    for (let k = 0; k <= MAX_FILL_LAYERS; k++) members.push(k, 0);
    const r = cupFill(g, members, () => { throw new Error('layer read'); }, () => { throw new Error('layer read'); });
    expect('why' in r && r.why).toMatch(/too deep/);
  });
});

describe('a marked bottom face', () => {
  it('ends up facing the plate but tilted off flat: no layer jumps to the whole face at once', () => {
    const m = boxes([[0, 0, 0, 30, 20, 10]]), bottom = [0, 1];
    const r = resinOrient(m, undefined, 0, undefined, bottom);
    const nz = nzAfter(m, r.rot, bottom);
    expect(nz).toBeLessThan(-cosSelf); // toward the plate, on the supports
    expect(nz).toBeGreaterThan(-Math.cos((10 * Math.PI) / 180)); // but at least 10° off flat
    expect(r.best.flatDown).toBeLessThan(1);
    // laid flat (as in the file), the first layer is the whole 600 mm² face; tilted, layers grow gradually
    const flat = sliceScore(m, [0, 0, -1]);
    expect(flat.jump).toBeGreaterThan(500);
    expect(r.best.jump!).toBeLessThan(0.2 * flat.jump);
  });
});
