// Reading presets from the user's slicer folder (Bambu Studio, OrcaSlicer or PrusaSlicer).
//
// Two ways in, best first:
//  1. Auto-find: when WarpSim runs from its own local server (`npm run dev` / `npm run preview`), the
//     server finds the slicer folders itself and serves their presets (see vite.config.ts).
//     A web page cannot look at the disk on its own, so a static host cannot do this.
//  2. Every browser: the folder dragged onto the page. The browser asks nothing, and only the preset
//     files are ever opened (scanEntry walks the folder and reads just those).
//  3. Every browser: a folder <input webkitdirectory>. Chromium first asks "Upload N files to this
//     site?", counting every file in the folder; nothing is uploaded (the page only reads the preset
//     files), but the wording alarms people, so the page explains it before opening the picker.
// Not the File System Access API (showDirectoryPicker): Chromium (Chrome, Edge, Opera, etc.) refuses it
// for app data folders and everything inside them ("can't open this folder because it contains system
// files"): %APPDATA%, %LOCALAPPDATA% and ProgramData on Windows, ~/Library on macOS, ~/.config on
// Linux. That is exactly where the slicers keep their presets, user/ and system/ included. The
// refusal reaches the page as the same AbortError as a cancelled picker. The folder <input> is not
// subject to that list. Folder handles saved by earlier versions are still rescanned.
// Whatever was read last is cached per slicer (resolved), so it survives a reload either way.

import { buildLocalLibrary, type LocalLibrary, type PresetSet, type RawFile } from './profiles';
import { enterDir, filesFrom, finishScan, versionFrom, wantFile, type SlicerId } from './slicerFiles';

const DB = 'warpsim', STORE = 'kv';
function idb(): Promise<IDBDatabase> {
  return new Promise((res, rej) => {
    const r = indexedDB.open(DB, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(STORE);
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
}
async function idbOp<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const db = await idb();
  return new Promise<T>((res, rej) => {
    const req = fn(db.transaction(STORE, mode).objectStore(STORE));
    req.onsuccess = () => res(req.result as T);
    req.onerror = () => rej(req.error);
  }).finally(() => db.close());
}
const idbGet = <T>(k: string) => idbOp<T | undefined>('readonly', (s) => s.get(k));
const idbSet = (k: string, v: unknown) => idbOp<void>('readwrite', (s) => s.put(v, k));
const idbDel = (k: string) => idbOp<void>('readwrite', (s) => s.delete(k));

export interface ScanResult { files: RawFile[]; folderName: string; version?: string }

/** Walks a picked folder (FileSystemDirectoryHandle). */
export async function scanHandle(id: SlicerId, root: FileSystemDirectoryHandle, onProgress?: (n: number) => void): Promise<ScanResult> {
  const jobs: { path: string; h: FileSystemFileHandle }[] = [];
  const walk = async (dir: FileSystemDirectoryHandle, parents: string[], depth: number) => {
    if (depth > 6) return;
    for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
      const path = [...parents, name].join('/');
      if (h.kind === 'directory') {
        if (enterDir(id, name, depth + 1, parents)) await walk(h as FileSystemDirectoryHandle, [...parents, name], depth + 1);
      } else if (wantFile(id, path)) jobs.push({ path, h: h as FileSystemFileHandle });
    }
  };
  await walk(root, [root.name], 0);
  return readAll(id, jobs.map((j) => ({ path: j.path, file: () => j.h.getFile() })), root.name, onProgress);
}

/** Same, from a folder dragged onto the page (DataTransferItem.webkitGetAsEntry). */
export async function scanEntry(id: SlicerId, root: FileSystemDirectoryEntry, onProgress?: (n: number) => void): Promise<ScanResult> {
  const jobs: { path: string; file: () => Promise<File> }[] = [];
  // readEntries hands back a directory a batch at a time: call it until it returns nothing
  const list = (dir: FileSystemDirectoryEntry) => new Promise<FileSystemEntry[]>((res, rej) => {
    const reader = dir.createReader(), out: FileSystemEntry[] = [];
    const next = () => reader.readEntries((batch) => { if (!batch.length) res(out); else { out.push(...batch); next(); } }, rej);
    next();
  });
  const walk = async (dir: FileSystemDirectoryEntry, parents: string[], depth: number) => {
    if (depth > 6) return;
    for (const e of await list(dir)) {
      const path = [...parents, e.name].join('/');
      if (e.isDirectory) {
        if (enterDir(id, e.name, depth + 1, parents)) await walk(e as FileSystemDirectoryEntry, [...parents, e.name], depth + 1);
      } else if (wantFile(id, path)) {
        jobs.push({ path, file: () => new Promise<File>((res, rej) => (e as FileSystemFileEntry).file(res, rej)) });
      }
    }
  };
  await walk(root, [root.name], 0);
  return readAll(id, jobs, root.name, onProgress);
}

/** Same, from an <input type=file webkitdirectory> selection. */
export async function scanFileList(id: SlicerId, list: FileList, onProgress?: (n: number) => void): Promise<ScanResult> {
  const all = [...list] as (File & { webkitRelativePath: string })[];
  // the input lists every file: keep those inside folders the walkers would enter
  const inside = (p: string) => { const parts = p.split('/'); return parts.slice(1, -1).every((d, i) => enterDir(id, d, i + 1, parts.slice(0, i + 1))); };
  const sel = all.filter((f) => { const p = f.webkitRelativePath || f.name; return wantFile(id, p) && inside(p); });
  const top = (all[0]?.webkitRelativePath ?? '').split('/')[0];
  return readAll(id, sel.map((f) => ({ path: f.webkitRelativePath || f.name, file: async () => f })), top || 'folder', onProgress);
}

async function readAll(id: SlicerId, jobs: { path: string; file: () => Promise<File> }[], folderName: string, onProgress?: (n: number) => void): Promise<ScanResult> {
  let files: RawFile[] = [];
  let version: string | undefined;
  for (let i = 0; i < jobs.length; i += 64) {
    await Promise.all(jobs.slice(i, i + 64).map(async (j) => {
      const bytes = new Uint8Array(await (await j.file()).arrayBuffer());
      version = versionFrom(id, j.path, bytes) ?? version;
      try { files.push(...filesFrom(id, j.path, bytes)); } catch (e) { console.warn(`Skipped ${j.path}: ${(e as Error).message}`); }
    }));
    onProgress?.(Math.min(jobs.length, i + 64) / jobs.length);
  }
  files = await finishScan(id, files);
  return { files, folderName, version };
}

// ---- auto-find through WarpSim's local server

export interface ServerSlicer { id: SlicerId; name: string; dir: string; found: boolean }
/** The slicer folders the local server found, or null when there is no such server (static hosting). */
export async function serverSlicers(): Promise<ServerSlicer[] | null> {
  // only WarpSim's own local server has /__slicers: on a hosted copy, don't ask (it would log a 404)
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(location.hostname)) return null;
  try {
    const r = await fetch('./__slicers', { cache: 'no-store' });
    if (!r.ok || !(r.headers.get('content-type') ?? '').includes('json')) return null;
    return (await r.json()).slicers as ServerSlicer[];
  } catch { return null; }
}
export async function serverScan(id: SlicerId): Promise<ScanResult & { dir: string }> {
  const r = await fetch(`./__slicers/${id}`, { cache: 'no-store' });
  if (!r.ok) throw new Error(await r.text());
  return r.json();
}

// ---- persistence (per slicer)

/** The whole resolved library from the last read, so a reload restores it exactly. */
export interface CachedProfiles { lib: LocalLibrary; folderName: string; version?: string; when: number; via: 'server' | 'folder' }

export async function remember(slicer: SlicerId, lib: LocalLibrary, scan: Pick<ScanResult, 'folderName' | 'version'>, via: CachedProfiles['via'], handle?: FileSystemDirectoryHandle) {
  const cached: CachedProfiles = { lib, folderName: scan.folderName, version: scan.version, when: Date.now(), via };
  await idbSet(`${slicer}-cache`, cached);
  if (handle) await idbSet(`${slicer}-handle`, handle);
  else await idbDel(`${slicer}-handle`);
}
export async function forget(slicer: SlicerId) {
  await idbDel(`${slicer}-cache`);
  await idbDel(`${slicer}-handle`);
}
export async function recall(slicer: SlicerId): Promise<{ cache?: CachedProfiles; handle?: FileSystemDirectoryHandle }> {
  try {
    const cache = await idbGet<CachedProfiles>(`${slicer}-cache`);
    return { cache: cache?.lib?.set ? cache : undefined, handle: await idbGet<FileSystemDirectoryHandle>(`${slicer}-handle`) };
  } catch { return {}; }
}
/** 'granted' | 'prompt' | 'denied'; requesting needs a user gesture. */
export async function permission(h: FileSystemDirectoryHandle, request = false): Promise<string> {
  const anyH = h as any;
  try {
    const q = await anyH.queryPermission({ mode: 'read' });
    if (q === 'granted' || !request) return q;
    return await anyH.requestPermission({ mode: 'read' });
  } catch { return 'denied'; }
}

export const buildLibrary = (scan: ScanResult, bundled: PresetSet) => buildLocalLibrary(scan.files, bundled);
