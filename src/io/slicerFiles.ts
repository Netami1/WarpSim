// The slicers WarpSim can take presets from, and turning one file of a slicer's data folder into
// raw presets. Used in the browser (folder picker) and by the local server (auto-find).

import { readOpc, isOpc } from './orcaOpc';
import { classifyPath, slimRaw, VENDOR, type RawFile } from './profiles';

export type SlicerId = 'bambu' | 'orca';
export interface SlicerInfo { id: SlicerId; name: string; folder: string }
export const SLICERS: SlicerInfo[] = [
  { id: 'bambu', name: 'Bambu Studio', folder: 'BambuStudio' },
  { id: 'orca', name: 'OrcaSlicer', folder: 'OrcaSlicer' },
];
export const slicerInfo = (id: SlicerId) => SLICERS.find((s) => s.id === id)!;
/** Where each OS keeps the slicer's data folder, for the hint next to the folder picker. */
export function folderHint(s: SlicerInfo) {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Mac/.test(ua)) return `~/Library/Application Support/${s.folder}`;
  if (/Linux/.test(ua)) return `~/.config/${s.folder}`;
  return `%APPDATA%\\${s.folder}`;
}

/** True for paths worth reading: preset JSON, or an OrcaSlicer vendor cache in system/. */
export function isPresetPath(path: string) {
  const p = path.replace(/\\/g, '/');
  return !!classifyPath(p) || (/\.opc$/i.test(p) && /(^|\/)system\/[^/]+\.opc$/i.test(p));
}

const decoder = new TextDecoder();
/**
 * Raw presets in one file. `path` is relative to the picked folder ("BambuStudio/user/1/filament/x.json").
 * System presets are tagged with their vendor (the folder under system/, or the .opc's vendor).
 */
export function presetsFromFile(path: string, bytes: Uint8Array): RawFile[] {
  const p = path.replace(/\\/g, '/');
  if (/\.opc$/i.test(p)) {
    if (!isOpc(bytes)) return [];
    const o = readOpc(bytes);
    return o.presets.map((x) => ({ kind: x.kind, system: true, path: `${p}#${x.data.name}`, data: slimRaw({ ...x.data, [VENDOR]: o.vendor }) }));
  }
  const c = classifyPath(p);
  if (!c) return [];
  try {
    const data = JSON.parse(decoder.decode(bytes));
    if (!data || typeof data.name !== 'string') return [];
    if (c.system) {
      const parts = p.split('/');
      data[VENDOR] = parts[parts.indexOf('system') + 1] ?? '';
    }
    return [{ ...c, path: p, data: slimRaw(data) }];
  } catch { return []; }
}

/** The version of the slicer's system presets, from Bambu Studio's system/BBL.json. */
export function versionFromFile(path: string, bytes: Uint8Array): string | undefined {
  if (!/(^|\/)system\/BBL\.json$/i.test(path.replace(/\\/g, '/'))) return undefined;
  try { return JSON.parse(decoder.decode(bytes)).version; } catch { return undefined; }
}
