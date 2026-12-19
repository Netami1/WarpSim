import { Color, Group } from 'three';
import { expect, it } from 'vitest';
import { STATUS, Viewer } from '../src/ui/viewer';

it('paints the original underside when the detached mesh has blown out of view', () => {
  // Exercise the Three.js surface builder without a canvas or WebGL context.
  const pos = new Float32Array([0, 0, 0, 0, 1, 0, 1, 0, 0]);
  const nodes = new Int32Array(24).fill(-1);
  const weights = new Float32Array(24);
  for (let i = 0; i < 3; i++) { nodes[8 * i] = i; weights[8 * i] = 1; }
  const viewer = Object.assign(Object.create(Viewer.prototype), {
    mode: 'bed', exaggeration: 1, resultGroup: new Group(), onLegend() {},
    warpMesh: {
      pos, nodes, weights, index: new Uint32Array([0, 1, 2]),
      nrm: new Float32Array([0, 0, -1, 0, 0, -1, 0, 0, -1]),
    },
  });
  viewer.buildFieldSurface({
    metrics: { offBed: true }, snapshots: [], grid: { origin: [0, 0, 0], dz: 1 },
    dispOnBed: new Float32Array(9).fill(1e26),
    bedState: [2, 1, 1], adhesionUse: [0, 0.8, 0.1],
  });
  const geo = viewer.surface.geometry;
  expect(geo.getAttribute('position').array).toEqual(pos);
  const colors = [STATUS.critical, STATUS.warning, STATUS.good].flatMap(hex => new Color(hex).toArray());
  expect(geo.getAttribute('color').array).toEqual(new Float32Array(colors));
});
