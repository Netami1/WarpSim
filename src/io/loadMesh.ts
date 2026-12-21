import { unzipSync, strFromU8 } from 'fflate';
import type { MeshData, ObjectProcess } from '../sim/types';
import { objectProcess } from './bambu';
import { prusa3ProjectConfig, prusaIniConfig } from './prusa/project';

// Mesh loaders: STL (binary/ASCII), OBJ, PLY (ASCII / binary little-endian), 3MF (incl. Bambu
// projects with component files and Metadata/project_settings.config, and PrusaSlicer projects:
// Metadata/Slic3r_PE.config + Slic3r_PE_model.config from 2.x, PrusaSlicer3_project.json from 3.x).

export interface LoadedPart {
  name: string;
  process?: ObjectProcess;
  /** in the file's coordinates */
  mesh: MeshData;
  /** the Bambu Studio plate it is on (0-based), if the file says */
  plate?: number;
}

export interface LoadedModel {
  /** all parts together */
  mesh: MeshData;
  name: string;
  /** the separate parts (build items) */
  parts: LoadedPart[];
  /** number of build plates in a Bambu Studio project (1 otherwise) */
  plates: number;
  /** the bed the project was laid out on: printable area origin and size */
  layoutBed?: { x0: number; y0: number; w: number; d: number };
  /** slicer project settings found inside a 3MF, if any, in Bambu Studio key names */
  bambuConfig?: Record<string, unknown>;
  /** which slicer saved those settings */
  configFrom?: 'Bambu Studio' | 'PrusaSlicer';
  notes: string[];
}

export async function loadModelFile(file: File): Promise<LoadedModel> {
  const buf = new Uint8Array(await file.arrayBuffer());
  const ext = file.name.toLowerCase().split('.').pop() ?? '';
  let res: LoadedModel;
  const one = (mesh: MeshData): LoadedModel => ({ mesh, name: file.name, parts: [{ name: file.name, mesh }], plates: 1, notes: [] });
  if (ext === 'stl') res = one(parseSTL(buf));
  else if (ext === 'obj') res = one(parseOBJ(strFromU8(buf)));
  else if (ext === 'ply') res = one(parsePLY(buf));
  else if (ext === '3mf') res = parse3MF(buf, file.name);
  else throw new Error(`Unsupported file type .${ext} (use STL, 3MF, OBJ or PLY)`);
  if (!res.mesh.indices.length) throw new Error('No triangles found in the file.');
  return res;
}

export function parseSTL(buf: Uint8Array): MeshData {
  const dv = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
  const nTri = buf.length >= 84 ? dv.getUint32(80, true) : 0;
  const isBinary = buf.length >= 84 && 84 + nTri * 50 === buf.length;
  if (isBinary) {
    const pos = new Float32Array(nTri * 9);
    for (let t = 0; t < nTri; t++) {
      const o = 84 + t * 50 + 12;
      for (let k = 0; k < 9; k++) pos[t * 9 + k] = dv.getFloat32(o + k * 4, true);
    }
    return weld(pos);
  }
  const text = strFromU8(buf);
  const re = /vertex\s+([-+\d.eE]+)\s+([-+\d.eE]+)\s+([-+\d.eE]+)/g;
  const v: number[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) v.push(+m[1], +m[2], +m[3]);
  return weld(Float32Array.from(v));
}

export function parseOBJ(text: string): MeshData {
  const verts: number[] = [];
  const idx: number[] = [];
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith('v ')) {
      const p = line.trim().split(/\s+/);
      verts.push(+p[1], +p[2], +p[3]);
    } else if (line.startsWith('f ')) {
      const p = line.trim().split(/\s+/).slice(1).map((s) => {
        const i = parseInt(s.split('/')[0], 10);
        return i < 0 ? verts.length / 3 + i : i - 1;
      });
      for (let k = 1; k + 1 < p.length; k++) idx.push(p[0], p[k], p[k + 1]);
    }
  }
  return { positions: Float32Array.from(verts), indices: Uint32Array.from(idx) };
}

export function parsePLY(buf: Uint8Array): MeshData {
  const headEnd = findSeq(buf, 'end_header');
  if (headEnd < 0) throw new Error('Invalid PLY header');
  let bodyStart = headEnd + 'end_header'.length;
  while (buf[bodyStart] === 13 || buf[bodyStart] === 10) { bodyStart++; if (buf[bodyStart - 1] === 10) break; }
  const header = strFromU8(buf.subarray(0, headEnd)).split(/\r?\n/);
  const format = header.find((l) => l.startsWith('format'))?.split(/\s+/)[1] ?? 'ascii';
  type Elem = { name: string; count: number; props: { name: string; type: string; list?: [string, string] }[] };
  const elems: Elem[] = [];
  for (const l of header) {
    const p = l.trim().split(/\s+/);
    if (p[0] === 'element') elems.push({ name: p[1], count: +p[2], props: [] });
    else if (p[0] === 'property' && elems.length) {
      if (p[1] === 'list') elems[elems.length - 1].props.push({ name: p[4], type: p[3], list: [p[2], p[3]] });
      else elems[elems.length - 1].props.push({ name: p[2], type: p[1] });
    }
  }
  const verts: number[] = [], idx: number[] = [];
  if (format === 'ascii') {
    const tokens = strFromU8(buf.subarray(bodyStart)).split(/\s+/).filter(Boolean);
    let t = 0;
    for (const e of elems) {
      for (let i = 0; i < e.count; i++) {
        const rec: Record<string, number | number[]> = {};
        for (const p of e.props) {
          if (p.list) { const n = +tokens[t++]; const arr = []; for (let k = 0; k < n; k++) arr.push(+tokens[t++]); rec[p.name] = arr; }
          else rec[p.name] = +tokens[t++];
        }
        collect(e.name, rec);
      }
    }
  } else {
    if (format !== 'binary_little_endian') throw new Error('Only ASCII and little-endian binary PLY are supported');
    const dv = new DataView(buf.buffer, buf.byteOffset + bodyStart);
    let o = 0;
    const read = (type: string) => {
      switch (type) {
        case 'char': case 'int8': o += 1; return dv.getInt8(o - 1);
        case 'uchar': case 'uint8': o += 1; return dv.getUint8(o - 1);
        case 'short': case 'int16': o += 2; return dv.getInt16(o - 2, true);
        case 'ushort': case 'uint16': o += 2; return dv.getUint16(o - 2, true);
        case 'int': case 'int32': o += 4; return dv.getInt32(o - 4, true);
        case 'uint': case 'uint32': o += 4; return dv.getUint32(o - 4, true);
        case 'float': case 'float32': o += 4; return dv.getFloat32(o - 4, true);
        case 'double': case 'float64': o += 8; return dv.getFloat64(o - 8, true);
        default: throw new Error('PLY type ' + type);
      }
    };
    for (const e of elems) {
      for (let i = 0; i < e.count; i++) {
        const rec: Record<string, number | number[]> = {};
        for (const p of e.props) {
          if (p.list) { const n = read(p.list[0]); const arr = []; for (let k = 0; k < n; k++) arr.push(read(p.list[1])); rec[p.name] = arr; }
          else rec[p.name] = read(p.type);
        }
        collect(e.name, rec);
      }
    }
  }
  function collect(name: string, rec: Record<string, number | number[]>) {
    if (name === 'vertex') verts.push(rec.x as number, rec.y as number, rec.z as number);
    else if (name === 'face') {
      const f = (rec.vertex_indices ?? rec.vertex_index) as number[];
      if (f) for (let k = 1; k + 1 < f.length; k++) idx.push(f[0], f[k], f[k + 1]);
    }
  }
  return { positions: Float32Array.from(verts), indices: Uint32Array.from(idx) };
}

function findSeq(buf: Uint8Array, s: string) {
  const max = Math.min(buf.length, 65536);
  outer: for (let i = 0; i < max - s.length; i++) {
    for (let k = 0; k < s.length; k++) if (buf[i + k] !== s.charCodeAt(k)) continue outer;
    return i;
  }
  return -1;
}

/** Merge identical vertices from a triangle soup. */
function weld(soup: Float32Array): MeshData {
  const map = new Map<string, number>();
  const pos: number[] = [];
  const idx = new Uint32Array(soup.length / 3);
  for (let i = 0; i < soup.length / 3; i++) {
    const x = soup[3 * i], y = soup[3 * i + 1], z = soup[3 * i + 2];
    const key = `${x},${y},${z}`;
    let id = map.get(key);
    if (id === undefined) { id = pos.length / 3; pos.push(x, y, z); map.set(key, id); }
    idx[i] = id;
  }
  return { positions: Float32Array.from(pos), indices: idx };
}

// ------------------------------------------------------------------ 3MF

type Mat = number[]; // 3x4 row-major: [m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32] (3MF order)
const IDENT: Mat = [1, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0];
function parseTransform(s: string | null): Mat {
  if (!s) return IDENT;
  const v = s.trim().split(/\s+/).map(Number);
  return v.length === 12 ? v : IDENT;
}
// 3MF: point' = [x y z 1] * M, M given as m00 m01 m02 m10 m11 m12 m20 m21 m22 m30 m31 m32
function mul(a: Mat, b: Mat): Mat {
  // returns a then b  (p * a * b)
  const A = [[a[0], a[1], a[2], 0], [a[3], a[4], a[5], 0], [a[6], a[7], a[8], 0], [a[9], a[10], a[11], 1]];
  const B = [[b[0], b[1], b[2], 0], [b[3], b[4], b[5], 0], [b[6], b[7], b[8], 0], [b[9], b[10], b[11], 1]];
  const C = A.map((row) => [0, 1, 2, 3].map((j) => row.reduce((s, v, k) => s + v * B[k][j], 0)));
  return [C[0][0], C[0][1], C[0][2], C[1][0], C[1][1], C[1][2], C[2][0], C[2][1], C[2][2], C[3][0], C[3][1], C[3][2]];
}

export function parse3MF(buf: Uint8Array, name: string): LoadedModel {
  const files = unzipSync(buf);
  const notes: string[] = [];
  const get = (p: string) => {
    const key = Object.keys(files).find((k) => k.toLowerCase() === p.replace(/^\//, '').toLowerCase());
    return key ? strFromU8(files[key]) : null;
  };
  const rootPath = Object.keys(files).find((k) => /^3D\/.*\.model$/i.test(k) && !/Objects\//i.test(k)) ?? '3D/3dmodel.model';
  const docs = new Map<string, Document>();
  const parser = new DOMParser();
  const doc = (path: string) => {
    const p = path.replace(/^\//, '');
    if (!docs.has(p)) {
      const txt = get(p);
      if (!txt) throw new Error(`3MF part missing: ${p}`);
      docs.set(p, parser.parseFromString(txt, 'application/xml'));
    }
    return docs.get(p)!;
  };
  let pos: number[] = [];
  let idx: number[] = [];

  const emitObject = (path: string, id: string, m: Mat, depth: number) => {
    if (depth > 8) return;
    const d = doc(path);
    const obj = Array.from(d.getElementsByTagName('object')).find((o) => o.getAttribute('id') === id);
    if (!obj) return;
    const mesh = obj.getElementsByTagName('mesh')[0];
    if (mesh) {
      const base = pos.length / 3;
      for (const v of Array.from(mesh.getElementsByTagName('vertex'))) {
        const x = +v.getAttribute('x')!, y = +v.getAttribute('y')!, z = +v.getAttribute('z')!;
        pos.push(x * m[0] + y * m[3] + z * m[6] + m[9], x * m[1] + y * m[4] + z * m[7] + m[10], x * m[2] + y * m[5] + z * m[8] + m[11]);
      }
      for (const t of Array.from(mesh.getElementsByTagName('triangle'))) {
        idx.push(base + +t.getAttribute('v1')!, base + +t.getAttribute('v2')!, base + +t.getAttribute('v3')!);
      }
    }
    for (const c of Array.from(obj.getElementsByTagName('component'))) {
      const cp = c.getAttribute('p:path') ?? c.getAttributeNS('http://schemas.microsoft.com/3dmanufacturing/production/2015/06', 'path') ?? path;
      emitObject(cp, c.getAttribute('objectid')!, mul(parseTransform(c.getAttribute('transform')), m), depth + 1);
    }
  };

  // Bambu Studio: part names and which plate each part (object id + instance number) is on
  const names = new Map<string, string>();
  const overrides = new Map<string, ObjectProcess>();
  const plateOf = new Map<string, number>();
  let plates = 1;
  // PrusaSlicer 2.x keeps per-object settings the same way, under its own key names
  const PRUSA_OBJECT_KEYS: Record<string, string> = { wall_loops: 'perimeters', sparse_infill_density: 'fill_density', top_shell_layers: 'top_solid_layers', bottom_shell_layers: 'bottom_solid_layers' };
  const bambuMs = get('Metadata/model_settings.config');
  const prusaMs = bambuMs ? null : get('Metadata/Slic3r_PE_model.config');
  const ms = bambuMs ?? prusaMs;
  if (ms) {
    const md = parser.parseFromString(ms, 'application/xml');
    const meta = (el: Element, key: string) => Array.from(el.children).find((c) => c.tagName === 'metadata' && c.getAttribute('key') === key)?.getAttribute('value') ?? undefined;
    for (const o of Array.from(md.getElementsByTagName('object'))) {
      const id = o.getAttribute('id');
      if (!id) continue;
      const n = meta(o, 'name');
      if (n) names.set(id, n);
      const process = objectProcess((key) => meta(o, key) ?? (prusaMs && PRUSA_OBJECT_KEYS[key] ? meta(o, PRUSA_OBJECT_KEYS[key]) : undefined));
      if (process) overrides.set(id, process);
    }
    const pl = Array.from(md.getElementsByTagName('plate'));
    if (pl.length) plates = pl.length;
    pl.forEach((p, i) => {
      const id = +(meta(p, 'plater_id') ?? i + 1) - 1;
      for (const mi of Array.from(p.getElementsByTagName('model_instance'))) plateOf.set(`${meta(mi, 'object_id')}#${meta(mi, 'instance_id') ?? 0}`, id);
    });
  }

  const parts: LoadedPart[] = [];
  const allPos: number[] = [], allIdx: number[] = [];
  const root = doc(rootPath);
  const items = Array.from(root.getElementsByTagName('item'));
  const seen = new Map<string, number>();
  for (const it of items) {
    const oid = it.getAttribute('objectid')!;
    const inst = seen.get(oid) ?? 0;
    seen.set(oid, inst + 1);
    if (it.getAttribute('printable') === '0') continue;
    pos = []; idx = [];
    emitObject(rootPath, oid, parseTransform(it.getAttribute('transform')), 0);
    if (!idx.length) continue;
    const base = allPos.length / 3;
    for (const v of pos) allPos.push(v);
    for (const k of idx) allIdx.push(k + base);
    // the 3MF object's own name attribute (PrusaSlicer 3, other tools) when the slicer metadata has none
    const own = Array.from(root.getElementsByTagName('object')).find((o) => o.getAttribute('id') === oid)?.getAttribute('name');
    parts.push({ name: names.get(oid) ?? (own || `Part ${parts.length + 1}`), process: overrides.get(oid), mesh: { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) }, plate: plateOf.get(`${oid}#${inst}`) });
  }

  let bambuConfig: Record<string, unknown> | undefined;
  let configFrom: LoadedModel['configFrom'];
  const cfg = get('Metadata/project_settings.config');
  if (cfg) {
    try { bambuConfig = JSON.parse(cfg); configFrom = 'Bambu Studio'; } catch { notes.push('Could not parse project_settings.config.'); }
  } else {
    const p3 = get('Metadata/PrusaSlicer3_project.json');
    const p2 = get('Metadata/Slic3r_PE.config');
    try {
      bambuConfig = p3 ? prusa3ProjectConfig(JSON.parse(p3)) : p2 ? prusaIniConfig(p2, true) : undefined;
      if (bambuConfig) configFrom = 'PrusaSlicer';
    } catch { notes.push('Could not parse the PrusaSlicer project settings.'); }
  }
  let layoutBed: LoadedModel['layoutBed'];
  const area = bambuConfig?.printable_area;
  if (Array.isArray(area) && area.length >= 3) {
    const pts = area.map((s) => String(s).split('x').map(Number));
    const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
    const x0 = Math.min(...xs), y0 = Math.min(...ys), w = Math.max(...xs) - x0, d = Math.max(...ys) - y0;
    if (w > 0 && d > 0) layoutBed = { x0, y0, w, d };
  }
  return { mesh: { positions: Float32Array.from(allPos), indices: Uint32Array.from(allIdx) }, name, parts, plates, layoutBed, bambuConfig, configFrom, notes };
}

/** Put the mesh on the bed (min z = 0) and centre it on the plate. */
export function placeOnBed(m: MeshData, bed: [number, number]): MeshData {
  const p = m.positions.slice();
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let c = 0; c < 3; c++) { min[c] = Math.min(min[c], p[i + c]); max[c] = Math.max(max[c], p[i + c]); }
  const sx = bed[0] / 2 - (min[0] + max[0]) / 2, sy = bed[1] / 2 - (min[1] + max[1]) / 2, sz = -min[2];
  for (let i = 0; i < p.length; i += 3) { p[i] += sx; p[i + 1] += sy; p[i + 2] += sz; }
  return { positions: p, indices: m.indices };
}
