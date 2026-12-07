import { bedSurfaceTemp, coolDownBed } from './thermal';
import type { Metrics, OptimizeResult, ParamKey, ParamSpec, RemovalAdvice, RemovalPoint, SensitivityEntry, SimSettings } from './types';
import type { WarpSession } from './warp';

// Settings the optimizer / sensitivity sweep may change.

export function getParam(s: SimSettings, key: ParamKey): number {
  switch (key) {
    case 'bedTemp': return s.temps.bed;
    case 'chamberTarget': return s.temps.chamberTarget;
    case 'doorOpen': return s.cooling.doorOpen ? 1 : 0;
    case 'fanMin': return s.cooling.fanMin;
    case 'fanMax': return s.cooling.fanMax;
    case 'auxFan': return s.cooling.auxFan;
    case 'exhaustFan': return s.cooling.chamberFan === 'fixed' ? s.cooling.exhaustFan : 0;
    case 'chamberAutoTemp': return s.cooling.chamberAutoTemp;
    case 'closeFanFirstLayers': return s.cooling.closeFanFirstLayers;
    case 'brimWidth': return s.process.brimType === 'none' ? 0 : s.process.brimWidth;
    case 'infill': return Math.round(s.process.infill * 100);
    case 'glue': return s.bed.glue ? 1 : 0;
  }
}

export function setParam(s: SimSettings, key: ParamKey, v: number) {
  switch (key) {
    case 'bedTemp': s.temps.bed = v; break;
    case 'chamberTarget': s.temps.chamberTarget = v; break;
    case 'doorOpen': s.cooling.doorOpen = v >= 0.5; break;
    case 'fanMin': s.cooling.fanMin = v; if (s.cooling.fanMax < v) s.cooling.fanMax = v; break;
    case 'fanMax': s.cooling.fanMax = v; if (s.cooling.fanMin > v) s.cooling.fanMin = v; break;
    case 'auxFan': s.cooling.auxFan = v; break;
    // 0 = fan off, otherwise a fixed speed
    case 'exhaustFan': s.cooling.exhaustFan = v; s.cooling.chamberFan = v > 0 ? 'fixed' : 'off'; break;
    case 'chamberAutoTemp': s.cooling.chamberAutoTemp = v; break;
    case 'closeFanFirstLayers': s.cooling.closeFanFirstLayers = Math.round(v); break;
    // a set width (an outer brim); 0 = none. Auto brim is a type, not a width: see currentValue
    case 'brimWidth': if (v > 0) { s.process.brimType = 'outer'; s.process.brimWidth = v; } else s.process.brimType = 'none'; break;
    case 'infill': s.process.infill = v / 100; break;
    case 'glue': s.bed.glue = v >= 0.5; break;
  }
}

/** Parameters that make sense for this printer/material, with bounds. */
export function defaultParams(s: SimSettings): ParamSpec[] {
  const m = s.material, p = s.printer;
  const bedMax = Math.min(m.bedRange[1], p.bedMax ?? Infinity);
  const out: ParamSpec[] = [
    // the material's range, but never past what this printer's bed can reach
    { key: 'bedTemp', label: 'Bed temperature (°C)', min: Math.min(m.bedRange[0], bedMax), max: bedMax, step: 5 },
    { key: 'fanMin', label: 'Part fan min (%)', min: 0, max: 100, step: 10 },
    // keep some part cooling for overhangs and bridges: never below 30% (or the profile's own max if lower)
    { key: 'fanMax', label: 'Part fan max (%)', min: Math.min(30, s.cooling.fanMax), max: 100, step: 10 },
    { key: 'closeFanFirstLayers', label: 'No fan first layers', min: 0, max: 10, step: 1, integer: true },
    { key: 'brimWidth', label: 'Brim width (mm)', min: 0, max: 15, step: 1 },
    { key: 'glue', label: 'Glue stick', min: 0, max: 1, step: 1, boolean: true },
  ];
  if (p.auxFan) out.push({ key: 'auxFan', label: 'Aux fan (%)', min: 0, max: 100, step: 10 });
  if (p.enclosed) {
    if (s.cooling.chamberFan === 'auto') out.push({ key: 'chamberAutoTemp', label: 'Chamber auto-cooling at (°C)', min: 30, max: 60, step: 5 });
    else out.push({ key: 'exhaustFan', label: 'Chamber fan (%, 0 = off)', min: 0, max: 100, step: 10 });
    out.push({ key: 'doorOpen', label: 'Door / lid open', min: 0, max: 1, step: 1, boolean: true });
  }
  if (p.chamberHeaterMax > 0) {
    out.push({ key: 'chamberTarget', label: 'Chamber heater (°C)', min: 0, max: Math.min(p.chamberHeaterMax, m.maxChamber), step: 5 });
  }
  return out;
}

/** A setting's value as printed. With auto brim that's the widest brim auto gives a part on this plate. */
function currentValue(session: WarpSession, s: SimSettings, key: ParamKey) {
  if (key === 'brimWidth' && s.process.brimType === 'auto') return Math.max(0, ...session.partBrims(s).map((b) => b.width));
  return getParam(s, key);
}

function settingsWith(session: WarpSession, base: SimSettings, values: Partial<Record<ParamKey, number>>): SimSettings {
  const s: SimSettings = structuredClone(base);
  // only what differs from the base: an unchanged auto brim stays auto (per part), not one width for all
  for (const [k, v] of Object.entries(values)) if (v !== currentValue(session, base, k as ParamKey)) setParam(s, k as ParamKey, v!);
  return s;
}

function evaluate(session: WarpSession, base: SimSettings, values: Partial<Record<ParamKey, number>>): Metrics {
  const s = settingsWith(session, base, values);
  const r = session.run(s, undefined, false);
  // keep the material within its comfort zone
  let penalty = 0;
  if (r.metrics.chamberTemp > s.material.maxChamber) penalty += 0.2 * (r.metrics.chamberTemp - s.material.maxChamber);
  return { ...r.metrics, score: r.metrics.score + penalty };
}

export function sensitivity(session: WarpSession, base: SimSettings, params: ParamSpec[], onProgress?: (f: number) => void) {
  const baseline = evaluate(session, base, {});
  const entries: SensitivityEntry[] = [];
  let done = 0;
  for (const p of params) {
    const cur = currentValue(session, base, p.key);
    const lowV = p.boolean ? 0 : p.min, highV = p.boolean ? 1 : p.max;
    const lo = lowV === cur ? baseline : evaluate(session, base, { [p.key]: lowV });
    onProgress?.(++done / (2 * params.length));
    const hi = highV === cur ? baseline : evaluate(session, base, { [p.key]: highV });
    onProgress?.(++done / (2 * params.length));
    entries.push({
      key: p.key, label: p.label, base: cur,
      low: { value: lowV, score: lo.score, lift: lo.maxLiftOnBed, flat: lo.flatnessAfter },
      high: { value: highV, score: hi.score, lift: hi.maxLiftOnBed, flat: hi.flatnessAfter },
    });
  }
  entries.sort((a, b) => Math.abs(b.high.score - b.low.score) - Math.abs(a.high.score - a.low.score));
  return { baseline, entries };
}

/** Pattern search (coordinate descent with step halving) over the chosen parameters. */
export function optimize(session: WarpSession, base: SimSettings, params: ParamSpec[], maxEvals: number, onProgress?: (f: number) => void): OptimizeResult {
  const baseValues: Partial<Record<ParamKey, number>> = {};
  for (const p of params) baseValues[p.key] = currentValue(session, base, p.key);
  const baseline = evaluate(session, base, {});
  let bestV = { ...baseValues };
  let best = baseline;
  let evals = 1;
  const history = [{ score: best.score, values: { ...bestV } }];
  const steps = new Map<ParamKey, number>();
  for (const p of params) steps.set(p.key, p.boolean ? 1 : Math.max(p.step, (p.max - p.min) / 4));
  const clampQ = (p: ParamSpec, v: number) => {
    v = Math.min(p.max, Math.max(p.min, v));
    if (p.boolean) return v >= 0.5 ? 1 : 0;
    if (p.integer) return Math.round(v);
    return Math.round(v / p.step) * p.step;
  };
  let improved = true;
  while (evals < maxEvals && improved) {
    improved = false;
    for (const p of params) {
      if (evals >= maxEvals) break;
      const st = steps.get(p.key)!;
      const cur = bestV[p.key]!;
      const cands = p.boolean ? [1 - cur] : [cur - st, cur + st];
      for (const c0 of cands) {
        const c = clampQ(p, c0);
        if (c === cur) continue;
        const vals = { ...bestV, [p.key]: c };
        const m = evaluate(session, base, vals);
        evals++;
        onProgress?.(0.7 * Math.min(1, evals / maxEvals));
        if (m.score < best.score - 1e-4) {
          best = m; bestV = vals; improved = true;
          history.push({ score: m.score, values: { ...vals } });
          break;
        }
      }
    }
    if (!improved) {
      // refine steps and keep going while any can still shrink
      let any = false;
      for (const p of params) {
        if (p.boolean) continue;
        const st = steps.get(p.key)!;
        if (st / 2 >= p.step) { steps.set(p.key, st / 2); any = true; }
      }
      improved = any;
    }
  }
  // Rank the changes: from the suggestion, put each changed setting back on its own and see how much worse it gets.
  const changed = params.filter((p) => bestV[p.key] !== baseValues[p.key]);
  const impact: Partial<Record<ParamKey, number>> = {};
  changed.forEach((p, i) => {
    impact[p.key] = evaluate(session, base, { ...bestV, [p.key]: baseValues[p.key]! }).score - best.score;
    evals++;
    onProgress?.(0.7 + 0.1 * ((i + 1) / changed.length));
  });
  // and with those settings, when to take the part off the plate
  const sBest = settingsWith(session, base, bestV);
  const sweep = session.run(sBest, (_stage, f) => onProgress?.(0.8 + 0.2 * f), false, removalTemps(sBest)).removal;
  evals++;
  const removal = sweep?.length ? removalAdvice(sweep, sBest) : undefined;
  return { baseline, best, values: bestV, baseValues, evaluations: evals, history, impact, removal };
}

/** The longest the advice will have you wait after the print for the bed to cool, s. */
export const REMOVAL_MAX_WAIT = 2 * 3600;

/**
 * Bed temperatures to try taking the part off at: as the print ends, then every 5 °C (10 °C over a
 * wide span) down to as cold as the bed gets within REMOVAL_MAX_WAIT, and the calibration's own.
 */
export function removalTemps(s: SimSettings): number[] {
  const hot = bedSurfaceTemp(s);
  const cold = Math.ceil(coolDownBed(s, REMOVAL_MAX_WAIT) + 0.2);
  if (!(hot > cold + 1)) return [hot];
  const step = hot - cold > 35 ? 10 : 5;
  const out = [hot];
  for (let t = Math.floor((hot - 1) / step) * step; t > cold + 1; t -= step) out.push(t);
  out.push(cold);
  const usual = s.calib.removeBedC;
  if (usual > cold && usual < hot && out.every((t) => Math.abs(t - usual) > 1)) out.push(usual);
  return out.sort((a, b) => b - a);
}

/**
 * Pick when to take the part off from a removal sweep (warmest first). "Good enough" is within
 * max(0.03 mm, 15%) of the least warp the sweep found: waiting on for less than that isn't worth it,
 * so the advice names the warmest temperature from which every colder one is good enough.
 */
export function removalAdvice(points: RemovalPoint[], s: SimSettings): RemovalAdvice {
  const pts = [...points].sort((a, b) => a.coolTime - b.coolTime);
  let best = 0;
  pts.forEach((p, i) => { if (p.flatnessAfter < pts[best].flatnessAfter - 1e-9) best = i; });
  const tolerance = Math.max(0.03, 0.15 * pts[best].flatnessAfter);
  const good = (i: number) => pts[i].flatnessAfter <= pts[best].flatnessAfter + tolerance;
  let from = best, to = best;
  while (from > 0 && good(from - 1)) from--;
  while (to < pts.length - 1 && good(to + 1)) to++;
  const last = pts.length - 1;
  const kind = from === 0 && to === last ? 'any' : to === last ? 'wait' : from === 0 ? 'early' : 'window';
  return { points: pts, kind, from, to, best, tolerance, nowToo: from > 0 && good(0), printBedC: s.temps.bed, usualBedC: s.calib.removeBedC };
}
