import { describe, expect, it } from 'vitest';
import { Ray, Vector3 } from 'three';
import { SAMPLES, gridfinityBin } from '../src/io/samples';
import { meshBounds, meshVolume } from '../src/sim/voxelize';

describe('Gridfinity sample', () => {
  it('replaces the tray with a centred, watertight 4×2 bin', () => {
    const sample = SAMPLES.find((s) => s.id === 'tray')!;
    expect(sample.label).toContain('Gridfinity');
    expect(sample.make).toBe(gridfinityBin);
    const mesh = gridfinityBin();
    expect(meshBounds(mesh)).toEqual({ min: [-83.75, -41.75, 0], max: [83.75, 41.75, 28] });
    expect(meshVolume(mesh)).toBeGreaterThan(50000);
    expect(meshVolume(mesh)).toBeLessThan(110000);
    const edges = new Map<string, number[]>();
    for (let i = 0; i < mesh.indices.length; i += 3) {
      const tri = mesh.indices.slice(i, i + 3);
      expect(new Set(tri).size).toBe(3);
      for (let j = 0; j < 3; j++) {
        const a = tri[j], b = tri[(j + 1) % 3];
        const key = `${Math.min(a, b)}:${Math.max(a, b)}`;
        const directions = edges.get(key) ?? [];
        directions.push(a < b ? 1 : -1);
        edges.set(key, directions);
      }
    }
    for (const directions of edges.values()) {
      expect(directions.length).toBe(2);
      expect(directions[0] + directions[1]).toBe(0);
    }
  });

  it('has eight separate bed contacts on the 42 mm grid', () => {
    const { positions } = gridfinityBin();
    const contacts = new Map<string, number[][]>();
    for (let i = 0; i < positions.length; i += 3) {
      const [x, y, z] = positions.slice(i, i + 3);
      if (z !== 0) continue;
      const cx = (Math.floor(x / 42) + 0.5) * 42;
      const cy = (Math.floor(y / 42) + 0.5) * 42;
      const key = `${cx}:${cy}`;
      const points = contacts.get(key) ?? [];
      points.push([x - cx, y - cy]);
      contacts.set(key, points);
    }
    expect(contacts.size).toBe(8);
    for (const points of contacts.values()) {
      for (const axis of [0, 1]) {
        expect(Math.min(...points.map((p) => p[axis]))).toBeCloseTo(-17.55);
        expect(Math.max(...points.map((p) => p[axis]))).toBeCloseTo(17.55);
      }
    }
  });

  it('exposes the tapered base profiles and recessed lands between feet', () => {
    const { positions, indices } = gridfinityBin();
    const vertices = Array.from({ length: positions.length / 3 }, (_, i) =>
      new Vector3().fromArray(positions, 3 * i));
    function firstHit(origin: Vector3, direction: Vector3): number {
      const ray = new Ray(origin, direction);
      const hit = new Vector3();
      let distance = Infinity;
      for (let i = 0; i < indices.length; i += 3) {
        if (ray.intersectTriangle(vertices[indices[i]], vertices[indices[i + 1]],
          vertices[indices[i + 2]], false, hit)) {
          distance = Math.min(distance, origin.distanceTo(hit));
        }
      }
      return distance;
    }

    const up = new Vector3(0, 0, 1);
    const undersideHeight = (x: number, y: number) => firstHit(new Vector3(x, y, -1), up) - 1;
    const profile = [[0.4, 17.95], [1.7, 18.35], [3.6, 19.35], [4.7, 20.45]];
    for (const x of [-63, -21, 21, 63]) {
      for (const y of [-21, 21]) {
        expect(undersideHeight(x, y)).toBeCloseTo(0);
        for (const [z, halfWidth] of profile) {
          for (const direction of [new Vector3(1, 0, 0), new Vector3(-1, 0, 0),
            new Vector3(0, 1, 0), new Vector3(0, -1, 0)]) {
            expect(firstHit(new Vector3(x, y, z), direction)).toBeCloseTo(halfWidth);
          }
        }
      }
      expect(undersideHeight(x, 0)).toBeCloseTo(4.75);
    }
    for (const x of [-42, 0, 42]) {
      for (const y of [-21, 0, 21]) {
        expect(undersideHeight(x, y)).toBeCloseTo(4.75);
      }
    }
    expect(undersideHeight(83.5, 21)).toBeCloseTo(4.75);
    expect(firstHit(new Vector3(21, 21, 29), new Vector3(0, 0, -1))).toBeCloseTo(29 - 6.75);
  });
});
