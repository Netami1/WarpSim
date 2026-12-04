// Builds src/data/bambu-presets.json (the bundled system presets) from a local Bambu Studio install.
// Prefers the up-to-date copy Bambu Studio keeps in %APPDATA%/BambuStudio/system/BBL.
// Usage: npm run profiles [-- <path to a BBL profile folder>]
import fs from 'node:fs';
import path from 'node:path';
import { systemPresets, type Raw } from '../src/io/profiles';

const candidates = [
  process.argv[2],
  process.env.APPDATA && path.join(process.env.APPDATA, 'BambuStudio/system/BBL'),
  'C:/Program Files/Bambu Studio/resources/profiles/BBL',
].filter((p): p is string => !!p && fs.existsSync(path.join(p, 'machine')));
if (!candidates.length) throw new Error('No Bambu Studio BBL profile folder found; pass one as an argument.');
const root = candidates[0];
const out = path.resolve('src/data/bambu-presets.json');

function loadDir(sub: string): Raw[] {
  const list: Raw[] = [];
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.json')) {
        try { list.push(JSON.parse(fs.readFileSync(p, 'utf8'))); } catch { /* not a preset */ }
      }
    }
  };
  walk(path.join(root, sub));
  return list;
}

const set = systemPresets(loadDir('machine'), loadDir('filament'), loadDir('process'));
const strip = <T extends { source?: unknown }>(x: T) => { const { source: _s, ...rest } = x; return rest; };
let version = '';
try { version = JSON.parse(fs.readFileSync(path.join(root, '..', 'BBL.json'), 'utf8')).version; } catch { /* install layout */ }
fs.writeFileSync(out, JSON.stringify({
  source: 'Bambu Studio system profiles (BBL), resolved', version, generated: new Date().toISOString().slice(0, 10),
  printers: set.printers.map(strip), filaments: set.filaments.map(strip), processes: set.processes.map(strip),
}));
console.log(`${root}${version ? ` (v${version})` : ''}\nprinters ${set.printers.length}, filaments ${set.filaments.length}, processes ${set.processes.length} -> ${out} (${(fs.statSync(out).size / 1024).toFixed(0)} KB)`);
