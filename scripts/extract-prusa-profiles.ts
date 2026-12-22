// Regenerate the compact library from the pinned, unmodified upstream source.
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { systemPresets } from '../src/io/profiles';
import { filesFrom } from '../src/io/slicerFiles';

const root = 'public/presets/prusa-2.9.8/';
const provenance = JSON.parse(readFileSync(root + 'provenance.json', 'utf8'));
for (const asset of provenance.files) {
  const bytes = readFileSync(root + asset.name);
  if (bytes.length !== asset.size || createHash('sha256').update(bytes).digest('hex') !== asset.sha256) {
    throw new Error(`Checksum mismatch: ${asset.name}`);
  }
}
const files = filesFrom('prusa', 'vendor/PrusaResearch.ini', readFileSync(root + 'PrusaResearch.ini'));
const raw = (kind: string) => files.filter((file) => file.kind === kind).map((file) => file.data);
for (const kind of ['machine', 'filament', 'process']) {
  const entries = raw(kind);
  const names = new Set(entries.map((entry) => entry.name));
  for (const entry of entries) {
    for (const parent of [entry.inherits, ...(Array.isArray(entry.include) ? entry.include : [])].filter(Boolean)) {
      if (!names.has(parent)) throw new Error(`Missing parent ${parent} for ${entry.name}`);
    }
  }
}
const set = systemPresets(raw('machine'), raw('filament'), raw('process'));
// Only offer printers for which both profile kinds are available.
set.printers = set.printers.filter((p) => set.filaments.some((f) => !f.printers.length || f.printers.includes(p.model))
  && set.processes.some((f) => !f.printers.length || f.printers.includes(p.model)));
if (!set.printers.length) throw new Error('No usable Prusa printers');
writeFileSync('src/data/prusa-presets.json', JSON.stringify({ version: '2.9.8', ...set }));
console.log(set.printers.length, 'printers,', set.filaments.length, 'filaments,', set.processes.length, 'processes');
