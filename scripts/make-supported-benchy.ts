// Makes the "3DBenchy on supports" resin sample: the CC0 Benchy turned by Auto-orient, raised 5 mm and
// supported by Auto-fix, saved as one STL like a pre-supported download (public/samples/3DBenchy-supported.stl.gz).
// Usage: npx tsx scripts/make-supported-benchy.ts
import { readFileSync, writeFileSync } from 'node:fs';
import { gunzipSync, gzipSync } from 'fflate';
import { parseSTL } from '../src/io/loadMesh';
import { rotateMesh } from '../src/io/orient';
import type { MeshData } from '../src/sim/types';
import { gapLayers } from '../src/resin/cure';
import { autoFix, geomOf, type FixEnv } from '../src/resin/fix/autofix';
import { probeColumns } from '../src/resin/fix/columns';
import { fixedStl } from '../src/resin/fix/export';
import { fixedSource, withFixes, zSpan, type FixGeom } from '../src/resin/fix/shapes';
import { overhangReach } from '../src/resin/issues';
import { gridFor, LayerSweep, scanLayers, sliceOne, zRanges, type Grid, type LayerFacts, type Tris } from '../src/resin/layerscan';
import { poseRotation, resinOrient } from '../src/resin/orient';
import { findResinPrinter } from '../src/resin/printers';
import { resinRun, type ResinRun } from '../src/resin/result';
import { defaultResinSettings } from '../src/resin/settings';

const LIFT = 5;
const printer = findResinPrinter('heygears-reflex-rs')!;
const s = { ...defaultResinSettings(printer), pitch: 0.05 }, reach = overhangReach(s);

const file: MeshData = parseSTL(gunzipSync(readFileSync('public/samples/3DBenchy.stl.gz')));
const poses = resinOrient(file, printer.build, LIFT).candidates;
const left = (x: ResinRun) => ({ islands: x.issues.islands.filter((i) => !i.minor).length, overhangs: x.issues.overhangs.filter((o) => !o.minor).length, cups: x.issues.cups.filter((c) => !c.minor || c.sealed).length, traps: x.issues.traps.length });
const clean = (x: ResinRun) => Object.values(left(x)).every((n) => n === 0) && !x.loads.weak.length;

/** Auto-fix on the Benchy in pose `i` of Auto-orient's ranking: the placed mesh and what was added and cut. */
async function supported(i: number) {
  const m = rotateMesh(file, poseRotation(poses[i]));
  // centred on the plate, its lowest point LIFT up
  const P = m.positions, lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let k = 0; k < P.length; k++) { lo[k % 3] = Math.min(lo[k % 3], P[k]); hi[k % 3] = Math.max(hi[k % 3], P[k]); }
  const off = [(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, lo[2] - LIFT];
  for (let k = 0; k < P.length; k++) P[k] -= off[k % 3];
  const t: Tris = { P: m.positions, I: m.indices }, zr = zRanges(t);
  const sweep = (g: Grid, fix: FixGeom) => { const sw = new LayerSweep(t, g); return fixedSource((k) => sw.at(k), fix, g); };
  const env: FixEnv = {
    s, reach,
    scan: async (g, fix, gaps, _p, only) => {
      const out: LayerFacts[] = new Array(g.nLayers);
      for (const [a, b] of only ?? [[0, g.nLayers]]) scanLayers(sweep(g, fix), g, reach / g.pitch, a, b, gaps).forEach((f, k) => { out[a + k] = f; });
      return out;
    },
    layers: async (g, fix, ks) => new Map([...ks].sort((a, b) => a - b).map((k) => [k, withFixes(sliceOne(t, zr, g, k), fix, g, k)])),
    columns: async (g, fix, q) => probeColumns(sweep(g, fix), g, 0, g.nLayers, q),
  };
  // the grid reaches down to the plate, where the supports stand
  const g0 = gridFor(t, s.pitch, s.layerHeight), g = { ...g0, z0: 0, nLayers: g0.nLayers + Math.round(g0.z0 / s.layerHeight) };
  const gaps = gapLayers(s, g.nLayers);
  const facts = await env.scan(g, { add: [], cut: [] }, gaps, () => {});
  const before = resinRun(facts, g, s, reach, gaps);
  const r = await autoFix(env, g, before, facts);
  const geom = geomOf(r.fixes);
  const sup = r.fixes.filter((f) => f.on && f.what === 'support'), onPlate = sup.filter((f) => f.shapes.some((x) => (x.t === 'cone' && x.z0 <= 0) || x.t === 'slab')).length;
  if (process.env.WHERE) for (const f of sup) if (!f.shapes.some((x) => (x.t === 'cone' && x.z0 <= 0) || x.t === 'slab')) {
    const zs = f.shapes.map((x) => zSpan(x)), lo = Math.min(...zs.map((z) => z[0])), hi = Math.max(...zs.map((z) => z[1])), c = f.shapes.find((x) => x.t === 'cone') as { x: number; y: number } | undefined;
    console.log('  on part:', f.for.kind, 'xy', c ? `${c.x.toFixed(1)},${c.y.toFixed(1)}` : '?', 'z', lo.toFixed(2), '->', hi.toFixed(2), 'bent', f.shapes.some((x) => x.t === 'rod'));
  }
  console.log(`pose ${i + 1}: before`, left(before), 'after', left(r.after), 'weak', r.after.loads.weak.length, 'supports', sup.length, `(${onPlate} on the plate, ${sup.length - onPlate} on the part)`, 'cuts', geom.cut.length);
  return { m, geom, ok: clean(r.after) };
}

let pick = null;
for (let i = 0; i < Math.min(6, poses.length) && !pick; i++) { const x = await supported(i); if (x.ok) pick = x; }
if (!pick) throw new Error('no pose came out fully fixed');
const { m, geom } = pick;
const { stl, note } = await fixedStl(m, geom);
if (note) console.log(note);
if (!process.env.DRY) writeFileSync('public/samples/3DBenchy-supported.stl.gz', gzipSync(stl, { level: 9 }));
console.log('wrote', (stl.length / 1e6).toFixed(1), 'MB STL');
