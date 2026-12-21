// The slicers WarpSim can take presets from, and turning one file of a slicer's data folder into
// raw presets. Used in the browser (folder picker) and by the local server (auto-find).

import { readOpc, isOpc } from './orcaOpc';
import { classifyPath, enterPresetDir, slimRaw, VENDOR, type RawFile } from './profiles';
import { bundlePresets, prusaVersion, userPreset } from './prusa/ini';

export type SlicerId = 'bambu' | 'orca' | 'prusa' | 'prusa3';
export interface SlicerInfo {
  id: SlicerId; name: string;
  /** the data folder's name; the first one that exists is used */
  folder: string; folders?: string[];
}
export const SLICERS: SlicerInfo[] = [
  { id: 'bambu', name: 'Bambu Studio', folder: 'BambuStudio' },
  { id: 'orca', name: 'OrcaSlicer', folder: 'OrcaSlicer' },
  { id: 'prusa', name: 'PrusaSlicer 2', folder: 'PrusaSlicer' },
  // preview builds (alpha, beta) use PrusaSlicer3-dev, a release will use PrusaSlicer3
  { id: 'prusa3', name: 'PrusaSlicer 3 (preview)', folder: 'PrusaSlicer3-dev', folders: ['PrusaSlicer3', 'PrusaSlicer3-dev'] },
];
export const isSlicerId = (s: unknown): s is SlicerId => SLICERS.some((x) => x.id === s);
export const slicerInfo = (id: SlicerId) => SLICERS.find((s) => s.id === id)!;
/** Where each OS keeps the slicer's data folder, for the hint next to the folder picker. */
export function folderHint(s: SlicerInfo) {
  const ua = typeof navigator === 'undefined' ? '' : navigator.userAgent;
  if (/Mac/.test(ua)) return `~/Library/Application Support/${s.folder}`;
  if (/Linux/.test(ua)) return `~/.config/${s.folder}`;
  return `%APPDATA%\\${s.folder}`;
}
/** What the folder picker explanation calls the preset files. */
export const presetFileKind = (id: SlicerId) => (id === 'prusa' ? '.ini' : id === 'prusa3' ? '.yaml' : '.json');

const norm = (p: string) => p.replace(/\\/g, '/');
const decoder = new TextDecoder();

/** Folders worth descending into (not logs, caches, plugins, backups). `parents` starts with the picked folder. */
export function enterDir(id: SlicerId, name: string, depth: number, parents: string[]) {
  if (depth === 0) return true;
  if (id === 'prusa') return depth === 1 && /^(vendor|printer|filament|print)$/i.test(name);
  if (id === 'prusa3') {
    // <data>/presets/{local,user}/<repo>/<Vendor>, or an install's resources/presets/<repo>/<Vendor>
    if (name === 'assets') return false;
    const i = parents.lastIndexOf('presets');
    if (i < 0) return name === 'presets' || name === 'resources';
    const below = parents.length - 1 - i; // folders between presets/ and this one
    return below < 3;
  }
  return enterPresetDir(name, depth, parents);
}

/** True for paths worth reading. */
export function wantFile(id: SlicerId, path: string) {
  const p = norm(path);
  if (id === 'prusa') return /(^|\/)PrusaSlicer\.ini$/i.test(p) || /(^|\/)(vendor|printer|filament|print)\/[^/]+\.ini$/i.test(p);
  if (id === 'prusa3') return /(^|\/)PrusaSlicer\.ini$/i.test(p) || (/\/presets\//.test(p) && /\.yaml$/i.test(p));
  return isPresetPath(p) || /system\/BBL\.json$/.test(p);
}

/** True for paths worth reading: preset JSON, or an OrcaSlicer vendor cache in system/. */
export function isPresetPath(path: string) {
  const p = norm(path);
  return !!classifyPath(p) || (/\.opc$/i.test(p) && /(^|\/)system\/[^/]+\.opc$/i.test(p));
}

/** A file's raw presets; PrusaSlicer 3 files are only kept here and parsed and evaluated by `finishScan`. */
export function filesFrom(id: SlicerId, path: string, bytes: Uint8Array): RawFile[] {
  const p = norm(path);
  if (id === 'prusa') {
    if (/(^|\/)PrusaSlicer\.ini$/i.test(p)) return [];
    const text = decoder.decode(bytes);
    const m = /(?:^|\/)vendor\/([^/]+)\.ini$/i.exec(p);
    return m ? bundlePresets(p, text, m[1], slimRaw) : userPreset(p, text, slimRaw);
  }
  if (id === 'prusa3') {
    if (!/\.yaml$/i.test(p)) return [];
    const origin = /\/presets\/user\//.test(p) ? 'user' : 'system';
    return [{ kind: 'machine', system: origin === 'system', path: p, data: {}, prusa3: { path: p, text: decoder.decode(bytes), origin } }];
  }
  return presetsFromFile(p, bytes);
}

/**
 * After every file is read: PrusaSlicer 3 preset trees are parsed and evaluated into ordinary raw
 * presets (the YAML parser is loaded only then, so other slicers do not download it).
 */
export async function finishScan(id: SlicerId, files: RawFile[]): Promise<RawFile[]> {
  if (id !== 'prusa3') return files;
  const { evaluatePrusa3, readPrusa3 } = await import('./prusa/presets3');
  const trees = files.flatMap((f) => (f.prusa3 ? [readPrusa3(f.prusa3.path, f.prusa3.text, f.prusa3.origin, slimRaw)] : []))
    .filter((t): t is NonNullable<typeof t> => !!t);
  // the copy the updater keeps (presets/local) replaces the app's own (resources/presets)
  const local = new Set(trees.filter((t) => t.origin === 'system' && !t.fromInstall).map((t) => t.bundle));
  const use = trees.filter((t) => !(t.fromInstall && local.has(t.bundle)));
  return [...files.filter((f) => !f.prusa3), ...evaluatePrusa3(use, slimRaw)];
}

/** The slicer's version: Bambu Studio's system/BBL.json, or PrusaSlicer.ini. */
export function versionFrom(id: SlicerId, path: string, bytes: Uint8Array): string | undefined {
  if (id === 'prusa' || id === 'prusa3') return /(^|\/)PrusaSlicer\.ini$/i.test(norm(path)) ? prusaVersion(decoder.decode(bytes)) : undefined;
  return versionFromFile(path, bytes);
}

/**
 * Raw presets in one Bambu Studio / OrcaSlicer file. `path` is relative to the picked folder
 * ("BambuStudio/user/1/filament/x.json"). System presets are tagged with their vendor (the folder
 * under system/, or the .opc's vendor).
 */
export function presetsFromFile(path: string, bytes: Uint8Array): RawFile[] {
  const p = norm(path);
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
  if (!/(^|\/)system\/BBL\.json$/i.test(norm(path))) return undefined;
  try { return JSON.parse(decoder.decode(bytes)).version; } catch { return undefined; }
}
