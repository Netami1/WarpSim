import presetData from '../data/bambu-presets.json';
import { materialForType } from '../data/materials';
import { maxPrintSpeed, type BrimType } from '../sim/autobrim';
import type { Calibration, ChamberFanMode, ObjectProcess, PlateType, SimSettings } from '../sim/types';
import { first, num, printerLimits, type FilamentPreset, type PresetSet, type PrinterPreset, type ProcessPreset } from './profiles';

export type { FilamentPreset, PrinterPreset, ProcessPreset, PresetSet } from './profiles';

/** System presets shipped with WarpSim (from `npm run profiles`). */
export const PRESETS = presetData as unknown as PresetSet & { source: string; version?: string; generated: string };
for (const p of PRESETS.printers) p.source = 'bundled';
for (const f of PRESETS.filaments) f.source = 'bundled';
for (const p of PRESETS.processes) p.source = 'bundled';

/**
 * The presets the app offers: the bundled system presets, or, once a Bambu Studio folder is
 * connected, that install's system presets plus the user's own presets.
 */
export const LIB: PresetSet = { printers: PRESETS.printers, filaments: PRESETS.filaments, processes: PRESETS.processes };
export function setLibrary(set: PresetSet | null) {
  const src = set ?? PRESETS;
  LIB.printers = src.printers; LIB.filaments = src.filaments; LIB.processes = src.processes;
}
export const findPrinter = (id: string) => LIB.printers.find((p) => p.id === id);
export const findFilament = (name: string) => LIB.filaments.find((f) => f.name === name);
export const findProcess = (name: string) => LIB.processes.find((p) => p.name === name);

export const PLATES: { id: PlateType; label: string; key: keyof FilamentPreset }[] = [
  { id: 'textured_pei', label: 'Textured PEI Plate', key: 'bed_textured_pei' },
  { id: 'smooth_pei', label: 'Smooth PEI / High Temp Plate', key: 'bed_smooth_pei' },
  { id: 'engineering', label: 'Engineering Plate', key: 'bed_engineering' },
  { id: 'cool', label: 'Cool Plate', key: 'bed_cool' },
  { id: 'supertack', label: 'Cool Plate SuperTack', key: 'bed_supertack' },
];

export const DEFAULT_CALIBRATION: Calibration = {
  hNatural: 12,
  hFanMax: 110,
  hAuxMax: 45,
  hVent: 70,
  hBedContact: 400,
  plateResistance: 0.004,
  buildStep: 12.5,
  fanDecayMm: 6,
  passiveChamberGain: 0.3,
  adhesionScale: 1,
  nozzleForce: 1,
  shrinkScale: 1,
  relaxScale: 1,
  creepScale: 1.1,
  creepDecadeK: 23,
  bondShear: 1e-6,
  creepSubsteps: 16,
  bedCoolMin: 20,
  coolGrip: 0,
  removeMin: 30,
  removeBedC: 37.5,
  chamberCoolMin: 135,
  adhesionBedPower: 1,
};

const modelOf = (printerId: string) => findPrinter(printerId)?.model ?? printerId;
/** A process name without its " @printer" part: what PrusaSlicer 3 filaments key per-process values on. */
export const processStem = (name: string) => name.replace(/\s*@.*$/, '');
/**
 * Presets offered for a printer (and process); presets that list no compatible printers fit all of
 * them, and only PrusaSlicer 3 filaments may exist under some processes alone.
 */
export function filamentsFor(printerId: string, processName?: string) {
  const m = modelOf(printerId);
  const stem = processName ? processStem(processName) : undefined;
  return LIB.filaments.filter((f) => (f.printers.length === 0 || f.printers.includes(m)) && (!stem || !f.processes || f.processes.includes(stem)));
}
/**
 * Processes offered for a printer. A process none of the printer's filaments exists under (PrusaSlicer 3
 * filaments may exist under some processes alone) is left out: there would be nothing to simulate with.
 */
export function processesFor(printerId: string) {
  const m = modelOf(printerId);
  const procs = LIB.processes.filter((p) => p.printers.length === 0 || p.printers.includes(m));
  const fils = filamentsFor(printerId);
  if (!fils.some((f) => f.processes)) return procs;
  const open = fils.some((f) => !f.processes);
  if (open) return procs;
  const stems = new Set(fils.flatMap((f) => f.processes ?? []));
  return procs.filter((p) => stems.has(processStem(p.name)));
}

export function plateTemp(f: FilamentPreset, plate: PlateType): number {
  const key = PLATES.find((p) => p.id === plate)!.key;
  const v = f[key] as number | undefined;
  return v && v > 0 ? v : (f.bed_textured_pei || f.bed_smooth_pei || 60);
}

// ---------------------------------------------------------------- chamber fan

/** Bambu printers whose start G-code runs chamber "auto-cooling" (M142) or heating mode (M145). */
const AUTOCOOL_MODELS = /^(H2C|H2D|H2D Pro|H2S|H3C|X2D|P2S|P3C)$/;
const CLASSIC_MODELS = /^(X1|X1 Carbon|X1E|P1S|P1P)$/;

export interface ChamberFan { chamberFan: ChamberFanMode; chamberAutoTemp: number; exhaustFan: number; why: string }
const chamberFanParts = (c: ChamberFan) => ({ chamberFan: c.chamberFan, chamberAutoTemp: c.chamberAutoTemp, exhaustFan: c.exhaustFan });

/**
 * What the chamber / exhaust fan really does for this printer + filament. The filament's
 * "during print exhaust fan speed" (70% in nearly every Bambu profile, PLA included) is only sent
 * by Bambu Studio / OrcaSlicer when the printer supports air filtration (of Bambu's printers only
 * the X1E) and the filament activates it. Otherwise the printer's start G-code decides:
 * - H2C/H2D/H2S/H3C/X2D/P2S/P3C: with the chamber heated to 40 °C or more the air duct switches to
 *   heating (recirculation) and the chamber fan stays off; otherwise "auto-cooling" opens the top
 *   vent and runs the fan at 30–50% (more as the chamber nears its limit) to hold it under 40 °C
 *   (PLA/TPU, third-party PETG) or 50 °C (Bambu PETG and similar). The draught cools the part.
 * - X1/X1C/X1E/P1S: the chamber fan runs (~70%) only for PLA on a bed above 45 °C, else it is off.
 */
export function chamberFanFor(
  p: Pick<PrinterPreset, 'model' | 'enclosed' | 'airFiltration'>,
  f: Pick<FilamentPreset, 'type' | 'vendor' | 'airFiltration' | 'exhaustFan' | 'vitrification'> | undefined,
  chamberTarget: number, bed: number,
): ChamberFan {
  const off = (why: string): ChamberFan => ({ chamberFan: 'off', chamberAutoTemp: 40, exhaustFan: 0, why });
  if (!p.enclosed) return off('Open-frame printer: there is no chamber to vent.');
  if (p.airFiltration && (f?.airFiltration ?? 0) > 0) {
    const v = f?.exhaustFan ?? 70;
    return { chamberFan: v > 0 ? 'fixed' : 'off', chamberAutoTemp: 40, exhaustFan: v, why: `Air filtration is on for this filament and the printer supports it, so the slicer runs the exhaust fan at the filament’s ${v}%.` };
  }
  const type = f?.type ?? 'PLA';
  if (AUTOCOOL_MODELS.test(p.model)) {
    if (chamberTarget >= 40) return off(`With the chamber heated to ${chamberTarget} °C the printer switches its air duct to heating (recirculation): the chamber fan stays off.`);
    const lowTemp = (f?.vitrification ?? (/^(PLA|TPU)/.test(type) ? 45 : 70)) <= 50;
    const t = lowTemp || f?.vendor !== 'Bambu Lab' ? 40 : 50;
    return { chamberFan: 'auto', chamberAutoTemp: t, exhaustFan: 0, why: `The printer’s start G-code turns on chamber auto-cooling: the top vent opens and the chamber fan runs at 30–50% through the print (more if needed) to keep the chamber under ${t} °C. Its draught cools the part.` };
  }
  if (CLASSIC_MODELS.test(p.model)) {
    if (/^PLA/.test(type) && bed > 45) return { chamberFan: 'fixed', chamberAutoTemp: 40, exhaustFan: 70, why: 'For PLA on a bed above 45 °C the start G-code runs the chamber fan at 70% against heat creep.' };
    return off('The start G-code leaves the chamber fan off for this filament (it runs only for PLA on a hot bed).');
  }
  return off('The slicer drives this fan only when the printer has “Support air filtration” and the filament “Activate air filtration”: neither applies here.');
}

/** Ears and painted brims are approximated by an outer brim. */
export function brimTypeOf(t: string | undefined): BrimType {
  if (t === 'no_brim') return 'none';
  if (t === 'outer_and_inner') return 'both';
  if (t === 'inner_only') return 'inner';
  if (!t || t === 'auto_brim') return 'auto';
  return 'outer';
}

/** Only settings that can vary independently across objects in the same solve. */
export function objectProcess(meta: (key: string) => string | undefined): ObjectProcess | undefined {
  const out: ObjectProcess = {};
  const type = meta('brim_type');
  if (type && type !== 'default' && type !== 'inherit') out.brimType = brimTypeOf(type);
  const number = (key: string) => {
    const value = meta(key)?.trim();
    return value ? Number(value) : NaN;
  };
  const width = number('brim_width');
  if (Number.isFinite(width) && width >= 0) out.brimWidth = width;
  const density = meta('sparse_infill_density')?.trim().replace(/%$/, '').trim();
  if (density && +density >= 0 && +density <= 100) out.infill = +density / 100;
  for (const [key, field] of [['wall_loops', 'wallLoops'], ['top_shell_layers', 'topLayers'], ['bottom_shell_layers', 'bottomLayers']] as const) {
    const v = number(key);
    if (Number.isInteger(v) && v >= 0) out[field] = v;
  }
  return Object.keys(out).length ? out : undefined;
}

/** The speed layer times are worked out from: about half the average of the wall and infill speeds. */
export const effectivePrintSpeed = (outer = 200, inner = 300, infill = 270) => 0.55 * ((outer + inner + infill) / 3);

/**
 * A filament preset as it comes out for a process: PrusaSlicer 3 filaments may change with the print
 * preset (e.g. `print.layer_height`); those differences are kept per process short name.
 */
export function filamentForProcess<T extends FilamentPreset | undefined>(f: T, processName: string | undefined): T {
  const o = f && processName ? f.byProcess?.[processStem(processName)] : undefined;
  return o ? { ...f, ...o } : f;
}

export function buildSettings(printerId: string, filamentName: string, processName: string, plate: PlateType): SimSettings {
  const p = findPrinter(printerId) ?? LIB.printers[0];
  const pr = findProcess(processName) ?? processesFor(p.id)[0];
  const f = filamentForProcess(findFilament(filamentName) ?? filamentsFor(p.id, pr?.name)[0], pr?.name);
  const type = f?.type ?? 'PLA';
  const material = materialForType(type);
  const lim = printerLimits(p.model);
  const bed = Math.min(f ? plateTemp(f, plate) : 60, lim.bedMax ?? Infinity);
  const chamberTarget = p.chamberHeaterMax > 0 ? Math.min(f?.chamberTemp ?? 0, p.chamberHeaterMax) : 0;
  return {
    printer: { id: p.id, name: p.name, bed: p.bed, height: p.height, enclosed: p.enclosed, auxFan: p.auxFan, fanDirection: p.fanDirection, chamberHeaterMax: p.chamberHeaterMax, bedMax: lim.bedMax, nozzleMax: lim.nozzleMax },
    material,
    filamentType: type,
    process: {
      layerHeight: pr?.layerHeight ?? 0.2,
      firstLayerHeight: pr?.firstLayerHeight ?? 0.2,
      lineWidth: pr?.lineWidth ?? 0.42,
      wallLoops: pr?.wallLoops ?? 2,
      topLayers: pr?.topLayers ?? 5,
      bottomLayers: pr?.bottomLayers ?? 3,
      infill: pr?.infill ?? 0.15,
      brimType: brimTypeOf(pr?.brimType),
      brimWidth: pr?.brimWidth ?? 5,
      maxSpeed: maxPrintSpeed(pr?.outerWallSpeed, pr?.innerWallSpeed, pr?.infillSpeed, pr?.solidInfillSpeed),
      printSpeed: effectivePrintSpeed(pr?.outerWallSpeed, pr?.innerWallSpeed, pr?.infillSpeed),
      firstLayerSpeed: pr?.firstLayerSpeed ?? 50,
      maxVolSpeed: f?.maxVolSpeed ?? 20,
    },
    cooling: {
      fanMin: f?.fanMin ?? 100,
      fanMax: f?.fanMax ?? 100,
      fanCoolingLayerTime: f?.fanCoolingLayerTime ?? 100,
      slowDownLayerTime: f?.slowDownLayerTime ?? 8,
      slowDownEnabled: (f?.slowDownEnabled ?? 1) > 0,
      closeFanFirstLayers: f?.closeFanFirstLayers ?? 1,
      fullFanSpeedLayer: f?.fullFanSpeedLayer ?? 0,
      auxFan: p.auxFan ? (f?.auxFan ?? 0) : 0,
      ...chamberFanParts(chamberFanFor(p, f, chamberTarget, bed)),
      doorOpen: false,
    },
    temps: {
      nozzle: f?.nozzleTemp ?? 220,
      nozzleFirst: f?.nozzleTempFirst ?? f?.nozzleTemp ?? 220,
      bed,
      chamberTarget,
      room: 25,
    },
    bed: { plate, glue: false, maxTemp: 0 },
    calib: { ...DEFAULT_CALIBRATION },
    // fast fits the scanned test prints as well as normal does (rms 0.107 vs 0.106 mm) in a third of the time
    resolution: 'fast',
  };
}

// ---------------------------------------------------------------- importing Bambu Studio configs

/** Bambu preset names end in "@BBL <code>" (e.g. X1C, A1M, H2D). */
const PRINTER_CODES: Record<string, string> = { X1C: 'X1 Carbon', A1M: 'A1 mini' };
export function printerFromPresetName(name: string): string | undefined {
  const m = /@(?:BBL|Bambu Lab) ([A-Za-z0-9 ]+?)(?: [\d.]+ nozzle)?(?: - .*)?$/.exec(name);
  if (!m) return undefined;
  const code = m[1].trim();
  const id = PRINTER_CODES[code] ?? code;
  return PRESETS.printers.some((p) => p.id === id) ? id : undefined;
}

export interface ImportedConfig {
  printerId?: string;
  filamentName?: string;
  processName?: string;
  plate?: PlateType;
  /**
   * Applies the raw Bambu keys on top of settings built from presets; `base` is the process those were
   * built from, for the speeds the file leaves out.
   */
  apply: (s: SimSettings, base?: ProcessPreset) => void;
  summary: string[];
}

/**
 * Accepts a Bambu Studio filament/process/machine preset export (JSON, optionally with `inherits`)
 * or a project's Metadata/project_settings.config (all settings resolved, values in arrays).
 */
export function parseBambuConfig(cfg: Record<string, unknown>): ImportedConfig {
  const summary: string[] = [];
  const out: ImportedConfig = { apply: () => {}, summary };
  // a printer of the bundled presets, or of the library read from the user's slicer (PrusaSlicer models)
  const known = (id: string | undefined) => {
    if (!id) return undefined;
    if (PRESETS.printers.some((p) => p.id === id)) return id;
    const lc = id.toLowerCase();
    return LIB.printers.find((p) => p.id === id)?.id ?? LIB.printers.find((p) => p.source !== 'user' && p.model.toLowerCase() === lc)?.id;
  };
  const model = first(cfg.printer_model) as string | undefined;
  const compat = (Array.isArray(cfg.compatible_printers) ? cfg.compatible_printers : []) as string[];
  const fromProfileName = (n: unknown) => known(String(first(n) ?? '').replace(/^Bambu Lab /, '').replace(/ [\d.]+ nozzle$/, ''));
  const printerId = known(model?.replace(/^Bambu Lab /, ''))
    ?? fromProfileName(cfg.printer_settings_id)
    ?? compat.map(fromProfileName).find(Boolean)
    ?? printerFromPresetName(String(cfg.name ?? ''));
  if (printerId) { out.printerId = printerId; summary.push(`printer ${printerId}`); }
  // the preset itself may be a user copy: look for the first ancestor that is a system preset
  const inherits = first(cfg.inherits) as string | undefined;
  const fsid = first(cfg.filament_settings_id) as string | undefined;
  const fname = [inherits, fsid].find((n) => n && LIB.filaments.some((f) => f.name === n));
  if (fname) { out.filamentName = fname; summary.push(`filament base "${fname}"`); }
  const psid = first(cfg.print_settings_id) as string | undefined;
  const pname = [inherits, psid].find((n) => n && LIB.processes.some((p) => p.name === n));
  if (pname) { out.processName = pname; summary.push(`process base "${pname}"`); }
  if (!out.printerId && fname) {
    const p = printerFromPresetName(fname);
    if (p) out.printerId = p;
  }
  const bedType = String(first(cfg.curr_bed_type) ?? '');
  if (bedType) {
    const b = bedType.toLowerCase();
    out.plate = b.includes('textured') ? 'textured_pei' : b.includes('engineering') ? 'engineering'
      : b.includes('supertack') ? 'supertack' : b.includes('cool') ? 'cool' : 'smooth_pei';
    summary.push(`plate ${bedType}`);
  }
  out.apply = (s: SimSettings, base?: ProcessPreset) => {
    const set = <T,>(v: T | undefined, fn: (v: T) => void, label: string) => { if (v !== undefined) { fn(v); summary.push(label); } };
    const ftype = first(cfg.filament_type) as string | undefined;
    if (ftype) { s.filamentType = ftype; s.material = materialForType(ftype); summary.push(`material ${ftype}`); }
    set(num(cfg.nozzle_temperature), (v) => (s.temps.nozzle = v), 'nozzle temp');
    set(num(cfg.nozzle_temperature_initial_layer), (v) => (s.temps.nozzleFirst = v), 'first-layer nozzle temp');
    const plateKey = { textured_pei: 'textured_plate_temp', smooth_pei: 'hot_plate_temp', engineering: 'eng_plate_temp', cool: 'cool_plate_temp', supertack: 'supertack_plate_temp' }[s.bed.plate];
    const bt = num(cfg[plateKey]);
    if (bt && bt > 0) { s.temps.bed = Math.min(bt, s.printer.bedMax ?? Infinity); summary.push('bed temp'); }
    set(num(cfg.fan_min_speed), (v) => (s.cooling.fanMin = v), 'fan min');
    set(num(cfg.fan_max_speed), (v) => (s.cooling.fanMax = v), 'fan max');
    set(num(cfg.fan_cooling_layer_time), (v) => (s.cooling.fanCoolingLayerTime = v), 'fan layer time');
    set(num(cfg.slow_down_layer_time), (v) => (s.cooling.slowDownLayerTime = v), 'slow-down layer time');
    set(num(cfg.slow_down_for_layer_cooling), (v) => (s.cooling.slowDownEnabled = v > 0), 'slow-down enabled');
    set(num(cfg.close_fan_the_first_x_layers), (v) => (s.cooling.closeFanFirstLayers = v), 'no fan first layers');
    set(num(cfg.full_fan_speed_layer), (v) => (s.cooling.fullFanSpeedLayer = v), 'full fan layer');
    set(num(cfg.additional_cooling_fan_speed), (v) => (s.cooling.auxFan = s.printer.auxFan ? v : 0), 'aux fan');
    set(num(cfg.chamber_temperatures ?? cfg.chamber_temperature), (v) => (s.temps.chamberTarget = s.printer.chamberHeaterMax > 0 ? Math.min(v, s.printer.chamberHeaterMax) : 0), 'chamber temp');
    // the exhaust speed in the file only counts where the slicer would send it (see chamberFanFor)
    const pr = findPrinter(s.printer.id);
    if (pr) {
      const vendor = first(cfg.filament_vendor);
      Object.assign(s.cooling, chamberFanParts(chamberFanFor(pr, {
        type: s.filamentType, vendor: vendor ? String(vendor) : undefined, airFiltration: num(cfg.activate_air_filtration),
        exhaustFan: num(cfg.during_print_exhaust_fan_speed), vitrification: num(cfg.temperature_vitrification),
      }, s.temps.chamberTarget, s.temps.bed)));
      summary.push('chamber fan');
    }
    set(num(cfg.filament_max_volumetric_speed), (v) => (s.process.maxVolSpeed = v), 'max volumetric speed');
    set(num(cfg.layer_height), (v) => (s.process.layerHeight = v), 'layer height');
    set(num(cfg.initial_layer_print_height), (v) => (s.process.firstLayerHeight = v), 'first layer height');
    set(num(cfg.wall_loops), (v) => (s.process.wallLoops = v), 'wall loops');
    set(num(cfg.sparse_infill_density), (v) => (s.process.infill = v / 100), 'infill');
    set(num(cfg.top_shell_layers), (v) => (s.process.topLayers = v), 'top layers');
    set(num(cfg.bottom_shell_layers), (v) => (s.process.bottomLayers = v), 'bottom layers');
    set(num(cfg.line_width), (v) => (s.process.lineWidth = v), 'line width');
    const brimType = first(cfg.brim_type) as string | undefined;
    if (brimType) { s.process.brimType = brimTypeOf(brimType); summary.push(s.process.brimType === 'none' ? 'no brim' : s.process.brimType === 'auto' ? 'auto brim' : 'brim'); }
    set(num(cfg.brim_width), (v) => (s.process.brimWidth = v), 'brim width');
    const speeds = ['outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed', 'internal_solid_infill_speed', 'top_surface_speed', 'support_speed'].map((k) => num(cfg[k]));
    if (speeds.some((v) => v !== undefined)) s.process.maxSpeed = maxPrintSpeed(...speeds);
    // the speeds layer times use, as buildSettings works them out from a process
    const [outer, inner, infill] = ['outer_wall_speed', 'inner_wall_speed', 'sparse_infill_speed'].map((k) => num(cfg[k]));
    if (outer !== undefined || inner !== undefined || infill !== undefined) {
      s.process.printSpeed = effectivePrintSpeed(outer ?? base?.outerWallSpeed, inner ?? base?.innerWallSpeed, infill ?? base?.infillSpeed);
      summary.push('print speeds');
    }
    set(num(cfg.initial_layer_speed), (v) => (s.process.firstLayerSpeed = v), 'first layer speed');
  };
  return out;
}
