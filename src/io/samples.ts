import type { MeshData } from '../sim/types';

// Built-in test parts so the simulator can be tried without a file.

function boxesToMesh(boxes: [number, number, number, number, number, number][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of boxes) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    const f = [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7];
    for (const i of f) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}

export function plate(w = 150, d = 150, h = 3): MeshData {
  return boxesToMesh([[-w / 2, -d / 2, 0, w / 2, d / 2, h]]);
}

/** Open-top box (tray) with walls — classic corner-lift shape. */
export function tray(w = 160, d = 100, h = 30, wall = 2.4, floor = 2): MeshData {
  return boxesToMesh([
    [-w / 2, -d / 2, 0, w / 2, d / 2, floor],
    [-w / 2, -d / 2, floor, w / 2, -d / 2 + wall, h],
    [-w / 2, d / 2 - wall, floor, w / 2, d / 2, h],
    [-w / 2, -d / 2 + wall, floor, -w / 2 + wall, d / 2 - wall, h],
    [w / 2 - wall, -d / 2 + wall, floor, w / 2, d / 2 - wall, h],
  ]);
}

/** Long rib-stiffened bar. */
export function bar(l = 200, w = 20, h = 8): MeshData {
  return boxesToMesh([[-l / 2, -w / 2, 0, l / 2, w / 2, h / 2], [-l / 2, -2, h / 2, l / 2, 2, h]]);
}

/** Tall closed box. */
export function block(w = 60, d = 60, h = 60): MeshData {
  return boxesToMesh([[-w / 2, -d / 2, 0, w / 2, d / 2, h]]);
}

export const SAMPLES: { id: string; label: string; make: () => MeshData }[] = [
  { id: 'plate', label: 'Flat plate 150×150×3', make: () => plate() },
  { id: 'tray', label: 'Open tray 160×100×30', make: () => tray() },
  { id: 'bar', label: 'Ribbed bar 200 mm', make: () => bar() },
  { id: 'block', label: 'Block 60 mm', make: () => block() },
];
