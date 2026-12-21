import { gunzipSync } from 'fflate';
import { ShapeUtils, Vector2 } from 'three';
import type { MeshData } from '../sim/types';
import { parseSTL } from './loadMesh';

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

/** Lipless 4×2×4U Gridfinity bin, with eight tapered feet on a 42 mm pitch. */
export function gridfinityBin(): MeshData {
  const positions: number[] = [], indices: number[] = [];
  const pitch = 42, width = 4 * pitch - 0.5, depth = 2 * pitch - 0.5;
  const height = 4 * 7, baseHeight = 4.75, wall = 2, floor = baseHeight + 2;

  // Counterclockwise rounded rectangle with matching vertices at each height.
  function ring(x: number, y: number, w: number, d: number, r: number, z: number): number[] {
    const ids: number[] = [];
    for (let corner = 0; corner < 4; corner++) {
      const cx = x + (corner === 0 || corner === 3 ? 1 : -1) * (w / 2 - r);
      const cy = y + (corner < 2 ? 1 : -1) * (d / 2 - r);
      for (let step = 0; step <= 6; step++) {
        const a = (corner + step / 6) * Math.PI / 2;
        ids.push(positions.length / 3);
        positions.push(cx + r * Math.cos(a), cy + r * Math.sin(a), z);
      }
    }
    return ids;
  }

  function sides(lo: number[], hi: number[]) {
    for (let i = 0; i < lo.length; i++) {
      const j = (i + 1) % lo.length;
      indices.push(lo[i], lo[j], hi[j], lo[i], hi[j], hi[i]);
    }
  }

  function cap(outer: number[], holes: number[][], up: boolean) {
    const points = (ids: number[]) => ids.map((i) => new Vector2(positions[3 * i], positions[3 * i + 1]));
    const outline = points(outer), openings = holes.map(points);
    const all = [...outer, ...holes.flat()], vertices = [...outline, ...openings.flat()];
    for (const [a, b, c] of ShapeUtils.triangulateShape(outline, openings)) {
      const cross = vertices[b].clone().sub(vertices[a]).cross(vertices[c].clone().sub(vertices[a]));
      indices.push(all[a], ...((cross > 0) === up ? [all[b], all[c]] : [all[c], all[b]]));
    }
  }

  const feet: number[][] = [];
  for (let i = 0; i < 4; i++) {
    for (let j = 0; j < 2; j++) {
      const x = (i - 1.5) * pitch, y = (j - 0.5) * pitch;
      // 0.8 mm lower chamfer, 1.8 mm straight section, 2.15 mm upper chamfer.
      // A 0.25 mm inset per side leaves clearance at the top of each foot.
      const bottom = ring(x, y, 35.1, 35.1, 0.55, 0);
      const lower = ring(x, y, 36.7, 36.7, 1.35, 0.8);
      const upper = ring(x, y, 36.7, 36.7, 1.35, 2.6);
      const top = ring(x, y, 41, 41, 3.5, baseHeight);
      cap(bottom, [], false);
      sides(bottom, lower);
      sides(lower, upper);
      sides(upper, top);
      feet.push(top);
    }
  }

  const underside = ring(0, 0, width, depth, 3.75, baseHeight);
  const rim = ring(0, 0, width, depth, 3.75, height);
  const innerRim = ring(0, 0, width - 2 * wall, depth - 2 * wall, 3.75 - wall, height);
  const innerFloor = ring(0, 0, width - 2 * wall, depth - 2 * wall, 3.75 - wall, floor);
  // Close only the recessed lands between the feet. Their top rings are holes
  // in this cap, leaving the full tapered profile exposed below the bin floor.
  cap(underside, feet, false);
  sides(underside, rim);
  cap(rim, [innerRim], true);
  sides(innerRim, innerFloor);
  cap(innerFloor, [], true);
  return { positions: Float32Array.from(positions), indices: Uint32Array.from(indices) };
}

/** Long rib-stiffened bar. */
export function bar(l = 200, w = 20, h = 8): MeshData {
  return boxesToMesh([[-l / 2, -w / 2, 0, l / 2, w / 2, h / 2], [-l / 2, -2, h / 2, l / 2, 2, h]]);
}

/** Tall closed box. */
export function block(w = 60, d = 60, h = 60): MeshData {
  return boxesToMesh([[-w / 2, -d / 2, 0, w / 2, d / 2, h]]);
}

/**
 * 3DBenchy by Creative Tools (3dbenchy.com), CC0 / public domain since 2025: the unmodified STL,
 * gzipped in public/samples and fetched only when picked.
 */
export const benchy = () => gzSample('3DBenchy.stl.gz');

/**
 * The same Benchy as a resin user downloads a pre-supported model: turned by WarpSim's Auto-orient, raised 5 mm and
 * supported by its Auto-fix, all one STL (made by scripts/make-supported-benchy.ts).
 */
export const supportedBenchy = () => gzSample('3DBenchy-supported.stl.gz');

async function gzSample(file: string): Promise<MeshData> {
  const r = await fetch(`${import.meta.env.BASE_URL}samples/${file}`);
  if (!r.ok) throw new Error(`HTTP ${r.status}`);
  let buf = new Uint8Array(await r.arrayBuffer());
  // a server may already have undone the gzip (Content-Encoding); only unpack what is still packed
  if (buf[0] === 0x1f && buf[1] === 0x8b) buf = gunzipSync(buf);
  return parseSTL(buf);
}

/** `resin`: listed in resin mode only */
export const SAMPLES: { id: string; label: string; make: () => MeshData | Promise<MeshData>; resin?: boolean }[] = [
  { id: 'plate', label: 'Flat plate 150×150×3', make: () => plate() },
  { id: 'tray', label: 'Gridfinity bin 4×2×4U (167.5×83.5×28 mm)', make: gridfinityBin },
  { id: 'bar', label: 'Ribbed bar 200 mm', make: () => bar() },
  { id: 'block', label: 'Block 60 mm', make: () => block() },
  { id: 'post', label: 'Tall post 8×8×120 mm', make: () => block(8, 8, 120) },
  { id: 'benchy', label: '3DBenchy (Creative Tools, CC0)', make: benchy },
  { id: 'benchy-supported', label: '3DBenchy on supports (Creative Tools, CC0)', make: supportedBenchy, resin: true },
];
