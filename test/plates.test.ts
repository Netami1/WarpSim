import { describe, expect, it } from 'vitest';
import { placement, plateColumns, plateMesh, plateOrigin, relayout, toObject } from '../src/io/plates';

const box = (x0: number, y0: number, s: number) => {
  const p: number[] = [];
  for (const z of [0, s]) for (const y of [y0, y0 + s]) for (const x of [x0, x0 + s]) p.push(x, y, z + 5);
  return { positions: Float32Array.from(p), indices: Uint32Array.from([0, 1, 2, 1, 3, 2, 4, 6, 5, 5, 6, 7]) };
};

describe('plates (Bambu Studio layout)', () => {
  it('lays plates out like Bambu Studio', () => {
    expect([1, 2, 3, 4, 5, 9, 10].map(plateColumns)).toEqual([1, 2, 2, 2, 3, 3, 4]);
    // H2D project with 4 plates: plate 3 sits one row down, 320 × 1.2 = 384 mm towards −Y
    expect(plateOrigin(2, { n: 4, w: 350, d: 320 })).toEqual([0, -384]);
    expect(plateOrigin(1, { n: 4, w: 350, d: 320 })).toEqual([420, -0]);
  });

  it('assigns parts to plates, merges the selected one in plate coordinates, and flags edge parts', () => {
    const L = { n: 4, w: 350, d: 320 };
    const a = toObject(box(30, 10, 20), 1, 'a');          // plate 1
    const b = toObject(box(30, -374, 20), 2, 'b');        // plate 3
    const c = toObject(box(340, 100, 20), 3, 'c');        // over plate 1's right edge
    expect(a.height).toBe(20);
    expect(placement(a, L)).toEqual({ plate: 0, inside: true });
    expect(placement(b, L)).toEqual({ plate: 2, inside: true });
    expect(placement(c, L)).toEqual({ plate: 0, inside: false });
    const m = plateMesh([a, b, c], 2, L)!;
    expect(m.positions.length).toBe(24);
    expect(Math.min(...Array.from(m.positions).filter((_, i) => i % 3 === 1))).toBeCloseTo(10);
    expect(Math.min(...Array.from(m.positions).filter((_, i) => i % 3 === 2))).toBe(0);
    expect(plateMesh([a, b], 1, L)).toBeNull();
  });

  it('keeps parts on their plate when the bed size changes', () => {
    const a = toObject(box(0, -384 + 150, 20), 1, 'a');
    relayout([a], { n: 4, w: 350, d: 320 }, { n: 4, w: 256, d: 256 });
    expect(placement(a, { n: 4, w: 256, d: 256 }).plate).toBe(2);
  });
});
