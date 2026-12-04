import { describe, expect, it } from 'vitest';
import { buildSettings } from '../src/io/bambu';
import { autoBrimWidth, brimWidthFor, firstLayer, partBrims, sectionProps } from '../src/sim/autobrim';
import type { MeshData } from '../src/sim/types';

// closed boxes [x0, y0, z0, x1, y1, z1], one mesh
function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
const box = (w: number, d: number, h: number) => boxes([[-w / 2, -d / 2, 0, w / 2, d / 2, h]]);

const settings = (filament = 'Bambu ASA @BBL X1C') => {
  const s = buildSettings('X1 Carbon', filament, '0.20mm Standard @BBL X1C', 'textured_pei');
  s.process.brimType = 'auto';
  s.process.maxSpeed = 300;
  s.process.lineWidth = 0.42;
  return s;
};
const auto = (m: MeshData, filament?: string) => brimWidthFor(firstLayer(m, 0.2, 0, 600), settings(filament));

describe('section properties', () => {
  it('match a rectangle', () => {
    const p = sectionProps(firstLayer(box(40, 10, 5), 0.2, 0, 600)!)!;
    expect(p.area).toBeCloseTo(400, -1);
    expect(p.Ixx / ((40 * 10 ** 3) / 12)).toBeCloseTo(1, 1);
    expect(p.Iyy / ((10 * 40 ** 3) / 12)).toBeCloseTo(1, 1);
    expect(p.bboxX).toBeCloseTo(40, 0);
  });
});

describe('auto brim (Bambu Studio rule)', () => {
  it('gives the ASA calibration bar and block none, as the slicer did', () => {
    expect(auto(boxes([[-100, -10, 0, 100, 10, 4], [-100, -2, 4, 100, 2, 8]]))).toBe(0);
    expect(auto(box(150, 20, 30))).toBe(0);
  });
  it('gives a tall narrow tower a brim, capped by its own size, in whole loops', () => {
    // 10 x 10 x 100: the formula gives 18.75 -> 18, capped at the 10 mm footprint, rounded down to 0.84 mm loops
    expect(auto(box(10, 10, 100))).toBeCloseTo(11 * 0.84, 5);
    expect(auto(box(20, 20, 60))).toBe(0);
  });
  it('doubles for PETG (adhesion factor 2)', () => {
    // 10 x 10 x 40 at 300 mm/s: about 3 mm, dropped (< 5) for ASA, about 6 mm for PETG
    expect(auto(box(10, 10, 40))).toBe(0);
    const petg = auto(box(10, 10, 40), 'Bambu PETG Basic @BBL X1C');
    expect(petg).toBeGreaterThan(5);
    expect(petg).toBeLessThan(7);
  });
  it('raw formula', () => {
    const w = autoBrimWidth({ Ixx: (10 * 10 ** 3) / 12, Iyy: (10 * 10 ** 3) / 12, bboxX: 10, bboxY: 10 }, 40, 300, 2, 0.42);
    expect(w).toBeCloseTo(7 * 0.84, 5);
  });
  it('is decided per part on a plate', () => {
    const m = boxes([[0, 0, 0, 150, 20, 30], [200, 0, 0, 210, 10, 100]]);
    m.parts = Uint32Array.from([0, 12]);
    const b = partBrims(m, settings());
    expect(b.length).toBe(1);
    expect(b[0].x0).toBeGreaterThan(190);
  });
  it('outer and none ignore the shape', () => {
    const s = settings();
    s.process.brimType = 'outer'; s.process.brimWidth = 7;
    expect(brimWidthFor(null, s)).toBe(7);
    s.process.brimType = 'none';
    expect(brimWidthFor(null, s)).toBe(0);
  });
});
