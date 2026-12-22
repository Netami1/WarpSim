// Slicer presets (Bambu Studio and OrcaSlicer share the format): inheritance resolution and
// conversion of raw presets (the slicer's own key names) into the compact presets the simulator
// uses. Shared by the extractor script (the bundled system presets), the local dev server and the
// browser (presets read from the user's own slicer folder).
//
// Bambu Studio stores, under %APPDATA%/BambuStudio:
//   system/BBL/{machine,filament,process}/*.json   system presets (full chain: @base, templates, …)
//   user/<id>/{machine,filament,process}/*.json    user presets: only the changed keys + `inherits`
//   user/<id>/filament/base/*.json                 user presets with no parent (complete)
// OrcaSlicer (%APPDATA%/OrcaSlicer) has the same user layout; its system presets are one binary
// cache per vendor, system/<Vendor>.opc (see orcaOpc.ts), and vendors inherit from each other
// (Voron printers use the OrcaFilamentLibrary filaments).
// A preset resolves as: parent (recursively) <- each `include` template <- its own keys.

import type { PrinterSpec } from '../sim/types';
import { test, varsOf } from './prusa/expr';
import { BY_PRINT, fromPrusa, isPrusa, PROCESSES, PRUSA_KEEP, prusaLimits } from './prusa/keys';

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
  /** activate_air_filtration: Bambu Studio applies exhaustFan only when this is on and the printer supports air filtration */
  airFiltration?: number;
  chamberTemp?: number; exhaustFan?: number; maxVolSpeed?: number; density?: number; vitrification?: number; overhangFan?: number;
  /**
   * PrusaSlicer 3: values that differ under other print presets, by process short name (before " @");
   * a key set to undefined is not set under that process
   */
  byProcess?: Record<string, Partial<Omit<FilamentPreset, 'byProcess'>>>;
  /** PrusaSlicer 3: the process short names it exists under, when not all of them */
  processes?: string[];
}
export interface ProcessPreset {
  name: string; printers: string[]; brimType?: string;
  source?: PresetSource; inherits?: string;
  layerHeight?: number; firstLayerHeight?: number; wallLoops?: number; infill?: number; topLayers?: number;
  bottomLayers?: number; brimWidth?: number; outerWallSpeed?: number; innerWallSpeed?: number; infillSpeed?: number;
  solidInfillSpeed?: number; firstLayerSpeed?: number; lineWidth?: number;
}
export interface PrinterPreset extends PrinterSpec {
  /** printer model id the filament/process compatibility is keyed on (e.g. "H2D", "Voron 0.1") */
  model: string;
  /** support_air_filtration (only the X1E among Bambu printers) */
  airFiltration?: boolean;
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

/** "Bambu Lab H2D 0.6 nozzle" -> "H2D", "Voron 0.1 0.4 nozzle" -> "Voron 0.1" */
export function modelFromProfileName(name: string): string | undefined {
  return /^(?:Bambu Lab )?(.+?) [\d.]+ nozzle$/.exec(name)?.[1];
}
/** The printer model of a resolved machine preset (Bambu models drop the "Bambu Lab " prefix). */
export function machineModel(r: Raw | undefined, name: string): string | undefined {
  const pm = String(first(r?.printer_model) ?? '').trim();
  return pm ? pm.replace(/^Bambu Lab /, '') : modelFromProfileName(name);
}

// Chamber heater limits are not in the profiles; these are editable defaults in the app.
const CHAMBER_MAX: Record<string, number> = { X1E: 60, H2D: 65, 'H2D Pro': 65, H2S: 65, H2C: 65, H3C: 65, X2D: 60, P3C: 60 };
// Nor are the bed and hotend maximums (the slicer has them built in). From Bambu Lab's published specs.
// The X1 series heats its bed to 120 °C only on 110 V mains: 110 °C here, so a suggestion works on any mains.
const LIMITS: Record<string, { bedMax: number; nozzleMax: number; note?: string }> = {
  A1: { bedMax: 100, nozzleMax: 300 }, 'A1 mini': { bedMax: 80, nozzleMax: 300 }, A2L: { bedMax: 80, nozzleMax: 300 },
  P1P: { bedMax: 100, nozzleMax: 300 }, P1S: { bedMax: 100, nozzleMax: 300 },
  P2S: { bedMax: 110, nozzleMax: 300 }, P3C: { bedMax: 110, nozzleMax: 300 },
  X1: { bedMax: 110, nozzleMax: 300, note: '120 °C on 110 V mains' }, 'X1 Carbon': { bedMax: 110, nozzleMax: 300, note: '120 °C on 110 V mains' },
  X1E: { bedMax: 110, nozzleMax: 320, note: '120 °C on 110 V mains' }, X2D: { bedMax: 120, nozzleMax: 300 },
  H2D: { bedMax: 120, nozzleMax: 350 }, 'H2D Pro': { bedMax: 120, nozzleMax: 350 }, H2S: { bedMax: 120, nozzleMax: 350 },
  H2C: { bedMax: 120, nozzleMax: 350 }, H3C: { bedMax: 120, nozzleMax: 350 },
};
/** Bed and hotend maximums for a printer model, when known. */
export function printerLimits(model: string | undefined): { bedMax?: number; nozzleMax?: number; note?: string } {
  return (model && (LIMITS[model] ?? prusaLimits(model))) || {};
}
const BAMBU_MODELS = /^(A1|A1 mini|A2L|P1P|P1S|P2S|P3C|X1|X1 Carbon|X1E|X2D|H2C|H2D|H2D Pro|H2S|H3C)$/;
const OPEN_FRAME = new Set(['A1', 'A1 mini', 'A2L', 'P1P']);
/** Profiles do not say whether a printer has an enclosure; a guess the user can override in the app. */
export function guessEnclosed(model: string): boolean {
  if (BAMBU_MODELS.test(model)) return !OPEN_FRAME.has(model);
  return /voron (0|2)|trident|\bk1|\bk2|qidi|x-max|x-plus|plus ?4|q1 pro|core ?one|adventurer 5m pro|creator|raise3d|bambu/i.test(model);
}

const FKEYS: Record<string, keyof FilamentPreset> = {
  nozzle_temperature: 'nozzleTemp', nozzle_temperature_initial_layer: 'nozzleTempFirst',
  hot_plate_temp: 'bed_smooth_pei', textured_plate_temp: 'bed_textured_pei', cool_plate_temp: 'bed_cool',
  eng_plate_temp: 'bed_engineering', supertack_plate_temp: 'bed_supertack',
  fan_min_speed: 'fanMin', fan_max_speed: 'fanMax', fan_cooling_layer_time: 'fanCoolingLayerTime',
  slow_down_layer_time: 'slowDownLayerTime', slow_down_min_speed: 'slowDownMinSpeed',
  slow_down_for_layer_cooling: 'slowDownEnabled', close_fan_the_first_x_layers: 'closeFanFirstLayers',
  full_fan_speed_layer: 'fullFanSpeedLayer', additional_cooling_fan_speed: 'auxFan',
  chamber_temperatures: 'chamberTemp', chamber_temperature: 'chamberTemp', // Bambu Studio | OrcaSlicer
  during_print_exhaust_fan_speed: 'exhaustFan', activate_air_filtration: 'airFiltration',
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
  const src = r;
  if (isPrusa(r)) r = fromPrusa(r);
  const o: Record<string, unknown> = {};
  // PrusaSlicer 3 values under other print presets: translated from the untranslated keys (fromPrusa
  // never overwrites), kept where they differ
  const by = src[BY_PRINT];
  if (by && typeof by === 'object' && !Array.isArray(by)) {
    const base = filamentFields({ ...src, [BY_PRINT]: undefined });
    const out: Record<string, Partial<FilamentPreset>> = {};
    for (const [print, v] of Object.entries(by as Record<string, Raw>)) {
      const full = filamentFields({ ...src, [BY_PRINT]: undefined, ...v }) as Record<string, unknown>;
      const b = base as Record<string, unknown>;
      // a key the base sets and this print doesn't stays in, as undefined (not set there)
      const diff = Object.fromEntries([...new Set([...Object.keys(b), ...Object.keys(full)])]
        .filter((k) => full[k] !== b[k]).map((k) => [k, full[k]]));
      if (Object.keys(diff).length) out[print] = diff as Partial<FilamentPreset>;
    }
    if (Object.keys(out).length) o.byProcess = out;
  }
  const only = src[PROCESSES];
  if (Array.isArray(only)) o.processes = only.map(String);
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
  if (isPrusa(r)) r = fromPrusa(r);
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
  if (isPrusa(r)) r = fromPrusa(r);
  const o: Partial<PrinterPreset> = {};
  if (Array.isArray(r.printable_area) && r.printable_area.length) {
    const pts = (r.printable_area as string[]).map((p) => String(p).trim().split('x').map(Number));
    o.bed = [Math.max(...pts.map((p) => p[0])), Math.max(...pts.map((p) => p[1]))];
  }
  const h = num(r.printable_height);
  if (h !== undefined) o.height = h;
  if (r.auxiliary_fan !== undefined) o.auxFan = first(r.auxiliary_fan) === '1';
  if (r.support_air_filtration !== undefined) o.airFiltration = first(r.support_air_filtration) === '1';
  if (r.fan_direction !== undefined) o.fanDirection = String(first(r.fan_direction)) as PrinterSpec['fanDirection'];
  if (r.support_chamber_temp_control !== undefined) o.chamberHeaterMax = first(r.support_chamber_temp_control) === '1' ? (CHAMBER_MAX[model] ?? 60) : 0;
  if (r.default_print_profile) o.defaultProcess = String(first(r.default_print_profile));
  if (r.default_filament_profile) o.defaultFilament = String(first(r.default_filament_profile));
  return o;
}

/** Set on system presets read from a multi-vendor install (OrcaSlicer): the vendor they belong to. */
export const VENDOR = '__vendor';

export function indexByName(list: Raw[]): Map<string, Raw> {
  const idx = new Map<string, Raw>();
  for (const d of list) if (typeof d?.name === 'string') idx.set(d.name, d);
  return idx;
}

/**
 * Resolves `inherits` + `include` among system presets. A parent is looked up in the preset's own
 * vendor first (OrcaSlicer has e.g. `fdm_klipper_common` in both Custom and Voron), then anywhere.
 */
export function makeResolver(list: Raw[]) {
  const all = indexByName(list);
  const byVendor = new Map<string, Map<string, Raw>>();
  for (const d of list) {
    const v = String(d?.[VENDOR] ?? '');
    if (!v || typeof d.name !== 'string') continue;
    if (!byVendor.has(v)) byVendor.set(v, new Map());
    byVendor.get(v)!.set(d.name, d);
  }
  const cache = new Map<Raw, Raw>();
  const lookup = (name: string, vendor: string) => byVendor.get(vendor)?.get(name) ?? all.get(name);
  const resolveRaw = (d: Raw, depth: number): Raw => {
    const hit = cache.get(d);
    if (hit) return hit;
    if (depth > 20) return d;
    const vendor = String(d[VENDOR] ?? '');
    const o: Raw = {};
    const parent = first(d.inherits);
    if (parent) { const p = lookup(String(parent), vendor); if (p) Object.assign(o, resolveRaw(p, depth + 1)); }
    for (const inc of (Array.isArray(d.include) ? d.include : []) as string[]) {
      const p = lookup(inc, vendor);
      if (p) Object.assign(o, resolveRaw(p, depth + 1));
    }
    Object.assign(o, d);
    cache.set(d, o);
    return o;
  };
  return (name: string, vendor = ''): Raw | undefined => {
    const d = lookup(name, vendor);
    return d && resolveRaw(d, 0);
  };
}

const compatNames = (r: Raw) => (Array.isArray(r.compatible_printers) ? r.compatible_printers : []) as string[];
/** Models a preset lists as compatible; [] when it lists none (= fits every printer). */
const compatModels = (r: Raw, known: (profile: string) => string | undefined) =>
  [...new Set(compatNames(r).map(known).filter((x): x is string => !!x))];

/**
 * Models whose printer satisfies a PrusaSlicer `compatible_printers_condition`; null when the preset
 * has no condition. `machines` are the printers' resolved presets (the condition reads their keys).
 */
export function conditionModels(r: Raw, machines: { model: string; raw: Raw }[]): string[] | null {
  const cond = String(first(r.compatible_printers_condition) ?? '').trim();
  if (!cond) return null;
  const ok = machines.filter(({ raw }) => {
    const nd = Array.isArray(raw.nozzle_diameter) ? raw.nozzle_diameter : String(raw.nozzle_diameter ?? '').split(',');
    const vars = varsOf(raw);
    return test(cond, { vars: (n) => (n === 'num_extruders' ? nd.length : vars(n)) });
  });
  return [...new Set(ok.map((m) => m.model))];
}
/** Compatible models: the listed printers, else those the condition admits; [] = every printer. */
function compatibleModels(r: Raw, known: (profile: string) => string | undefined, machines: { model: string; raw: Raw }[]) {
  if (compatNames(r).length) { const ps = compatModels(r, known); return { ok: ps.length > 0, ps }; }
  const c = conditionModels(r, machines);
  return c ? { ok: c.length > 0, ps: c } : { ok: true, ps: [] as string[] };
}

/** A new printer from a resolved machine preset. */
function printerFrom(model: string, profileName: string, r: Raw, source: PresetSource): PrinterPreset {
  const bambu = BAMBU_MODELS.test(model);
  const pm = String(first(r.printer_model) ?? '').trim();
  // PrusaSlicer: "Original Prusa MK4S 0.4 nozzle" -> "Original Prusa MK4S"
  const name = isPrusa(r) ? profileName.replace(/\s+(?:HF)?[\d.]+ nozzle$/, '') : bambu ? 'Bambu Lab ' + model : pm || model;
  return {
    id: model, model, name, profileName,
    bed: [256, 256], height: 256, enclosed: guessEnclosed(model), auxFan: false, fanDirection: 'left',
    chamberHeaterMax: 0, defaultProcess: '', defaultFilament: '',
    ...printerFields(model, r), source,
  } as PrinterPreset;
}

/**
 * System presets: instantiable ones, printers as their 0.4 mm nozzle variant (other nozzle sizes only
 * change the line width, which the process carries). A filament or process that lists compatible
 * printers is offered for those models; one that lists none (OrcaSlicer's filament library) for all.
 */
export function systemPresets(machines: Raw[], filaments: Raw[], processes: Raw[], source: PresetSource = 'bundled'): PresetSet {
  const rm = makeResolver(machines), rf = makeResolver(filaments), rp = makeResolver(processes);
  const printers = new Map<string, PrinterPreset>();
  const modelOfProfile = new Map<string, string>();
  const machineList: { model: string; raw: Raw }[] = [];
  for (const d of machines) {
    if (d.instantiation !== 'true' || typeof d.name !== 'string') continue;
    const r = rm(d.name, String(d[VENDOR] ?? ''))!;
    const model = machineModel(r, d.name);
    if (!model) continue;
    const nozzle = String(first(r.printer_variant) ?? first(r.nozzle_diameter) ?? '');
    if (!/ 0\.4 nozzle$/.test(d.name) && nozzle !== '0.4') continue;
    // system lists hold what fits a 0.4 mm nozzle; presets for other nozzles stay reachable as parents
    modelOfProfile.set(d.name, model);
    if (!printers.has(model)) { printers.set(model, printerFrom(model, d.name, r, source)); machineList.push({ model, raw: r }); }
  }
  const known = (p: string) => { const m = modelOfProfile.get(p); return m && printers.has(m) ? m : undefined; };
  const keep = (_d: Raw, r: Raw) => compatibleModels(r, known, machineList);
  const fOut: FilamentPreset[] = [];
  for (const d of filaments) {
    if (d.instantiation !== 'true' || typeof d.name !== 'string') continue;
    const r = rf(d.name, String(d[VENDOR] ?? ''))!;
    const { ok, ps } = keep(d, r);
    if (ok) fOut.push({ name: d.name, type: 'PLA', ...filamentFields(r), printers: ps, source });
  }
  const pOut: ProcessPreset[] = [];
  for (const d of processes) {
    if (d.instantiation !== 'true' || typeof d.name !== 'string') continue;
    const r = rp(d.name, String(d[VENDOR] ?? ''))!;
    const { ok, ps } = keep(d, r);
    if (ok) pOut.push({ name: d.name, brimType: 'auto_brim', ...processFields(r), printers: ps, source });
  }
  const dedupe = <T extends { name: string }>(l: T[]) => [...new Map(l.map((x) => [x.name, x])).values()].sort((a, b) => a.name.localeCompare(b.name));
  return { printers: [...printers.values()].sort((a, b) => a.id.localeCompare(b.id)), filaments: dedupe(fOut), processes: dedupe(pOut) };
}

// ------------------------------------------------------------------ local library

export interface RawFile {
  kind: PresetKind; system: boolean; path: string; data: Raw;
  /** a PrusaSlicer 3 preset file, parsed and evaluated once the whole folder is read (see slicerFiles.finishScan) */
  prusa3?: { path: string; text: string; origin: 'system' | 'user' };
}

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

/** Folders of a slicer's data directory worth descending into (not logs, caches, plugins, backups). */
export function enterPresetDir(name: string, depth: number, parents: string[]) {
  return depth === 0
    || /^(BambuStudio|OrcaSlicer|user|system|BBL|machine|filament|process|base|default|\d+|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i.test(name)
    || (parents.includes('system') && parents.includes('filament')); // vendor subfolders
}

/** The keys the simulator and the resolver read; everything else (g-code, …) is dropped early. */
const KEEP = new Set([
  'name', 'inherits', 'include', 'instantiation', 'compatible_printers', 'printer_model', 'printer_variant', 'nozzle_diameter',
  'filament_type', 'filament_vendor', 'printable_area', 'printable_height', 'auxiliary_fan', 'fan_direction',
  'support_chamber_temp_control', 'support_air_filtration', 'default_print_profile', 'default_filament_profile', 'brim_type', VENDOR,
  ...Object.keys(FKEYS), ...Object.keys(PKEYS), ...PRUSA_KEEP,
]);
export function slimRaw(d: Raw): Raw {
  const o: Raw = {};
  for (const k of Object.keys(d)) if (KEEP.has(k)) o[k] = d[k];
  return o;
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
 * Builds the preset library from files read out of a slicer folder. User presets resolve over their
 * parent: another user preset, a system preset from the install (raw, exactly as the slicer does),
 * or a bundled system preset.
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
  const raw = { machine: makeResolver(sys.machine), filament: makeResolver(sys.filament), process: makeResolver(sys.process) };
  const warnings: string[] = [];
  const known = new Set(base.printers.map((p) => p.model));
  const modelOfProfile = new Map<string, string>();
  for (const d of sys.machine) {
    if (typeof d.name !== 'string') continue;
    const m = machineModel(raw.machine(d.name, String(d[VENDOR] ?? '')), d.name);
    if (m) modelOfProfile.set(d.name, m);
  }

  // ---- printers
  const userPrinters = new Map<string, PrinterPreset>();
  const resolvePrinter = (name: string, depth = 0): PrinterPreset | undefined => {
    if (userPrinters.has(name)) return userPrinters.get(name);
    const d = usr.machine.get(name);
    if (!d || depth > 20) return undefined;
    const parent = String(first(d.inherits) ?? '');
    let parentP: PrinterPreset | undefined;
    if (usr.machine.has(parent)) parentP = resolvePrinter(parent, depth + 1);
    else if (parent) {
      const pr = raw.machine(parent);
      const model = machineModel(pr, parent);
      const sysP = base.printers.find((p) => p.profileName === parent)
        ?? (model ? base.printers.find((p) => p.model === model) : undefined);
      // a 0.6/0.8 nozzle parent: start from the 0.4 profile, then apply the parent's own differences
      if (sysP) parentP = pr ? { ...sysP, ...printerFields(sysP.model, pr) } : sysP;
      else if (pr && model) parentP = printerFrom(model, parent, pr, 'system');
    }
    // no known parent: a printer of its own, if the preset says enough to simulate it
    const model = parentP?.model ?? machineModel(d, name) ?? name;
    if (!parentP && Array.isArray((isPrusa(d) ? fromPrusa(d) : d).printable_area)) parentP = printerFrom(model, name, d, 'user');
    if (!parentP) { warnings.push(`Printer "${name}": base "${parent}" not found`); return undefined; }
    const p: PrinterPreset = { ...parentP, ...printerFields(model, d), id: name, name, profileName: name, model, source: 'user', inherits: parent || undefined };
    userPrinters.set(name, p);
    known.add(model);
    return p;
  };
  for (const n of usr.machine.keys()) resolvePrinter(n);
  const printerModel = (profile: string) => modelOfProfile.get(profile) ?? userPrinters.get(profile)?.model ?? modelFromProfileName(profile);
  // what PrusaSlicer compatibility conditions are tested against: each printer's resolved preset
  const machineList: { model: string; raw: Raw }[] = [];
  for (const p of base.printers) { const r = raw.machine(p.profileName); if (r) machineList.push({ model: p.model, raw: r }); }
  for (const p of userPrinters.values()) {
    const d = usr.machine.get(p.name)!;
    machineList.push({ model: p.model, raw: { ...(p.inherits ? raw.machine(p.inherits) : undefined), ...d } });
  }
  const compat = (r: Raw) => compatibleModels(r, (p) => { const m = printerModel(p); return m && known.has(m) ? m : undefined; }, machineList);

  // ---- filaments and processes (same scheme)
  const resolveKind = <T extends FilamentPreset | ProcessPreset>(
    kind: 'filament' | 'process', fields: (r: Raw) => Partial<T>, systemList: T[], defaults: Partial<T>,
  ) => {
    const out = new Map<string, T>();
    // presets whose own printer list or condition (or a parent's, when they set neither) admits no
    // printer: kept for their children to inherit from, never offered. A Bambu Studio/OrcaSlicer list
    // naming no known printer leaves the preset open, as before (those printers may not be installed).
    const unmatched = new Set<string>();
    const hasCompat = (r: Raw) => compatNames(r).length > 0 || !!String(first(r.compatible_printers_condition) ?? '').trim();
    const ruledOut = (r: Raw, c: { ok: boolean }) => !c.ok && (isPrusa(r) || !compatNames(r).length);
    const resolve = (name: string, depth = 0): T | undefined => {
      if (out.has(name)) return out.get(name);
      const d = usr[kind].get(name);
      if (!d || depth > 20) return undefined;
      const parent = String(first(d.inherits) ?? '');
      let parentP: Partial<T> | undefined;
      let parentRuledOut = false;
      if (!parent) parentP = {};
      else if (usr[kind].has(parent)) { parentP = resolve(parent, depth + 1); parentRuledOut = unmatched.has(parent); }
      else {
        const r = raw[kind](parent);
        if (r) { const c = compat(r); parentP = { ...fields(r), printers: c.ps } as Partial<T>; parentRuledOut = ruledOut(r, c); }
        else parentP = systemList.find((x) => x.name === parent);
      }
      if (!parentP) { warnings.push(`${kind === 'filament' ? 'Filament' : 'Process'} "${name}": base "${parent}" not found, using its own values only`); parentP = {}; }
      const own = compat(d);
      // PrusaSlicer saves user presets whole: an empty condition there means every printer
      const openToAll = isPrusa(d) && d.compatible_printers_condition !== undefined && !hasCompat(d);
      // its own list or condition decides; without either, the parent's does
      if (!openToAll && (hasCompat(d) ? ruledOut(d, own) : parentRuledOut)) unmatched.add(name);
      const p = {
        ...defaults, ...parentP, ...fields(d), name, source: 'user', inherits: parent || undefined,
        printers: openToAll ? [] : own.ps.length ? own.ps : (parentP.printers ?? []),
      } as T;
      out.set(name, p);
      return p;
    };
    for (const n of usr[kind].keys()) resolve(n);
    return [...out.values()].filter((p) => !unmatched.has(p.name)).sort((a, b) => a.name.localeCompare(b.name));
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
