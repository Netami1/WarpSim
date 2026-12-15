// The settings the sensitivity study and the refit vary, and how: each in steps of its own natural size.
// A 'log' setting moves by a factor (one step = x STEP_LOG), a 'lin' one by a fixed amount; θ = 0 is WarpSim's
// default, so a point in the study is a vector of steps, and turns into overrides with toOverrides().
// Left out on purpose: when the part is taken off (removeBedC, removeMin: what the user did, a fact of each print,
// not a property of the model), numerical settings (creepSubsteps, bondShear), coolGrip (0 by default, a switch) and
// the aux fan (off in every scanned print).
import { buildSettings } from '../../src/io/bambu';
import type { Overrides } from '../fit-core';

export interface Param { name: string; group: 'calib' | 'ASA' | 'PLA' | 'PETG' | 'ABS'; key: string; kind: 'log' | 'lin'; step: number; base: number; lo: number; hi: number }
export const STEP_LOG = 1.25;

const calib = buildSettings('H2D', 'Bambu ASA @BBL H2D 0.4 nozzle', '0.20mm Standard @BBL H2D', 'textured_pei').calib as unknown as Record<string, number>;
const FIL: Record<string, string> = { ASA: 'Bambu ASA @BBL H2D 0.4 nozzle', PLA: 'Bambu PLA Basic @BBL H2D', PETG: 'Bambu PETG Basic @BBL H2D 0.4 nozzle', ABS: 'Bambu ABS @BBL H2D' };
const mats = Object.fromEntries(Object.entries(FIL).map(([k, f]) => [k, buildSettings('H2D', f, '0.20mm Standard @BBL H2D', 'textured_pei').material as unknown as Record<string, number>]));

// [key, kind, step (factor for log, amount for lin), steps allowed each way]
const CALIB: [string, 'log' | 'lin', number][] = [
  ['hNatural', 'log', 0], ['hFanMax', 'log', 0], ['hVent', 'log', 0], ['hBedContact', 'log', 0], ['plateResistance', 'log', 0],
  ['buildStep', 'log', 0], ['fanDecayMm', 'log', 0], ['passiveChamberGain', 'log', 0], ['adhesionScale', 'log', 0],
  ['shrinkScale', 'log', 0], ['relaxScale', 'log', 0], ['creepScale', 'log', 0], ['creepDecadeK', 'lin', 4],
  ['bedCoolMin', 'log', 0], ['chamberCoolMin', 'log', 0], ['adhesionBedPower', 'log', 0],
];
const MAT: [string, 'log' | 'lin', number][] = [
  ['cte', 'log', 0], ['tSolid', 'lin', 5], ['E', 'log', 0], ['relaxTau0', 'log', 0], ['relaxDecadeK', 'lin', 1], ['adhesion', 'log', 0],
  ['conductivity', 'log', 0], // heat through a thick plate's infill core sets its curl (plate-thickness print)
];
const SPAN = 4; // steps each way a refit may go: x/÷ 2.4 for a log setting

function make(group: Param['group'], key: string, kind: 'log' | 'lin', step: number, base: number): Param {
  const st = kind === 'log' ? STEP_LOG : step;
  return { name: group === 'calib' ? key : `${group}.${key}`, group, key, kind, step: st, base, lo: -SPAN, hi: SPAN };
}
/** Every setting the study can vary; materials only for the runs included (ABS: the drawer). */
export function allParams(materials = ['ASA', 'PLA', 'PETG']): Param[] {
  return [
    ...CALIB.map(([k, kind, st]) => make('calib', k, kind, st, calib[k])),
    ...materials.flatMap((m) => MAT.map(([k, kind, st]) => make(m as Param['group'], k, kind, st, mats[m][k]))),
  ];
}
/** Choose by name (comma-separated; a trailing * matches a prefix, e.g. "ASA.*"). */
export function pick(all: Param[], names?: string): Param[] {
  if (!names) return all;
  const want = names.split(',').map((s) => s.trim()).filter(Boolean);
  const out = all.filter((p) => want.some((w) => (w.endsWith('*') ? p.name.startsWith(w.slice(0, -1)) : p.name === w)));
  const missing = want.filter((w) => !w.endsWith('*') && !all.some((p) => p.name === w));
  if (missing.length) throw new Error(`unknown setting(s): ${missing.join(', ')}`);
  return out;
}

export const valueOf = (p: Param, theta: number) => (p.kind === 'log' ? p.base * p.step ** theta : p.base + p.step * theta);
/** A point (steps per setting) as the overrides fit-core takes, on top of `extra`. */
export function toOverrides(ps: Param[], theta: number[], extra: Overrides = {}): Overrides {
  const ov: Overrides = { calib: { ...(extra.calib ?? {}) }, mat: structuredClone(extra.mat ?? {}), proc: extra.proc, set: extra.set };
  ps.forEach((p, j) => {
    if (theta[j] === 0) return; // the default: leave it out, so equal points cache alike
    const v = +valueOf(p, theta[j]).toPrecision(6);
    if (p.group === 'calib') ov.calib![p.key] = v;
    else (ov.mat![p.group] ??= {})[p.key] = v;
  });
  if (!Object.keys(ov.calib!).length) delete ov.calib;
  if (!Object.keys(ov.mat!).length) delete ov.mat;
  if (!ov.proc) delete ov.proc;
  if (!ov.set) delete ov.set;
  return ov;
}
/** How a step reads: "x1.25" or "+5". */
export const stepText = (p: Param) => (p.kind === 'log' ? `x${p.step}` : `+${p.step}`);
