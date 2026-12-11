import { describe, expect, it } from 'vitest';
import { findIssues, MINOR_CUP_AREA, MINOR_ISLAND_VOLUME, MINOR_OVERHANG_AREA, overhangReach } from '../../src/resin/issues';
import { gridFor, LayerSweep, runPixels, scanStack, type Tris } from '../../src/resin/layerscan';
import { defaultResinSettings } from '../../src/resin/settings';
import type { MeshData } from '../../src/sim/types';
import { boxes, inward, join, sphere } from './shapes';

const tris = (m: MeshData): Tris => ({ P: m.positions, I: m.indices });
const P = 0.1, H = 0.1, REACH = 0.74;
/** Slices and checks a mesh at 0.1 mm pixels and layers. */
function check(m: MeshData) {
  const t = tris(m), g = gridFor(t, P, H);
  return { g, issues: findIssues(scanStack(t, g, REACH / P), g) };
}
const layerAt = (z: number) => Math.floor(z / H);

describe('resin slicer (runs)', () => {
  it('slices a box into equal full layers', () => {
    const t = tris(boxes([[0, 0, 0, 10, 8, 5]])), g = gridFor(t, 0.1, 0.05), sw = new LayerSweep(t, g);
    expect(g.nLayers).toBe(100);
    for (let k = 0; k < 100; k++) {
      const a = runPixels(sw.at(k)) * 0.01;
      if (k % 33 === 0) expect(a).toBeCloseTo(80, 0);
    }
  });

  it("matches a sphere's cross-sections and volume", () => {
    const r = 10, t = tris(sphere(r)), g = gridFor(t, 0.05, 0.1), sw = new LayerSweep(t, g);
    let vol = 0;
    for (let k = 0; k < g.nLayers; k++) {
      const a = runPixels(sw.at(k)) * 0.0025, z = (k + 0.5) * 0.1;
      vol += a * 0.1;
      if (k % 40 === 10) expect(a / (Math.PI * (r * r - (z - r) ** 2))).toBeCloseTo(1, 1);
    }
    expect(vol / ((4 / 3) * Math.PI * r ** 3)).toBeCloseTo(1, 1);
  });
});

describe('fill rule', () => {
  it('adds overlapping shells together (a support pushed into the part) and keeps inward shells hollow', () => {
    const k = (m: MeshData, z: number) => { const t = tris(m), g = gridFor(t, P, H); return runPixels(new LayerSweep(t, g).at(layerAt(z))) * P * P; };
    expect(k(boxes([[0, 0, 0, 10, 10, 10], [4, 4, 0, 6, 6, 12]]), 5)).toBeCloseTo(100, 0); // union, not 100 − 4
    expect(k(join(boxes([[0, 0, 0, 10, 10, 10]]), inward(boxes([[2, 2, 2, 8, 8, 8]]))), 5)).toBeCloseTo(64, 0);
  });
});

describe('overhang reach', () => {
  it('is 2 mm on the Reflex\'s heated tank at 50 µm (plate B\'s ledges), less on FEP, more on a gentler release', () => {
    const s = defaultResinSettings();
    const fep = overhangReach({ ...s, release: 'fep' }), tilt = overhangReach({ ...s, release: 'tilt' });
    expect(overhangReach({ ...s, release: 'heated' })).toBeCloseTo(2, 1);
    expect(fep).toBeGreaterThan(0.5);
    expect(fep).toBeLessThan(2);
    expect(tilt).toBeGreaterThan(fep);
    expect(overhangReach({ ...s, release: 'fep', layerHeight: 0.1 })).toBeCloseTo(2 * fep, 6);
  });
});

describe('islands', () => {
  it('finds a block floating above the plate that nothing ever reaches', () => {
    const { issues } = check(boxes([[0, 0, 0, 10, 10, 2], [20, 0, 5, 24, 4, 8]]));
    expect(issues.islands.length).toBe(1);
    const i = issues.islands[0];
    expect(i.start).toBe(layerAt(5));
    expect(i.attached).toBeNull();
    expect(i.area).toBeCloseTo(16, 0);
    expect(issues.overhangs.length).toBe(0); // a floating part is an island, not an overhang
  });

  it('says where a floating block is reached by a bridge, and flags the bridge as an overhang', () => {
    const { issues } = check(boxes([[0, 0, 0, 2, 2, 10], [10, 0, 4, 12, 2, 10], [2, 0, 8, 10, 2, 10]]));
    expect(issues.islands.length).toBe(1);
    expect(issues.islands[0].start).toBe(layerAt(4));
    expect(issues.islands[0].attached).toBe(layerAt(8));
    expect(issues.overhangs.length).toBe(1);
    expect(issues.overhangs[0].start).toBe(layerAt(8));
    // the bridge's middle, more than the reach from the pillar and the block: (8 − 2·0.74) × 2 mm
    expect(issues.overhangs[0].area).toBeGreaterThan(11.5);
    expect(issues.overhangs[0].area).toBeLessThan(14.5);
  });
});

describe('island edge cases', () => {
  it('a piece one pixel beside the layer below is held (light bleed), two layers of float count as minor', () => {
    // a column ending at z = 5 and a block starting there right beside it: its first layer only touches the
    // column's last layer at their edges, without sharing a pixel
    const touching = check(boxes([[0, 0, 0, 2, 2, 5], [2, 0, 5, 4, 2, 10]])).issues;
    expect(touching.islands.length).toBe(0);
    // the same block one pixel farther out does float
    expect(check(boxes([[0, 0, 0, 2, 2, 5], [2.1, 0, 5, 4, 2, 10]])).issues.islands.length).toBe(1);
    // a block 1 mm away that a bridge reaches two layers later
    const brief = check(boxes([[0, 0, 0, 2, 2, 10], [3, 0, 5, 5, 2, 10], [2, 0, 5.2, 3, 2, 10]])).issues;
    expect(brief.islands.length).toBe(1);
    expect(brief.islands[0].minor).toBe(true);
  });
});

describe('overhangs', () => {
  it('lets a 45° step-out pass and flags a 3 mm shelf', () => {
    const slope: [number, number, number, number, number, number][] = [];
    for (let i = 0; i < 20; i++) slope.push([0, 0, i * H, 5 + i * H, 5, (i + 1) * H]);
    expect(check(boxes(slope)).issues.overhangs.length).toBe(0);
    const { issues } = check(boxes([[0, 0, 0, 5, 5, 3], [0, 0, 3, 8, 5, 4]]));
    expect(issues.overhangs.length).toBe(1);
    expect(issues.overhangs[0].start).toBe(layerAt(3));
    expect(issues.overhangs[0].area).toBeCloseTo((3 - REACH) * 5, 0);
  });
});

describe('minor islands', () => {
  it('a pin tip with under MINOR_ISLAND_VOLUME floating is minor; a thicker one floating as long is not', () => {
    // a pin hanging beside a block from z 3, reached by a bar from the block at z 4: it floats 1 mm
    const pin = (w: number) => check(boxes([[0, 0, 0, 5, 5, 5], [7, 0, 3, 7 + w, w, 6], [5, 0, 4, 7 + w, w, 4.5]])).issues;
    const thin = pin(0.6).islands, thick = pin(1.2).islands;
    expect(thin.length).toBe(1);
    expect(thin[0].volume).toBeCloseTo(0.36, 1);
    expect(thin[0].minor).toBe(true);
    expect(thick.length).toBe(1);
    expect(thick[0].volume).toBeGreaterThan(MINOR_ISLAND_VOLUME);
    expect(thick[0].minor).toBe(false);
  });
});

describe('minor overhangs', () => {
  it('a fringe under MINOR_OVERHANG_AREA in all is minor; a wider shelf is not', () => {
    // one layer reaching 2 mm out, about 1.3 mm past the reach (0.74 mm): 0.3 mm wide is about 0.4 mm², 3 mm wide about 4 mm²
    const narrow = check(boxes([[0, 0, 0, 5, 5, 3], [0, 0, 3, 7, 0.3, 3.1]])).issues.overhangs;
    const wide = check(boxes([[0, 0, 0, 5, 5, 3], [0, 0, 3, 7, 3, 3.1]])).issues.overhangs;
    expect(narrow.length).toBe(1);
    expect(narrow[0].total).toBeLessThan(MINOR_OVERHANG_AREA);
    expect(narrow[0].minor).toBe(true);
    expect(wide.length).toBe(1);
    expect(wide[0].minor).toBe(false);
  });
});

/** An open-top tray on the plate, 20 × 20 × 10 with 1 mm walls; `slot` cuts a 4 mm gap in the front wall from z0 to z1. */
function tray(slot?: [number, number]) {
  const walls: [number, number, number, number, number, number][] = [
    [0, 0, 0, 20, 20, 1],
    [0, 19, 1, 20, 20, 10], [0, 1, 1, 1, 19, 10], [19, 1, 1, 20, 19, 10],
  ];
  if (!slot) walls.push([0, 0, 1, 20, 1, 10]);
  else {
    walls.push([0, 0, 1, 8, 1, 10], [12, 0, 1, 20, 1, 10]);
    if (slot[0] > 1) walls.push([8, 0, 1, 12, 1, slot[0]]);
    if (slot[1] < 10) walls.push([8, 0, slot[1], 12, 1, 10]);
  }
  return boxes(walls);
}

describe('suction cups and resin traps', () => {
  it('finds the cup in an open tray standing on its floor', () => {
    const { issues } = check(tray());
    expect(issues.cups.length).toBe(1);
    const c = issues.cups[0];
    expect(c.start).toBe(layerAt(1));
    expect(c.area).toBeCloseTo(18 * 18, -1);
    expect(c.vented).toBeNull();
    expect(c.sealed).toBe(false);
    expect(issues.traps.length).toBe(0);
  });

  it('a vent at the bottom of the wall removes the cup', () => {
    expect(check(tray([1, 3])).issues.cups.length).toBe(0);
  });

  it('a vent high up ends the cup where it opens', () => {
    const { issues } = check(tray([7, 9]));
    expect(issues.cups.length).toBe(1);
    expect(issues.cups[0].vented).toBe(layerAt(7));
  });

  it('a closed hollow box is a cup while it prints and a trap after', () => {
    const { issues } = check(join(boxes([[0, 0, 0, 20, 20, 20]]), inward(boxes([[5, 5, 5, 15, 15, 15]]))));
    expect(issues.traps.length).toBe(1);
    expect(issues.traps[0].volume).toBeCloseTo(1000, -1);
    expect(issues.cups.length).toBe(1);
    expect(issues.cups[0].sealed).toBe(true);
  });

  it('a drain hole in the lid keeps the box from trapping resin', () => {
    const m = boxes([
      [0, 0, 0, 20, 20, 2], // floor
      [0, 0, 2, 20, 2, 12], [0, 18, 2, 20, 20, 12], [0, 2, 2, 2, 18, 12], [18, 2, 2, 20, 18, 12], // walls
      [2, 2, 10, 9, 18, 12], [11, 2, 10, 18, 18, 12], [9, 2, 10, 11, 9, 12], [9, 11, 10, 11, 18, 12], // lid, 2 mm hole
    ]);
    const { issues } = check(m);
    expect(issues.traps.length).toBe(0);
    expect(issues.cups.length).toBe(1);
    expect(issues.cups[0].sealed).toBe(false);
  });

  it('a hole through a raft has the plate as its floor: minor, and no pull on the part', () => {
    // a 20 × 20 × 1 raft with a 4 × 4 hole through it
    const { issues } = check(boxes([[0, 0, 0, 8, 20, 1], [12, 0, 0, 20, 20, 1], [8, 0, 0, 12, 8, 1], [8, 12, 0, 12, 20, 1]]));
    expect(issues.cups.length).toBe(1);
    const c = issues.cups[0];
    expect(c.start).toBe(0);
    expect(c.plateFloor).toBeCloseTo(16, 0);
    expect(c.pull).toBeCloseTo(0, 1);
    expect(c.minor).toBe(true);
    for (const L of issues.cupPull) for (const v of L) expect(v).toBeCloseTo(0, 3);
    // drawn plain in the Layers view unless all issues are asked for
    for (let m = 0; m < c.members.length; m += 2) expect(issues.quietHole[c.members[m]][c.members[m + 1]]).toBe(1);
  });

  it('a support foot on the plate inside a raft hole is floor too: the hole stays minor', () => {
    // a 30 × 30 × 1 raft with a 10 × 10 hole; a 6 × 6 foot 0.2 mm tall in it, then a 1 × 1 shaft
    const raft: [number, number, number, number, number, number][] = [[0, 0, 0, 10, 30, 1], [20, 0, 0, 30, 30, 1], [10, 0, 0, 20, 10, 1], [10, 20, 0, 20, 30, 1]];
    const { issues } = check(boxes([...raft, [12, 12, 0, 18, 18, 0.2], [14.5, 14.5, 0.2, 15.5, 15.5, 1.5]]));
    expect(issues.cups.length).toBe(1);
    expect(issues.cups[0].plateFloor).toBeCloseTo(100, -1);
    expect(issues.cups[0].pull).toBeLessThan(MINOR_CUP_AREA);
    expect(issues.cups[0].minor).toBe(true);
  });

  it('a raft hole that widens upward is minor however much it pulls, and its pull stays in the loads', () => {
    // 6 × 6 hole through a 1 mm raft, narrowed to 2 × 2 for its first 0.5 mm
    const { issues } = check(boxes([[0, 0, 0, 12, 30, 1], [18, 0, 0, 30, 30, 1], [12, 0, 0, 18, 12, 1], [12, 18, 0, 18, 30, 1],
      [12, 12, 0, 14, 18, 0.5], [16, 12, 0, 18, 18, 0.5], [14, 12, 0, 16, 14, 0.5], [14, 16, 0, 16, 18, 0.5]]));
    expect(issues.cups.length).toBe(1);
    const c = issues.cups[0];
    expect(c.start).toBe(0);
    expect(c.pull).toBeGreaterThan(MINOR_CUP_AREA);
    expect(c.minor).toBe(true);
    expect(Math.max(...issues.cupPull.flatMap((L) => [...L]))).toBeGreaterThan(0);
  });

  it('a small pocket is minor; a large one is not, and both pull on the part', () => {
    const pocket = (w: number) => boxes([[0, 0, 0, 20, 20, 1], [0, 0, 1, 10 - w / 2, 20, 4], [10 + w / 2, 0, 1, 20, 20, 4], [10 - w / 2, 0, 1, 10 + w / 2, 10 - w / 2, 4], [10 - w / 2, 10 + w / 2, 1, 10 + w / 2, 20, 4]]);
    const small = check(pocket(3)).issues.cups, big = check(pocket(10)).issues.cups;
    expect(small.length).toBe(1);
    expect(small[0].plateFloor).toBe(0);
    expect(small[0].pull).toBeCloseTo(9, 0);
    expect(small[0].minor).toBe(true);
    expect(big.length).toBe(1);
    expect(big[0].pull).toBeCloseTo(100, -1);
    expect(big[0].minor).toBe(false);
  });
});
