import { describe, expect, it } from 'vitest';
import { gapLayers } from '../../src/resin/cure';
import { overhangReach } from '../../src/resin/issues';
import { factBuffers, gridFor, LayerSweep, runsOp, scanLayers, sliceOne, zRanges, type Grid, type LayerFacts, type Runs, type Tris } from '../../src/resin/layerscan';
import { findResinPrinter } from '../../src/resin/printers';
import { resinRun } from '../../src/resin/result';
import { defaultResinSettings } from '../../src/resin/settings';
import { autoFix, changedLayers, geomOf, gridWith, recheck, scanAgain, type FixEnv } from '../../src/resin/fix/autofix';
import type { Fix } from '../../src/resin/fix/plan';
import { packQueries } from '../../src/resin/fix/columns';
import { probeColumns } from '../../src/resin/fix/columns';
import { bendQueries, bentShapes, footOf, MIN_SUPPORT_L, pickBends, RAFT_EDGE, RAFT_H, raftShape, shortSupports, type SupportReq } from '../../src/resin/fix/plan';
import { fixedSource, fixLayer, shapeTris, withFixes, type FixGeom } from '../../src/resin/fix/shapes';
import { boxes, cone } from './shapes';

type Box = [number, number, number, number, number, number];
const P = 0.1;
const settings = () => ({ ...defaultResinSettings(findResinPrinter('heygears-reflex-rs')!), pitch: P });

/** The fix loop in this thread, as the worker pool runs it in the app. */
function env(t: Tris, s = settings()): FixEnv {
  const zr = zRanges(t);
  const sweep = (g: Grid, fix: FixGeom) => { const sw = new LayerSweep(t, g); return fixedSource((k) => sw.at(k), fix, g); };
  return {
    s, reach: overhangReach(s),
    scan: async (g, fix, gaps, _p, only) => {
      const out: LayerFacts[] = new Array(g.nLayers);
      for (const [a, b] of only ?? [[0, g.nLayers]]) scanLayers(sweep(g, fix), g, overhangReach(s) / g.pitch, a, b, gaps).forEach((f, i) => { out[a + i] = f; });
      return out;
    },
    layers: async (g, fix, ks) => new Map([...ks].sort((a, b) => a - b).map((k) => [k, withFixes(sliceOne(t, zr, g, k), fix, g, k)])),
    columns: async (g, fix, q) => probeColumns(sweep(g, fix), g, 0, g.nLayers, q),
  };
}

async function fix(list: Box[] | Tris, over: Partial<ReturnType<typeof settings>> = {}) {
  const t: Tris = Array.isArray(list) ? (() => { const m = boxes(list); return { P: m.positions, I: m.indices }; })() : list, e = env(t, { ...settings(), ...over });
  const g = gridFor(t, P, e.s.layerHeight), gaps = gapLayers(e.s, g.nLayers);
  const facts = await e.scan(g, { add: [], cut: [] }, gaps, () => {});
  const before = resinRun(facts, g, e.s, e.reach, gaps);
  return { before, r: await autoFix(e, g, before, facts), e, g };
}

const columnQueriesOf = (list: SupportReq[]) => packQueries(list.map((r) => ({ x: r.x, y: r.y, r: 0, k: r.k })));

const count = (r: ReturnType<typeof resinRun>) => ({
  islands: r.issues.islands.filter((i) => !i.minor).length, overhangs: r.issues.overhangs.length, cups: r.issues.cups.length, traps: r.issues.traps.length,
});

/** A box with an open pocket: floor `fl` thick from z0, walls 2 mm, w × w, `h` tall. */
const cup = (x: number, y: number, z0: number, w: number, h: number, fl: number): Box[] => [
  [x, y, z0, x + w, y + w, z0 + fl], [x, y, z0, x + 2, y + w, z0 + h], [x + w - 2, y, z0, x + w, y + w, z0 + h],
  [x, y, z0, x + w, y + 2, z0 + h], [x, y + w - 2, z0, x + w, y + w, z0 + h],
];
const pillars = (x: number, y: number, w: number, top: number): Box[] =>
  [[0, 0], [w - 2, 0], [0, w - 2], [w - 2, w - 2]].map(([a, b]) => [x + a, y + b, 0, x + a + 2, y + b + 2, top] as Box);

describe('fix shapes in the layers', () => {
  it('draws and meshes a concave slab (an L), either way round', () => {
    const g: Grid = { pitch: 0.1, nx: 100, ny: 100, origin: [0, 0], z0: 0, layerHeight: 0.05, nLayers: 100 };
    const L = [1, 1, 6, 1, 6, 3, 3, 3, 3, 8, 1, 8]; // 5 × 2 + 2 × 5 = 20 mm²
    const rev: number[] = [];
    for (let i = L.length - 2; i >= 0; i -= 2) rev.push(L[i], L[i + 1]);
    for (const pts of [L, rev]) {
      const R = fixLayer({ add: [{ t: 'slab', pts, z0: 0, z1: 2 }], cut: [] }, g, 10).add!;
      let px = 0;
      for (let q = 0; q < R.x0.length; q++) px += R.x1[q] - R.x0[q] + 1;
      expect(px * 0.01).toBeCloseTo(20, 1);
      // closed and outward: the volume by the divergence theorem is area × height
      const T = shapeTris({ t: 'slab', pts, z0: 0, z1: 2 });
      let vol = 0;
      for (let o = 0; o < T.length; o += 9) {
        const [ax, ay, az, bx, by, bz, cx, cy, cz] = T.slice(o, o + 9);
        vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
      }
      expect(vol).toBeCloseTo(40, 6);
    }
  });

  it('draws cones and rods where their pixel centres are, and cuts after adding', () => {
    const g: Grid = { pitch: 0.1, nx: 100, ny: 100, origin: [0, 0], z0: 0, layerHeight: 0.05, nLayers: 100 };
    const f: FixGeom = { add: [{ t: 'cone', x: 5, y: 5, z0: 0, z1: 5, r0: 1, r1: 1 }], cut: [{ t: 'rod', a: [5, 0, 2.5], b: [5, 10, 2.5], r: 0.3 }] };
    const L = fixLayer(f, g, 50);
    let added = 0;
    for (let q = 0; q < L.add!.x0.length; q++) added += L.add!.x1[q] - L.add!.x0[q] + 1;
    expect(added * 0.01).toBeGreaterThan(Math.PI * 0.9);
    expect(added * 0.01).toBeLessThan(Math.PI * 1.1);
    const empty = { start: new Int32Array(101), x0: new Int32Array(0), x1: new Int32Array(0) };
    const R = withFixes(empty, f, g, 50);
    // the rod along y at the layer's height takes a 0.6 mm strip out of the disc's middle
    let left = 0;
    for (let q = 0; q < R.x0.length; q++) left += R.x1[q] - R.x0[q] + 1;
    expect(left).toBeLessThan(added - 100);
    // a tip finer than a pixel still gets one
    const tiny = fixLayer({ add: [{ t: 'cone', x: 5.03, y: 5.03, z0: 0, z1: 5, r0: 0.01, r1: 0.01 }], cut: [] }, g, 10);
    expect(tiny.add!.x0.length).toBe(1);
  });
});

const pixels = (R: Runs | null) => { let n = 0; if (R) for (let q = 0; q < R.x0.length; q++) n += R.x1[q] - R.x0[q] + 1; return n; };

describe('balls and tapered tilted rods', () => {
  const g: Grid = { pitch: 0.02, nx: 500, ny: 500, origin: [0, 0], z0: 0, layerHeight: 0.05, nLayers: 200 };
  it('draws a ball as discs that shrink away from its centre', () => {
    const f: FixGeom = { add: [{ t: 'ball', c: [5, 5, 5.025], r: 1 }], cut: [] };
    expect(pixels(fixLayer(f, g, 100).add) * 4e-4).toBeCloseTo(Math.PI, 1);
    // 0.6 mm above the centre: radius 0.8
    expect(pixels(fixLayer(f, g, 112).add) * 4e-4).toBeCloseTo(Math.PI * 0.64, 1);
    expect(fixLayer(f, g, 130).add).toBeNull();
  });
  it('draws a tilted tapering rod as ellipses of its radius there, stretched by the tilt', () => {
    // 45° from vertical, radius 0.5 at the bottom to 0.1 at the top, 4 mm long
    const L = 4, c = Math.SQRT1_2, f: FixGeom = { add: [{ t: 'rod', a: [3, 5, 2], b: [3 + L * c, 5, 2 + L * c], r: 0.5, r1: 0.1 }], cut: [] };
    const k = Math.round((2 + L * c * 0.5) / 0.05 - 0.5), z = (k + 0.5) * 0.05, t = (z - 2) / c, r = 0.5 - (0.4 * t) / L;
    expect(pixels(fixLayer(f, g, k).add) * 4e-4).toBeCloseTo(Math.PI * r * r * Math.SQRT2, 1);
  });
});

describe('tilted tips', () => {
  // a slab held by a wall at one end, hanging 0.8 mm over a thin pin standing on the plate
  const part = (): Tris => { const m = boxes([[0, 0, 0, 2, 10, 6], [0, 0, 5, 20, 10, 6], [9.8, 4.8, 0, 10.2, 5.2, 4.2]]); return { P: m.positions, I: m.indices }; };
  it('reaches a face too close above the part from beside it, clear of the part on every layer', async () => {
    const t = part(), e = env(t), g = gridFor(t, P, e.s.layerHeight), h = g.layerHeight, k = Math.round((5 - g.z0) / h);
    const req: SupportReq = { x: 10, y: 5, k, d: 0.4, for: { kind: 'overhang', at: [10, 5, 5], layer: k } };
    const plan = { supports: [req] }, none: FixGeom = { add: [], cut: [] };
    const hits = await e.columns(g, none, columnQueriesOf([req]));
    expect(shortSupports(g, plan, hits)).toEqual([0]);
    const bq = bendQueries(g, plan, [0]), bends = pickBends(g, bq, await e.columns(g, none, bq.q));
    const b = bends.get(0)!;
    expect(b).toBeDefined();
    expect(b.L).toBe(-1); // its shaft stands on the plate, not on the pin
    expect(b.deg).toBeLessThanOrEqual(45);
    const shapes = bentShapes(g, b, 0.4, false), zr = zRanges(t), f: FixGeom = { add: shapes, cut: [] };
    // above the foot, the support never touches the part, and it reaches the face's layer
    for (let kk = Math.ceil(0.5 / h); kk < k; kk++) {
      const add = fixLayer(f, g, kk).add;
      expect(pixels(add)).toBeGreaterThan(0);
      expect(pixels(runsOp(sliceOne(t, zr, g, kk), add!, 'and'))).toBe(0);
    }
    expect(pixels(runsOp(sliceOne(t, zr, g, k), fixLayer(f, g, k).add!, 'and'))).toBeGreaterThan(0);
  });
  it('tilts a support that would stand on a lower step of the part over to the plate, where it can reach', async () => {
    // a wall, a ledge off it at z 3–4 reaching to x 6, and a slab at z 7–8 reaching to x 12
    const { r, before } = await fix([[0, 0, 0, 2, 10, 8], [2, 0, 3, 6, 10, 4], [2, 0, 7, 12, 10, 8]]);
    expect(before.issues.overhangs.length).toBeGreaterThan(0);
    expect(count(r.after).overhangs).toBe(0);
    const sup = r.fixes.filter((f) => f.what === 'support'), tilted = sup.filter((f) => f.shapes.some((s) => s.t === 'rod'));
    expect(tilted.length).toBeGreaterThan(0);
    // every tilted one (none of these faces is short) stands on the plate
    for (const f of tilted) expect(Math.min(...f.shapes.map((s) => (s.t === 'cone' ? s.z0 : Infinity)))).toBe(0);
    // supports straight onto the ledge remain only where no tilted tip reaches past its edge
    const onLedge = sup.filter((f) => f.shapes.some((s) => s.t === 'cone' && s.z0 > 3.5 && s.z0 < 4.5));
    for (const f of onLedge) { const c = f.shapes.find((s) => s.t === 'cone') as { x: number }; expect(c.x).toBeLessThan(5); }
  });
  it('tilts supports under a sloping face past a ledge to the plate: the face\'s own slope is not in the way', async () => {
    // a wall, a ledge at z 3–4 to x 6, and over it a roof whose underside slopes down 25° from z 9 at the wall to
    // z 4.3 at x 12: the faces over the ledge need supports, and a tip tilted out (+x) stays under the slope
    const m = boxes([[0, 0, 0, 2, 10, 10], [2, 0, 3, 6, 10, 4], [2, 0, 9, 12, 10, 10]]);
    const P = m.positions, low = 9 - 10 * Math.tan((25 * Math.PI) / 180);
    // the roof's bottom corners at x 12 (vertices 1 and 2 of its box) brought down
    for (const v of [16 + 1, 16 + 2]) P[3 * v + 2] = low;
    const { r } = await fix({ P, I: m.indices });
    expect(r.after.issues.overhangs.filter((o) => !o.minor).length).toBe(0);
    const sup = r.fixes.filter((f) => f.what === 'support');
    // a support stands where its lowest shape starts: on the ledge (z 4) or the plate
    const foot = (f: (typeof sup)[number]) => f.shapes.reduce((a, s) => (s.t === 'cone' && s.z0 < a.z0 ? s : a), { z0: Infinity, x: 0 } as { z0: number; x: number });
    const onLedge = sup.filter((f) => Math.abs(foot(f).z0 - 4) < 0.5);
    const tilted = sup.filter((f) => f.shapes.some((s) => s.t === 'rod'));
    expect(tilted.length).toBeGreaterThan(0);
    for (const f of tilted) expect(foot(f).z0).toBeLessThan(0.5);
    // over the ledge, supports stand on it only close to the wall, where no tip tilted out clears the ledge
    for (const f of onLedge) expect(foot(f).x).toBeLessThan(3.5);
  });
  it('lands a tilted tip on the raft a pre-supported model came with, not on the part', async () => {
    // the model's own raft (1 mm, over the whole plate area), a wall on it, a ledge at z 4–5 to x 6 and a slab at z
    // 9–10 to x 10: under the slab, past the ledge, the raft is the plate
    const { r } = await fix([[-6, -6, 0, 22, 16, 1], [0, 0, 1, 2, 10, 10], [2, 0, 4, 6, 10, 5], [2, 0, 9, 10, 10, 10]], { raft: false });
    expect(r.after.issues.overhangs.filter((o) => !o.minor).length).toBe(0);
    const sup = r.fixes.filter((f) => f.what === 'support');
    const tilted = sup.filter((f) => f.shapes.some((s) => s.t === 'rod'));
    expect(tilted.length).toBeGreaterThan(0);
    // the tilted ones stand on the raft (their shaft's bottom within it), none on the ledge
    for (const f of tilted) expect(Math.min(...f.shapes.map((s) => (s.t === 'cone' ? s.z0 : Infinity)))).toBeLessThan(1.1);
    const onLedge = sup.filter((f) => f.shapes.some((s) => s.t === 'cone' && s.z0 > 4.5 && s.z0 < 5.5));
    for (const f of onLedge) { const c = f.shapes.find((s) => s.t === 'cone') as { x: number }; expect(c.x).toBeLessThan(3.5); }
  });
  it('reaches past a wide ledge to the plate with a longer tilted tip, where a short one cannot', async () => {
    // a wall, a 6 mm ledge off it at z 3–4, and a slab at z 9–10 over it reaching to x 10: a short tilted tip
    // (at most ~1.8 mm sideways) clears the ledge's edge at x 8 only from x 6.2 on; a long one from about x 4
    const { r } = await fix([[0, 0, 0, 2, 10, 10], [2, 0, 3, 8, 10, 4], [2, 0, 9, 10, 10, 10]]);
    expect(r.after.issues.overhangs.filter((o) => !o.minor).length).toBe(0);
    const sup = r.fixes.filter((f) => f.what === 'support');
    const far = sup.filter((f) => f.shapes.some((s) => s.t === 'rod' && Math.hypot(s.a[0] - s.b[0], s.a[1] - s.b[1], s.a[2] - s.b[2]) > 3));
    expect(far.length).toBeGreaterThan(0);
    for (const f of far) expect(Math.min(...f.shapes.map((s) => (s.t === 'cone' ? s.z0 : Infinity)))).toBe(0);
    const onLedge = sup.filter((f) => f.shapes.some((s) => s.t === 'cone' && s.z0 > 3.5 && s.z0 < 4.5));
    for (const f of onLedge) { const c = f.shapes.find((s) => s.t === 'cone') as { x: number }; expect(c.x).toBeLessThan(4.5); }
  });
});

describe('auto-fix', () => {
  it('holds a floating block with supports to the plate, and the re-check finds it held', async () => {
    const { before, r } = await fix([[0, 0, 0, 10, 10, 3], [20, 0, 2, 26, 6, 4]]);
    expect(count(before).islands).toBe(1);
    expect(count(r.after).islands).toBe(0);
    expect(count(r.after).overhangs).toBe(0);
    const sup = r.fixes.filter((f) => f.what === 'support');
    expect(sup.length).toBeGreaterThan(4); // a 6 × 6 mm face needs a lattice of tips
    // each stands on the plate (a foot at z 0)
    for (const f of sup) expect(Math.min(...f.shapes.map((s) => (s.t === 'cone' ? s.z0 : 0)))).toBe(0);
    expect(r.outcomes.find((o) => o.kind === 'island')!.state).toBe('fixed');
  }, 60_000);

  it('vents a cup through its floor, and drains and vents a sealed box', async () => {
    const raised = [...cup(0, 0, 3, 16, 3, 1), ...pillars(0, 0, 16, 3)];
    const sealed = [...cup(30, 0, 3, 16, 4, 1), [30, 0, 6.5, 46, 16, 7] as Box, ...pillars(30, 0, 16, 3)];
    const { before, r } = await fix([...raised, ...sealed]);
    expect(count(before).cups).toBeGreaterThanOrEqual(2);
    expect(count(before).traps).toBe(1);
    expect(count(r.after).cups).toBe(0);
    expect(count(r.after).traps).toBe(0);
    const holes = r.fixes.filter((f) => f.op === 'cut');
    expect(holes.some((f) => f.what === 'drain')).toBe(true);
    expect(holes.some((f) => f.what === 'vent' && f.for.kind === 'trap')).toBe(true);
    // the cup's vent goes straight down through its 1 mm floor
    const v = holes.find((f) => f.for.kind === 'cup')!.shapes[0];
    expect(v.t === 'rod' && Math.abs(v.a[0] - v.b[0]) < 1e-9 && v.a[2] < 3 && v.b[2] > 4).toBe(true);
  }, 60_000);

  it('fills a cup it cannot vent (a thick floor and thick walls), and only when allowed', async () => {
    // a 30 × 30 block, 10 mm floor, a 10 × 10 pocket 4 mm deep, walls 10 mm
    const block: Box[] = [[0, 0, 0, 30, 30, 10], [0, 0, 10, 10, 30, 14], [20, 0, 10, 30, 30, 14], [10, 0, 10, 20, 10, 14], [10, 20, 10, 20, 30, 14]];
    const { before, r } = await fix(block);
    expect(count(before).cups).toBe(1);
    const fills = r.fixes.filter((f) => f.what === 'fill');
    expect(fills.length).toBe(1);
    expect(fills[0].op).toBe('add');
    expect(r.fixes.filter((f) => f.op === 'cut').length).toBe(0);
    expect(count(r.after).cups).toBe(0);
    expect(r.outcomes.find((o) => o.kind === 'cup')?.state).toBe('fixed');
    // the fill covers the pocket (100 mm² a layer), reaching a little into the walls and half a layer into the floor
    const s = fills[0].shapes[0];
    expect(s.t).toBe('slab');
    if (s.t === 'slab') { expect(s.z0).toBeLessThan(10); expect(s.z1).toBeCloseTo(14, 1); }

    // with filling off it is left, and says why
    const t = (() => { const m = boxes(block); return { P: m.positions, I: m.indices }; })(), e = env(t);
    e.s.fillCups = false;
    const g = gridFor(t, P, e.s.layerHeight), gaps = gapLayers(e.s, g.nLayers), facts = await e.scan(g, { add: [], cut: [] }, gaps, () => {});
    const off = await autoFix(e, g, resinRun(facts, g, e.s, e.reach, gaps), facts);
    expect(off.fixes.length).toBe(0);
    expect(off.skips.find((k) => k.for.kind === 'cup')?.why).toMatch(/filling cups in is off/);
  });

  it('leaves a hole through a raft alone', async () => {
    const { before, r } = await fix([[0, 0, 0, 8, 20, 1], [12, 0, 0, 20, 20, 1], [8, 0, 0, 12, 8, 1], [8, 12, 0, 12, 20, 1]]);
    expect(before.issues.cups.length).toBe(1);
    expect(before.issues.cups[0].minor).toBe(true);
    expect(r.fixes.length).toBe(0);
  });

  it('drills sideways when the cup sits on the plate', async () => {
    const { before, r } = await fix(cup(0, 0, 0, 16, 4, 1));
    expect(count(before).cups).toBe(1);
    expect(count(r.after).cups).toBe(0);
    const v = r.fixes.find((f) => f.op === 'cut')!.shapes[0];
    expect(v.t === 'rod' && Math.abs(v.a[2] - v.b[2]) < 1e-9).toBe(true); // level
  }, 60_000);

  it('supports a mushroom cap overhang, and shares a pad pull over more tips', async () => {
    // a 3 × 3 mm stem with a 12 × 12 mm cap; a raft with a 12 mm pad on one 0.3 mm pin
    const { before, r } = await fix([[0, 0, 0, 3, 3, 4], [-4.5, -4.5, 4, 7.5, 7.5, 5], [20, 0, 0, 40, 20, 1], [29.85, 9.85, 1, 30.15, 10.15, 3], [24, 4, 3, 36, 16, 3.5]]);
    expect(count(before).overhangs).toBeGreaterThanOrEqual(2);
    expect(before.loads.weak.some((w) => w.ratio >= 1)).toBe(true);
    expect(count(r.after).overhangs).toBe(0);
    expect(count(r.after).islands).toBe(0);
    expect(r.after.loads.weak.filter((w) => w.ratio >= 0.7)).toHaveLength(0);
  }, 60_000);

  it('switching a fix off and checking again brings its issue back', async () => {
    const m = boxes([[0, 0, 0, 10, 10, 3], [20, 0, 2, 26, 6, 4]]), t: Tris = { P: m.positions, I: m.indices };
    const { r, e, g } = await fix([[0, 0, 0, 10, 10, 3], [20, 0, 2, 26, 6, 4]]);
    void t;
    for (const f of r.fixes) f.on = false;
    expect(geomOf(r.fixes).add.length).toBe(0);
    const again = await recheck(e, g, r);
    expect(count(again.after).islands).toBe(1);
  }, 60_000);
});

describe('plate grip', () => {
  it('lays a raft under a wide plate standing on four thin legs, and the grip then holds', async () => {
    // a 40 × 40 × 2 mm plate on 0.8 mm legs at its corners, 3 mm up: 2.6 mm² on the plate against 1,600 mm² peeled
    const legs: Box[] = [[1, 1], [38.2, 1], [1, 38.2], [38.2, 38.2]].map(([x, y]) => [x, y, 0, x + 0.8, y + 0.8, 3.05] as Box);
    const { before, r } = await fix([[0, 0, 3, 40, 40, 5], ...legs]);
    expect(before.loads.grip[0].ratio).toBeGreaterThan(1);
    const raft = r.fixes.filter((f) => f.what === 'raft');
    expect(raft.length).toBe(1);
    expect(raft[0].shapes[0].t).toBe('slab');
    expect(r.after.loads.grip[0].ratio).toBeLessThan(0.75);
    expect(r.outcomes.find((o) => o.kind === 'grip')?.state).toBe('fixed');
  });
});

describe('rafts like Blueprint Studio\'s', () => {
  /** Directed edges of a triangle soup, keyed by rounded vertices: each must come once each way in a closed mesh. */
  const closed = (T: number[]) => {
    const key = (o: number) => `${T[o].toFixed(4)},${T[o + 1].toFixed(4)},${T[o + 2].toFixed(4)}`, E = new Map<string, number>();
    for (let t = 0; t < T.length; t += 9) for (let e = 0; e < 3; e++) { const a = key(t + 3 * e), b = key(t + 3 * ((e + 1) % 3)); E.set(`${a}>${b}`, (E.get(`${a}>${b}`) ?? 0) + 1); }
    for (const [k, n] of E) { const [a, b] = k.split('>'); if (n !== 1 || E.get(`${b}>${a}`) !== 1) return false; }
    return true;
  };
  const volume = (T: number[]) => { let v = 0; for (let t = 0; t < T.length; t += 9) v += (T[t] * (T[t + 4] * T[t + 8] - T[t + 5] * T[t + 7]) - T[t + 1] * (T[t + 3] * T[t + 8] - T[t + 5] * T[t + 6]) + T[t + 2] * (T[t + 3] * T[t + 7] - T[t + 4] * T[t + 6])) / 6; return v; };
  it('flares out 45° from the plate, with tapered holes in the gaps, as one closed solid', () => {
    // a 30 × 20 mm outline at the plate, feet along two edges: the middle is free for holes
    const feet: [number, number][] = [];
    for (let x = 2; x <= 28; x += 2.8) feet.push([x, 2], [x, 18]);
    const r = raftShape([0, 0, 30, 0, 30, 20, 0, 20], feet);
    if (r.t !== 'slab') throw new Error('not a slab');
    expect(r.z1 - r.z0).toBe(RAFT_H);
    expect(r.holes!.length).toBeGreaterThan(0);
    for (const [x, y, r0, r1] of r.holes!) {
      expect(r0).toBeCloseTo(1.5); expect(r1).toBeCloseTo(2.5);
      for (const [fx, fy] of feet) expect(Math.hypot(fx - x, fy - y)).toBeGreaterThanOrEqual(3.3);
    }
    const T = shapeTris(r);
    expect(closed(T)).toBe(true);
    // a frustum of the outline (30 × 20 at the plate, 32 × 22 at the top), less the holes' cone frustums
    // (the mesh's holes are 16-gons in their circles)
    const outer = 600 + 50 + 4 / 3, hole = (Math.PI / 3) * (1.5 ** 2 + 1.5 * 2.5 + 2.5 ** 2) * (8 / Math.PI) * Math.sin(Math.PI / 8);
    expect(volume(T)).toBeCloseTo(outer - r.holes!.length * hole, 0);
    // in the layers: wider at the top than at the plate, the holes open through both
    const g: Grid = { pitch: 0.1, nx: 400, ny: 300, origin: [-5, -5], z0: 0, layerHeight: 0.05, nLayers: 20 }, f: FixGeom = { add: [r], cut: [] };
    const bottom = pixels(fixLayer(f, g, 0).add) * 0.01, top = pixels(fixLayer(f, g, 19).add) * 0.01;
    expect(bottom).toBeCloseTo(600 - r.holes!.length * Math.PI * 1.525 ** 2, -1);
    // the holes widen as fast as the outline grows, so the area hardly changes: the outline's width does
    const width = (R: Runs | null) => { let a = Infinity, b = -Infinity; for (let q = 0; q < R!.x0.length; q++) { a = Math.min(a, R!.x0[q]); b = Math.max(b, R!.x1[q]); } return (b - a + 1) * 0.1; };
    expect(width(fixLayer(f, g, 0).add)).toBeCloseTo(30.1, 0);
    expect(width(fixLayer(f, g, 19).add)).toBeCloseTo(31.95, 0);
    expect(top).toBeGreaterThan(bottom);
  });
  it('stands the supports on the plate on a raft, its holes clear of them, and the print checks clean', async () => {
    // a floating 20 × 20 mm block 4 mm up
    const { before, r } = await fix([[0, 0, 4, 20, 20, 6]]);
    expect(count(before).islands).toBe(1);
    const rafts = r.fixes.filter((f) => f.what === 'raft'), feet = r.fixes.map(footOf).filter((p) => p);
    expect(rafts.length).toBe(1);
    expect(feet.length).toBeGreaterThan(4);
    const s = rafts[0].shapes[0];
    if (s.t !== 'slab') throw new Error('not a slab');
    // every foot inside the raft by about RAFT_EDGE; holes clear of every foot
    const inside = (x: number, y: number) => { let ok = true; const P = s.pts, n = P.length / 2; for (let i = 0; i < n; i++) { const j = (i + 1) % n; if ((P[2 * j] - P[2 * i]) * (y - P[2 * i + 1]) - (P[2 * j + 1] - P[2 * i + 1]) * (x - P[2 * i]) < -1e-6) ok = false; } return ok; };
    for (const [x, y] of feet as [number, number][]) { expect(inside(x, y)).toBe(true); expect(inside(x + RAFT_EDGE * 0.9, y) && inside(x - RAFT_EDGE * 0.9, y)).toBe(true); }
    for (const [x, y] of s.holes ?? []) for (const [fx, fy] of feet as [number, number][]) expect(Math.hypot(fx - x, fy - y)).toBeGreaterThanOrEqual(3.3);
    expect(count(r.after).islands).toBe(0);
    expect(r.after.loads.grip.every((p) => p.ratio < 0.75)).toBe(true);
  });
  it('makes none when switched off, or when the part comes within 0.5 mm of its top', async () => {
    const off = await fix([[0, 0, 4, 20, 20, 6]], { raft: false });
    expect(off.r.fixes.some((f) => f.what === 'raft')).toBe(false);
    expect(count(off.r.after).islands).toBe(0);
    // raised 1.2 mm: a 1 mm raft would come within 0.2 mm of it
    const low = await fix([[0, 0, 1.2, 20, 20, 3]]);
    expect(low.r.fixes.some(footOf)).toBe(true);
    expect(low.r.fixes.some((f) => f.what === 'raft')).toBe(false);
  });
});

describe('faces too flat to build alone', () => {
  it('makes no support shorter than MIN_SUPPORT_L: a ledge over a thin gap is left, with the reason', async () => {
    // a 20 × 10 slab on a post, over a base: the slab's underside hangs `gap` mm over the base
    const ledge = (gap: number): Box[] => [[0, 0, 0, 20, 10, 2], [8, 3, 2, 12, 7, 2 + gap], [0, 0, 2 + gap, 20, 10, 3 + gap]];
    const thin = await fix(ledge(0.5));
    expect(count(thin.before).overhangs).toBeGreaterThan(0);
    expect(thin.r.fixes.filter((f) => f.what === 'support')).toHaveLength(0);
    expect(thin.r.skips.map((k) => k.why).join(' ')).toMatch(/gap under it is only 0\.50 mm, too short for a support/);
    const tall = await fix(ledge(3));
    const sup = tall.r.fixes.filter((f) => f.what === 'support');
    expect(sup.length).toBeGreaterThan(0);
    expect(count(tall.r.after).overhangs).toBe(0);
    // every support it makes is at least MIN_SUPPORT_L long
    for (const f of sup) {
      const z = f.shapes.flatMap((q) => (q.t === 'cone' ? [q.z0, q.z1] : []));
      expect(Math.max(...z) - Math.min(...z)).toBeGreaterThan(MIN_SUPPORT_L - 0.1);
    }
  });

  it('puts one grid of supports under a 25° cone and the re-check finds nothing left hanging', async () => {
    const { before, r } = await fix(cone(25, 8));
    expect(before.issues.overhangs.length).toBeGreaterThan(0);
    const n = r.fixes.filter((f) => f.what === 'support').length;
    // the underside is π (8² − 1²) ≈ 198 mm² seen from below: a 2.8 mm grid is about 25 supports, plus the rim's
    expect(n).toBeGreaterThan(10);
    expect(n).toBeLessThan(120);
    expect(r.after.issues.overhangs.reduce((a, o) => a + o.total, 0)).toBeLessThan(2);
  });
});


describe('checking again after fixing', () => {
  const same = (a: LayerFacts[], b: LayerFacts[]) => {
    expect(a.length).toBe(b.length);
    for (let k = 0; k < a.length; k++) {
      expect([a[k].px, a[k].solid.n, a[k].hole.n], `layer ${k}`).toEqual([b[k].px, b[k].solid.n, b[k].hole.n]);
      const A = factBuffers(a[k]), B = factBuffers(b[k]);
      expect(A.length).toBe(B.length);
      A.forEach((buf, i) => expect(new Uint8Array(buf), `layer ${k} buffer ${i}`).toEqual(new Uint8Array(B[i])));
    }
  };

  it('makes again only the layers new fixes change, and finds what a whole scan finds', async () => {
    // a tall tower, and two blocks floating at different heights beside it
    const { r, e, g: g0 } = await fix([[0, 0, 0, 4, 4, 12], [10, 0, 2, 16, 6, 3], [20, 0, 4, 26, 6, 5]]);
    const low = r.fixes.filter((f) => f.for.at[0] < 18), high = r.fixes.filter((f) => f.for.at[0] >= 18);
    expect(low.length).toBeGreaterThan(0);
    expect(high.length).toBeGreaterThan(0);
    const g = gridWith(g0, r.fixes), gaps = gapLayers(e.s, g.nLayers);
    const whole = await e.scan(g, geomOf(r.fixes), gaps, () => {});
    // the first round's way (nothing fixed yet), and a later round's (the low block's supports there already)
    for (const [had, added] of [[[], r.fixes], [low, high]]) {
      const only = changedLayers(g, added, gaps);
      expect(only.reduce((n, [a, b]) => n + b - a, 0)).toBeLessThan(g.nLayers * 0.6); // the tower's top is left alone
      const before = await e.scan(g, geomOf(had), gaps, () => {});
      same(await scanAgain(e, g, r.fixes, added, gaps, { g, facts: before }, () => {}), whole);
    }
  }, 120_000);

  it('makes again the faces above a fix that look down at it (slope, gaps that fill in) too', async () => {
    // a tower with a wide ledge out from it at 6 mm; slabs added under the ledge and beside it, and one cut into it
    const m = boxes([[0, 0, 0, 4, 4, 12], [0, 0, 6, 14, 4, 7]]), t: Tris = { P: m.positions, I: m.indices }, e = env(t);
    const g = gridFor(t, P, e.s.layerHeight), gaps = gapLayers(e.s, g.nLayers);
    const slab = (x0: number, x1: number, z0: number, z1: number) => ({ t: 'slab' as const, pts: [x0, 0.5, x1, 0.5, x1, 3.5, x0, 3.5], z0, z1 });
    let id = 0;
    const fx = (op: 'add' | 'cut', ...shapes: ReturnType<typeof slab>[]): Fix =>
      ({ id: ++id, op, what: 'support', shapes, for: { kind: 'overhang', at: [0, 0, 0], layer: 0 }, round: 1, on: true });
    const all = [
      fx('add', slab(6, 7, 4.98, 5.06)), // in the layer the ledge's face is judged against for its slope, 1 mm below it
      fx('add', slab(9, 10, 5.76, 5.79)), // 0.2 mm under it: the gap fills in
      fx('add', slab(12, 13, 2, 3)),
      fx('cut', slab(10.5, 11.5, 6.6, 7.2)),
    ];
    for (let i = 0; i < all.length; i++) {
      const added = [all[i]], had = all.filter((_, j) => j !== i);
      const whole = await e.scan(g, geomOf(all), gaps, () => {}), before = await e.scan(g, geomOf(had), gaps, () => {});
      same(await scanAgain(e, g, all, added, gaps, { g, facts: before }, () => {}), whole);
    }
  }, 120_000);
});
