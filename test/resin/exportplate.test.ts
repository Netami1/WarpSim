import { describe, expect, it } from 'vitest';
import { strFromU8, unzipSync } from 'fflate';
import { meshSoup, piecesStl, threeMfBytes } from '../../src/io/exportPlate';
import { fixedPieces } from '../../src/resin/fix/export';
import { parseSTL } from '../../src/io/loadMesh';
import { sliceOne, zRanges, type Grid, type Tris } from '../../src/resin/layerscan';
import { boxes } from './shapes';

const area = (P: Float32Array, z: number) => {
  const t: Tris = { P, I: Uint32Array.from({ length: P.length / 3 }, (_, i) => i) };
  const g: Grid = { pitch: 0.1, nx: 200, ny: 200, origin: [-5, -5], z0: z, layerHeight: 0.1, nLayers: 1 };
  const R = sliceOne(t, zRanges(t), g, 0);
  let n = 0;
  for (let q = 0; q < R.x0.length; q++) n += R.x1[q] - R.x0[q] + 1;
  return n * 0.01;
};

describe('exporting the plate', () => {
  it('writes every piece into one STL and each as its own 3MF object', () => {
    const a = meshSoup(boxes([[0, 0, 0, 10, 10, 2]]), 5, 0, 1), b = meshSoup(boxes([[0, 0, 0, 4, 4, 4]]));
    const stl = parseSTL(piecesStl([{ name: 'a', tris: a }, { name: 'b', tris: b }]));
    expect(stl.indices.length / 3).toBe(24);
    // moved as asked
    const xs = [...stl.positions].filter((_, i) => i % 3 === 0), zs = [...stl.positions].filter((_, i) => i % 3 === 2);
    expect(Math.max(...xs)).toBe(15); expect(zs).toContain(3);

    const files = unzipSync(threeMfBytes([{ name: 'plate & part', tris: a }, { name: 'post', tris: b }]));
    expect(Object.keys(files).sort()).toEqual(['3D/3dmodel.model', '[Content_Types].xml', '_rels/.rels']);
    const model = strFromU8(files['3D/3dmodel.model']);
    expect(model.match(/<object /g)!.length).toBe(2);
    expect(model.match(/<item /g)!.length).toBe(2);
    // a box: 8 shared corners, 12 triangles
    expect(model.match(/<vertex /g)!.length).toBe(16);
    expect(model.match(/<triangle /g)!.length).toBe(24);
    expect(model).toContain('name="plate &amp; part"');
  });

  it('keeps supports apart from their part and cuts the holes through both', async () => {
    const part = meshSoup(boxes([[0, 0, 2, 10, 10, 4]]));
    const r = await fixedPieces(
      [{ name: 'part', tris: part, add: [{ t: 'cone', x: 5, y: 5, z0: 0, z1: 2.2, r0: 1.5, r1: 1.5 }] }],
      [{ t: 'rod', a: [5, 5, -1], b: [5, 5, 5], r: 0.5 }],
    );
    expect(r.note).toBeUndefined();
    expect(r.pieces.map((p) => p.name)).toEqual(['part', 'part supports']);
    // the hole goes through the part and down the support
    expect(area(r.pieces[0].tris, 3)).toBeCloseTo(100 - Math.PI * 0.25, 0);
    expect(area(r.pieces[1].tris, 1)).toBeCloseTo(Math.PI * (2.25 - 0.25), 0);
    // without holes: no boolean, the pieces as they are
    const plain = await fixedPieces([{ name: 'part', tris: part, add: [] }], []);
    expect(plain.pieces).toHaveLength(1);
    expect(plain.pieces[0].tris).toBe(part);
  });
});
