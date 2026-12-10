// Test shapes for the resin analyses: boxes (as separate closed shells) and a UV sphere.
import type { MeshData } from '../../src/sim/types';

type Box = [number, number, number, number, number, number];

/** Closed boxes, each its own outward-facing shell. Overlapping boxes add up (nonzero rule); for a hollow, flip the inner one. */
export function boxes(list: Box[]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of list) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

/** Joins meshes into one (shells kept as they are). */
export function join(...ms: MeshData[]): MeshData {
  const n = ms.reduce((a, m) => a + m.positions.length, 0), t = ms.reduce((a, m) => a + m.indices.length, 0);
  const positions = new Float32Array(n), indices = new Uint32Array(t);
  let pv = 0, pi = 0;
  for (const m of ms) {
    positions.set(m.positions, pv);
    for (let i = 0; i < m.indices.length; i++) indices[pi + i] = m.indices[i] + pv / 3;
    pv += m.positions.length; pi += m.indices.length;
  }
  return { positions, indices };
}

/** A UV sphere of radius r centred at (0, 0, r): resting on the plate. */
export function sphere(r: number, seg = 96, rings = 64): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (let a = 0; a <= rings; a++) {
    const th = (Math.PI * a) / rings;
    for (let b = 0; b < seg; b++) {
      const ph = (2 * Math.PI * b) / seg;
      pos.push(r * Math.sin(th) * Math.cos(ph), r * Math.sin(th) * Math.sin(ph), r - r * Math.cos(th));
    }
  }
  for (let a = 0; a < rings; a++)
    for (let b = 0; b < seg; b++) {
      const p = a * seg + b, q = a * seg + ((b + 1) % seg), u = p + seg, v = q + seg;
      idx.push(p, u, q, q, u, v);
    }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

/** The same shells facing inward: a cavity when nested inside another shell. */
export function inward(m: MeshData): MeshData {
  const indices = m.indices.slice();
  for (let t = 0; t < indices.length; t += 3) { const a = indices[t + 1]; indices[t + 1] = indices[t + 2]; indices[t + 2] = a; }
  return { positions: m.positions, indices };
}
