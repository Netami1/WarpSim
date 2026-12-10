import { describe, expect, it } from 'vitest';
import { curlResolution, solveCurl, voxelizeLayers } from '../../src/resin/curl';
import { findResin } from '../../src/resin/resins';
import { defaultResinSettings } from '../../src/resin/settings';
import type { ResinSettings } from '../../src/resin/types';
import type { MeshData } from '../../src/sim/types';
import { boxes } from './shapes';

type Box = [number, number, number, number, number, number];
const base = (): ResinSettings => ({ ...defaultResinSettings(), material: findResin('standard')! });
const tris = (m: MeshData) => ({ P: m.positions, I: m.indices });
const curl = (b: Box[], s = base()) => solveCurl(tris(boxes(b)), s)!;
/** a w × w plate `th` thick at z 5, on four 2 mm pillars */
const onPillars = (w: number, th: number): Box[] => [[0, 0, 5, w, w, 5 + th], ...[[1, 1], [w - 3, 1], [1, w - 3], [w - 3, w - 3]].map(([x, y]) => [x, y, 0, x + 2, y + 2, 5] as Box)];

describe('curl from cure shrinkage', () => {
  it('voxelizes from the layer slices, with loose stubs left out', () => {
    const t = tris(boxes([[0, 0, 0, 20, 10, 5], [30, 0, 0, 30.4, 0.4, 3]]));
    const { dx, dz } = curlResolution(t, 0.05);
    const vm = voxelizeLayers(t, dx, dz);
    expect(vm.nComp).toBe(1); // the thin pin is under 1% of the voxels
    expect(vm.voxels.length * dx * dx * dz).toBeGreaterThan(0.8 * 1000);
    expect(vm.voxels.length * dx * dx * dz).toBeLessThan(1.25 * 1000);
  });

  it('a thin-walled box and a plate on pillars curl more than a solid block', () => {
    const block = curl([[0, 0, 0, 20, 20, 10]]);
    const tube = curl([[0, 0, 0, 20, 1.5, 10], [0, 18.5, 0, 20, 20, 10], [0, 0, 0, 1.5, 20, 10], [18.5, 0, 0, 20, 20, 10]]);
    const plate = curl(onPillars(20, 2));
    expect(tube.free.max).toBeGreaterThan(1.5 * block.free.max);
    expect(plate.free.max).toBeGreaterThan(1.2 * block.free.max);
    for (const r of [block, tube, plate]) for (const v of [r.plate.max, r.free.max, r.post.max]) expect(Number.isFinite(v)).toBe(true);
  }, 60_000);

  it('a tall block does not taper: each layer is exposed at its designed size', () => {
    const r = curl([[0, 0, 0, 20, 20, 30]]);
    expect(r.free.max).toBeLessThan(0.1);
  }, 60_000);

  it('curl scales with the shrinkage, and nothing locked in means no curl until post-cure', () => {
    const s = base(), b = onPillars(20, 2);
    const one = curl(b, s), two = curl(b, { ...s, material: { ...s.material, shrinkPrint: 2 * s.material.shrinkPrint } });
    expect(two.free.max / one.free.max).toBeCloseTo(2, 1);
    // no print shrinkage: flat; post-cure shrinks the skin of a thin flange more than its thick root
    const flange: Box[] = [[0, 0, 0, 10, 10, 10], [10, 0, 0, 30, 10, 1.5]];
    const post = curl(flange, { ...s, material: { ...s.material, shrinkPrint: 0 } });
    expect(post.free.max).toBeLessThan(1e-6);
    expect(post.post.max).toBeGreaterThan(0.01);
  }, 60_000);
});
