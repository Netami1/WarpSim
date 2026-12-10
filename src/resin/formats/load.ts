// Opening a sliced file: one pass over its layers on the worker pool gives each layer's extent (for the
// analysis grid) and a coarse voxel copy of the print, from which a surface is built to show it in 3D and to
// work out curl on. The layer checks themselves always read the file's own layer images.
import type { MeshData } from '../../sim/types';
import type { Grid } from '../layerscan';
import { surveyInWorkers } from '../run';
import { plateX, plateY, screenOf, type FileLayers, type SlicedFile } from './sliced';
import { surfaceNets } from './voxmesh';

/** At most this many voxels in the preview (it is coarsened to fit). */
const CELL_BUDGET = 64e6;

export interface SlicedModel {
  file: SlicedFile;
  /** the print rebuilt from its layers, in the file's plate mm (the plate's corner at 0, layer 0 on z = 0) */
  mesh: MeshData;
  /** each layer's cured box in screen pixels [i0, j0, i1, j1], −1 when empty */
  boxes: Int32Array;
  /** the preview's voxel, mm */
  cell: [number, number, number];
}

/** Surveys `f` across the pool and builds its preview mesh. */
export async function openSliced(f: SlicedFile, onProgress: (f: number) => void): Promise<SlicedModel> {
  const W = f.nx * f.px, H = f.ny * f.py;
  const cv = Math.max(f.px, f.py, Math.max(W, H) / 1000, f.layerHeight);
  const ci = Math.max(1, Math.round(cv / f.px)), cj = Math.max(1, Math.round(cv / f.py));
  const every = Math.max(1, Math.round(cv / f.layerHeight)), phase = every >> 1;
  const { boxes, coarse } = await surveyInWorkers(f, ci, cj, every, phase, onProgress);
  if (!coarse.length) throw new Error('every layer in the file is empty');
  let I0 = Infinity, J0 = Infinity, I1 = -1, J1 = -1;
  for (const c of coarse) { I0 = Math.min(I0, c.I0); J0 = Math.min(J0, c.J0); I1 = Math.max(I1, c.I0 + c.w - 1); J1 = Math.max(J1, c.J0 + c.h - 1); }
  const X = I1 - I0 + 1, Y = J1 - J0 + 1, Z = Math.ceil((f.nLayers - phase) / every);
  // coarsen by fd in every direction until it fits: a cell is filled when half of what it covers is
  const fd = Math.max(1, Math.ceil(Math.cbrt((X * Y * Z) / CELL_BUDGET)));
  const X2 = Math.ceil(X / fd), Y2 = Math.ceil(Y / fd), Z2 = Math.ceil(Z / fd);
  const count = new Uint8Array(X2 * Y2 * Z2);
  for (const c of coarse) {
    const w = Math.floor((c.k - phase) / every / fd);
    for (let j = 0; j < c.h; j++) {
      const row = (w * Y2 + Math.floor((c.J0 + j - J0) / fd)) * X2;
      for (let i = 0; i < c.w; i++) if (c.cells[j * c.w + i]) count[row + Math.floor((c.I0 + i - I0) / fd)]++;
    }
  }
  const half = (fd * fd * fd) / 2;
  for (let i = 0; i < count.length; i++) count[i] = count[i] >= half ? 1 : 0;
  // padded cell x has its centre at coarse column I0 + (x − 0.5)·fd, screen column ×ci; likewise y and z
  const ux = ci * fd, vy = cj * fd, uz = every * fd * f.layerHeight;
  const map = {
    o: [
      f.mirrorX ? (f.nx - ci * I0 + 0.5 * ux) * f.px : (ci * I0 - 0.5 * ux) * f.px,
      f.mirrorY ? (cj * J0 - 0.5 * vy) * f.py : (f.ny - cj * J0 + 0.5 * vy) * f.py,
      -0.5 * uz,
    ] as [number, number, number],
    s: [(f.mirrorX ? -1 : 1) * ux * f.px, (f.mirrorY ? 1 : -1) * vy * f.py, uz] as [number, number, number],
  };
  const mesh = surfaceNets(count, X2, Y2, Z2, map);
  return { file: f, mesh, boxes, cell: [ux * f.px, vy * f.py, uz] };
}

/** The analysis grid over every cured pixel of the file at `pitch`, in the file's plate mm (as the workers decode onto). */
export function fileGrid(m: SlicedModel, pitch: number): Grid {
  const f = m.file, b = m.boxes;
  let i0 = Infinity, j0 = Infinity, i1 = -1, j1 = -1;
  for (let k = 0; k < f.nLayers; k++) {
    if (b[4 * k] < 0) continue;
    i0 = Math.min(i0, b[4 * k]); j0 = Math.min(j0, b[4 * k + 1]); i1 = Math.max(i1, b[4 * k + 2]); j1 = Math.max(j1, b[4 * k + 3]);
  }
  const xa = plateX(f, i0), xb = plateX(f, i1 + 1), ya = plateY(f, j0), yb = plateY(f, j1 + 1);
  const x0 = Math.min(xa, xb), x1 = Math.max(xa, xb), y0 = Math.min(ya, yb), y1 = Math.max(ya, yb);
  return {
    pitch, layerHeight: f.layerHeight, z0: 0, nLayers: f.nLayers,
    nx: Math.ceil((x1 - x0) / pitch) + 4, ny: Math.ceil((y1 - y0) / pitch) + 4,
    origin: [x0 - 2 * pitch, y0 - 2 * pitch],
  };
}

/** All of a file's layers, for decoding one at a time in this thread (no copies). */
export const allLayers = (f: SlicedFile): FileLayers => ({ codec: f.codec, threshold: f.threshold, map: screenOf(f), kFirst: 0, blobs: f.blobs, methods: f.methods });
