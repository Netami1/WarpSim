// Reproducible workloads for the performance harness. The Leg shell model is private: pass its
// path in WARPSIM_LEGSHELL (it is never copied into the repo). The controls are generated.
import fs from 'node:fs';
import crypto from 'node:crypto';
import { DOMParser } from '@xmldom/xmldom';
import { buildSettings, findPrinter, parseBambuConfig } from '../../src/io/bambu';
import { parse3MF } from '../../src/io/loadMesh';
import { block, gridfinityBin, plate } from '../../src/io/samples';
import { defaultOn, defaultParams } from '../../src/sim/optimize';
import type { MeshData, ParamSpec, SimSettings } from '../../src/sim/types';

(globalThis as any).DOMParser ??= DOMParser;

export interface Case { id: string; mesh: MeshData; settings: SimSettings; params: ParamSpec[]; note: string }

/** H3C, PLA Basic, Textured PEI, 0.20 mm Standard, as in the reported Leg shell failure. */
export function legSettings(brim: 'none' | 5, bed = 55, cfg?: Record<string, unknown>): SimSettings {
  const s = buildSettings('H3C', 'Bambu PLA Basic @BBL H3C', '0.20mm Standard @BBL H3C', 'textured_pei');
  if (cfg) parseBambuConfig(cfg).apply(s);
  s.temps.bed = bed; s.temps.nozzle = 220; s.temps.room = 25;
  s.bed.glue = false;
  s.cooling.auxFan = 60;
  s.calib.nozzleForce = 1;
  Object.assign(s.process, { wallLoops: 2, topLayers: 5, bottomLayers: 3, infill: 0 });
  // Selected object settings -> Brim: the object's own override, as plateSettings applies it
  if (brim === 'none') s.process.brimType = 'none';
  else { s.process.brimType = 'both'; s.process.brimWidth = brim; }
  return s;
}

function onBed(m: MeshData): MeshData {
  const P = m.positions.slice();
  let zmin = Infinity, x0 = Infinity, x1 = -Infinity, y0 = Infinity, y1 = -Infinity;
  for (let i = 0; i < P.length; i += 3) { zmin = Math.min(zmin, P[i + 2]); x0 = Math.min(x0, P[i]); x1 = Math.max(x1, P[i]); y0 = Math.min(y0, P[i + 1]); y1 = Math.max(y1, P[i + 1]); }
  for (let i = 0; i < P.length; i += 3) { P[i] -= (x0 + x1) / 2; P[i + 1] -= (y0 + y1) / 2; P[i + 2] -= zmin; }
  return { positions: P, indices: m.indices, ...(m.parts ? { parts: m.parts } : {}) };
}

export function dims(m: MeshData) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < m.positions.length; i += 3) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], m.positions[i + k]); hi[k] = Math.max(hi[k], m.positions[i + k]); }
  return hi.map((h, k) => +(h - lo[k]).toFixed(1));
}

/** Plate 1 of the Leg shell project: the one ~187 mm shell. */
export function legShell(brim: 'none' | 5, bed = 55): Case {
  const path = process.env.WARPSIM_LEGSHELL;
  if (!path || !fs.existsSync(path)) throw new Error('Set WARPSIM_LEGSHELL to the Leg shell 3MF');
  const bytes = fs.readFileSync(path);
  const hash = crypto.createHash('sha256').update(bytes).digest('hex').slice(0, 12);
  const model = parse3MF(new Uint8Array(bytes), 'leg.3mf');
  // Plate 1 held only the shell in the measured revision (sha256 0189a6ea3d21); a later save added the
  // Round plinth beside it. The shell is taken alone either way.
  const on = model.parts.filter((p) => p.plate === 0 && p.name === 'Leg shell');
  if (on.length !== 1) throw new Error(`plate 1 holds ${model.parts.filter((p) => p.plate === 0).map((p) => p.name).join(', ')}`);
  const others = model.parts.filter((p) => p.plate === 0 && p.name !== 'Leg shell').map((p) => p.name);
  const mesh = onBed(on[0].mesh);
  const s = legSettings(brim, bed, model.bambuConfig);
  // The file's own object settings, then the brim edited in Selected object settings
  Object.assign(s.process, on[0].process ?? {}, brim === 'none' ? { brimType: 'none' } : { brimType: 'both', brimWidth: brim });
  return { id: `leg-${brim === 'none' ? 'nobrim' : 'brim5'}-${bed}C`, mesh, settings: s, params: paramsFor(s), note: `sha256 ${hash}, ${dims(mesh).join(' x ')} mm, ${mesh.indices.length / 3} triangles${others.length ? ` (alone: plate 1 also holds ${others.join(', ')})` : ''}` };
}

export function paramsFor(s: SimSettings) {
  const on = defaultOn(s);
  return defaultParams(s).filter((p) => on.has(p.key));
}

/** a box split into a fixed number of triangles per face, so posts of every height have the same count */
function post(w: number, d: number, h: number): MeshData {
  const m = block(w, d, h);
  return onBed(m);
}

function controlCase(id: string, mesh: MeshData, note: string, tweak?: (s: SimSettings) => void): Case {
  const s = legSettings('none');
  s.process.infill = 0.15; // solid-ish controls
  tweak?.(s);
  return { id, mesh, settings: s, params: paramsFor(s), note: `${note}, ${dims(mesh).join(' x ')} mm, ${mesh.indices.length / 3} triangles` };
}

export function controls(): Case[] {
  const mixed: MeshData = (() => {
    const a = block(30, 30, 10), b = block(8, 8, 80);
    const nA = a.positions.length / 3;
    const pos = new Float32Array(a.positions.length + b.positions.length);
    pos.set(a.positions); pos.set(b.positions.map((v, i) => (i % 3 === 0 ? v + 40 : v)), a.positions.length);
    const idx = new Uint32Array(a.indices.length + b.indices.length);
    idx.set(a.indices); idx.set(b.indices.map((v) => v + nA), a.indices.length);
    const parts = new Uint32Array(idx.length / 3); parts.fill(1, a.indices.length / 3);
    return onBed({ positions: pos, indices: idx, parts });
  })();
  return [
    controlCase('post-8x8x30', post(8, 8, 30), 'post'),
    controlCase('post-8x8x120', post(8, 8, 120), 'post'),
    controlCase('post-8x8x180', post(8, 8, 180), 'post'),
    controlCase('post-16x16x30', post(16, 16, 30), 'equal-volume control for the 120 mm post'),
    controlCase('plate-150x150x3', onBed(plate()), 'wide plate'),
    controlCase('mixed-2-parts', mixed, 'mixed plate, per-object overrides', (s) => {
      s.process.byPart = [{ brimType: 'outer', brimWidth: 4 }, { brimType: 'none', infill: 0.4 }];
    }),
  ];
}

export function caseById(id: string): Case {
  if (id === 'gridfinity') {
    const mesh = gridfinityBin();
    const printer = findPrinter('X1 Carbon')!;
    const settings = buildSettings(printer.id, 'Bambu ABS @BBL X1C', printer.defaultProcess, 'textured_pei');
    return { id, mesh, settings, params: paramsFor(settings), note: `Gridfinity bin, ${dims(mesh).join(' x ')} mm, ${mesh.indices.length / 3} triangles` };
  }
  const m = /^leg-(nobrim|brim5)(?:-(\d+)C)?$/.exec(id);
  if (m) return legShell(m[1] === 'nobrim' ? 'none' : 5, m[2] ? +m[2] : 55);
  const c = controls().find((x) => x.id === id);
  if (!c) throw new Error(`unknown case ${id}`);
  return c;
}
