// Saving a plate as it is now: each part as turned and placed, in the plate's own millimetres (origin at the
// plate's corner, z up from the plate), as one STL or as a 3MF with each piece its own object.
import { strToU8, zipSync } from 'fflate';
import type { MeshData } from '../sim/types';

/** One object of the saved file: plain xyz triangles (9 numbers each), plate mm. */
export interface Piece { name: string; tris: Float32Array }

/** A mesh's triangles as plain xyz, moved by (dx, dy, dz). */
export function meshSoup(m: MeshData, dx = 0, dy = 0, dz = 0): Float32Array {
  const I = m.indices, P = m.positions, out = new Float32Array(I.length * 3);
  for (let i = 0; i < I.length; i++) {
    const v = 3 * I[i];
    out[3 * i] = P[v] + dx; out[3 * i + 1] = P[v + 1] + dy; out[3 * i + 2] = P[v + 2] + dz;
  }
  return out;
}

/** Binary STL from plain xyz triangles. */
export function stlBytes(P: Float32Array, header = 'WarpSim'): Uint8Array {
  const n = P.length / 9, out = new Uint8Array(84 + 50 * n), v = new DataView(out.buffer);
  out.set(new TextEncoder().encode(header.slice(0, 80).padEnd(80, ' ')));
  v.setUint32(80, n, true);
  for (let t = 0; t < n; t++) {
    const o = 84 + 50 * t, a = 9 * t;
    const ux = P[a + 3] - P[a], uy = P[a + 4] - P[a + 1], uz = P[a + 5] - P[a + 2], wx = P[a + 6] - P[a], wy = P[a + 7] - P[a + 1], wz = P[a + 8] - P[a + 2];
    let nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
    const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
    v.setFloat32(o, nx, true); v.setFloat32(o + 4, ny, true); v.setFloat32(o + 8, nz, true);
    for (let i = 0; i < 9; i++) v.setFloat32(o + 12 + 4 * i, P[a + i], true);
  }
  return out;
}

/** All pieces in one STL (slicers read each closed shell as it is and join the ones that overlap). */
export function piecesStl(pieces: Piece[]): Uint8Array {
  let n = 0;
  for (const p of pieces) n += p.tris.length;
  const all = new Float32Array(n);
  let o = 0;
  for (const p of pieces) { all.set(p.tris, o); o += p.tris.length; }
  return stlBytes(all);
}

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const num = (x: number) => String(+x.toFixed(5));

/** A 3MF (core spec): each piece its own object, placed where it is on the plate. */
export function threeMfBytes(pieces: Piece[]): Uint8Array {
  const out: string[] = [
    '<?xml version="1.0" encoding="UTF-8"?>\n<model unit="millimeter" xml:lang="en-US" xmlns="http://schemas.microsoft.com/3dmanufacturing/core/2015/02">\n',
    '<metadata name="Application">WarpSim</metadata>\n<resources>\n',
  ];
  const ids: number[] = [];
  pieces.forEach((p, k) => {
    const id = k + 1, T = p.tris, bits = new Uint32Array(T.buffer, T.byteOffset, T.length);
    // shared corners: one vertex per distinct point
    const at = new Map<string, number>(), verts: string[] = [], tris: string[] = [];
    const vert = (i: number) => {
      const key = `${bits[i]},${bits[i + 1]},${bits[i + 2]}`;
      let v = at.get(key);
      if (v === undefined) { v = verts.length; at.set(key, v); verts.push(`<vertex x="${num(T[i])}" y="${num(T[i + 1])}" z="${num(T[i + 2])}"/>`); }
      return v;
    };
    for (let t = 0; t < T.length; t += 9) {
      const a = vert(t), b = vert(t + 3), c = vert(t + 6);
      if (a !== b && b !== c && a !== c) tris.push(`<triangle v1="${a}" v2="${b}" v3="${c}"/>`);
    }
    if (!tris.length) return;
    ids.push(id);
    out.push(`<object id="${id}" type="model" name="${xml(p.name)}"><mesh><vertices>\n`, verts.join('\n'), '\n</vertices><triangles>\n', tris.join('\n'), '\n</triangles></mesh></object>\n');
  });
  out.push('</resources>\n<build>\n', ids.map((id) => `<item objectid="${id}"/>`).join('\n'), '\n</build>\n</model>\n');
  return zipSync({
    '[Content_Types].xml': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="model" ContentType="application/vnd.ms-package.3dmanufacturing-3dmodel+xml"/></Types>'),
    '_rels/.rels': strToU8('<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Target="/3D/3dmodel.model" Id="rel0" Type="http://schemas.microsoft.com/3dmanufacturing/2013/01/3dmodel"/></Relationships>'),
    '3D/3dmodel.model': strToU8(out.join('')),
  }, { level: 6 });
}
