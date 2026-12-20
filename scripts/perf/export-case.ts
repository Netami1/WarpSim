// Writes a case's settings and ticked keys as JSON, for __warpsimPerf.optimize in the page (?perf), so
// the browser runs the same search as scripts/perf/run.ts. The mesh stays with the page's loaded plate.
//   npx vite-node scripts/perf/export-case.ts -- --case leg-nobrim --out leg-nobrim.json
import fs from 'node:fs';
import { caseById, dims } from './cases';
const arg = (k: string, d?: string) => { const i = process.argv.indexOf(`--${k}`); return i >= 0 ? process.argv[i + 1] : d; };
const c = caseById(arg('case', 'leg-nobrim')!);
const out = { id: c.id, note: c.note, dims: dims(c.mesh), triangles: c.mesh.indices.length / 3, settings: c.settings, keys: c.params.map((p) => p.key) };
fs.writeFileSync(arg('out', `${c.id}.json`)!, JSON.stringify(out));
console.log(c.id, out.keys.join(','));
