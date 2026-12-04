// Auto-find for WarpSim's own local server (vite dev / preview): a web page cannot look at the disk,
// but the server it runs from can. It finds the Bambu Studio / OrcaSlicer data folders in their
// standard places and serves their presets, read-only, with the g-code and other unused keys
// stripped. Served same-origin only (no CORS headers), on the local dev server.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { Connect } from 'vite';
import { enterPresetDir, type RawFile } from '../src/io/profiles';
import { isPresetPath, presetsFromFile, SLICERS, versionFromFile, type SlicerId } from '../src/io/slicerFiles';

function dataRoot(): string {
  if (process.platform === 'win32') return process.env.APPDATA ?? path.join(os.homedir(), 'AppData', 'Roaming');
  if (process.platform === 'darwin') return path.join(os.homedir(), 'Library', 'Application Support');
  return process.env.XDG_CONFIG_HOME ?? path.join(os.homedir(), '.config');
}
export function slicerDir(id: SlicerId) {
  const s = SLICERS.find((x) => x.id === id)!;
  return path.join(dataRoot(), s.folder);
}

export function scanSlicer(id: SlicerId) {
  const dir = slicerDir(id);
  const folderName = path.basename(dir);
  const files: RawFile[] = [];
  let version: string | undefined;
  const walk = (abs: string, parents: string[], depth: number) => {
    if (depth > 6) return;
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      const rel = [...parents, e.name].join('/');
      if (e.isDirectory()) {
        if (enterPresetDir(e.name, depth + 1, parents)) walk(path.join(abs, e.name), [...parents, e.name], depth + 1);
      } else if (isPresetPath(rel) || /system\/BBL\.json$/.test(rel)) {
        const bytes = new Uint8Array(fs.readFileSync(path.join(abs, e.name)));
        version = versionFromFile(rel, bytes) ?? version;
        try { files.push(...presetsFromFile(rel, bytes)); } catch (err) { console.warn(`[slicers] skipped ${rel}: ${(err as Error).message}`); }
      }
    }
  };
  walk(dir, [folderName], 0);
  return { dir, folderName, version, files };
}

/** GET /__slicers -> which slicers were found; GET /__slicers/<id> -> their presets. */
export function slicersMiddleware(): Connect.NextHandleFunction {
  return (req, res, next) => {
    const m = /^\/__slicers(?:\/(bambu|orca))?\/?(?:\?.*)?$/.exec(req.url ?? '');
    if (!m || req.method !== 'GET') return next();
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
      const scan = scanSlicer(id);
      console.log(`[slicers] ${scan.dir}: ${scan.files.length} presets in ${Date.now() - t0} ms`);
      return send(200, scan);
    } catch (e) {
      return send(500, { error: (e as Error).message });
    }
  };
}
