import { describe, expect, it } from 'vitest';
import { autoOrient, axisRotation, downRotation, flatRegion, IDENTITY, isIdentity, mul3, rotateMesh } from '../src/io/orient';
import { orientObject, placement, plateMesh, toObject } from '../src/io/plates';
import type { MeshData } from '../src/sim/types';

/** A closed box from (0,0,0) to (a,b,c), each face split into n × n quads. */
function box(a: number, b: number, c: number, n = 1, at: [number, number, number] = [0, 0, 0]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  const face = (o: number[], u: number[], v: number[]) => {
    const base = pos.length / 3;
    for (let j = 0; j <= n; j++) for (let i = 0; i <= n; i++) pos.push(...[0, 1, 2].map((k) => at[k] + o[k] + (u[k] * i) / n + (v[k] * j) / n));
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const q = base + j * (n + 1) + i;
      idx.push(q, q + 1, q + n + 2, q, q + n + 2, q + n + 1);
    }
  };
  // outward normals by the right-hand rule: u × v
  face([0, 0, 0], [0, b, 0], [a, 0, 0]); // −z
  face([0, 0, c], [a, 0, 0], [0, b, 0]); // +z
  face([0, 0, 0], [a, 0, 0], [0, 0, c]); // −y
  face([0, b, 0], [0, 0, c], [a, 0, 0]); // +y
  face([0, 0, 0], [0, 0, c], [0, b, 0]); // −x
  face([a, 0, 0], [0, b, 0], [0, 0, c]); // +x
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

/** A closed half-pipe shell along y: radius r (outer), wall t, length len, arch up (a tunnel) standing on its two rims. */
function halfPipe(r = 40, t = 2, len = 100, seg = 48): MeshData {
  const pos: number[] = [], idx: number[] = [];
  const ring = (rad: number, y: number) => { const b = pos.length / 3; for (let i = 0; i <= seg; i++) { const a = (Math.PI * i) / seg; pos.push(rad * Math.cos(a), y, rad * Math.sin(a)); } return b; };
  const o0 = ring(r, 0), o1 = ring(r, len), i0 = ring(r - t, 0), i1 = ring(r - t, len);
  const quad = (a: number, b: number, c: number, d: number) => idx.push(a, c, b, a, d, c);
  for (let i = 0; i < seg; i++) {
    quad(o0 + i, o0 + i + 1, o1 + i + 1, o1 + i);   // outer
    quad(i0 + i, i1 + i, i1 + i + 1, i0 + i + 1);   // inner
    quad(o0 + i, i0 + i, i0 + i + 1, o0 + i + 1);   // end y = 0
    quad(o1 + i, o1 + i + 1, i1 + i + 1, i1 + i);   // end y = len
  }
  quad(o0, o1, i1, i0);                               // rim at x = +r
  quad(o0 + seg, i0 + seg, i1 + seg, o1 + seg);       // rim at x = −r
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

const dims = (m: MeshData) => {
  const p = m.positions, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], p[i + c]); mx[c] = Math.max(mx[c], p[i + c]); }
  return { size: mx.map((v, c) => v - mn[c]), min: mn };
};
const apply = (R: number[], v: number[]) => [0, 1, 2].map((i) => R[3 * i] * v[0] + R[3 * i + 1] * v[1] + R[3 * i + 2] * v[2]);

describe('orientation', () => {
  it('turns in exact quarter turns about the bed axes', () => {
    const z = axisRotation('z', 90);
    expect(apply(z, [1, 0, 0])).toEqual([0, 1, 0]);
    expect(apply(axisRotation('x', 90), [0, 1, 0])).toEqual([0, 0, 1]);
    expect(apply(axisRotation('y', 90), [0, 0, 1])).toEqual([1, 0, 0]);
    let R = IDENTITY;
    for (let i = 0; i < 4; i++) R = mul3(axisRotation('x', -90), R);
    expect(isIdentity(R)).toBe(true);
    const f = axisRotation('z', 30);
    expect(apply(f, [1, 0, 0])[1]).toBeCloseTo(0.5, 12);
  });

  it('turns any direction to face straight down', () => {
    for (const n of [[0, 0, -1], [0, 0, 1], [1, 0, 0], [0.3, -0.5, 0.81], [-0.2, 0.9, -0.1]]) {
      const l = Math.hypot(...n);
      const d = apply(downRotation(n as [number, number, number]), n.map((v) => v / l));
      expect(d[0]).toBeCloseTo(0, 9); expect(d[1]).toBeCloseTo(0, 9); expect(d[2]).toBeCloseTo(-1, 9);
    }
  });

  it('turns a part about its centre, drops it on the bed, keeps its plate and its turn', () => {
    const L = { n: 2, w: 200, d: 200 };
    const o = toObject(box(100, 20, 10, 1, [50, 90, 3]), 1, 'bar'); // flat bar on plate 1
    orientObject(o, axisRotation('y', 90), L);                        // stand it up on its end
    expect(dims(o.mesh).size.map((v) => +v.toFixed(6))).toEqual([10, 20, 100]);
    expect(dims(o.mesh).min[2]).toBe(0);
    expect([o.x, o.y, o.height]).toEqual([100, 100, 100]);
    expect(placement(o, L)).toEqual({ plate: 0, inside: true });
    // a further turn builds on the last; reset goes back to the file
    orientObject(o, mul3(axisRotation('z', 90), o.rot), L);
    expect(dims(o.mesh).size.map((v) => +v.toFixed(6))).toEqual([20, 10, 100]);
    orientObject(o, IDENTITY, L);
    expect(dims(o.mesh).size.map((v) => +v.toFixed(6))).toEqual([100, 20, 10]);
    // what gets simulated follows
    expect(dims(plateMesh([o], 0, L)!).size.map((v) => +v.toFixed(6))).toEqual([100, 20, 10]);
  });

  it('nudges a turned part back inside its plate when it now sticks out', () => {
    const L = { n: 1, w: 200, d: 200 };
    const o = toObject(box(10, 10, 150, 1, [2, 95, 0]), 1, 'post'); // tall post near the left edge
    orientObject(o, axisRotation('y', 90), L);                       // lay it down: 150 long in x
    expect(placement(o, L)).toEqual({ plate: 0, inside: true });
    expect(o.x - o.half[0]).toBeCloseTo(0, 6);
  });

  it('finds the flat face under a click', () => {
    const m = box(30, 20, 10, 4);
    // the first 32 triangles are the bottom face
    const r = flatRegion(m, 5);
    expect(r.tris.length).toBe(32);
    expect(r.area).toBeCloseTo(600, 6);
    expect(r.normal.map((v) => +v.toFixed(9) + 0)).toEqual([0, 0, -1]);
    const side = flatRegion(m, 32 * 5 + 3); // +x face
    expect(side.normal.map((v) => +v.toFixed(9) + 0)).toEqual([1, 0, 0]);
    expect(side.tris.length).toBe(32);
  });

  it('auto-orient lays a bar flat on its largest face', () => {
    const bar = rotateMesh(box(10, 120, 25, 2), axisRotation('x', 90)); // standing on its 10 × 25 end
    const r = autoOrient(bar);
    const out = dims(rotateMesh(bar, r.rot)).size;
    expect(out[2]).toBeCloseTo(10, 4);
    expect(r.best.stable).toBe(true);
    expect(r.best.contact).toBeCloseTo(120 * 25, 0);
    expect(r.best.overhang).toBeLessThan(1);
    // already flat: nothing to turn
    expect(isIdentity(autoOrient(rotateMesh(bar, r.rot)).rot)).toBe(true);
  });

  it('auto-orient stands a curved shell where it needs no support', () => {
    // a half-pipe arch up (a tunnel) has its whole inside overhanging; on its end it needs none,
    // like the helmet back printed standing on its edge
    const m = halfPipe();
    const r = autoOrient(m);
    expect(r.current.overhang).toBeGreaterThan(1000);
    expect(r.best.overhang).toBeLessThan(5);
    expect(r.best.stable).toBe(true);
    expect(dims(rotateMesh(m, r.rot)).size[2]).toBeCloseTo(100, 3);
  });
});
