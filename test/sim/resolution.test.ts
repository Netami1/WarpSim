// Predictions should not hang on the grid: fast, normal and fine are the same part on finer or coarser voxels.
// The calibration's thin plates once slid as the grid got finer (a 150 × 150 × 3 mm PETG plate -0.39, -0.47, -0.68 mm
// at fast, normal and fine), and a 4 mm rib came out 0, 2.6 or 5.6 mm wide depending on where the grid fell.
import { describe, expect, it } from 'vitest';
import { buildSettings } from '../../src/io/bambu';
import { runThermal } from '../../src/sim/thermal';
import type { MeshData, SimResult } from '../../src/sim/types';
import { chooseResolution, computeFill, meshVolume, voxelize, voxelizePlate } from '../../src/sim/voxelize';
import { WarpSession } from '../../src/sim/warp';

function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
// a ribbed bar (200 × 20 × 4 with a 4 × 4 rib on top) between two flat ones, as the ASA run 5 plate
const ribbed = () => boxes([[-100, -90, 0, 100, -70, 4], [-100, -10, 0, 100, 10, 4], [-100, -2, 4, 100, 2, 8], [-100, 70, 0, 100, 90, 8]]);
const petg = () => {
  const s = buildSettings('H2D', 'Bambu PETG Basic @BBL H2D 0.4 nozzle', '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimType = 'none'; s.process.infill = 0.1; s.process.bottomLayers = 5; s.temps.room = 25;
  return s;
};

/** The bottom's height after removal at (x, y), between the nodes of the element under it. */
function bottomAt(r: SimResult, x: number, y: number) {
  const { nx, ny, dx, origin } = r.grid, NX = nx + 1;
  const at = new Map<number, number>();
  r.nodes.forEach((g, i) => { if (g < NX * (ny + 1)) at.set(g, r.dispAfter[3 * i + 2]); });
  const fx = (x - origin[0]) / dx, fy = (y - origin[1]) / dx, i = Math.floor(fx), j = Math.floor(fy), u = fx - i, v = fy - j;
  const z = (a: number, b: number) => at.get(i + a + NX * (j + b))!;
  return (1 - v) * ((1 - u) * z(0, 0) + u * z(1, 0)) + v * ((1 - u) * z(0, 1) + u * z(1, 1));
}

describe('resolution', () => {
  it('separates the four thickness coupons at Fast without changing the layer grouping', () => {
    const m = boxes([[0, 0, 0, 120, 120, 2], [130, 0, 0, 250, 120, 3],
      [0, 130, 0, 120, 250, 4], [130, 130, 0, 250, 250, 5]]);
    m.parts = Uint32Array.of(0, 12, 24, 36);
    const s = petg();
    s.resolution = 'fast';
    const { dx, dz } = chooseResolution(m, s.process.layerHeight, s.resolution, true);
    expect(voxelize(m, dx, dz).nComp).toBe(1);
    const session = new WarpSession(m);
    const vm = session.voxels(s);
    expect(vm.nComp).toBe(4);
    expect(new Set(vm.part).size).toBe(4);
    expect(vm.grid.dz).toBe(dz);
    expect(session.voxels(s)).toBe(vm);
    s.resolution = 'normal';
    expect(session.voxels(s).grid.dx).toBe(chooseResolution(m, s.process.layerHeight, 'normal', true).dx);
  });

  it('also checks diagonal node sharing between disconnected components', () => {
    const m = boxes([[0, 0, 0, 15, 15, 2], [17, 17, 0, 32, 32, 2]]);
    m.parts = Uint32Array.of(0, 12);
    expect(voxelize(m, 4, 1).nComp).toBe(2);
    const vm = voxelizePlate(m, 4, 1);
    expect(vm.grid.dx).toBeLessThan(4);
    expect(vm.nComp).toBe(2);
    const fe = new WarpSession(m).feModel(vm, petg());
    const nodes = [new Set<number>(), new Set<number>()];
    fe.elemNodes.forEach((node, i) => nodes[vm.part![i >> 3]].add(node));
    expect([...nodes[0]].some(node => nodes[1].has(node))).toBe(false);
  });

  it('withholds a verdict if the gap cannot be resolved within budget', () => {
    const m = boxes([[0, 0, 0, 15.5, 8, 2], [16.5, 0, 0, 32, 8, 2]]);
    m.parts = Uint32Array.of(0, 12);
    expect(() => voxelizePlate(m, 4, 1)).toThrow('cannot separate');
    expect(voxelizePlate(m, 0.5, 0.5).nComp).toBe(2);
  });

  it('does not let a majority vote hide a second item inside one voxel', () => {
    const m = boxes([[0, 0, 0, 3, 4, 2], [3.1, 0, 0, 4, 4, 2]]);
    m.parts = Uint32Array.of(0, 12);
    expect(voxelize(m, 4, 1).mixed).toBe(true);
    const s = new WarpSession(m);
    expect(() => voxelizePlate(m, 4, 1)).toThrow('cannot separate');
    const settings = petg();
    settings.resolution = 'fast';
    expect(() => s.run(settings, undefined, false)).toThrow('cannot separate');
  });

  it('keeps a small bolt and thin flaps beside a large part at their sampled volumes', () => {
    const m = boxes([
      [0, 0, 0, 8, 8, 4], [16, 0, 0, 18, 2, 4],
      [32, 0, 0, 33, 8, 4], [55, 0, 0, 56, 8, 4],
    ]);
    m.parts = Uint32Array.of(0, 12, 24, 36);
    const vm = voxelize(m, 8, 1);
    expect(vm.nComp).toBe(4);
    expect(Array.from(vm.slabs[0], v => vm.part![v])).toEqual([0, 1, 2, 3]);
    const volumes = [0, 0, 0, 0];
    for (const [v, part] of vm.part!.entries()) volumes[part] += vm.occ[v] * (vm.zHi[v] - vm.zLo[v]) * 64;
    expect(volumes).toEqual([256, 16, 32, 32]);
    expect(vm.warnings.join(' ')).toContain('partial voxels');
  });

  it('recovers the thin body of a flap even when its wider foot survives', () => {
    const m = boxes([[0, 0, 0, 9, 8, 1], [20, 0, 0, 24, 8, 1], [23, 0, 1, 24, 8, 9]]);
    m.parts = Uint32Array.of(0, 12);
    const vm = voxelize(m, 8, 1);
    expect(vm.part!.filter(p => p === 1)).toHaveLength(9);
    // The adjacent part's below-threshold border was not expanded.
    expect(vm.part!.filter(p => p === 0)).toHaveLength(1);
  });

  it('warns about a missing plate item without filling the air below it', () => {
    const m = boxes([[0, 0, 0, 8, 8, 2], [16, 0, 2, 24, 8, 4]]);
    m.parts = Uint32Array.of(0, 12);
    const vm = voxelize(m, 8, 1);
    expect(Array.from(vm.part!)).toEqual([0, 0]);
    expect(vm.warnings.join(' ')).toContain('omitted from simulation: 2');
  });

  it('preserves a narrow foot at its sampled area when every bed cell falls below the cutoff', () => {
    const m = boxes([[0, 0, 0, 1, 8, 2], [0, 0, 2, 16, 8, 4]]);
    const vm = voxelize(m, 8, 1);
    expect(vm.slabs.map(s => s.length)).toEqual([1, 1, 2, 2]);
    expect(vm.occ[vm.slabs[0][0]]).toBeCloseTo(1 / 8);
    expect(vm.warnings.join(' ')).toContain('Small bed contacts');
  });

  it('does not bridge an empty slab to anchor a floating part', () => {
    const m = boxes([[0, 0, 0, 1, 8, 1], [0, 0, 2, 16, 8, 4]]);
    const vm = voxelize(m, 8, 1);
    expect(vm.voxels).toHaveLength(0);
    expect(vm.warnings.join(' ')).toContain('not connected to the bed');
  });

  it('keeps a rib narrower than a voxel at about its own volume, wherever the grid falls', () => {
    const volume = (m: MeshData, dx: number, dz: number) => {
      const vm = voxelize(m, dx, dz);
      let t = 0;
      for (let v = 0; v < vm.voxels.length; v++) t += vm.occ[v] * (vm.zHi[v] - vm.zLo[v]) * dx * dx * dz;
      return t;
    };
    const bar = boxes([[-100, -10, 0, 100, 10, 4], [-100, -2, 4, 100, 2, 8]]), base = boxes([[-100, -10, 0, 100, 10, 4]]);
    // the grids of the run 5 plate at fast, normal and fine before (the rib was 0, 2.6 and 5.6 mm wide), and two coarser ones
    for (const [dx, dz] of [[4.099, 1], [2.646, 0.8], [1.871, 0.6], [5.3, 0.6], [6.75, 0.6]]) {
      const all = volume(bar, dx, dz), rib = all - volume(base, dx, dz);
      expect(all / meshVolume(bar)).toBeGreaterThan(0.96);
      expect(all / meshVolume(bar)).toBeLessThan(1.04);
      expect(rib / (200 * 4 * 4)).toBeGreaterThan(0.75);
      expect(rib / (200 * 4 * 4)).toBeLessThan(1.25);
    }
    // and the whole plate of three bars
    const m = ribbed(), vm = voxelize(m, 4.099, 1);
    expect(vm.voxels.length).toBeGreaterThan(0);
    expect(volume(m, 4.099, 1) / meshVolume(m)).toBeGreaterThan(0.96);
  });

  it('times only the first printed layer at the first-layer speed, however many layers a voxel holds', () => {
    const m = boxes([[-75, -75, 0, 75, 75, 3]]), s = petg();
    const time = (dz: number) => {
      const vm = voxelize(m, 5, dz);
      return runThermal(vm, computeFill(vm, s.process), s).printTime;
    };
    const t1 = time(0.6), t2 = time(1.2);
    expect(Math.abs(t1 - t2) / t1).toBeLessThan(0.02);
  });

  it('gives a thin plate at most three layers a voxel at every resolution', () => {
    const m = boxes([[-100, -100, 0, 100, -80, 4], [-100, -92, 4, 100, -88, 8], [-75, -30, 0, 75, 120, 3]]);
    for (const r of ['fast', 'normal', 'fine'] as const) expect(chooseResolution(m, 0.2, r, true).dz).toBeLessThan(0.6 + 1e-9);
  });

  it('curls a thin PETG plate alike at fast and normal', () => {
    const sess = new WarpSession(boxes([[-75, -75, 0, 75, 75, 3]]));
    const curl = (res: 'fast' | 'normal') => {
      const s = petg(); s.resolution = res;
      const r = sess.run(s, undefined, true);
      const c = [[-70, -70], [70, -70], [-70, 70], [70, 70]].reduce((a, [x, y]) => a + bottomAt(r, x, y), 0) / 4;
      return c - bottomAt(r, 0, 0);
    };
    const f = curl('fast'), n = curl('normal');
    console.log('3 mm PETG plate, corners over centre after removal: fast', f.toFixed(3), 'normal', n.toFixed(3));
    expect(n).toBeLessThan(-0.3); // it bows (the calibration plates' sign: corners below the middle)
    expect(Math.abs(f - n)).toBeLessThan(0.03);
  }, 120_000);
});
