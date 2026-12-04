import presetData from '../data/bambu-presets.json';
import { materialForType } from '../data/materials';
import type { Calibration, PlateType, PrinterSpec, SimSettings } from '../sim/types';

export interface FilamentPreset {
  name: string; type: string; vendor?: string; printers: string[];
  nozzleTemp?: number; nozzleTempFirst?: number;
  bed_smooth_pei?: number; bed_textured_pei?: number; bed_cool?: number; bed_engineering?: number; bed_supertack?: number;
  fanMin?: number; fanMax?: number; fanCoolingLayerTime?: number; slowDownLayerTime?: number; slowDownMinSpeed?: number;
  slowDownEnabled?: number; closeFanFirstLayers?: number; fullFanSpeedLayer?: number; auxFan?: number;
  chamberTemp?: number; exhaustFan?: number; maxVolSpeed?: number; density?: number;
}
export interface ProcessPreset {
  name: string; printers: string[]; brimType?: string;
  layerHeight?: number; firstLayerHeight?: number; wallLoops?: number; infill?: number; topLayers?: number;
  bottomLayers?: number; brimWidth?: number; outerWallSpeed?: number; innerWallSpeed?: number; infillSpeed?: number;
  solidInfillSpeed?: number; firstLayerSpeed?: number; lineWidth?: number;
}
export interface PrinterPreset extends PrinterSpec { profileName: string; defaultProcess: string; defaultFilament: string }

export const PRESETS = presetData as unknown as {
  source: string; generated: string;
  printers: PrinterPreset[]; filaments: FilamentPreset[]; processes: ProcessPreset[];
};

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
  hBedContact: 400,
  fanDecayMm: 6,
  passiveChamberGain: 0.3,
  adhesionScale: 1,
  shrinkScale: 1,
  relaxScale: 1,
};

export function filamentsFor(printerId: string) {
  return PRESETS.filaments.filter((f) => f.printers.includes(printerId));
}
export function processesFor(printerId: string) {
  return PRESETS.processes.filter((p) => p.printers.includes(printerId));
}

export function plateTemp(f: FilamentPreset, plate: PlateType): number {
  const key = PLATES.find((p) => p.id === plate)!.key;
  const v = f[key] as number | undefined;
  return v && v > 0 ? v : (f.bed_textured_pei || f.bed_smooth_pei || 60);
}

export function buildSettings(printerId: string, filamentName: string, processName: string, plate: PlateType): SimSettings {
  const p = PRESETS.printers.find((x) => x.id === printerId) ?? PRESETS.printers[0];
  const f = PRESETS.filaments.find((x) => x.name === filamentName) ?? filamentsFor(p.id)[0];
  const pr = PRESETS.processes.find((x) => x.name === processName) ?? processesFor(p.id)[0];
  const type = f?.type ?? 'PLA';
  const material = materialForType(type);
  const avgSpeed = ((pr?.outerWallSpeed ?? 200) + (pr?.innerWallSpeed ?? 300) + (pr?.infillSpeed ?? 270)) / 3;
  const prone = /ABS|ASA|PC|PA|PP|HIPS|PPS|PPA|PE\b/i.test(type);
  return {
    printer: { id: p.id, name: p.name, bed: p.bed, height: p.height, enclosed: p.enclosed, auxFan: p.auxFan, fanDirection: p.fanDirection, chamberHeaterMax: p.chamberHeaterMax },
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
      // Bambu "auto_brim" adds a brim for warp-prone materials
      brimWidth: pr?.brimType === 'no_brim' ? 0 : pr?.brimType === 'auto_brim' || !pr?.brimType ? (prone ? (pr?.brimWidth ?? 5) : 0) : (pr?.brimWidth ?? 5),
      printSpeed: 0.55 * avgSpeed,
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
      exhaustFan: p.enclosed ? (f?.exhaustFan ?? 0) : 0,
      doorOpen: false,
    },
    temps: {
      nozzle: f?.nozzleTemp ?? 220,
      nozzleFirst: f?.nozzleTempFirst ?? f?.nozzleTemp ?? 220,
      bed: f ? plateTemp(f, plate) : 60,
      chamberTarget: p.chamberHeaterMax > 0 ? Math.min(f?.chamberTemp ?? 0, p.chamberHeaterMax) : 0,
      room: 25,
    },
    bed: { plate, glue: false },
    calib: { ...DEFAULT_CALIBRATION },
    resolution: 'normal',
  };
}

// ---------------------------------------------------------------- importing Bambu Studio configs

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const num = (v: unknown): number | undefined => {
  const s = first(v);
  if (s === undefined || s === null || s === 'nil' || s === '') return undefined;
  const n = parseFloat(String(s));
  return Number.isFinite(n) ? n : undefined;
};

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
  /** applies the raw Bambu keys on top of settings built from presets */
  apply: (s: SimSettings) => void;
  summary: string[];
}

/**
 * Accepts a Bambu Studio filament/process/machine preset export (JSON, optionally with `inherits`)
 * or a project's Metadata/project_settings.config (all settings resolved, values in arrays).
 */
export function parseBambuConfig(cfg: Record<string, unknown>): ImportedConfig {
  const summary: string[] = [];
  const out: ImportedConfig = { apply: () => {}, summary };
  const known = (id: string | undefined) => (id && PRESETS.printers.some((p) => p.id === id) ? id : undefined);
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
  const fname = [inherits, fsid].find((n) => n && PRESETS.filaments.some((f) => f.name === n));
  if (fname) { out.filamentName = fname; summary.push(`filament base "${fname}"`); }
  const psid = first(cfg.print_settings_id) as string | undefined;
  const pname = [inherits, psid].find((n) => n && PRESETS.processes.some((p) => p.name === n));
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
  out.apply = (s: SimSettings) => {
    const set = <T,>(v: T | undefined, fn: (v: T) => void, label: string) => { if (v !== undefined) { fn(v); summary.push(label); } };
    const ftype = first(cfg.filament_type) as string | undefined;
    if (ftype) { s.filamentType = ftype; s.material = materialForType(ftype); summary.push(`material ${ftype}`); }
    set(num(cfg.nozzle_temperature), (v) => (s.temps.nozzle = v), 'nozzle temp');
    set(num(cfg.nozzle_temperature_initial_layer), (v) => (s.temps.nozzleFirst = v), 'first-layer nozzle temp');
    const plateKey = { textured_pei: 'textured_plate_temp', smooth_pei: 'hot_plate_temp', engineering: 'eng_plate_temp', cool: 'cool_plate_temp', supertack: 'supertack_plate_temp' }[s.bed.plate];
    const bt = num(cfg[plateKey]);
    if (bt && bt > 0) { s.temps.bed = bt; summary.push('bed temp'); }
    set(num(cfg.fan_min_speed), (v) => (s.cooling.fanMin = v), 'fan min');
    set(num(cfg.fan_max_speed), (v) => (s.cooling.fanMax = v), 'fan max');
    set(num(cfg.fan_cooling_layer_time), (v) => (s.cooling.fanCoolingLayerTime = v), 'fan layer time');
    set(num(cfg.slow_down_layer_time), (v) => (s.cooling.slowDownLayerTime = v), 'slow-down layer time');
    set(num(cfg.slow_down_for_layer_cooling), (v) => (s.cooling.slowDownEnabled = v > 0), 'slow-down enabled');
    set(num(cfg.close_fan_the_first_x_layers), (v) => (s.cooling.closeFanFirstLayers = v), 'no fan first layers');
    set(num(cfg.full_fan_speed_layer), (v) => (s.cooling.fullFanSpeedLayer = v), 'full fan layer');
    set(num(cfg.additional_cooling_fan_speed), (v) => (s.cooling.auxFan = s.printer.auxFan ? v : 0), 'aux fan');
    set(num(cfg.during_print_exhaust_fan_speed), (v) => (s.cooling.exhaustFan = s.printer.enclosed ? v : 0), 'exhaust fan');
    set(num(cfg.chamber_temperatures), (v) => (s.temps.chamberTarget = s.printer.chamberHeaterMax > 0 ? Math.min(v, s.printer.chamberHeaterMax) : 0), 'chamber temp');
    set(num(cfg.filament_max_volumetric_speed), (v) => (s.process.maxVolSpeed = v), 'max volumetric speed');
    set(num(cfg.layer_height), (v) => (s.process.layerHeight = v), 'layer height');
    set(num(cfg.initial_layer_print_height), (v) => (s.process.firstLayerHeight = v), 'first layer height');
    set(num(cfg.wall_loops), (v) => (s.process.wallLoops = v), 'wall loops');
    set(num(cfg.sparse_infill_density), (v) => (s.process.infill = v / 100), 'infill');
    set(num(cfg.top_shell_layers), (v) => (s.process.topLayers = v), 'top layers');
    set(num(cfg.bottom_shell_layers), (v) => (s.process.bottomLayers = v), 'bottom layers');
    set(num(cfg.line_width), (v) => (s.process.lineWidth = v), 'line width');
    const brimType = first(cfg.brim_type) as string | undefined;
    const brimW = num(cfg.brim_width);
    if (brimType === 'no_brim') { s.process.brimWidth = 0; summary.push('no brim'); }
    else if (brimW !== undefined && brimType) { s.process.brimWidth = brimW; summary.push('brim'); }
  };
  return out;
}
