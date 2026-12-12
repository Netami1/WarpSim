// Reads one plate's parts out of a Bambu Studio project and puts them where the slicer has them on that
// plate (the plate's own coordinates, z = 0 on the plate), with the project's settings as the app applies them.
// Node has no DOMParser, so this reads the 3MF's XML with regular expressions: enough for Bambu's own files.
// Write the placed part: npx vite-node calibration/abs-drawer-h2d/place.ts <project.3mf> <out.stl> [plate, 1-based]
import { readFileSync, writeFileSync } from 'node:fs';
import { unzipSync, strFromU8 } from 'fflate';
import { buildSettings, parseBambuConfig } from '../../src/io/bambu';
import { plateOrigin } from '../../src/io/plates';
import type { MeshData, SimSettings } from '../../src/sim/types';

type Mat = number[]; // 12 numbers, 3MF order: m00 m01 m02 m10 m11 m12 m20 m21 m22 tx ty tz
const parseT = (t: string | undefined): Mat => (t ? t.trim().split(/\s+/).map(Number) : [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0]);
const mul = (a: Mat, b: Mat): Mat => { // a then b
  const r: Mat = new Array(12).fill(0);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 3; j++) {
    let v = i === 3 ? b[9 + j] : 0;
    for (let k = 0; k < 3; k++) v += (i === 3 ? a[9 + k] : a[3 * i + k]) * b[3 * k + j];
    r[3 * i + j] = v;
  }
  return r;
};
const attr = (tag: string, name: string) => new RegExp(`\\b${name}="([^"]*)"`).exec(tag)?.[1];

export interface PlatePart { name: string; mesh: MeshData }
export interface PlateRead {
  parts: PlatePart[];
  mesh: MeshData;
  /** the project's settings applied the way the app applies them */
  settings: SimSettings;
  summary: string[];
  config: Record<string, unknown>;
  /** the slicer's own record of the plate (Metadata/plate_N.json), if any */
  plateJson?: { bbox_all: number[]; bbox_objects: { area: number; name: string }[]; bed_type: string };
}

export function readPlate(path: string, plate: number): PlateRead {
  const files = unzipSync(new Uint8Array(readFileSync(path)));
  const get = (p: string) => { const k = Object.keys(files).find((f) => f.toLowerCase() === p.replace(/^\//, '').toLowerCase()); return k ? strFromU8(files[k]) : null; };
  const root = get('3D/3dmodel.model')!;
  const ms = get('Metadata/model_settings.config') ?? '';
  const plates = [...ms.matchAll(/<plate>([\s\S]*?)<\/plate>/g)].map((m) => m[1]);
  const block = plates.find((p) => new RegExp(`key="plater_id" value="${plate}"`).test(p));
  if (!block) throw new Error(`no plate ${plate} in the project`);
  const inst = [...block.matchAll(/key="object_id" value="(\d+)"[\s\S]*?key="instance_id" value="(\d+)"/g)].map((m) => [m[1], +m[2]] as const);
  const names = new Map([...ms.matchAll(/<object id="(\d+)">\s*<metadata key="name" value="([^"]*)"/g)].map((m) => [m[1], m[2]]));

  // objects: id -> { mesh text or components } per model file
  const objectsIn = new Map<string, Map<string, string>>();
  const objects = (file: string) => {
    if (!objectsIn.has(file)) {
      const txt = get(file) ?? '';
      objectsIn.set(file, new Map([...txt.matchAll(/<object id="(\d+)"[^>]*>([\s\S]*?)<\/object>/g)].map((m) => [m[1], m[2]])));
    }
    return objectsIn.get(file)!;
  };
  const emit = (file: string, id: string, m: Mat, pos: number[], idx: number[], depth = 0) => {
    const body = objects(file).get(id);
    if (!body || depth > 8) return;
    const base = pos.length / 3;
    for (const v of body.matchAll(/<vertex ([^>]*)\/>/g)) {
      const x = +attr(v[1], 'x')!, y = +attr(v[1], 'y')!, z = +attr(v[1], 'z')!;
      pos.push(x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]);
    }
    for (const t of body.matchAll(/<triangle ([^>]*)\/>/g)) idx.push(base + +attr(t[1], 'v1')!, base + +attr(t[1], 'v2')!, base + +attr(t[1], 'v3')!);
    for (const c of body.matchAll(/<component ([^>]*)\/>/g)) {
      const p = attr(c[1], 'p:path')?.replace(/^\//, '') ?? file;
      emit(p, attr(c[1], 'objectid')!, mul(parseT(attr(c[1], 'transform')), m), pos, idx, depth + 1);
    }
  };

  const config = JSON.parse(get('Metadata/project_settings.config') ?? '{}');
  const area = (config.printable_area as string[]).map((s) => s.split('x').map(Number));
  const W = Math.max(...area.map((p) => p[0])), D = Math.max(...area.map((p) => p[1]));
  const [ox, oy] = plateOrigin(plate - 1, { n: plates.length, w: W, d: D });

  const items = [...root.matchAll(/<item ([^>]*)\/>/g)].map((m) => m[1]);
  const seen = new Map<string, number>();
  const parts: PlatePart[] = [];
  const allP: number[] = [], allI: number[] = [];
  for (const it of items) {
    const oid = attr(it, 'objectid')!, n = seen.get(oid) ?? 0;
    seen.set(oid, n + 1);
    if (!inst.some(([o, i]) => o === oid && i === n) || attr(it, 'printable') === '0') continue;
    const pos: number[] = [], idx: number[] = [];
    emit('3D/3dmodel.model', oid, parseT(attr(it, 'transform')), pos, idx);
    for (let k = 0; k < pos.length; k += 3) { pos[k] -= ox; pos[k + 1] -= oy; }
    const b = allP.length / 3;
    allP.push(...pos); idx.forEach((k) => allI.push(k + b));
    parts.push({ name: names.get(oid) ?? `object ${oid}`, mesh: { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) } });
  }
  let zmin = Infinity;
  for (let k = 2; k < allP.length; k += 3) zmin = Math.min(zmin, allP[k]);
  for (let k = 2; k < allP.length; k += 3) allP[k] -= zmin;

  const imp = parseBambuConfig(config);
  const settings = buildSettings(imp.printerId!, imp.filamentName!, imp.processName!, imp.plate!);
  imp.apply(settings);
  const pj = get(`Metadata/plate_${plate}.json`);
  return { parts, mesh: { positions: Float32Array.from(allP), indices: Uint32Array.from(allI) }, settings, summary: imp.summary, config, plateJson: pj ? JSON.parse(pj) : undefined };
}

export function writeSTL(path: string, P: ArrayLike<number>, I: ArrayLike<number>) {
  const nt = I.length / 3, buf = Buffer.alloc(84 + 50 * nt);
  buf.write('WarpSim', 0);
  buf.writeUInt32LE(nt, 80);
  for (let t = 0; t < nt; t++) {
    const v = [0, 1, 2].map((k) => [P[3 * I[3 * t + k]], P[3 * I[3 * t + k] + 1], P[3 * I[3 * t + k] + 2]]);
    const u = [0, 1, 2].map((c) => v[1][c] - v[0][c]), w = [0, 1, 2].map((c) => v[2][c] - v[0][c]);
    const n = [u[1] * w[2] - u[2] * w[1], u[2] * w[0] - u[0] * w[2], u[0] * w[1] - u[1] * w[0]];
    const l = Math.hypot(n[0], n[1], n[2]) || 1;
    [...n.map((x) => x / l), ...v.flat()].forEach((x, k) => buf.writeFloatLE(x, 84 + 50 * t + 4 * k));
  }
  writeFileSync(path, buf);
}

// vite-node drops the script from argv: run as a script when given a project and an STL to write
if (/\.3mf$/i.test(process.argv[2] ?? "") && /\.stl$/i.test(process.argv[3] ?? "")) {
  const r = readPlate(process.argv[2], Number(process.argv[4] || 7));
  writeSTL(process.argv[3], r.mesh.positions, r.mesh.indices);
  const P = r.mesh.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < P.length; k++) { lo[k % 3] = Math.min(lo[k % 3], P[k]); hi[k % 3] = Math.max(hi[k % 3], P[k]); }
  console.log(JSON.stringify({ parts: r.parts.map((p) => p.name), triangles: r.mesh.indices.length / 3, bbox: [lo, hi].map((v) => v.map((x) => +x.toFixed(2))), slicerBbox: r.plateJson?.bbox_all }));
}
