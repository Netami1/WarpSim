// Reading presets from the user's Bambu Studio folder in the browser.
// Chromium (Chrome, Edge) gets the File System Access API: the folder handle is kept in IndexedDB so
// a reload can rescan it (after one permission click if the browser asks again). Other browsers use a
// folder <input>. Either way the user presets last read are cached, so they survive a reload even
// without folder access.

import { classifyPath, type LocalLibrary, type PresetSet, type Raw, type RawFile } from './profiles';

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

export const canPickFolder = typeof window !== 'undefined' && 'showDirectoryPicker' in window;

// Folders worth descending into; everything else in %APPDATA%/BambuStudio (logs, caches, plugins) is skipped.
const ENTER = /^(BambuStudio|user|system|BBL|machine|filament|process|base|default|\d+)$/;
const enterDir = (name: string, depth: number, parents: string[]) =>
  depth === 0 || ENTER.test(name) || (parents.includes('system') && parents.includes('filament')); // vendor subfolders

export interface ScanResult { files: RawFile[]; folderName: string; version?: string }

async function parseFile(path: string, file: File): Promise<RawFile | null> {
  const c = classifyPath(path);
  if (!c) return null;
  try {
    const data = JSON.parse(await file.text()) as Raw;
    if (!data || typeof data.name !== 'string') return null;
    // keep only what the simulator reads: drop g-code blobs (most of a machine preset's size)
    for (const k of Object.keys(data)) if (/gcode/.test(k)) delete data[k];
    return { ...c, path, data };
  } catch { return null; }
}

/** Walks a picked folder (FileSystemDirectoryHandle). */
export async function scanHandle(root: FileSystemDirectoryHandle, onProgress?: (n: number) => void): Promise<ScanResult> {
  const jobs: { path: string; h: FileSystemFileHandle }[] = [];
  let version: string | undefined;
  const walk = async (dir: FileSystemDirectoryHandle, parents: string[], depth: number) => {
    if (depth > 6) return;
    for await (const [name, h] of (dir as any).entries() as AsyncIterable<[string, FileSystemHandle]>) {
      if (h.kind === 'directory') {
        if (enterDir(name, depth + 1, parents)) await walk(h as FileSystemDirectoryHandle, [...parents, name], depth + 1);
      } else if (name.endsWith('.json')) {
        if (name === 'BBL.json' && parents[parents.length - 1] === 'system') {
          try { version = JSON.parse(await (await (h as FileSystemFileHandle).getFile()).text()).version; } catch { /* ignore */ }
        } else if (classifyPath([...parents, name].join('/'))) jobs.push({ path: [...parents, name].join('/'), h: h as FileSystemFileHandle });
      }
    }
  };
  await walk(root, [root.name], 0);
  const files: RawFile[] = [];
  for (let i = 0; i < jobs.length; i += 64) {
    const batch = await Promise.all(jobs.slice(i, i + 64).map(async (j) => parseFile(j.path, await j.h.getFile())));
    for (const b of batch) if (b) files.push(b);
    onProgress?.(Math.min(jobs.length, i + 64) / jobs.length);
  }
  return { files, folderName: root.name, version };
}

/** Same, from an <input type=file webkitdirectory> selection. */
export async function scanFileList(list: FileList, onProgress?: (n: number) => void): Promise<ScanResult> {
  const all = [...list];
  const files: RawFile[] = [];
  let version: string | undefined;
  const sel = all.filter((f) => {
    const p = (f as File & { webkitRelativePath: string }).webkitRelativePath || f.name;
    return classifyPath(p) || /(^|\/)system\/BBL\.json$/.test(p);
  });
  for (let i = 0; i < sel.length; i += 64) {
    const batch = await Promise.all(sel.slice(i, i + 64).map(async (f) => {
      const p = (f as File & { webkitRelativePath: string }).webkitRelativePath || f.name;
      if (p.endsWith('system/BBL.json')) { try { version = JSON.parse(await f.text()).version; } catch { /* ignore */ } return null; }
      return parseFile(p, f);
    }));
    for (const b of batch) if (b) files.push(b);
    onProgress?.(Math.min(sel.length, i + 64) / sel.length);
  }
  const top = ((all[0] as File & { webkitRelativePath: string })?.webkitRelativePath ?? '').split('/')[0];
  return { files, folderName: top || 'folder', version };
}

export async function pickFolder(): Promise<FileSystemDirectoryHandle> {
  return (window as any).showDirectoryPicker({ id: 'bambu-studio', mode: 'read' });
}

// ---- persistence

/**
 * The saved copy holds the user presets already resolved (against the install's system presets when
 * those were read), so a reload restores them exactly without needing the folder again.
 */
export interface CachedProfiles { user: PresetSet; systemFromInstall: boolean; warnings: string[]; folderName: string; version?: string; when: number }

export async function remember(lib: LocalLibrary, scan: ScanResult, handle?: FileSystemDirectoryHandle) {
  const own = <T extends { source?: string }>(l: T[]) => l.filter((x) => x.source === 'user');
  const cached: CachedProfiles = {
    user: { printers: own(lib.set.printers), filaments: own(lib.set.filaments), processes: own(lib.set.processes) },
    systemFromInstall: lib.systemFromInstall, warnings: lib.warnings,
    folderName: scan.folderName, version: scan.version, when: Date.now(),
  };
  await idbSet('bambu-cache', cached);
  if (handle) await idbSet('bambu-handle', handle);
  else await idbDel('bambu-handle');
}
/** Library from the saved copy: its user presets over the bundled system presets. */
export function libraryFromCache(c: CachedProfiles, bundled: PresetSet): LocalLibrary {
  return {
    set: { printers: [...bundled.printers, ...c.user.printers], filaments: [...c.user.filaments, ...bundled.filaments], processes: [...c.user.processes, ...bundled.processes] },
    systemFromInstall: false,
    counts: { printers: c.user.printers.length, filaments: c.user.filaments.length, processes: c.user.processes.length },
    warnings: c.warnings,
  };
}
export async function forget() {
  await idbDel('bambu-cache');
  await idbDel('bambu-handle');
}
export async function recall(): Promise<{ cache?: CachedProfiles; handle?: FileSystemDirectoryHandle }> {
  try {
    const cache = await idbGet<CachedProfiles>('bambu-cache');
    return { cache: cache?.user ? cache : undefined, handle: await idbGet<FileSystemDirectoryHandle>('bambu-handle') };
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
