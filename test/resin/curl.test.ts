import { describe, expect, it } from 'vitest';
import { curlResolution, curlTuning, solveCurl, voxelizeLayers } from '../../src/resin/curl';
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
    const skin = [curlTuning.skinGreen, curlTuning.skinPost];
    curlTuning.skinGreen = curlTuning.skinPost = 0;
    try {
      const s = base(), b = onPillars(20, 2);
      const one = curl(b, s), two = curl(b, { ...s, material: { ...s.material, shrinkPrint: 2 * s.material.shrinkPrint } });
      expect(two.free.max / one.free.max).toBeCloseTo(2, 1);
      // no print shrinkage: flat; post-cure shrinks the skin of a thin flange more than its thick root
      const flange: Box[] = [[0, 0, 0, 10, 10, 10], [10, 0, 0, 30, 10, 1.5]];
      const post = curl(flange, { ...s, material: { ...s.material, shrinkPrint: 0 } });
      expect(post.free.max).toBeLessThan(1e-6);
      expect(post.post.max).toBeGreaterThan(0.01);
    } finally {
      [curlTuning.skinGreen, curlTuning.skinPost] = skin;
    }
  }, 60_000);

  it('the less-cured skin bends a thin plate with its top concave, by about the thickness squared, and more in post-cure', () => {
    // free plates 40 × 20 mm lying flat, nothing locked in: only the skin under the top face curls them
    const s = { ...base(), material: { ...findResin('standard')!, shrinkPrint: 0, shrinkPostCure: 0 } };
    const bow = (th: number) => {
      const r = curl([[0, 0, 2, 40, 20, 2 + th]], s), G = r.grid, NX = G.nx + 1, NY = G.ny + 1;
      // the top face's mid line along x: the ends' height over the middle's
      let mid = 0, nm = 0, end = 0, ne = 0;
      r.nodes.forEach((g, i) => {
        const x = G.origin[0] + (g % NX) * G.dx, y = G.origin[1] + (Math.floor(g / NX) % NY) * G.dx, z = G.origin[2] + Math.floor(g / (NX * NY)) * G.dz;
        if (Math.abs(z - (2 + th)) > 1e-6 || Math.abs(y - 10) > G.dx / 2 + 1e-6) return;
        if (Math.abs(x - 20) < G.dx / 2 + 1e-6) { mid += r.dispFree[3 * i + 2]; nm++; }
        if (x < 2 || x > 38) { end += r.dispFree[3 * i + 2]; ne++; }
      });
      return { free: end / ne - mid / nm, post: r.post.max, across: r.across };
    };
    const one = bow(1), two = bow(2);
    expect(one.across).toBeGreaterThanOrEqual(3); // the thin plate got a finer grid
    expect(one.free).toBeGreaterThan(0.01); // ends up: the top face concave
    expect(one.free / two.free).toBeGreaterThan(3);
    expect(one.free / two.free).toBeLessThan(6);
    expect(one.post).toBeGreaterThan(2 * one.free);
  }, 120_000);

  it('a wall standing up has no skin to speak of: nothing printed over it only along its top edge', () => {
    const s = { ...base(), material: { ...findResin('standard')!, shrinkPrint: 0, shrinkPostCure: 0 } };
    const wall = curl([[0, 0, 0, 40, 1, 15]], s), plate = curl([[0, 0, 2, 40, 15, 3]], s);
    expect(wall.post.max).toBeLessThan(0.2 * plate.post.max);
  }, 120_000);
});
