// Builds src/data/bambu-presets.json from a local Bambu Studio install.
// Only numeric/setting facts are kept (temps, fan curves, speeds), with inheritance resolved.
// Usage: node scripts/extract-bambu-profiles.mjs ["C:/Program Files/Bambu Studio/resources/profiles/BBL"]
import fs from 'node:fs';
import path from 'node:path';

const root = process.argv[2] || 'C:/Program Files/Bambu Studio/resources/profiles/BBL';
const out = path.resolve('src/data/bambu-presets.json');

function loadDir(sub) {
  const idx = new Map();
  for (const f of fs.readdirSync(path.join(root, sub))) {
    if (!f.endsWith('.json')) continue;
    try {
      const d = JSON.parse(fs.readFileSync(path.join(root, sub, f), 'utf8'));
      if (d.name) idx.set(d.name, d);
    } catch { /* template gcode files etc. */ }
  }
  return idx;
}
function resolver(idx) {
  const cache = new Map();
  const res = (name) => {
    if (cache.has(name)) return cache.get(name);
    const d = idx.get(name);
    if (!d) return {};
    let o = {};
    if (d.inherits) o = { ...res(d.inherits) };
    for (const inc of d.include || []) Object.assign(o, res(inc));
    Object.assign(o, d);
    cache.set(name, o);
    return o;
  };
  return res;
}
const first = (v) => (Array.isArray(v) ? v[0] : v);
const num = (v) => {
  const s = first(v);
  if (s === undefined || s === null || s === 'nil') return undefined;
  const n = parseFloat(String(s));
  return Number.isFinite(n) ? n : undefined;
};

const machines = loadDir('machine');
const filaments = loadDir('filament');
const processes = loadDir('process');
const rm = resolver(machines), rf = resolver(filaments), rp = resolver(processes);

// Chamber heater limits are not in the profiles; these are editable defaults in the app.
const chamberMax = { 'X1E': 60, 'H2D': 65, 'H2D Pro': 65, 'H2S': 65, 'H2C': 65, 'H3C': 65, 'X2D': 60, 'P3C': 60 };
const openFrame = new Set(['A1', 'A1 mini', 'A2L', 'P1P']);

const printers = [];
for (const [name, d] of machines) {
  if (d.instantiation !== 'true' || !/ 0\.4 nozzle$/.test(name)) continue;
  const r = rm(name);
  const model = name.replace(/^Bambu Lab /, '').replace(/ 0\.4 nozzle$/, '');
  const pts = (r.printable_area || []).map((p) => p.trim().split('x').map(Number));
  const w = Math.max(...pts.map((p) => p[0])), dpt = Math.max(...pts.map((p) => p[1]));
  const heater = r.support_chamber_temp_control === '1';
  printers.push({
    id: model,
    name: 'Bambu Lab ' + model,
    profileName: name,
    bed: [w, dpt],
    height: num(r.printable_height),
    enclosed: !openFrame.has(model),
    auxFan: r.auxiliary_fan === '1',
    fanDirection: r.fan_direction || 'left',
    chamberHeaterMax: heater ? (chamberMax[model] ?? 60) : 0,
    defaultProcess: r.default_print_profile,
    defaultFilament: first(r.default_filament_profile),
  });
}
printers.sort((a, b) => a.id.localeCompare(b.id));
const printerProfileNames = new Set(printers.map((p) => p.profileName));

const fkeys = {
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
const filamentOut = [];
for (const [name, d] of filaments) {
  if (d.instantiation !== 'true' || / nozzle$/.test(name)) continue;
  const r = rf(name);
  const compat = (r.compatible_printers || []).filter((p) => printerProfileNames.has(p))
    .map((p) => p.replace(/^Bambu Lab /, '').replace(/ 0\.4 nozzle$/, ''));
  if (!compat.length) continue;
  const o = { name, type: first(r.filament_type), vendor: first(r.filament_vendor), printers: compat };
  for (const [k, nk] of Object.entries(fkeys)) {
    const v = num(r[k]);
    if (v !== undefined) o[nk] = v;
  }
  filamentOut.push(o);
}
filamentOut.sort((a, b) => a.name.localeCompare(b.name));

const pkeys = {
  layer_height: 'layerHeight', initial_layer_print_height: 'firstLayerHeight', wall_loops: 'wallLoops',
  sparse_infill_density: 'infill', top_shell_layers: 'topLayers', bottom_shell_layers: 'bottomLayers',
  brim_width: 'brimWidth', outer_wall_speed: 'outerWallSpeed', inner_wall_speed: 'innerWallSpeed',
  sparse_infill_speed: 'infillSpeed', internal_solid_infill_speed: 'solidInfillSpeed',
  initial_layer_speed: 'firstLayerSpeed', line_width: 'lineWidth',
};
const processOut = [];
for (const [name, d] of processes) {
  if (d.instantiation !== 'true' || / nozzle$/.test(name)) continue;
  const r = rp(name);
  const compat = (r.compatible_printers || []).filter((p) => printerProfileNames.has(p))
    .map((p) => p.replace(/^Bambu Lab /, '').replace(/ 0\.4 nozzle$/, ''));
  if (!compat.length) continue;
  const o = { name, printers: compat, brimType: first(r.brim_type) || 'auto_brim' };
  for (const [k, nk] of Object.entries(pkeys)) {
    const v = num(r[k]);
    if (v !== undefined) o[nk] = k === 'sparse_infill_density' ? v / 100 : v;
  }
  processOut.push(o);
}
processOut.sort((a, b) => a.name.localeCompare(b.name));

fs.writeFileSync(out, JSON.stringify({ source: 'Bambu Studio system profiles (BBL), resolved', generated: new Date().toISOString().slice(0, 10), printers, filaments: filamentOut, processes: processOut }));
console.log(`printers ${printers.length}, filaments ${filamentOut.length}, processes ${processOut.length} -> ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
