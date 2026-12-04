// Reader for OrcaSlicer's per-vendor system preset caches (<vendor>.opc, Orca 2.4+).
// Layout from OrcaSlicer src/libslic3r/PresetCacheFormat.cpp (CACHE_VERSION 2):
//   header  u32 magic "ZCRO" | u32 version | u64 body size | u32 crc32
//   body    (cereal binary, little-endian, sizes are u64)
//     u32 cache version, string vendor name, string vendor version
//     dictionary: vector<string> keys, vector<u16> option types, vector<string> enum names
//     map<string, VendorProfile>
//     process, filament, machine entries: u32 count, then per entry
//       string name, string sub_path, config, string inherits, vector<string> includes,
//       string description, string instantiation, string setting_id, string filament_id,
//       vector<string> renamed_from
//     config: u32 option count, then per option u16 key index + value by the key's type
// Each entry is the preset's own diff, as in its JSON file; values come out the way the JSON
// profiles write them (strings, arrays of strings, "15%", "120x118"), so the same resolver applies.

import type { Raw } from './profiles';

const VEC = 0x4000;
const T = { float: 1, int: 2, string: 3, percent: 4, floatOrPercent: 5, point: 6, point3: 7, bool: 8, enum: 9, pointsGroups: 10 | VEC, intsGroups: 11 | VEC };
const INT_NIL = 2147483647;

export interface OpcPreset { kind: 'process' | 'filament' | 'machine'; data: Raw }
export interface OpcFile { vendor: string; version: string; presets: OpcPreset[] }

class Reader {
  o = 0;
  private dv: DataView;
  private td = new TextDecoder();
  constructor(private b: Uint8Array) { this.dv = new DataView(b.buffer, b.byteOffset, b.byteLength); }
  need(n: number) { if (this.o + n > this.b.length) throw new Error('truncated .opc'); }
  u8() { this.need(1); return this.b[this.o++]; }
  u16() { this.need(2); const v = this.dv.getUint16(this.o, true); this.o += 2; return v; }
  u32() { this.need(4); const v = this.dv.getUint32(this.o, true); this.o += 4; return v; }
  i32() { this.need(4); const v = this.dv.getInt32(this.o, true); this.o += 4; return v; }
  size() {
    this.need(8);
    const lo = this.dv.getUint32(this.o, true), hi = this.dv.getUint32(this.o + 4, true);
    this.o += 8;
    if (hi !== 0 || lo > this.b.length) throw new Error('bad size in .opc');
    return lo;
  }
  f64() { this.need(8); const v = this.dv.getFloat64(this.o, true); this.o += 8; return v; }
  str() { const n = this.size(); this.need(n); const s = this.td.decode(this.b.subarray(this.o, this.o + n)); this.o += n; return s; }
  strs() { const n = this.size(); const out: string[] = []; for (let i = 0; i < n; i++) out.push(this.str()); return out; }
}

const fmt = (v: number) => (Number.isFinite(v) ? String(+v.toPrecision(12)) : 'nil');
const pt = (x: number, y: number) => `${fmt(x)}x${fmt(y)}`;

export function isOpc(bytes: Uint8Array) {
  return bytes.length >= 20 && bytes[0] === 0x5a && bytes[1] === 0x43 && bytes[2] === 0x52 && bytes[3] === 0x4f;
}

export function readOpc(bytes: Uint8Array): OpcFile {
  if (!isOpc(bytes)) throw new Error('not an OrcaSlicer .opc file');
  const h = new Reader(bytes);
  h.o = 4;
  const version = h.u32();
  if (version !== 2) throw new Error(`unsupported .opc version ${version}`);
  const bodySize = h.size();
  if (bodySize !== bytes.length - 20) throw new Error('.opc size mismatch');
  const r = new Reader(bytes.subarray(20));
  if (r.u32() !== 2) throw new Error('unsupported .opc body version');
  const vendor = r.str(), vendorVersion = r.str();
  const keys = r.strs();
  const nTypes = r.size();
  const types: number[] = [];
  for (let i = 0; i < nTypes; i++) types.push(r.u16());
  const enums = r.strs();

  // ---- vendor profiles: skipped, but every field has to be read to stay in sync
  const nVendors = r.size();
  for (let v = 0; v < nVendors; v++) {
    r.str();                                    // map key
    r.str(); r.str(); r.str(); r.str(); r.str(); // name, id, config_version, update url, changelog url
    const nModels = r.size();
    for (let m = 0; m < nModels; m++) {
      r.str(); r.str(); r.str(); r.u8(); r.str(); // id, name, model_id, technology, family
      r.strs();                                    // variants (each just a name)
      r.strs(); r.strs();                          // default_materials, not_support_bed_types
      for (let k = 0; k < 9; k++) r.str();         // bed model/texture … hotend_model
    }
    r.strs(); r.strs();                            // default_filaments, default_sla_materials
  }

  const value = (type: number): unknown => {
    switch (type) {
      case T.float: return fmt(r.f64());
      case T.int: { const v = r.i32(); return v === INT_NIL ? 'nil' : String(v); }
      case T.string: return r.str();
      case T.percent: return `${fmt(r.f64())}%`;
      case T.floatOrPercent: { const v = r.f64(); return r.u8() ? `${fmt(v)}%` : fmt(v); }
      case T.point: return pt(r.f64(), r.f64());
      case T.point3: { const x = r.f64(), y = r.f64(), z = r.f64(); return `${fmt(x)}x${fmt(y)}x${fmt(z)}`; }
      case T.bool: return r.u8() ? '1' : '0';
      case T.float | VEC: { const n = r.size(); return Array.from({ length: n }, () => fmt(r.f64())); }
      case T.int | VEC: { const n = r.size(); return Array.from({ length: n }, () => { const v = r.i32(); return v === INT_NIL ? 'nil' : String(v); }); }
      case T.string | VEC: return r.strs();
      case T.percent | VEC: { const n = r.size(); return Array.from({ length: n }, () => `${fmt(r.f64())}%`); }
      case T.floatOrPercent | VEC: { const n = r.size(); return Array.from({ length: n }, () => { const v = r.f64(); return r.u8() ? `${fmt(v)}%` : fmt(v); }); }
      case T.point | VEC: { const n = r.size(); return Array.from({ length: n }, () => pt(r.f64(), r.f64())); }
      case T.bool | VEC: { const n = r.size(); return Array.from({ length: n }, () => (r.u8() ? '1' : '0')); }
      case T.intsGroups: { const n = r.size(); return Array.from({ length: n }, () => { const m = r.size(); return Array.from({ length: m }, () => r.i32()).join(','); }); }
      case T.pointsGroups: { const n = r.size(); return Array.from({ length: n }, () => { const m = r.size(); return Array.from({ length: m }, () => pt(r.f64(), r.f64())).join(','); }); }
      default: throw new Error(`unknown option type ${type} in .opc`);
    }
  };
  const enumValue = (type: number) => {
    const n = r.u32();
    const out: string[] = [];
    for (let i = 0; i < n; i++) {
      const idx = r.u16();
      if (idx === 0) { const raw = r.i32(); out.push(raw === INT_NIL ? 'nil' : String(raw)); }
      else out.push(enums[idx] ?? '');
    }
    return type === T.enum ? out[0] : out;
  };
  const config = (): Raw => {
    const out: Raw = {};
    const n = r.u32();
    for (let i = 0; i < n; i++) {
      const idx = r.u16();
      const type = types[idx];
      if (type === undefined) throw new Error('option index past the dictionary in .opc');
      out[keys[idx]] = type === T.enum || type === (T.enum | VEC) ? enumValue(type) : value(type);
    }
    return out;
  };

  const presets: OpcPreset[] = [];
  for (const kind of ['process', 'filament', 'machine'] as const) {
    const n = r.u32();
    for (let i = 0; i < n; i++) {
      const name = r.str();
      r.str(); // sub_path
      const cfg = config();
      const inherits = r.str();
      const include = r.strs();
      r.str(); // description
      const instantiation = r.str();
      const setting_id = r.str();
      r.str(); // filament_id
      r.strs(); // renamed_from
      presets.push({ kind, data: { ...cfg, name, inherits, ...(include.length ? { include } : {}), instantiation, setting_id, type: kind } });
    }
  }
  return { vendor, version: vendorVersion, presets };
}
