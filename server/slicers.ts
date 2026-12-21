// Auto-find for WarpSim's own local server (vite dev / preview): a web page cannot look at the disk,
// but the server it runs from can. It finds the Bambu Studio / OrcaSlicer / PrusaSlicer data folders
// in their standard places and serves their presets, read-only, with the g-code and other unused keys
// stripped. Served same-origin only (no CORS headers), on the local dev server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Connect } from 'vite';
import type { RawFile } from '../src/io/profiles';
import { enterDir, filesFrom, finishScan, isSlicerId, SLICERS, versionFrom, wantFile, type SlicerId } from '../src/io/slicerFiles';

function dataRoot(): string {
  if (process.platform === 'win32') return process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config');
}
export function slicerDir(id: SlicerId) {
  const s = SLICERS.find((x) => x.id === id)!;
  const dirs = (s.folders ?? [s.folder]).map((f) => path.join(dataRoot(), f));
  return dirs.find((d) => fs.existsSync(d)) ?? dirs[dirs.length - 1];
}

/**
 * PrusaSlicer 3 installs that carry their own system presets (resources/presets), used when the data
 * folder has no copy of them yet.
 */
function prusa3Installs(): string[] {
  const roots: string[] = [];
  if (process.platform === 'win32') {
    for (const pf of [process.env.ProgramFiles, process.env['ProgramFiles(x86)'], process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs')]) {
      if (!pf) continue;
      for (const vendor of ['Prusa3D', '']) {
        const base = path.join(pf, vendor);
        if (!fs.existsSync(base)) continue;
        for (const e of fs.readdirSync(base, { withFileTypes: true })) if (e.isDirectory() && /^PrusaSlicer/i.test(e.name)) roots.push(path.join(base, e.name, 'resources'));
      }
    }
  } else if (process.platform === 'darwin') {
    for (const e of fs.existsSync('/Applications') ? fs.readdirSync('/Applications') : []) if (/^PrusaSlicer.*\.app$/i.test(e)) roots.push(path.join('/Applications', e, 'Contents', 'Resources'));
  }
  // a 3.x install: its presets are YAML bundles
  return roots.filter((r) => { try { return hasVendorYaml(path.join(r, 'presets')); } catch { return false; } });
}
function hasVendorYaml(dir: string, depth = 0): boolean {
  if (depth > 2) return false;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    if (e.isFile() && e.name === 'vendor.yaml') return true;
    if (e.isDirectory() && hasVendorYaml(path.join(dir, e.name), depth + 1)) return true;
  }
  return false;
}

function walkInto(id: SlicerId, root: string, rootName: string, files: RawFile[], meta: { version?: string }) {
  const walk = (abs: string, parents: string[], depth: number) => {
    if (depth > 6) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = [...parents, e.name].join('/');
      if (e.isDirectory()) {
        if (enterDir(id, e.name, depth + 1, parents)) walk(path.join(abs, e.name), [...parents, e.name], depth + 1);
      } else if (wantFile(id, rel)) {
        const bytes = new Uint8Array(fs.readFileSync(path.join(abs, e.name)));
        meta.version = versionFrom(id, rel, bytes) ?? meta.version;
        try { files.push(...filesFrom(id, rel, bytes)); } catch (err) { console.warn(`[slicers] skipped ${rel}: ${(err as Error).message}`); }
      }
    }
  };
  walk(root, [rootName], 0);
}

export async function scanSlicer(id: SlicerId) {
  const dir = slicerDir(id);
  const folderName = path.basename(dir);
  let files: RawFile[] = [];
  const meta: { version?: string } = {};
  walkInto(id, dir, folderName, files, meta);
  if (id === 'prusa3' && !files.some((f) => f.prusa3 && f.system && /\/vendor\.yaml$/.test(f.prusa3.path))) {
    for (const r of prusa3Installs()) walkInto(id, r, 'resources', files, meta);
  }
  files = await finishScan(id, files);
  return { dir, folderName, version: meta.version, files };
}

/** GET /__slicers -> which slicers were found; GET /__slicers/<id> -> their presets. */
export function slicersMiddleware(): Connect.NextHandleFunction {
  return async (req, res, next) => {
    const m = /^\/__slicers(?:\/([a-z0-9]+))?\/?(?:\?.*)?$/.exec(req.url ?? '');
    if (!m || req.method !== 'GET' || (m[1] && !isSlicerId(m[1]))) return next();
    const send = (code: number, body: unknown) => {
      res.statusCode = code;
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      res.end(JSON.stringify(body));
    };
    try {
      if (!m[1]) {
        return send(200, { slicers: SLICERS.map((s) => { const dir = slicerDir(s.id); return { id: s.id, name: s.name, dir, found: fs.existsSync(dir) }; }) });
      }
      const id = m[1] as SlicerId;
      if (!fs.existsSync(slicerDir(id))) return send(404, { error: `${id} folder not found` });
      const t0 = Date.now();
      const scan = await scanSlicer(id);
      console.log(`[slicers] ${scan.dir}: ${scan.files.length} presets in ${Date.now() - t0} ms`);
      return send(200, scan);
    } catch (e) {
      return send(500, { error: (e as Error).message });
    }
  };
}
