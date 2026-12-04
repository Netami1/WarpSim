// Bambu Studio presets: inheritance resolution and conversion of raw preset JSON (Bambu's own key
// names) into the compact presets the simulator uses. Shared by the extractor script (the bundled
// system presets) and the browser (presets read from the user's own Bambu Studio folder).
//
// Bambu Studio stores, under %APPDATA%/BambuStudio:
//   system/BBL/{machine,filament,process}/*.json   system presets (full chain: @base, templates, …)
//   user/<id>/{machine,filament,process}/*.json    user presets: only the changed keys + `inherits`
//   user/<id>/filament/base/*.json                 user presets with no parent (complete)
// A preset resolves as: parent (recursively) <- each `include` template <- its own keys.

import type { PrinterSpec } from '../sim/types';

export type Raw = Record<string, unknown>;
export type PresetKind = 'machine' | 'filament' | 'process';
/** bundled = shipped with WarpSim; system = read from the local install; user = the user's own preset */
export type PresetSource = 'bundled' | 'system' | 'user';

export interface FilamentPreset {
  name: string; type: string; vendor?: string;
  /** printer models this preset is offered for; empty = all printers */
  printers: string[];
  source?: PresetSource; inherits?: string;
  nozzleTemp?: number; nozzleTempFirst?: number;
  bed_smooth_pei?: number; bed_textured_pei?: number; bed_cool?: number; bed_engineering?: number; bed_supertack?: number;
  fanMin?: number; fanMax?: number; fanCoolingLayerTime?: number; slowDownLayerTime?: number; slowDownMinSpeed?: number;
  slowDownEnabled?: number; closeFanFirstLayers?: number; fullFanSpeedLayer?: number; auxFan?: number;
  chamberTemp?: number; exhaustFan?: number; maxVolSpeed?: number; density?: number; vitrification?: number; overhangFan?: number;
}
export interface ProcessPreset {
  name: string; printers: string[]; brimType?: string;
  source?: PresetSource; inherits?: string;
  layerHeight?: number; firstLayerHeight?: number; wallLoops?: number; infill?: number; topLayers?: number;
  bottomLayers?: number; brimWidth?: number; outerWallSpeed?: number; innerWallSpeed?: number; infillSpeed?: number;
  solidInfillSpeed?: number; firstLayerSpeed?: number; lineWidth?: number;
}
export interface PrinterPreset extends PrinterSpec {
  /** printer model id the filament/process compatibility is keyed on (e.g. "H2D") */
  model: string;
  profileName: string; defaultProcess: string; defaultFilament: string;
  source?: PresetSource; inherits?: string;
}
export interface PresetSet { printers: PrinterPreset[]; filaments: FilamentPreset[]; processes: ProcessPreset[] }

export const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
export const num = (v: unknown): number | undefined => {
  const s = first(v);
  if (s === undefined || s === null || s === 'nil' || s === '') return undefined;
  const n = parseFloat(String(s));
  return Number.isFinite(n) ? n : undefined;
};

/** "Bambu Lab H2D 0.6 nozzle" -> "H2D" */
export function modelFromProfileName(name: string): string | undefined {
  return /^Bambu Lab (.+?) [\d.]+ nozzle$/.exec(name)?.[1];
}

// Chamber heater limits are not in the profiles; these are editable defaults in the app.
const CHAMBER_MAX: Record<string, number> = { X1E: 60, H2D: 65, 'H2D Pro': 65, H2S: 65, H2C: 65, H3C: 65, X2D: 60, P3C: 60 };
const OPEN_FRAME = new Set(['A1', 'A1 mini', 'A2L', 'P1P']);

const FKEYS: Record<string, keyof FilamentPreset> = {
  nozzle_temperature: 'nozzleTemp', nozzle_temperature_initial_layer: 'nozzleTempFirst',
  hot_plate_temp: 'bed_smooth_pei', textured_plate_temp: 'bed_textured_pei', cool_plate_temp: 'bed_cool',
  eng_plate_temp: 'bed_engineering', supertack_plate_temp: 'bed_supertack',
  fan_min_speed: 'fanMin', fan_max_speed: 'fanMax', fan_cooling_layer_time: 'fanCoolingLayerTime',
  slow_down_layer_time: 'slowDownLayerTime', slow_down_min_speed: 'slowDownMinSpeed',
  slow_down_for_layer_cooling: 'slowDownEnabled', close_fan_the_first_x_layers: 'closeFanFirstLayers',
  full_fan_speed_layer: 'fullFanSpeedLayer', additional_cooling_fan_speed: 'auxFan',
  chamber_temperatures: 'chamberTemp', during_print_exhaust_fan_speed: 'exhaustFan',
  filament_max_volumetric_speed: 'maxVolSpeed', filament_density: 'density',
  temperature_vitrification: 'vitrification', overhang_fan_speed: 'overhangFan',
};
const PKEYS: Record<string, keyof ProcessPreset> = {
  layer_height: 'layerHeight', initial_layer_print_height: 'firstLayerHeight', wall_loops: 'wallLoops',
  sparse_infill_density: 'infill', top_shell_layers: 'topLayers', bottom_shell_layers: 'bottomLayers',
  brim_width: 'brimWidth', outer_wall_speed: 'outerWallSpeed', inner_wall_speed: 'innerWallSpeed',
  sparse_infill_speed: 'infillSpeed', internal_solid_infill_speed: 'solidInfillSpeed',
  initial_layer_speed: 'firstLayerSpeed', line_width: 'lineWidth',
};

/** The simulator-relevant keys a raw filament preset sets (only those present). */
export function filamentFields(r: Raw): Partial<FilamentPreset> {
  const o: Record<string, unknown> = {};
  for (const [k, nk] of Object.entries(FKEYS)) {
    const v = num(r[k]);
    if (v !== undefined) o[nk] = v;
  }
  const t = first(r.filament_type);
  if (t) o.type = String(t);
  const vendor = first(r.filament_vendor);
  if (vendor) o.vendor = String(vendor);
  return o as Partial<FilamentPreset>;
}
export function processFields(r: Raw): Partial<ProcessPreset> {
  const o: Record<string, unknown> = {};
  for (const [k, nk] of Object.entries(PKEYS)) {
    const v = num(r[k]);
    if (v !== undefined) o[nk] = k === 'sparse_infill_density' ? v / 100 : v;
  }
  const b = first(r.brim_type);
  if (b) o.brimType = String(b);
  return o as Partial<ProcessPreset>;
}
export function printerFields(model: string, r: Raw): Partial<PrinterPreset> {
  const o: Partial<PrinterPreset> = {};
  if (Array.isArray(r.printable_area) && r.printable_area.length) {
    const pts = (r.printable_area as string[]).map((p) => String(p).trim().split('x').map(Number));
    o.bed = [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  }
  const h = num(r.printable_height);
  if (h !== undefined) o.height = h;
  if (r.auxiliary_fan !== undefined) o.auxFan = first(r.auxiliary_fan) === '1';
  if (r.fan_direction !== undefined) o.fanDirection = String(first(r.fan_direction)) as PrinterSpec['fanDirection'];
  if (r.support_chamber_temp_control !== undefined) o.chamberHeaterMax = first(r.support_chamber_temp_control) === '1' ? (CHAMBER_MAX[model] ?? 60) : 0;
  if (r.default_print_profile) o.defaultProcess = String(first(r.default_print_profile));
  if (r.default_filament_profile) o.defaultFilament = String(first(r.default_filament_profile));
  return o;
}

export function indexByName(list: Raw[]): Map<string, Raw> {
  const idx = new Map<string, Raw>();
  for (const d of list) if (typeof d?.name === 'string') idx.set(d.name, d);
  return idx;
}

/** Resolves `inherits` + `include` within one index (system presets only reference system presets). */
export function makeResolver(idx: Map<string, Raw>) {
  const cache = new Map<string, Raw>();
  const res = (name: string, depth = 0): Raw | undefined => {
    const hit = cache.get(name);
    if (hit) return hit;
    const d = idx.get(name);
    if (!d || depth > 20) return d;
    let o: Raw = {};
    const parent = first(d.inherits);
    if (parent) Object.assign(o, res(String(parent), depth + 1) ?? {});
    for (const inc of (Array.isArray(d.include) ? d.include : []) as string[]) Object.assign(o, res(inc, depth + 1) ?? {});
    o = Object.assign(o, d);
    cache.set(name, o);
    return o;
  };
  return res;
}

const compatModels = (r: Raw, known: (profile: string) => string | undefined) =>
  [...new Set(((Array.isArray(r.compatible_printers) ? r.compatible_printers : []) as string[]).map(known).filter((x): x is string => !!x))];

/**
 * System presets: instantiable ones compatible with a 0.4 mm nozzle printer (other nozzle sizes only
 * change the line width, which the process carries).
 */
export function systemPresets(machines: Raw[], filaments: Raw[], processes: Raw[], source: PresetSource = 'bundled'): PresetSet {
  const mIdx = indexByName(machines), fIdx = indexByName(filaments), pIdx = indexByName(processes);
  const rm = makeResolver(mIdx), rf = makeResolver(fIdx), rp = makeResolver(pIdx);
  const printers: PrinterPreset[] = [];
  for (const [name, d] of mIdx) {
    if (d.instantiation !== 'true' || !/ 0\.4 nozzle$/.test(name)) continue;
    const model = modelFromProfileName(name);
    if (!model) continue;
    const r = rm(name)!;
    printers.push({
      id: model, model, name: 'Bambu Lab ' + model, profileName: name,
      bed: [256, 256], height: 256, enclosed: !OPEN_FRAME.has(model), auxFan: false, fanDirection: 'left',
      chamberHeaterMax: 0, defaultProcess: '', defaultFilament: '',
      ...printerFields(model, r), source,
    } as PrinterPreset);
  }
  printers.sort((a, b) => a.id.localeCompare(b.id));
  const profiles = new Set(printers.map((p) => p.profileName));
  const known = (p: string) => (profiles.has(p) ? modelFromProfileName(p) : undefined);

  const fOut: FilamentPreset[] = [];
  for (const [name, d] of fIdx) {
    if (d.instantiation !== 'true') continue;
    const r = rf(name)!;
    const ps = compatModels(r, known);
    if (!ps.length) continue;
    fOut.push({ name, type: 'PLA', ...filamentFields(r), printers: ps, source });
  }
  fOut.sort((a, b) => a.name.localeCompare(b.name));
  const pOut: ProcessPreset[] = [];
  for (const [name, d] of pIdx) {
    if (d.instantiation !== 'true') continue;
    const r = rp(name)!;
    const ps = compatModels(r, known);
    if (!ps.length) continue;
    pOut.push({ name, brimType: 'auto_brim', ...processFields(r), printers: ps, source });
  }
  pOut.sort((a, b) => a.name.localeCompare(b.name));
  return { printers, filaments: fOut, processes: pOut };
}

// ------------------------------------------------------------------ local library

export interface RawFile { kind: PresetKind; system: boolean; path: string; data: Raw }

/** Which preset folder a relative path belongs to, e.g. "user/123/filament/base/X.json". */
export function classifyPath(path: string): { kind: PresetKind; system: boolean } | null {
  const parts = path.replace(/\\/g, '/').split('/').filter(Boolean);
  if (parts.length < 2 || !parts[parts.length - 1].toLowerCase().endsWith('.json')) return null;
  let dir = parts[parts.length - 2];
  if (dir === 'base' && parts.length >= 3) dir = parts[parts.length - 3];
  if (dir !== 'machine' && dir !== 'filament' && dir !== 'process') {
    // system filament presets of third-party vendors sit one folder deeper (filament/SUNLU/…)
    const i = parts.lastIndexOf('filament');
    if (i >= 0 && parts.includes('system') && i < parts.length - 1) dir = 'filament';
    else return null;
  }
  return { kind: dir as PresetKind, system: parts.includes('system') };
}

export interface LocalLibrary {
  /** system presets (from the local install when it was included, else the bundled ones) + user presets */
  set: PresetSet;
  systemFromInstall: boolean;
  counts: { printers: number; filaments: number; processes: number };
  /** user presets whose parent could not be found (resolved over defaults) */
  warnings: string[];
}

/**
 * Builds the preset library from files read out of a Bambu Studio folder. User presets resolve over
 * their parent: another user preset, a system preset from the install (raw, exactly as Bambu Studio
 * does), or a bundled system preset.
 */
export function buildLocalLibrary(files: RawFile[], bundled: PresetSet): LocalLibrary {
  const sys = { machine: [] as Raw[], filament: [] as Raw[], process: [] as Raw[] };
  const usr = { machine: new Map<string, Raw>(), filament: new Map<string, Raw>(), process: new Map<string, Raw>() };
  for (const f of files) {
    if (typeof f.data?.name !== 'string') continue;
    if (f.system) sys[f.kind].push(f.data);
    else usr[f.kind].set(f.data.name, f.data);
  }
  const systemFromInstall = sys.machine.length > 0 && sys.filament.length > 0;
  const base: PresetSet = systemFromInstall ? systemPresets(sys.machine, sys.filament, sys.process, 'system') : bundled;
  const raw = {
    machine: makeResolver(indexByName(sys.machine)),
    filament: makeResolver(indexByName(sys.filament)),
    process: makeResolver(indexByName(sys.process)),
  };
  const warnings: string[] = [];
  const known = new Set(base.printers.map((p) => p.model));

  // ---- printers
  const userPrinters = new Map<string, PrinterPreset>();
  const resolvePrinter = (name: string, depth = 0): PrinterPreset | undefined => {
    if (userPrinters.has(name)) return userPrinters.get(name);
    const d = usr.machine.get(name);
    if (!d || depth > 20) return undefined;
    const parent = String(first(d.inherits) ?? '');
    let parentP: PrinterPreset | undefined;
    let model = modelFromProfileName(parent);
    if (usr.machine.has(parent)) { parentP = resolvePrinter(parent, depth + 1); model = parentP?.model; }
    else if (model) {
      parentP = base.printers.find((p) => p.model === model);
      // a 0.6/0.8 nozzle parent: start from the 0.4 profile, then apply the parent's own differences
      const pr = raw.machine(parent);
      if (parentP && pr) parentP = { ...parentP, ...printerFields(model, pr) };
    }
    if (!parentP || !model || !known.has(model)) { warnings.push(`Printer "${name}": base "${parent}" not found`); return undefined; }
    const p: PrinterPreset = { ...parentP, ...printerFields(model, d), id: name, name, profileName: name, model, source: 'user', inherits: parent };
    userPrinters.set(name, p);
    return p;
  };
  for (const n of usr.machine.keys()) resolvePrinter(n);
  const printerModel = (profile: string) => modelFromProfileName(profile) ?? userPrinters.get(profile)?.model;
  const models = (r: Raw) => compatModels(r, (p) => { const m = printerModel(p); return m && known.has(m) ? m : undefined; });

  // ---- filaments and processes (same scheme)
  const resolveKind = <T extends FilamentPreset | ProcessPreset>(
    kind: 'filament' | 'process', fields: (r: Raw) => Partial<T>, systemList: T[], defaults: Partial<T>,
  ) => {
    const out = new Map<string, T>();
    const resolve = (name: string, depth = 0): T | undefined => {
      if (out.has(name)) return out.get(name);
      const d = usr[kind].get(name);
      if (!d || depth > 20) return undefined;
      const parent = String(first(d.inherits) ?? '');
      let parentP: Partial<T> | undefined;
      if (!parent) parentP = {};
      else if (usr[kind].has(parent)) parentP = resolve(parent, depth + 1);
      else {
        const r = raw[kind](parent);
        if (r) parentP = { ...fields(r), printers: models(r) } as Partial<T>;
        else parentP = systemList.find((x) => x.name === parent);
      }
      if (!parentP) { warnings.push(`${kind === 'filament' ? 'Filament' : 'Process'} "${name}": base "${parent}" not found, using its own values only`); parentP = {}; }
      const own = models(d);
      const p = {
        ...defaults, ...parentP, ...fields(d), name, source: 'user', inherits: parent || undefined,
        printers: own.length ? own : (parentP.printers ?? []),
      } as T;
      out.set(name, p);
      return p;
    };
    for (const n of usr[kind].keys()) resolve(n);
    return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
  };
  const filaments = resolveKind<FilamentPreset>('filament', filamentFields, base.filaments, { type: 'PLA' });
  const processes = resolveKind<ProcessPreset>('process', processFields, base.processes, { brimType: 'auto_brim' });
  const printers = [...userPrinters.values()].sort((a, b) => a.name.localeCompare(b.name));
  return {
    set: { printers: [...base.printers, ...printers], filaments: [...filaments, ...base.filaments], processes: [...processes, ...base.processes] },
    systemFromInstall,
    counts: { printers: printers.length, filaments: filaments.length, processes: processes.length },
    warnings,
  };
}
