import { describe, expect, it } from 'vitest';
import { cleanRegion, resinOrient, surfaceWeights } from '../../src/resin/orient';
import { rotateMesh } from '../../src/io/orient';
import { gridFor, scanStack } from '../../src/resin/layerscan';
import { findIssues } from '../../src/resin/issues';
import { boxes } from './shapes';
import type { MeshData } from '../../src/sim/types';

/** An open-topped box (walls `w` thick), as one closed surface: the outer box with the inside cut down from the top. */
function openBox(W: number, D: number, H: number, w: number): MeshData {
  // outer rim and inner rim at the top, inner floor at w: 16 vertices
  const o = [[0, 0], [W, 0], [W, D], [0, D]], i = [[w, w], [W - w, w], [W - w, D - w], [w, D - w]];
  const pos: number[] = [];
  for (const [x, y] of o) pos.push(x, y, 0); // 0-3 outer bottom
  for (const [x, y] of o) pos.push(x, y, H); // 4-7 outer top
  for (const [x, y] of i) pos.push(x, y, H); // 8-11 inner top
  for (const [x, y] of i) pos.push(x, y, w); // 12-15 inner floor
  const idx: number[] = [];
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, b, c, a, c, d);
  quad(0, 3, 2, 1); // bottom, facing down
  for (let s = 0; s < 4; s++) { const n = (s + 1) % 4; quad(s, n, 4 + n, 4 + s); } // outer walls
  for (let s = 0; s < 4; s++) { const n = (s + 1) % 4; quad(4 + s, 4 + n, 8 + n, 8 + s); } // rim
  for (let s = 0; s < 4; s++) { const n = (s + 1) % 4; quad(8 + s, 8 + n, 12 + n, 12 + s); } // inner walls, facing in
  quad(12, 13, 14, 15); // inner floor, facing up
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

describe('resin orientation', () => {
  it('stands a cube on a corner: no face parallel to the film, nothing flatter than the resin builds alone', () => {
    const r = resinOrient(boxes([[0, 0, 0, 20, 20, 20]]));
    expect(r.current.flatDown).toBeGreaterThan(390);
    expect(r.best.flatDown).toBe(0);
    expect(r.best.support).toBeLessThan(1);
    expect(r.best.tilt).toBeGreaterThan(40);
    expect(r.best.tilt).toBeLessThan(65);
  });

  it('tilts a flat plate up off the film rather than laying it flat', () => {
    const r = resinOrient(boxes([[0, 0, 0, 60, 60, 3]]));
    expect(r.best.flatDown).toBeLessThan(1);
    expect(r.best.peak!).toBeLessThan(0.3 * 3600);
    expect(r.best.tilt).toBeGreaterThan(40);
  });

  it('turns an open box so it does not build as a suction cup', () => {
    const m = openBox(30, 30, 15, 2);
    const r = resinOrient(m);
    expect(r.current.cup!).toBeGreaterThan(500);
    expect(r.best.cup!).toBe(0);
    expect(r.best.traps!).toBe(0);
  });

  it('counts layers from the plate under a raised part, so its first layer floats until supported', () => {
    const m = boxes([[0, 0, 5, 10, 10, 8]]), t = { P: m.positions, I: m.indices };
    const g = gridFor(t, 0.1, 0.05);
    expect(g.z0).toBe(0);
    expect(g.nLayers).toBe(160);
    const iss = findIssues(scanStack(t, g, 7), g);
    expect(iss.islands.filter((i) => !i.minor).length).toBe(1);
    expect(iss.islands[0].start).toBe(100);
  });

  it('picks a pose and spin that fit the build volume, raised by the lift', () => {
    const r = resinOrient(openBox(160, 100, 30, 2), [222, 122, 230], 5);
    const P = rotateMesh(openBox(160, 100, 30, 2), r.rot).positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < P.length; i += 3) for (let c = 0; c < 3; c++) { lo[c] = Math.min(lo[c], P[i + c]); hi[c] = Math.max(hi[c], P[i + c]); }
    expect(hi[0] - lo[0]).toBeLessThanOrEqual(222);
    expect(hi[1] - lo[1]).toBeLessThanOrEqual(122);
    expect(hi[2] - lo[2] + 5).toBeLessThanOrEqual(230);
    expect(r.best.cup ?? 0).toBe(0);
  });

  it('turns fine detail away from the plate, so supports land on the plain side', () => {
    // a 30 × 30 × 3 plate with a grid of 0.8 mm studs on its top (z = 3)
    const bx: [number, number, number, number, number, number][] = [[0, 0, 0, 30, 30, 3]];
    for (let x = 2; x < 28; x += 2.5) for (let y = 2; y < 28; y += 2.5) bx.push([x, y, 3, x + 0.8, y + 0.8, 3.6]);
    const m = boxes(bx), w = surfaceWeights(m).w;
    // studs count as detail, the plate's big faces do not
    expect(Math.max(...w)).toBeGreaterThan(3);
    expect(w[0]).toBeLessThan(1.5);
    const r = resinOrient(m);
    // the studded side's normal (0, 0, 1) after the turn points up, away from the plate
    expect(r.rot[8]).toBeGreaterThan(0.2);
  });

  it('keeps the side marked clean off the supports', () => {
    const m = boxes([[0, 0, 0, 30, 30, 3]]), P = m.positions, I = m.indices;
    // the bottom face (z = 0): marked by clicking one of its triangles
    let tri = -1;
    for (let t = 0; t < I.length / 3 && tri < 0; t++) if ([0, 1, 2].every((k) => P[3 * I[3 * t + k] + 2] === 0)) tri = t;
    const clean = cleanRegion(m, tri);
    expect(clean.length).toBe(2);
    const plain = resinOrient(m), kept = resinOrient(m, undefined, 0, clean);
    expect(kept.best.clean).toBe(0);
    // (0, 0, −1) after the turn: up, away from the plate
    expect(-kept.rot[8]).toBeGreaterThan(0.2);
    // unmarked, either big face may go down
    expect(Math.abs(plain.rot[8])).toBeGreaterThan(0.2);
  });
});

