import { bedSurfaceTemp, coolDownBed } from './thermal';
import type { Metrics, ObjectProcess, OptimizeResult, ParamKey, ParamSpec, QuickBed, RemovalAdvice, RemovalPoint, SensitivityEntry, SimSettings } from './types';
import { mechanicsKey } from './warp';

// Settings the optimizer / sensitivity sweep may change.

// Search costs in score units. A large shell gained 0.087 for one fewer wall,
// 0.124 for six fewer bottom layers, but only 0.005 for three fewer top layers.
// On a 150 x 150 x 3 mm plate, adding 2% infill gained just 0.013. Keep the
// first two wins, reject the marginal trades. These never enter reported scores.
const strengthCost = { wallLoops: 0.04, bottomLayers: 0.01, topLayers: 0.01, infill: 0.008 };
type StrengthKey = keyof typeof strengthCost;
const isStrength = (key: ParamKey): key is StrengthKey => key in strengthCost;
const changeCost = (key: StrengthKey, from: number[], value: number) =>
  strengthCost[key] * Math.max(...from.map(x => Math.abs(x - value)));
const processValue = (key: StrengthKey, v: number) => key === 'infill' ? v / 100 : v;

function partValues(s: SimSettings, key: StrengthKey) {
  const p = s.process;
  const values = p.byPart?.length ? p.byPart.map(obj => obj[key] ?? p[key]) : [p[key]];
  return key === 'infill' ? values.map(v => Math.round(v * 100)) : values;
}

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
    // As with brim, the largest value represents the unchanged (possibly mixed) plate.
    case 'wallLoops': case 'bottomLayers': case 'topLayers': case 'infill':
      return Math.max(...partValues(s, key));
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
    // A width change keeps explicit inner/combined edges. Auto and bare parts get an outer brim.
    case 'brimWidth':
      for (const p of s.process.byPart ?? []) {
        p.brimType = resizedBrim(p.brimType ?? s.process.brimType, v);
        delete p.brimWidth;
      }
      s.process.brimType = resizedBrim(s.process.brimType, v);
      if (v > 0) s.process.brimWidth = v;
      break;
    case 'wallLoops': case 'bottomLayers': case 'topLayers': case 'infill':
      s.process[key] = processValue(key, v);
      for (const obj of s.process.byPart ?? []) obj[key] = s.process[key];
      break;
    case 'glue': s.bed.glue = v >= 0.5; break;
  }
}

export function resizedBrim(type: SimSettings['process']['brimType'], width: number) {
  return width <= 0 ? 'none' : type === 'inner' || type === 'both' ? type : 'outer';
}

/** Apply only changed values. The caller supplies just the selected plate's objects. */
export function applySuggestion(s: SimSettings, objects: { process?: ObjectProcess }[], result: Pick<OptimizeResult, 'values' | 'baseValues'>) {
  const localBrim = objects.some(obj => obj.process);
  for (const key of Object.keys(result.values) as ParamKey[]) {
    const v = result.values[key]!;
    if (v === result.baseValues[key]) continue;
    if (isStrength(key)) {
      for (const obj of objects) obj.process = { ...obj.process, [key]: processValue(key, v) };
    } else if (key === 'brimWidth' && localBrim) {
      for (const obj of objects) {
        const brimType = resizedBrim(obj.process?.brimType ?? s.process.brimType, v);
        obj.process = { ...obj.process, brimType, brimWidth: v || obj.process?.brimWidth || s.process.brimWidth };
      }
    } else setParam(s, key, v);
  }
}

/** Plates the maker says not to use glue stick on. */
export const glueNotForPlate = (plate: SimSettings['bed']['plate']) => plate === 'supertack';

/** The keys Sensitivity and Optimize start with ticked. */
export const defaultOn = (s: SimSettings) => new Set(defaultParams(s).filter((p) => !p.offByDefault).map((p) => p.key));

/** Parameters that make sense for this printer/material, with bounds. */
export function defaultParams(s: SimSettings): ParamSpec[] {
  const m = s.material, p = s.printer;
  const plateMax = s.bed.maxTemp && s.bed.maxTemp > 0 ? s.bed.maxTemp : Infinity;
  const bedMax = Math.min(m.bedRange[1], p.bedMax ?? Infinity, plateMax);
  const out: ParamSpec[] = [
    // the material's range, but never past what this printer's bed can reach or the plate takes
    { key: 'bedTemp', label: 'Bed temperature (°C)', min: Math.min(m.bedRange[0], bedMax), max: bedMax, step: 5 },
    // The part fan is what prints overhangs, bridges and small features cleanly, so less of it trades print
    // quality for warp: Sensitivity and Optimize leave it alone unless the user ticks it.
    { key: 'fanMin', label: 'Part fan min (%)', min: 0, max: 100, step: 10, offByDefault: true },
    // keep some part cooling for overhangs and bridges: never below 30% (or the profile's own max if lower)
    { key: 'fanMax', label: 'Part fan max (%)', min: Math.min(30, s.cooling.fanMax), max: 100, step: 10, offByDefault: true },
    { key: 'closeFanFirstLayers', label: 'No fan first layers', min: 0, max: 10, step: 1, integer: true },
    { key: 'brimWidth', label: 'Brim width (mm)', min: 0, max: 15, step: 1 },
  ];
  // Bambu Lab: no glue stick on the Cool Plate SuperTack, so the search never suggests it there
  if (!glueNotForPlate(s.bed.plate)) out.push({ key: 'glue', label: 'Glue stick', min: 0, max: 1, step: 1, boolean: true });
  if (p.auxFan) out.push({ key: 'auxFan', label: 'Aux fan (%)', min: 0, max: 100, step: 10 });
  if (p.enclosed) {
    if (s.cooling.chamberFan === 'auto') out.push({ key: 'chamberAutoTemp', label: 'Chamber auto-cooling at (°C)', min: 30, max: 60, step: 5 });
    else out.push({ key: 'exhaustFan', label: 'Chamber fan (%, 0 = off)', min: 0, max: 100, step: 10 });
    out.push({ key: 'doorOpen', label: 'Door / lid open', min: 0, max: 1, step: 1, boolean: true });
  }
  if (p.chamberHeaterMax > 0) {
    out.push({ key: 'chamberTarget', label: 'Chamber heater (°C)', min: 0, max: Math.min(p.chamberHeaterMax, m.maxChamber), step: 5 });
  }
  const strength = (key: StrengthKey, label: string, floor: number, ceiling: number) => {
    const current = getParam(s, key);
    out.push({ key, label, min: Math.min(floor, current), max: Math.max(ceiling, current),
      step: 1, integer: true, offByDefault: true });
  };
  strength('wallLoops', 'Wall loops', 2, 6);
  strength('bottomLayers', 'Bottom shell layers', 3, 11);
  strength('topLayers', 'Top shell layers', 3, 11);
  strength('infill', 'Sparse infill (%)', 10, 40);
  return out;
}

/**
 * What the optimizer needs from the app: the simulations themselves, run in parallel where it can
 * (a pool of workers, each with the part loaded), and the widest auto brim a setting gives.
 */
export interface OptContext {
  /** Warm only these exact settings objects. Drop obsolete work on abort. */
  prepareChecks?(settings: SimSettings[], signal: AbortSignal): void;
  /** runs each settings in the optimizer's quick mode (no full cool-down); onEach after every one finishes */
  evaluate: ((list: SimSettings[], onEach?: () => void) => Promise<Metrics[]>) & {
    /** Start missing bed solves in spare slots, without scoring or counting a search move. */
    prepare?: (list: SimSettings[], capacity: number) => void;
  };
  /** a full run of s with a removal sweep at these bed temperatures; `signal` drops it (it then rejects) */
  sweep(s: SimSettings, temps: number[], onProgress?: (f: number) => void, signal?: AbortSignal): Promise<RemovalPoint[] | undefined>;
  /** the widest brim auto brim gives a part on this plate */
  autoBrimWidth(s: SimSettings): number;
  /** how many simulations run at once */
  parallel: number;
}

/**
 * OptContext.evaluate from two pool calls: a quick run, and a rescore of one quick run's bed solve
 * for other settings. Run each mechanicsKey once and rescore the rest, including settings with
 * different chamber controls that give the same temperature and airflow.
 */
export function reusingEvaluate(
  run: (s: SimSettings) => Promise<{ metrics: Metrics; quickBed?: QuickBed }>,
  rescore: (s: SimSettings, from: QuickBed) => Promise<Metrics>,
): OptContext['evaluate'] {
  const runs = new Map<string, Promise<{ metrics: Metrics; quickBed?: QuickBed }>>();
  let pending = 0;
  const one = async (s: SimSettings): Promise<Metrics> => {
    const key = mechanicsKey(s);
    const prior = runs.get(key);
    if (!prior) {
      const p = run(s);
      runs.set(key, p);
      pending++;
      p.then(() => { pending--; }, () => { pending--; runs.delete(key); });
      return (await p).metrics;
    }
    const r = await prior;
    return r.quickBed ? rescore(s, r.quickBed) : (await run(s)).metrics;
  };
  const evaluate: OptContext['evaluate'] = (list, onEach) =>
    Promise.all(list.map((s) => one(s).then((m) => { onEach?.(); return m; })));
  evaluate.prepare = (list, capacity) => {
    for (const s of list) {
      if (pending >= capacity) break;
      if (runs.has(mechanicsKey(s))) continue;
      // As for a failed regular run, a later request can retry it.
      void one(s).catch(() => {});
    }
  };
  return evaluate;
}

/** A setting's value as printed. With auto brim that's the widest brim auto gives a part on this plate. */
function currentValue(ctx: OptContext, s: SimSettings, key: ParamKey) {
  if (key === 'brimWidth' && (s.process.brimType === 'auto' || s.process.byPart)) return ctx.autoBrimWidth(s);
  return getParam(s, key);
}

function settingsWith(ctx: OptContext, base: SimSettings, values: Partial<Record<ParamKey, number>>): SimSettings {
  const s: SimSettings = structuredClone(base);
  // only what differs from the base: an unchanged auto brim stays auto (per part), not one width for all
  for (const [k, v] of Object.entries(values)) if (v !== currentValue(ctx, base, k as ParamKey)) setParam(s, k as ParamKey, v!);
  return s;
}

/** Scores a batch of setting values at once (in parallel), keeping the material within its comfort zone. */
async function evaluateAll(ctx: OptContext, base: SimSettings, list: Partial<Record<ParamKey, number>>[], onEach?: () => void): Promise<Metrics[]> {
  return evaluateSettings(ctx, list.map((v) => settingsWith(ctx, base, v)), onEach);
}

async function evaluateSettings(ctx: OptContext, settings: SimSettings[], onEach?: () => void): Promise<Metrics[]> {
  const ms = await ctx.evaluate(settings, onEach);
  return ms.map((m, i) => {
    const s = settings[i];
    let penalty = 0;
    if (m.chamberTemp > s.material.maxChamber) penalty += 0.2 * (m.chamberTemp - s.material.maxChamber);
    return { ...m, score: m.score + penalty };
  });
}

/**
 * A brim isn't free: it takes cleaning off and can leave a mark on the bottom edge. The search adds
 * this much to the score per mm of brim, so it widens one only while each mm buys at least that much
 * (0.025 of peel risk, say): a brim as wide as it pays for, not as wide as the range allows.
 */
export const BRIM_COST_PER_MM = 0.05;

/**
 * Nor is a hotter bed: the bottom runs closer to the plastic's softening point (elephant's foot, PETG
 * fusing to a coated plate), and the part comes off more arched (goose plate 2 in PETG: 0.13 mm flat at
 * 60 °C, 0.36 mm at 85 °C). The search adds this much to the score per °C it raises the bed above the
 * current setting, so it raises it only while each degree takes at least 1% off the peel risk (the score
 * counts peel risk twice). Lowering the bed costs nothing.
 */
export const BED_COST_PER_C = 0.02;

/**
 * `byMechanics`: the optimizer's early removal sweep is kept through rounds that only change glue stick
 * or brim (it comes out the same for those). false drops it on any change, as before: the switch back
 * for comparisons (scripts/perf).
 */
export const earlySweep = { byMechanics: true };

/** Progress: the fraction done, and a line saying what is running ("12 of 21 simulations done"). */
export type OptProgress = (f: number, status: string) => void;

export async function sensitivity(ctx: OptContext, base: SimSettings, params: ParamSpec[], onProgress?: OptProgress) {
  // every run is independent: the baseline plus each setting at its two ends, all in one batch
  const ends = params.map((p) => ({ p, cur: currentValue(ctx, base, p.key), lowV: p.boolean ? 0 : p.min, highV: p.boolean ? 1 : p.max }));
  const list: Partial<Record<ParamKey, number>>[] = [{}];
  const at = (v: number, cur: number, key: ParamKey) => (v === cur ? 0 : list.push({ [key]: v }) - 1);
  const idx = ends.map((e) => ({ lo: at(e.lowV, e.cur, e.p.key), hi: at(e.highV, e.cur, e.p.key) }));
  let done = 0;
  const status = () => `${done} / ${list.length} simulations done`;
  onProgress?.(0, status());
  const ms = await evaluateAll(ctx, base, list, () => { done++; onProgress?.(done / list.length, status()); });
  const baseline = ms[0];
  const entries: SensitivityEntry[] = ends.map((e, i) => {
    const lo = ms[idx[i].lo], hi = ms[idx[i].hi];
    return {
      key: e.p.key, label: e.p.label, base: e.cur,
      low: { value: e.lowV, score: lo.score, lift: lo.maxLiftOnBed, flat: lo.flatnessAfter },
      high: { value: e.highV, score: hi.score, lift: hi.maxLiftOnBed, flat: hi.flatnessAfter },
    };
  });
  entries.sort((a, b) => Math.abs(b.high.score - b.low.score) - Math.abs(a.high.score - a.low.score));
  return { baseline, entries };
}

/**
 * Pattern search with step halving, run a round at a time so a round's runs go in parallel: every
 * setting one step either way at once, then, if several helped, those moves together. The best of
 * all of them is the next start; when nothing helps, the steps halve until they can't.
 */
export async function optimize(ctx: OptContext, base: SimSettings, params: ParamSpec[], maxEvals: number, onProgress?: OptProgress): Promise<OptimizeResult> {
  type Vals = Partial<Record<ParamKey, number>>;
  const baseValues: Vals = {};
  for (const p of params) baseValues[p.key] = currentValue(ctx, base, p.key);
  const strength = params.flatMap(({ key }) => isStrength(key) ? [{ key, from: partValues(base, key) }] : []);
  // Larger searches can exhaust the budget. Leave room for ranking and the
  // removal sweep, without changing the legacy search when these are unticked.
  if (strength.length) maxEvals = Math.max(1, maxEvals - params.length - 1);
  let evals = 0;
  let round = 1;
  const report = () => onProgress?.(0.75 * Math.min(1, evals / maxEvals), `${evals} / up to ${maxEvals} simulations done · search round ${round}`);
  report();
  const run = (list: Vals[]) => evaluateAll(ctx, base, list, () => { evals++; report(); });
  let bestV: Vals = { ...baseValues };
  // On a mixed plate charge the largest change to any object. Returning to
  // the base value restores the original mix, so that move costs nothing.
  const bed0 = baseValues.bedTemp ?? base.temps.bed;
  const cost = (m: Metrics, v: Vals) => {
    let total = m.score + BRIM_COST_PER_MM * (v.brimWidth ?? 0) + BED_COST_PER_C * Math.max(0, (v.bedTemp ?? bed0) - bed0);
    for (const { key, from } of strength) {
      if (v[key] !== baseValues[key]) total += changeCost(key, from, v[key]!);
    }
    return total;
  };
  // the current settings are scored in the first round's batch, alongside the first moves
  let baseline: Metrics | null = null;
  let best = { score: Infinity } as Metrics;
  const history: OptimizeResult['history'] = [];
  const steps = new Map<ParamKey, number>();
  for (const p of params) steps.set(p.key, p.boolean ? 1 : Math.max(p.step, (p.max - p.min) / 4));
  const clampQ = (p: ParamSpec, v: number) => {
    if (p.boolean) return v >= 0.5 ? 1 : 0;
    // A plate limit need not be a multiple of the search step.
    const rounded = p.integer ? Math.round(v) : Math.round(v / p.step) * p.step;
    return Math.min(p.max, Math.max(p.min, rounded));
  };
  const key = (v: Vals) => JSON.stringify(params.map((p) => v[p.key]));
  const seen = new Set<string>([key(bestV)]);
  // settings that changed nothing at all in the first round (an aux fan the part never sees, a chamber
  // auto-cooling point it never reaches): not worth a run in every round after
  const inert = new Set<ParamKey>();
  // The removal sweep (the last step) needs only the final settings, and the search mostly finds them a
  // round or two before it ends: the rounds after that only check smaller steps. So from the second
  // round on, queue a likely sweep behind the batch and drop it if it doesn't match the winner.
  // A sweep is a quick run with samples during cooldown. It uses the same initial chamber state
  // and keeps the part bonded, so the same mechanicsKey also gives the same removal points.
  type SweepRun = { key: string; s: SimSettings; run: Promise<RemovalPoint[] | undefined>; abort: AbortController; f: number; onF?: () => void };
  const sweepKey = (v: Vals) => (earlySweep.byMechanics ? mechanicsKey(settingsWith(ctx, base, v)) : key(v));
  const startSweep = (v: Vals): SweepRun => {
    const s = settingsWith(ctx, base, v), abort = new AbortController();
    const sw: SweepRun = { key: sweepKey(v), s, abort, f: 0, run: Promise.resolve(undefined) };
    sw.run = ctx.sweep(s, removalTemps(s), (f) => { sw.f = f; sw.onF?.(); }, abort.signal);
    sw.run.catch(() => {}); // dropped, or cancelled: whoever awaits it hears of a cancel
    return sw;
  };
  let early: SweepRun | null = null;
  // Unticked strengths stay constant throughout the search. Apply the
  // probes to the whole winning plate, including glue and per-part brims.
  const probes = defaultParams(base).flatMap(({ key, min }) => {
    if (!isStrength(key) || key in baseValues) return [];
    const from = partValues(base, key);
    const current = Math.max(...from);
    if (current <= min) return [];
    const mid = Math.floor((current + min) / 2);
    return (mid > min ? [mid, min] : [min]).map(tested =>
      ({ key, current, tested, cost: changeCost(key, from, tested) }));
  });
  const probeSettings = (winner: SimSettings) => probes.map(p => settingsWith(ctx, winner, { [p.key]: p.tested }));
  let prediction: { settings: SimSettings[]; abort: AbortController } | undefined;
  let wonCombination = false;
  let refining = false;
  const dropEarly = () => { early?.abort.abort(); early = null; };
  for (; evals < maxEvals; round++) {
    report();
    // one step either way for every setting, from the best so far
    const moves: { p: ParamSpec; v: Vals }[] = [];
    for (const p of params) {
      if (inert.has(p.key)) continue;
      const cur = bestV[p.key]!, st = steps.get(p.key)!;
      for (const c0 of p.boolean ? [1 - cur] : [cur - st, cur + st]) {
        const c = clampQ(p, c0);
        const v = { ...bestV, [p.key]: c };
        if (c === cur || seen.has(key(v))) continue;
        seen.add(key(v));
        moves.push({ p, v });
      }
    }
    const room = maxEvals - evals - (baseline ? 0 : 1);
    if (moves.length > room) moves.length = Math.max(0, room);
    const batch = run([...(baseline ? [] : [{}]), ...moves.map((m) => m.v)]);
    // If one upward move already reaches the bed limit, the search can't
    // continue past it. Try that sweep while the first batch runs. Count
    // distinct solves, since several moves can share a worker's bed solve.
    if (round === 1 && earlySweep.byMechanics && ctx.evaluate.prepare) {
      const hot = moves.find(({ p, v }) => p.key === 'bedTemp' && v.bedTemp === p.max && p.max > bed0);
      if (hot && new Set([bestV, ...moves.map(m => m.v)].map(sweepKey)).size < ctx.parallel)
        early = startSweep(hot.v);
    }
    // Keep a prediction only if it won or the next batch actually tries it.
    if (round === 2 && early && early.key !== sweepKey(bestV) && !moves.some(m => sweepKey(m.v) === early?.key)) dropEarly();
    if (round > 1 && !early) early = startSweep(bestV);
    // Once the coarse search stalls, queue missing ranking solves behind
    // refinement. The final ranking still scores the actual winning settings.
    if (refining && ctx.evaluate.prepare) {
      ctx.evaluate.prepare(params.filter(p => bestV[p.key] !== baseValues[p.key])
        .map(p => settingsWith(ctx, base, { ...bestV, [p.key]: baseValues[p.key] })), ctx.parallel - 1);
    }
    // A winning combination is a poor predictor while several controls
    // are still moving. After a miss, wait for refinement to try again.
    if (ctx.prepareChecks && ctx.parallel > 1 && probes.length && !prediction && (refining || (round === 3 && !wonCombination))) {
      prediction = { settings: probeSettings(settingsWith(ctx, base, bestV)), abort: new AbortController() };
      ctx.prepareChecks(prediction.settings, prediction.abort.signal);
    }
    const ms = await batch;
    if (!baseline) {
      baseline = best = ms.shift()!;
      history.push({ score: best.score, values: { ...bestV } });
      const same = (m: Metrics) => m.score === baseline!.score && m.flatnessAfter === baseline!.flatnessAfter && m.maxLiftOnBed === baseline!.maxLiftOnBed;
      for (const p of params) {
        const mine = ms.filter((_, i) => moves[i].p === p);
        if (mine.length && mine.every(same)) inert.add(p.key);
      }
    }
    // each setting's best move, if it beat the best so far
    const better = new Map<ParamKey, { v: Vals; m: Metrics }>();
    const bestCost = cost(best, bestV);
    moves.forEach((mv, i) => {
      if (!(cost(ms[i], mv.v) < bestCost - 1e-4)) return;
      const b = better.get(mv.p.key);
      if (!b || cost(ms[i], mv.v) < cost(b.m, b.v)) better.set(mv.p.key, { v: mv.v, m: ms[i] });
    });
    let roundBest = [...better.values()].sort((a, b) => cost(a.m, a.v) - cost(b.m, b.v))[0];
    if (roundBest && better.size > 1 && evals < maxEvals) {
      // several settings helped on their own: try the best two, three, ... of them together, at once
      const ranked = [...better.entries()].sort((a, b) => cost(a[1].m, a[1].v) - cost(b[1].m, b[1].v));
      const combos: Vals[] = [];
      const addCombo = (v: Vals) => {
        const id = key(v);
        if (!seen.has(id)) { seen.add(id); combos.push(v); }
      };
      for (let k = 2; k <= ranked.length && combos.length < Math.max(1, ctx.parallel) && evals + combos.length < maxEvals; k++) {
        const v = { ...bestV };
        for (const [k2, b] of ranked.slice(0, k)) v[k2] = b.v[k2];
        addCombo(v);
      }
      // Keep the ordinary combination for the bed sweep.
      const combo = combos.at(-1);
      const spare = combos.length < ctx.parallel;
      if (round === 1 && combo && (spare || ctx.parallel < 6) && evals + combos.length < maxEvals) {
        // A full batch can stop before the last helpful change. Include them
        // all in the extra run, except a last-ranked fan delay.
        const limits = { ...(spare ? combo : bestV) };
        const delayLast = ranked.at(-1)?.[0] === 'closeFanFirstLayers';
        if (!spare) {
          for (const [k, b] of ranked) limits[k] = b.v[k];
          if (delayLast) limits.closeFanFirstLayers = bestV.closeFanFirstLayers;
        }
        let extended = false;
        for (const { key: fan, min, max } of params) {
          if (fan !== 'auxFan' && fan !== 'exhaustFan' && fan !== 'fanMin' && fan !== 'fanMax') continue;
          if (limits[fan] === bestV[fan]) continue;
          const limit = limits[fan]! < bestV[fan]! ? min : max;
          if (limits[fan] !== limit) extended = true;
          limits[fan] = limit;
        }
        // The last move can change the fan delay for no gain once the fans
        // are off. As with ordinary combinations, prefer the smaller change
        // on a tie, but always reserve space for the full combination.
        if (delayLast && !seen.has(key(limits)) &&
            combos.length + 1 < ctx.parallel && evals + combos.length + 1 < maxEvals) {
          addCombo({ ...limits, closeFanFirstLayers: bestV.closeFanFirstLayers });
        }
        if (spare || extended) addCombo(limits);
      }
      const combined = combos.length ? run(combos) : Promise.resolve([]);
      // The first combinations often leave workers idle. If bed temperature
      // helped, try the sweep one more step in that direction alongside the
      // largest combination. This never adds a move to the search.
      const bed = params.find(p => p.key === 'bedTemp');
      if (round === 1 && !early && earlySweep.byMechanics && combos.length < ctx.parallel &&
          combo?.bedTemp != null && combo.bedTemp !== bed0 && bed && evals + combos.length < maxEvals) {
        const next = clampQ(bed, combo.bedTemp + Math.sign(combo.bedTemp - bed0) * steps.get(bed.key)!);
        if (next !== combo.bedTemp) early = startSweep({ ...combo, bedTemp: next });
      }
      const cm = await combined;
      // a combination must beat the best single move by as much as a move must beat the start: one that
      // only ties it (a setting that no longer matters once the others moved) is no change worth suggesting
      cm.forEach((m, i) => { if (cost(m, combos[i]) < cost(roundBest!.m, roundBest!.v) - 1e-4) roundBest = { v: combos[i], m }; });
    }
    if (roundBest) {
      wonCombination = params.filter(p => bestV[p.key] !== roundBest.v[p.key]).length > 1;
      prediction?.abort.abort();
      prediction = undefined;
      best = roundBest.m; bestV = roundBest.v;
      history.push({ score: best.score, values: { ...bestV } });
      if (round > 1 && early && early.key !== sweepKey(bestV)) dropEarly();
      continue;
    }
    // nothing helped: refine the steps and keep going while any can still shrink
    if (early && early.key !== sweepKey(bestV)) dropEarly();
    refining = true;
    let any = false;
    for (const p of params) {
      if (p.boolean) continue;
      const st = steps.get(p.key)!;
      if (st / 2 >= p.step) { steps.set(p.key, st / 2); any = true; }
    }
    if (!any) break;
  }
  if (!baseline) baseline = best = (await run([{}]))[0];
  // Rank the changes: from the suggestion, put each changed setting back on its own and see how much worse it gets.
  const changed = params.filter((p) => bestV[p.key] !== baseValues[p.key]);
  const impact: Vals = {};
  const checks = changed.length + probes.length;
  let k = 0;
  const status = probes.length ? 'Ranking changes and testing unticked settings' : 'Ranking the suggested changes';
  const ranking = () => onProgress?.(0.75 + 0.05 * k / checks, `${status}: ${k} / ${checks} simulations done`);
  if (checks) ranking();
  // and with those settings, when to take the part off the plate: one long run that needs nothing from
  // the ranking, so it goes to the pool first (if it isn't running already) and the ranking's runs share
  // the other workers meanwhile
  if (early && early.key !== sweepKey(bestV)) dropEarly();
  const sw = early ?? startSweep(bestV);
  const sBest = settingsWith(ctx, base, bestV);
  const sweepStatus = 'Last step: when to take it off (one full simulation)';
  let rankingDone = !checks;
  const sweepProgress = () => onProgress?.(0.8 + 0.2 * sw.f, sweepStatus);
  sw.onF = () => { if (rankingDone) sweepProgress(); };
  const done = () => { k++; ranking(); };
  const [back, testedMetrics] = await Promise.all([
    changed.length ? evaluateAll(ctx, base, changed.map(p => ({ ...bestV, [p.key]: baseValues[p.key]! })), done) : [],
    probes.length ? evaluateSettings(ctx, prediction?.settings ?? probeSettings(sBest), done) : [],
  ]);
  changed.forEach((p, i) => { impact[p.key] = back[i].score - best.score; });
  // Prefer the largest net benefit, but display the actual score drop.
  const winners = new Map<StrengthKey, { current: number; tested: number; gain: number; net: number }>();
  probes.forEach(({ key, current, tested, cost }, i) => {
    const gain = best.score - testedMetrics[i].score;
    const net = gain - cost;
    if (net > (winners.get(key)?.net ?? 0.005)) winners.set(key, { current, tested, gain, net });
  });
  const suggestions = Array.from(winners, ([key, { current, tested, gain }]) => ({ key, current, tested, gain }));
  evals += checks;
  rankingDone = true;
  sweepProgress();
  const sweep = await sw.run;
  evals++;
  const removal = sweep?.length ? removalAdvice(sweep, sBest) : undefined;
  return { baseline, best, values: bestV, baseValues, evaluations: evals, history, impact, removal, suggestions, suggestionRuns: probes.length };
}

/** The longest the advice will have you wait after the print for the bed to cool, s. */
export const REMOVAL_MAX_WAIT = 2 * 3600;

/**
 * Bed temperatures to try taking the part off at: as the print ends, then every 5 °C (10 °C over a
 * wide span) down to as cold as the bed gets within REMOVAL_MAX_WAIT.
 */
export function removalTemps(s: SimSettings): number[] {
  const hot = bedSurfaceTemp(s);
  const cold = Math.ceil(coolDownBed(s, REMOVAL_MAX_WAIT) + 0.2);
  if (!(hot > cold + 1)) return [hot];
  const step = hot - cold > 35 ? 10 : 5;
  const out = [hot];
  for (let t = Math.floor((hot - 1) / step) * step; t > cold + 1; t -= step) out.push(t);
  out.push(cold);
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
  return { points: pts, kind, from, to, best, tolerance, nowToo: from > 0 && good(0), printBedC: s.temps.bed };
}
