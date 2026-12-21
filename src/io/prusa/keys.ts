// PrusaSlicer settings in the key names the rest of WarpSim reads (Bambu Studio's), applied to a
// resolved preset (2.x) or an evaluated one (3.x), so relative values such as
// `external_perimeter_speed = 50%` can be worked out against the keys they refer to.

type Raw = Record<string, unknown>;

/** Set on every preset read from PrusaSlicer; the field readers translate such presets first. */
export const DIALECT = '__dialect';
export const isPrusa = (r: Raw | undefined) => r?.[DIALECT] === 'prusa';
/** PrusaSlicer 3 filaments: the values that differ under other print presets, by print short name */
export const BY_PRINT = '__by_print';
/** PrusaSlicer 3 filaments that exist under only some print presets: those prints' short names */
export const PROCESSES = '__processes';

/** The PrusaSlicer keys WarpSim reads (everything else, g-code included, is dropped early). */
export const PRUSA_KEEP = [
  DIALECT, BY_PRINT, PROCESSES,
  // printer: also what the 2.x compatibility conditions test
  'printer_model', 'printer_variant', 'printer_notes', 'printer_technology', 'nozzle_diameter', 'nozzle_high_flow',
  'single_extruder_multi_material', 'bed_shape', 'max_print_height', 'default_print_profile', 'default_filament_profile',
  'default_print', 'default_material', 'default_tool_print', 'compatible_printers_condition',
  // filament
  'filament_type', 'filament_vendor', 'temperature', 'first_layer_temperature', 'bed_temperature', 'first_layer_bed_temperature',
  'min_fan_speed', 'max_fan_speed', 'fan_below_layer_time', 'slowdown_below_layer_time', 'min_print_speed', 'cooling',
  'fan_always_on', 'disable_fan_first_layers', 'full_fan_speed_layer', 'bridge_fan_speed', 'chamber_temperature',
  'filament_max_volumetric_speed', 'filament_density',
  // print
  'layer_height', 'first_layer_height', 'perimeters', 'fill_density', 'top_solid_layers', 'bottom_solid_layers',
  'brim_width', 'brim_type', 'external_perimeter_speed', 'perimeter_speed', 'infill_speed', 'solid_infill_speed',
  'top_solid_infill_speed', 'support_material_speed', 'first_layer_speed', 'extrusion_width', 'perimeter_extrusion_width',
];

const first = (v: unknown) => (Array.isArray(v) ? v[0] : v);
const str = (v: unknown) => { const s = first(v); return s === undefined || s === null ? '' : String(s).trim(); };
const num = (v: unknown): number | undefined => {
  const s = str(v);
  if (!s || s === 'nil') return undefined;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : undefined;
};
/** "50%" of `base`, or a plain number; 0 means "auto" for speeds and widths, so it counts as unset. */
const rel = (v: unknown, base: number | undefined): number | undefined => {
  const s = str(v);
  if (!s) return undefined;
  if (s.endsWith('%')) { const p = parseFloat(s); return base !== undefined && Number.isFinite(p) ? (base * p) / 100 : undefined; }
  const n = num(s);
  return n && n > 0 ? n : undefined;
};
/** `default_filament_profile = "Prusament PLA";"Prusament PETG"` -> the first name. */
export const unquote = (v: unknown) => str(v).split(/";\s*"/)[0].replace(/^"|"$/g, '').trim();

/** A PrusaSlicer preset with Bambu Studio key names added (its own keys are kept). */
export function fromPrusa(r: Raw): Raw {
  const o: Raw = { ...r };
  const put = (k: string, v: number | string | undefined) => { if (v !== undefined && o[k] === undefined) o[k] = typeof v === 'number' ? String(+v.toFixed(4)) : v; };

  // ---- filament
  put('nozzle_temperature', num(r.temperature));
  put('nozzle_temperature_initial_layer', num(r.first_layer_temperature));
  // one bed temperature for every sheet (3.x presets evaluated per sheet set these keys already)
  const bed = num(r.bed_temperature);
  put('textured_plate_temp', bed);
  put('hot_plate_temp', bed);
  if (r.min_fan_speed !== undefined || r.cooling !== undefined) {
    // PrusaSlicer: between fan_below_layer_time and slowdown_below_layer_time the fan ramps from min
    // to max; on slower layers it runs at min only with fan_always_on, else it is off. With cooling off
    // there is no ramp at all. WarpSim's fan model holds fanMin on slow layers, hence the 0.
    const cooling = str(r.cooling) !== '0';
    const always = str(r.fan_always_on) === '1';
    const min = num(r.min_fan_speed) ?? 0, max = num(r.max_fan_speed) ?? min;
    put('fan_min_speed', always ? min : 0);
    put('fan_max_speed', cooling ? max : always ? min : 0);
    put('slow_down_for_layer_cooling', cooling ? '1' : '0');
  }
  put('fan_cooling_layer_time', num(r.fan_below_layer_time));
  put('slow_down_layer_time', num(r.slowdown_below_layer_time));
  put('slow_down_min_speed', num(r.min_print_speed));
  put('close_fan_the_first_x_layers', num(r.disable_fan_first_layers));
  put('overhang_fan_speed', num(r.bridge_fan_speed));
  // 0 = no limit
  if ((num(r.filament_max_volumetric_speed) ?? 1) <= 0) delete o.filament_max_volumetric_speed;

  // ---- print
  const layer = num(r.layer_height);
  put('initial_layer_print_height', rel(r.first_layer_height, layer));
  put('wall_loops', num(r.perimeters));
  put('sparse_infill_density', num(r.fill_density));
  put('top_shell_layers', num(r.top_solid_layers));
  put('bottom_shell_layers', num(r.bottom_solid_layers));
  const perim = rel(r.perimeter_speed, undefined);
  const infill = rel(r.infill_speed, undefined);
  const solid = rel(r.solid_infill_speed, infill);
  put('inner_wall_speed', perim);
  put('outer_wall_speed', rel(r.external_perimeter_speed, perim));
  put('sparse_infill_speed', infill);
  put('internal_solid_infill_speed', solid);
  put('top_surface_speed', rel(r.top_solid_infill_speed, solid));
  put('support_speed', rel(r.support_material_speed, undefined));
  put('initial_layer_speed', rel(r.first_layer_speed, perim));
  // widths: a percentage of the layer height (as PrusaSlicer's Flow::extrusion_width computes it); 0 falls back
  // to extrusion_width, then to auto (1.125 × nozzle; printers are taken with their 0.4 mm nozzle)
  const nozzle = num(r.nozzle_diameter) ?? 0.4;
  const width = rel(r.perimeter_extrusion_width, layer) ?? rel(r.extrusion_width, layer);
  if (r.perimeter_extrusion_width !== undefined || r.extrusion_width !== undefined) put('line_width', width ?? 1.125 * nozzle);
  if (r.brim_width !== undefined || r.brim_type !== undefined) {
    // PrusaSlicer's brim is outer_only unless set, and a 0 mm brim is no brim
    o.brim_type = (num(r.brim_width) ?? 0) > 0 ? (str(r.brim_type) || 'outer_only') : 'no_brim';
  }

  // ---- printer
  if (r.bed_shape !== undefined) {
    const pts = (Array.isArray(r.bed_shape) ? r.bed_shape : String(r.bed_shape).split(',')).map((p) => String(p).trim()).filter(Boolean);
    if (pts.length >= 3 && o.printable_area === undefined) o.printable_area = pts;
  }
  put('printable_height', num(r.max_print_height));
  // these share Bambu Studio's key names but are quoted lists in PrusaSlicer
  const dp = unquote(r.default_print_profile) || unquote(r.default_print);
  if (dp) o.default_print_profile = dp;
  const df = unquote(r.default_filament_profile) || unquote(r.default_material);
  if (df) o.default_filament_profile = df;
  if (r.printer_model !== undefined || r.bed_shape !== undefined) {
    put('auxiliary_fan', '0');
    put('support_chamber_temp_control', '0');
  }
  return o;
}

/** Bed and hotend maximums of Prusa printers (not in the profiles), from Prusa Research's specs. */
export function prusaLimits(model: string): { bedMax: number; nozzleMax: number } | undefined {
  const m = model.toUpperCase();
  if (/^MINI/.test(m)) return { bedMax: 100, nozzleMax: 280 };
  if (/^(MK4|MK3\.9|XL|COREONE|C1)/.test(m)) return { bedMax: 120, nozzleMax: 290 };
  if (/^(MK3|MK2)/.test(m)) return { bedMax: 120, nozzleMax: 300 };
  return undefined;
}
