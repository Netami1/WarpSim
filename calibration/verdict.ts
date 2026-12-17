// Does WarpSim get the yes/no question right: does each test piece stay down on the bed, or do its
// ends lift? Every scanned test print, modelled as printed, against what was seen during the print
// (paper slid under an end: about 0.1 mm). One print per run, so the prints can go side by side:
//   npx vite-node calibration/verdict.ts ASA1        (one print, a JSON line)
//   node calibration/verdict.mjs                      (all of them in parallel, and the table)
// Options (environment): RES=fast|normal|fine (default normal), CALIB='{"adhesionScale":1.5}',
// MAT='{"PETG":{"adhesion":2}}' (by material family).
//
// The verdicts are the app's own (src/sim/lift.ts), piece by piece and for the plate (its worst piece). It
// leans to "lift": "holds" needs the peel load under half the bond's strength, and from there to 100% it says
// close to lifting. Every piece that lifted is caught (9 of 9, and all 6 plates). Of the 12 that stayed down,
// 7 are called holds, 4 close (peel 0.53-0.86: ASA run 1's bar lifted at 0.57) and ASA run 1's block lift.
import { existsSync } from 'node:fs';
import { buildSettings } from '../src/io/bambu';
import { WarpSession } from '../src/sim/warp';
import { maxwell } from './maxwell';
import { liftKind, pieceKind } from '../src/sim/lift';
const RANK = ['holds', 'eases', 'marginal', 'slight', 'lifts', 'off'];
import type { MeshData, SimResult, SimSettings } from '../src/sim/types';

const RES = (process.env.RES as SimSettings['resolution']) || 'normal';
const CALIB = process.env.CALIB ? JSON.parse(process.env.CALIB) : {};
const MAT: Record<string, any> = process.env.MAT ? JSON.parse(process.env.MAT) : {};

function boxes(bs: number[][]): MeshData {
  const pos: number[] = [], idx: number[] = [];
  for (const [x0, y0, z0, x1, y1, z1] of bs) {
    const b = pos.length / 3;
    pos.push(x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0, x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1);
    for (const i of [0, 2, 1, 0, 3, 2, 4, 5, 6, 4, 6, 7, 0, 1, 5, 0, 5, 4, 1, 2, 6, 1, 6, 5, 2, 3, 7, 2, 7, 6, 3, 0, 4, 3, 4, 7]) idx.push(b + i);
  }
  return { positions: Float32Array.from(pos), indices: Uint32Array.from(idx) };
}
const bar = (y: number) => [[-100, y - 10, 0, 100, y + 10, 4], [-100, y - 2, 4, 100, y + 2, 8]];
const FIL: Record<string, string> = { ASA: 'Bambu ASA @BBL H2D 0.4 nozzle', PLA: 'Bambu PLA Basic @BBL H2D', PETG: 'Bambu PETG Basic @BBL H2D 0.4 nozzle', PC: 'Generic PC @BBL H2D', PA: 'Bambu PA6-CF @BBL H2D' };

/** What was seen during the print: 'lift' = paper went under an end, 'down' = it didn't. */
type Seen = 'lift' | 'down';
interface Piece { name: string; front: boolean; seen: Seen; note?: string; ys?: [number, number] }
interface Case { id: string; mat: string; mesh: () => MeshData | null; split: number; pieces: Piece[]; set?: (s: SimSettings) => void }

const asa = (n: number, room: number, bed: number, heater: boolean, barSeen: Seen, blockSeen: Seen, note = ''): Case => ({
  id: `ASA${n}`, mat: 'ASA', split: 0,
  mesh: () => boxes([...bar(-45), [-75, 35, 0, 75, 55, 30]]),
  pieces: [{ name: 'bar', front: true, seen: barSeen, note }, { name: 'block', front: false, seen: blockSeen }],
  set: (s) => { s.temps.room = room; s.temps.bed = bed; if (!heater) s.temps.chamberTarget = 0; },
});
const BACK = 'calibration/petg-back-h2d/_work/Back.stl';

export const CASES: Case[] = [
  asa(1, 24.2, 100, true, 'lift', 'down', 'paper under the ends, about 0.1 mm'),
  asa(2, 26.1, 100, false, 'lift', 'lift'),
  asa(3, 25.6, 90, false, 'lift', 'lift'),
  asa(4, 25.6, 85, false, 'lift', 'lift'),
  // run 5 (asa-thin-h2d): three 200 x 20 mm bars alone at run 1's settings, chamber 65 °C throughout; none lifted;
  // room about 27 °C.
  { id: 'ASA5', mat: 'ASA', split: 0,
    mesh: () => boxes([[-100, -90, 0, 100, -70, 4], ...bar(0), [-100, 70, 0, 100, 90, 8]]),
    pieces: [{ name: 'flat4', front: true, seen: 'down', ys: [-95, -65] }, { name: 'ribbed8', front: true, seen: 'down', ys: [-15, 15] },
      { name: 'flat8', front: false, seen: 'down', ys: [65, 95] }],
    set: (s) => { s.temps.room = 27; s.temps.bed = 100; } },
  { id: 'PETGwall', mat: 'PETG', split: 0, mesh: () => boxes([[-75, 35, 0, 75, 55, 30], [-75, -47.5, 0, 75, -42.5, 30]]),
    pieces: [{ name: 'wall 5 mm', front: true, seen: 'down' }, { name: 'block', front: false, seen: 'down' }],
    set: (s) => { s.temps.room = 27; } },
  // run 2: the same block (its wall never stuck: a first-layer failure, left out) on a 50 °C bed, part and
  // aux fans at 100%, door open; paper under its corners by layer 33
  { id: 'PETGblock2', mat: 'PETG', split: 0, mesh: () => boxes([[-75, 35, 0, 75, 55, 30]]),
    pieces: [{ name: 'block', front: false, seen: 'lift' }],
    set: (s) => { s.temps.room = 26; s.temps.bed = 50; Object.assign(s.cooling, { fanMin: 100, fanMax: 100, auxFan: 100, doorOpen: true }); } },
  // the PLA bar and 150 x 150 x 3 plate (pla-petg-h2d), room 25.6 °C: no lift seen during the print
  { id: 'PLA1', mat: 'PLA', split: -22.5, mesh: () => boxes([...bar(-90), [-75, -30, 0, 75, 120, 3]]),
    pieces: [{ name: 'bar', front: true, seen: 'down' }, { name: 'plate 3 mm', front: false, seen: 'down' }],
    set: (s) => { s.temps.room = 25.6; } },
  { id: 'PETGback', mat: 'PETG', split: Infinity, mesh: () => existsSync(BACK) ? placedBack() : null,
    pieces: [{ name: 'helmet back', front: true, seen: 'down' }], set: (s) => { s.temps.room = 26; } },
  // pc-pa6cf-h2d: the bar and block 20 mm apart on glued Textured PEI, chamber heater on; room not logged.
  // PC (run 1) wasn't paper-checked, but the block's scan has its ends 0.1 mm thinner than its middle: they sat
  // that far off the plate while its top went on, which is what paper under an end means. PA6-CF (run 2): no
  // paper under any end, and the block the same thickness end to end.
  { id: 'PC1', mat: 'PC', split: 0, mesh: () => boxes([...bar(-20), [-75, 10, 0, 75, 30, 30]]),
    pieces: [{ name: 'bar', front: true, seen: 'down', note: 'not paper-checked; nothing seen' }, { name: 'block', front: false, seen: 'lift', note: 'ends 0.1 mm thinner in the scan' }],
    set: (s) => { s.temps.room = 25; s.bed.glue = true; s.temps.nozzle = 270; s.temps.nozzleFirst = 270; s.temps.bed = 105; s.temps.chamberTarget = 65; } },
  { id: 'PA2', mat: 'PA', split: 0, mesh: () => boxes([...bar(-20), [-75, 10, 0, 75, 30, 30]]),
    pieces: [{ name: 'bar', front: true, seen: 'down' }, { name: 'block', front: false, seen: 'down' }],
    set: (s) => { s.temps.room = 25; s.bed.glue = true; } },
];
let placedBack: () => MeshData = () => { throw new Error('not loaded'); };

/** Per piece: the most any bottom node rose on the bed, and the share of its bottom that let go. */
function pieceLift(r: SimResult, p: Piece, split: number) {
  const { nx, ny, dx, origin } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  let lift = 0, n = 0, off = 0, use: number[] = [];
  r.nodes.forEach((g, i) => {
    if (!r.bedState[i]) return;
    const y = origin[1] + (Math.floor(g / NX) % NY) * dx;
    if (p.ys ? y < p.ys[0] || y > p.ys[1] : (y < split) !== p.front) return;
    n++;
    if (r.bedState[i] === 2) off++;
    else use.push(r.adhesionUse[i]);
    lift = Math.max(lift, r.dispOnBed[3 * i + 2]);
  });
  use.sort((a, b) => b - a);
  const k = Math.max(3, Math.ceil(0.03 * use.length));
  // when the piece's last layer went down, and how long it then sat on the plate until the print ended
  let done = 0;
  r.voxels.forEach((g, v) => {
    const y = origin[1] + (Math.floor(g / nx) % ny + 0.5) * dx;
    if (p.ys ? y < p.ys[0] || y > p.ys[1] : (y < split) !== p.front) return;
    done = Math.max(done, r.depositTime[v]);
  });
  return { done: done / 60, wait: (r.metrics.printTime - done) / 60, lift, letGo: n ? off / n : 0, use: use.slice(0, k).reduce((a, b) => a + b, 0) / Math.max(1, Math.min(k, use.length)) };
}

function merge(dst: any, src: any) {
  for (const k of Object.keys(src)) {
    if (src[k] && typeof src[k] === 'object' && !Array.isArray(src[k])) merge(dst[k], src[k]);
    else dst[k] = src[k];
  }
}

async function main(id: string) {
  const c = CASES.find((x) => x.id === id);
  if (!c) throw new Error(`no case ${id}: ${CASES.map((x) => x.id).join(', ')}`);
  if (c.id === 'PETGback' && existsSync(BACK)) { const { placed } = await import('./petg-back-h2d/place'); placedBack = () => placed(BACK).mesh; }
  const mesh = c.mesh();
  if (!mesh) { console.log(JSON.stringify({ id, skipped: `${BACK} not here` })); return; }
  const s = buildSettings('H2D', FIL[c.mat], '0.20mm Standard @BBL H2D', 'textured_pei');
  s.process.brimType = 'none';
  s.process.infill = 0.1;
  s.process.bottomLayers = 5;
  s.resolution = RES;
  c.set?.(s);
  merge(s.calib, CALIB);
  if (MAT[c.mat]) merge(s.material, MAT[c.mat]);
  const creep = process.env.MAXWELL ? maxwell(JSON.parse(process.env.MAXWELL)) : undefined;
  const r = new WarpSession(mesh).run(s, undefined, true, undefined, creep);
  const m = r.metrics, f = (v: number) => +v.toFixed(3);
  console.log(JSON.stringify({
    id, mat: c.mat, peelRisk: f(m.peelRisk), runaway: m.runaway, lift: f(m.maxLiftOnBed), letGo: f(m.detachedFraction), offBed: m.offBed, chamber: f(m.chamberTemp), flat: f(m.flatnessAfter),
    kind: liftKind(m).kind,
    pieces: c.pieces.map((p) => {
      const l = pieceLift(r, p, c.split);
      // the app's own verdict for the simulated piece(s) standing in this one's place, the worst of them
      const sp = m.pieces.filter((q) => (p.ys ? q.at[1] >= p.ys[0] && q.at[1] <= p.ys[1] : (q.at[1] < c.split) === p.front));
      const kinds = sp.map((q) => pieceKind(q, m));
      const kind = kinds.sort((a, b) => RANK.indexOf(b) - RANK.indexOf(a))[0];
      return { name: p.name, seen: p.seen, note: p.note, kind, peel: f(Math.max(...sp.map((q) => q.peelRisk))), doneMin: Math.round(l.done), waitMin: Math.round(l.wait), lift: f(l.lift), letGo: f(l.letGo) };
    }),
  }));
}
main(process.argv[2]);
