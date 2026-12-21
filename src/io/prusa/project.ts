// Settings carried by PrusaSlicer files, in the form parseBambuConfig reads (Bambu Studio key names).
//  2.x  a 3MF's Metadata/Slic3r_PE.config ("; key = value"), or an exported config / preset .ini
//  3.x  a 3MF's Metadata/PrusaSlicer3_project.json: config_containers[].configuration holds the
//       printer, print and filament configs, `preset` the names of the presets they came from

import { parseIni } from './ini';
import { DIALECT, fromPrusa, unquote } from './keys';

type Raw = Record<string, unknown>;

/** The IDs naming the source presets are quoted lists in PrusaSlicer ("Prusament PLA";"…"). */
function withIds(r: Raw): Raw {
  for (const k of ['print_settings_id', 'filament_settings_id', 'printer_settings_id']) if (r[k] !== undefined) r[k] = unquote(r[k]);
  return fromPrusa({ ...r, [DIALECT]: 'prusa' });
}

/** A 2.x config: INI text, `commented` for the "; key = value" lines of a 3MF. */
export function prusaIniConfig(text: string, commented = false): Raw | undefined {
  const { root } = parseIni(text, commented);
  return Object.keys(root).length ? withIds(root) : undefined;
}

/** A 3.x project's settings (the first bed's configuration). */
export function prusa3ProjectConfig(project: unknown): Raw | undefined {
  const cc = (project as Raw | null)?.config_containers;
  const c = Array.isArray(cc) ? (cc[0] as Raw | undefined) : undefined;
  if (!c?.configuration) return undefined;
  const out: Raw = {};
  // flatten printer / print / tools / filaments; per-tool lists: the first tool
  const walk = (v: unknown, depth: number) => {
    if (depth > 6 || !v || typeof v !== 'object') return;
    if (Array.isArray(v)) { if (v.length && typeof v[0] === 'object') walk(v[0], depth + 1); return; }
    for (const [k, x] of Object.entries(v as Raw)) {
      if (x && typeof x === 'object' && !Array.isArray(x) && 'is_percent' in (x as Raw)) {
        const p = x as Raw;
        if (out[k] === undefined) out[k] = p.is_percent ? `${p.value}%` : p.value;
      } else if (x && typeof x === 'object' && !(Array.isArray(x) && (x.length === 0 || typeof x[0] !== 'object'))) {
        walk(x, depth + 1);
      } else if (out[k] === undefined) out[k] = x;
    }
  };
  walk(c.configuration, 0);
  // the presets it was made from
  const preset = (c.preset ?? {}) as Raw;
  const nameOf = (p: unknown) => (p && typeof p === 'object' ? String((p as Raw).name ?? '').split('@')[0].trim() : '');
  const mats = Array.isArray(preset.materials) ? preset.materials.flat() : [];
  if (nameOf(preset.print)) out.print_settings_id = nameOf(preset.print);
  if (nameOf(mats[0])) out.filament_settings_id = nameOf(mats[0]);
  const hw = (preset.hw_config ?? {}) as Raw;
  const model = ((hw.model ?? {}) as Raw).model;
  if (model) out.printer_model = String(model);
  if (hw.name) out.printer_settings_id = String(hw.name);
  return Object.keys(out).length ? withIds(out) : undefined;
}
