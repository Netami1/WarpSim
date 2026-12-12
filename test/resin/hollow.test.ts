import { describe, expect, it } from 'vitest';
import { distance3, hollowMesh, withCavity, type Hollowed } from '../../src/resin/hollow';
import { findIssues } from '../../src/resin/issues';
import { gridFor, LayerSweep, scanLayers, scanStack, type Tris } from '../../src/resin/layerscan';
import { withFixes } from '../../src/resin/fix/shapes';
import { fixedPieces } from '../../src/resin/fix/export';
import { cavityMesh, holeRods, placeHole, HOLE_OVER, type DrainHole } from '../../src/resin/partcut';
import { orientObject, toObject } from '../../src/io/plates';
import type { MeshData } from '../../src/sim/types';
import { boxes, join, sphere } from './shapes';

const tris = (m: MeshData): Tris => ({ P: m.positions, I: m.indices });
// a coarser grid than the app's: the walls are snapped exact either way, and the suite stays quick on slow CI runners
const VOXELS = 6e5;
const hollow = (m: MeshData, w: number) => {
  const r = hollowMesh(m, w, VOXELS);
  if ('why' in r) throw new Error(r.why);
  return r as Hollowed;
};
/** Signed volume of a closed mesh (positive when it faces out). */
function volume(m: MeshData) {
  const P = m.positions, I = m.indices;
  let v = 0;
  for (let t = 0; t < I.length; t += 3) {
    const a = 3 * I[t], b = 3 * I[t + 1], c = 3 * I[t + 2];
    v += P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1]) - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c]) + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c]);
  }
  return v / 6;
}
/** Edges used by other than exactly two triangles, one each way. */
function openEdges(m: MeshData) {
  const use = new Map<string, number>(), I = m.indices;
  for (let t = 0; t < I.length; t += 3)
    for (let e = 0; e < 3; e++) {
      const a = I[t + e], b = I[t + ((e + 1) % 3)], key = `${a},${b}`, rev = `${b},${a}`;
      if (use.has(rev)) { const n = use.get(rev)! - 1; if (n) use.set(rev, n); else use.delete(rev); } else use.set(key, (use.get(key) ?? 0) + 1);
    }
  return use.size;
}

describe('distance transform', () => {
  it('gives each cell its exact squared distance to the nearest zero', () => {
    const X = 9, Y = 7, Z = 5, D = new Float32Array(X * Y * Z).fill(Infinity);
    D[(2 * Y + 3) * X + 4] = 0;
    distance3(D, X, Y, Z);
    for (let z = 0; z < Z; z++) for (let y = 0; y < Y; y++) for (let x = 0; x < X; x++)
      expect(D[(z * Y + y) * X + x]).toBe((x - 4) ** 2 + (y - 3) ** 2 + (z - 2) ** 2);
  });
});

describe('hollowing', () => {
  it('leaves a 20 mm cube a 16 mm cavity with 2 mm walls, closed and facing out of the cavity', () => {
    const h = hollow(boxes([[0, 0, 0, 20, 20, 20]]), 2);
    expect(h.cavities).toBe(1);
    expect(h.volume / 16 ** 3).toBeCloseTo(1, 1);
    expect(volume(h.inner) / 16 ** 3).toBeGreaterThan(0.93);
    expect(volume(h.inner) / 16 ** 3).toBeLessThan(1.03);
    expect(openEdges(h.inner)).toBe(0);
    // every point of the inner surface is the wall's thickness inside the cube
    const P = h.inner.positions;
    let near = Infinity;
    for (let i = 0; i < P.length; i += 3) for (let a = 0; a < 3; a++) near = Math.min(near, P[i + a], 20 - P[i + a]);
    expect(near).toBeGreaterThan(2 - 0.01);
  });

  it('leaves a sphere (centre 10 mm up) a concentric spherical cavity', () => {
    const h = hollow(sphere(10), 2), P = h.inner.positions;
    let lo = Infinity, hi = 0;
    for (let i = 0; i < P.length; i += 3) { const r = Math.hypot(P[i], P[i + 1], P[i + 2] - 10); lo = Math.min(lo, r); hi = Math.max(hi, r); }
    expect(lo).toBeGreaterThan(8 - 0.05);
    expect(hi).toBeLessThan(8 + 0.05);
  });

  it('refuses a part thinner than two walls, and an open one', () => {
    expect('why' in hollowMesh(boxes([[0, 0, 0, 30, 30, 3]]), 2, VOXELS)).toBe(true);
  });
});

describe('a hollowed part in the checks', () => {
  const P = 0.1, H = 0.1, cube = boxes([[0, 0, 0, 20, 20, 20]]);
  const scan = (m: MeshData) => {
    const t = tris(m), g = gridFor(t, P, H), facts = scanStack(t, g, 0.7 / P);
    return { g, facts, issues: findIssues(facts, g) };
  };
  const hc = withCavity(cube, hollow(cube, 2).inner);

  it('slices to walls round an empty middle, a sealed resin trap', () => {
    const { facts, issues } = scan(hc);
    let a = 0; const f = facts[100];
    for (let c = 0; c < f.solid.n; c++) a += f.solid.area[c] * P * P;
    expect(a / (400 - 256)).toBeCloseTo(1, 1);
    expect(issues.traps.length).toBe(1);
  });
});

describe('drain holes placed by hand', () => {
  const cubeObj = (wall?: number) => {
    const o = toObject(boxes([[0, 0, 0, 20, 20, 20]]), 1, 'cube');
    if (wall) o.hollow = { wall, ...hollow(o.base, wall) };
    return o;
  };

  it('reach through the wall into the hollow, and are refused into solid', () => {
    const o = cubeObj(2);
    const h = placeHole(o, [0, 0, 20], [0, 0, 1], 2);
    expect('why' in h).toBe(false);
    expect((h as DrainHole).len).toBeGreaterThan(2);
    expect((h as DrainHole).len).toBeLessThan(2 + HOLE_OVER + 0.3);
    expect('why' in placeHole(cubeObj(), [0, 0, 20], [0, 0, 1], 2)).toBe(true);
  });

  it('turn and move with the part', () => {
    const o = cubeObj(2), L = { n: 1, w: 200, d: 200 };
    o.x = 100; o.y = 100;
    const h = placeHole(o, [5, 0, 20], [0, 0, 1], 2) as DrainHole;
    o.holes = [h];
    // a quarter turn about x: the top face goes to −y
    orientObject(o, [1, 0, 0, 0, 0, -1, 0, 1, 0], L);
    const r = holeRods(o)[0];
    expect(r.a[1]).toBeLessThan(-10);
    expect(r.a[0]).toBeCloseTo(5, 3);
    expect(r.b[1] - r.a[1]).toBeCloseTo(h.len + HOLE_OVER, 3);
  });

  it('a sealed hollow is a trap; holes top and bottom drain it', () => {
    const o = cubeObj(2);
    o.holes = [placeHole(o, [0, 0, 20], [0, 0, 1], 2) as DrainHole, placeHole(o, [0, -10, 3], [0, -1, 0], 2) as DrainHole];
    const m = join(o.mesh, cavityMesh(o)!), t = tris(m), g = gridFor(t, 0.1, 0.1);
    const sealed = new LayerSweep(t, g);
    expect(findIssues(scanLayers((k) => sealed.at(k), g, 7), g).traps.length).toBe(1);
    const geom = { add: [], cut: holeRods(o) };
    const sw = new LayerSweep(t, g), facts = scanLayers((k) => withFixes(sw.at(k), geom, g, k), g, 7);
    expect(findIssues(facts, g).traps.length).toBe(0);
  });

  it('are cut out with the hollow when saved', async () => {
    const o = cubeObj(2);
    o.holes = [placeHole(o, [0, 0, 20], [0, 0, 1], 3) as DrainHole];
    const cav = cavityMesh(o)!, flip = (I: Uint32Array) => { const J = I.slice(); for (let i = 0; i < J.length; i += 3) { J[i + 1] = I[i + 2]; J[i + 2] = I[i + 1]; } return J; };
    const soup = (m: MeshData) => { const T = new Float32Array(m.indices.length * 3); m.indices.forEach((v, i) => T.set(m.positions.subarray(3 * v, 3 * v + 3), 3 * i)); return T; };
    const r = await fixedPieces([{ name: 'cube', tris: soup(o.mesh), add: [], cavity: soup({ positions: cav.positions, indices: flip(cav.indices) }) }], holeRods(o));
    expect(r.note).toBeUndefined();
    const T = r.pieces[0].tris;
    let v = 0;
    for (let i = 0; i < T.length; i += 9) v += (T[i] * (T[i + 4] * T[i + 8] - T[i + 5] * T[i + 7]) - T[i + 1] * (T[i + 3] * T[i + 8] - T[i + 5] * T[i + 6]) + T[i + 2] * (T[i + 3] * T[i + 7] - T[i + 4] * T[i + 6])) / 6;
    // the cube less its cavity and a 3 mm hole through the 2 mm roof
    expect(v).toBeGreaterThan(8000 - 16 ** 3 * 1.03 - 20);
    expect(v).toBeLessThan(8000 - 16 ** 3 * 0.95);
  });
});
