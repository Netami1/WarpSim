// Turns a part the way auto-orient would and centres it on the H2D plate (350 x 320 mm), standing on z = 0.
// Run from the repo root: npx vite-node calibration/petg-back-h2d/place.ts <in.stl> <out.stl>
import { readFileSync, writeFileSync } from 'node:fs';
import { parseSTL, placeOnBed } from '../../src/io/loadMesh';
import { autoOrient, rotateMesh } from '../../src/io/orient';

export const BED: [number, number] = [350, 320];
export function placed(path: string) {
  const raw = parseSTL(new Uint8Array(readFileSync(path)));
  const o = autoOrient(raw);
  return { mesh: placeOnBed(rotateMesh(raw, o.rot), BED), orient: o.best };
}

if (/place\.ts$/.test(process.argv[1] ?? '') && process.argv[3]) { // run as a script, not imported
  const { mesh, orient } = placed(process.argv[2]);
  const P = mesh.positions, I = mesh.indices, nt = I.length / 3;
  const buf = Buffer.alloc(84 + 50 * nt);
  buf.write('WarpSim placed part', 0);
  buf.writeUInt32LE(nt, 80);
  for (let t = 0; t < nt; t++) {
    const o = 84 + 50 * t;
    const v = [0, 1, 2].map((k) => [P[3 * I[3 * t + k]], P[3 * I[3 * t + k] + 1], P[3 * I[3 * t + k] + 2]]);
    const u = [0, 1, 2].map((c) => v[1][c] - v[0][c]), w = [0, 1, 2].map((c) => v[2][c] - v[0][c]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    [...n.map((x) => x / l), ...v.flat()].forEach((x, k) => buf.writeFloatLE(x, o + 4 * k));
  }
  writeFileSync(process.argv[3], buf);
  console.log(JSON.stringify({ triangles: nt, contact: Math.round(orient.contact), overhang: Math.round(orient.overhang), height: +orient.height.toFixed(1) }));
}
