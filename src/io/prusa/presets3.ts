// PrusaSlicer 3 presets (3.0 preview builds keep them in a data folder of their own, PrusaSlicer3-dev;
// a release will use PrusaSlicer3). The format is new: YAML files of preset *trees*.
//
//   presets/local/<repo>/<Vendor>/vendor.yaml       printer, tool (nozzle), sheet definitions and
//                                                    their feature defaults
//   presets/local/<repo>/<Vendor>/preset-*.yaml     system presets (the copy the updater keeps)
//   presets/user/<repo>/<Vendor>/<kind>-<name>.yaml user presets, same format, inheriting system ids
// (the app's own copy of the system presets is <install>/resources/presets/<repo>/<Vendor>/).
//
// A preset is a node: `values`, `features`, `inherits` (ids of other top-level nodes, applied first),
// `unconditional_inherits` (any node, all its ancestors' values without their conditions), and
// `variants`, child nodes with a `condition` such as `printer.model == "MINI" and
// tool.nozzle_diameter == 0.4`. Variants are first-match (a switch) unless `match_mode: all_matches`.
// A preset exists for a printer when its tree yields a public name (non-empty, not "*…*") under that
// printer's hardware. This is a port of PrusaSlicer's PresetCollectionEvaluator; the hardware is each
// printer of the vendor with its plain 0.4 mm nozzle on each of its tools, no MMU, and a smooth and a
// textured PEI sheet (the filament bed temperatures may depend on the sheet). Tool print presets
// (`kind: tool_print`, per-nozzle and per-layer-height speeds, shells and widths) are merged into the
// print presets they belong to.

import { parseAllDocuments } from 'yaml';
import type { PresetKind, RawFile } from '../profiles';
import { test, type Value, type Vars } from './expr';
import { BY_PRINT, DIALECT, PROCESSES } from './keys';

type Raw = Record<string, unknown>;
interface PNode {
  id?: string; name?: string; condition?: string; match_mode?: string;
  inherits?: string[]; unconditional_inherits?: string[];
  values?: Raw; features?: Raw; variants?: PNode[];
}
interface Root extends PNode { kind: string; origin: 'system' | 'user' }
interface Ctx { id: string; name: string; all: boolean; values: Raw; features: Raw }

/** What one YAML file of a PrusaSlicer 3 bundle holds, before evaluation. */
export interface Prusa3File {
  bundle: string; vendorFile: boolean; origin: 'system' | 'user'; docs: Raw[];
  /** from an install's resources/presets (the app's own copy) rather than the data folder */
  fromInstall?: boolean;
}

/** Reads one file; `bundle` is "<repo>/<Vendor>" (the two folders above it). */
export function readPrusa3(path: string, text: string, origin: 'system' | 'user', slim: (d: Raw) => Raw): Prusa3File | null {
  const parts = path.replace(/\\/g, '/').split('/');
  const file = parts[parts.length - 1];
  const bundle = parts.slice(-3, -1).join('/');
  const docs: Raw[] = [];
  for (const d of parseAllDocuments(text)) {
    if (d.errors.length) continue;
    const js = d.toJS({ maxAliasCount: -1 }) as Raw | null;
    if (js && typeof js === 'object' && typeof js.kind === 'string') docs.push(file === 'vendor.yaml' ? js : slimNode(js, slim));
  }
  return docs.length ? { bundle, vendorFile: file === 'vendor.yaml', origin, docs, fromInstall: /(^|\/)resources\/presets\//.test(path.replace(/\\/g, '/')) } : null;
}
/** Drops unused values (g-code, …) all through a preset tree. */
function slimNode(n: Raw, slim: (d: Raw) => Raw): Raw {
  const o: Raw = { ...n };
  if (n.values && typeof n.values === 'object') o.values = slim(n.values as Raw);
  if (Array.isArray(n.variants)) o.variants = n.variants.map((v) => slimNode(v as Raw, slim));
  return o;
}

// ------------------------------------------------------------------ evaluation

/** derive_name: the child's base name, its own @tags not in the parent's, then the parent's tags. */
export function deriveName(name: string, parent: string) {
  if (!name) return parent;
  const tags = (s: string) => s.split('@').slice(1);
  const pt = tags(parent);
  let out = name.split('@')[0];
  for (const t of tags(name)) if (!pt.includes(t)) out += '@' + t;
  for (const t of pt) out += '@' + t;
  return out;
}
/** The name shown: up to the first "@" (spaces before it dropped). */
export function shortName(name: string) {
  const i = name.indexOf('@');
  return i <= 0 ? name : name.slice(0, i).trimEnd();
}
const isPublic = (name: string) => !!name && !name.startsWith('*');
const list = (v: unknown) => (Array.isArray(v) ? v.map(String) : v === undefined || v === null ? [] : [String(v)]);
const same = (a: Ctx, b: Ctx) => a.id === b.id && a.name === b.name && a.all === b.all
  && JSON.stringify(a.values) === JSON.stringify(b.values) && JSON.stringify(a.features) === JSON.stringify(b.features);
const dedupe = (l: Ctx[]) => l.filter((c, i) => l.findIndex((d) => same(c, d)) === i);

class Collection {
  private byId = new Map<string, PNode[]>();
  constructor(readonly roots: Root[]) {
    const walk = (n: PNode, path: PNode[]) => {
      const id = n.id || n.name;
      if (id && !this.byId.has(id)) this.byId.set(id, path);
      for (const v of n.variants ?? []) walk(v, [...path, v]);
    };
    for (const r of roots) walk(r, [r]);
  }
  private named(id: string) {
    const p = this.byId.get(id);
    if (!p) throw new Error(`Preset with id '${id}' not found`);
    return p;
  }
  /** All public presets of the collection under these hardware variables. */
  evaluate(vars: Vars, lists: Record<string, Vars[]>): (Ctx & { origin: Root['origin'] })[] {
    const out: (Ctx & { origin: Root['origin'] })[] = [];
    for (const r of this.roots) {
      try {
        for (const c of this.node(r, [{ id: '', name: '', all: false, values: {}, features: {} }], vars, lists, true, false)) {
          if (isPublic(c.name)) out.push({ ...c, origin: r.origin });
        }
      } catch { /* PrusaSlicer logs and skips a preset that fails to evaluate */ }
    }
    return out;
  }
  private cond(src: string, vars: Vars, lists: Record<string, Vars[]>) { return test(src, { vars, lists }); }
  private node(n: PNode, parents: Ctx[], vars: Vars, lists: Record<string, Vars[]>, downstream: boolean, skipCond: boolean): Ctx[] {
    if (!skipCond && n.condition && !this.cond(n.condition, vars, lists)) return [];
    let ret = parents.map((c) => ({ ...c, values: { ...c.values }, features: { ...c.features } }));
    for (const inh of list(n.inherits)) {
      const path = this.named(inh);
      if (path.length !== 1) throw new Error('Only IDs of top-level nodes can be used in `inherits`');
      // a node's own condition replaces the condition of what it inherits
      ret = this.node(path[0], ret, vars, lists, true, skipCond || !!n.condition);
      if (!ret.length) return [];
    }
    const uncValues: Raw = {}, uncFeatures: Raw = {};
    for (const unc of list(n.unconditional_inherits)) {
      for (const p of this.named(unc)) {
        const c = this.node(p, ret, vars, lists, false, true)[0];
        if (c) { Object.assign(uncValues, c.values); Object.assign(uncFeatures, c.features); }
      }
    }
    for (const c of ret) {
      if (n.id) c.id = deriveName(n.id, c.id);
      if (n.name !== undefined && n.name !== null) c.name = deriveName(String(n.name), c.name);
      if (n.match_mode) c.all = n.match_mode === 'all_matches';
      if (n.name && !n.id) c.id = deriveName(String(n.name), c.id);
      Object.assign(c.values, uncValues, n.values ?? {});
      Object.assign(c.features, uncFeatures, n.features ?? {});
    }
    if (!downstream) return dedupe(ret);

    const firstOnly = ret.every((c) => !c.all);
    let conditional = 0, unconditional = 0;
    const vctx: Ctx[] = [];
    for (const v of n.variants ?? []) {
      if (v.condition) {
        conditional++;
        if (unconditional) throw new Error('Node with condition comes AFTER node without condition');
        if (!this.cond(v.condition, vars, lists)) continue;
      } else {
        unconditional++;
        if (conditional && unconditional !== 1) throw new Error('Only one node without condition is allowed');
      }
      vctx.push(...this.node(v, [{ id: '', name: '', all: !firstOnly, values: {}, features: {} }], vars, lists, true, true));
      if (v.condition && firstOnly) break;
    }
    if (!vctx.length) return dedupe(ret);
    const product: Ctx[] = [];
    for (const c of ret) {
      for (const v of vctx) {
        product.push({
          id: v.id ? deriveName(v.id, c.id) : c.id,
          name: v.name ? deriveName(v.name, c.name) : c.name,
          all: v.all,
          values: { ...c.values, ...v.values },
          features: { ...c.features, ...v.features },
        });
      }
    }
    return dedupe(product);
  }
}

// ------------------------------------------------------------------ hardware

const defaults = (defs: unknown): Raw => {
  const o: Raw = {};
  if (defs && typeof defs === 'object') for (const [k, v] of Object.entries(defs as Raw)) o[k] = v && typeof v === 'object' && 'default' in (v as Raw) ? (v as Raw).default : v;
  return o;
};
const prefixed = (prefix: string, o: Raw, into: Map<string, Value>) => { for (const [k, v] of Object.entries(o)) into.set(prefix + k, v as Value); };
const varsFrom = (...maps: Map<string, Value>[]): Vars => (name) => { for (let i = maps.length - 1; i >= 0; i--) if (maps[i].has(name)) return maps[i].get(name); return undefined; };

interface Bundle {
  vendor: Raw; printers: Raw[]; tools: Raw[]; sheets: Raw[]; kinds: Map<string, Collection>;
  /** the print.* variables the filament presets' conditions test */
  filamentPrintVars: string[];
  /** the print.* variables the tool print presets' conditions test */
  toolPrintVars: string[];
}

/** Every `print.<name>` a condition in these preset trees tests. */
function printVarsTested(nodes: unknown[]): string[] {
  const found = new Set<string>();
  const walk = (n: unknown) => {
    if (Array.isArray(n)) { n.forEach(walk); return; }
    if (!n || typeof n !== 'object') return;
    const o = n as Raw;
    if (typeof o.condition === 'string') for (const m of o.condition.matchAll(/\bprint\.([A-Za-z_]\w*)/g)) found.add('print.' + m[1]);
    if (o.variants) walk(o.variants);
  };
  walk(nodes);
  return [...found].sort();
}

function makeBundle(files: Prusa3File[]): Bundle | null {
  const vf = files.find((f) => f.vendorFile);
  if (!vf) return null;
  const vendor = vf.docs.find((d) => d.kind === 'vendor') ?? {};
  const roots = new Map<string, Root[]>();
  for (const f of files) {
    if (f.vendorFile) continue;
    for (const d of f.docs) {
      const kind = String(d.kind);
      if (!roots.has(kind)) roots.set(kind, []);
      roots.get(kind)!.push({ ...(d as PNode), kind, origin: f.origin });
    }
  }
  const kinds = new Map<string, Collection>();
  for (const [k, r] of roots) kinds.set(k, new Collection(r));
  const of = (kind: string) => vf.docs.filter((d) => d.kind === kind && (d.technology ?? 'FFF') === 'FFF');
  return {
    vendor, printers: of('printer'), tools: of('tool'), sheets: vf.docs.filter((d) => d.kind === 'sheet'), kinds,
    filamentPrintVars: printVarsTested(roots.get('filament') ?? []),
    toolPrintVars: printVarsTested(roots.get('tool_print') ?? []),
  };
}

const KIND_OUT: Record<string, PresetKind> = { printer: 'machine', print: 'process', filament: 'filament' };
const SHEETS = { smooth: 'pei_smooth', textured: 'pei_textured' };

/**
 * Evaluates every PrusaSlicer 3 bundle read from a folder into ordinary raw presets: one machine per
 * printer, and filaments and processes listing the printers they exist for. A preset that comes out
 * different for different printers is kept once per printer, as "<name> @<printer model>".
 */
export function evaluatePrusa3(files: Prusa3File[], slim: (d: Raw) => Raw): RawFile[] {
  const byBundle = new Map<string, Prusa3File[]>();
  for (const f of files) { if (!byBundle.has(f.bundle)) byBundle.set(f.bundle, []); byBundle.get(f.bundle)!.push(f); }
  const out: RawFile[] = [];
  for (const [key, group] of byBundle) {
    const b = makeBundle(group);
    if (b) out.push(...evaluateBundle(key, b, slim));
  }
  return out;
}

function evaluateBundle(key: string, b: Bundle, slim: (d: Raw) => Raw): RawFile[] {
  const vendorName = key.split('/').pop() ?? key;
  const vf = (b.vendor.features ?? {}) as Raw;
  const presetsF = (vf.presets ?? {}) as Raw;
  const sheetDefs = Object.values(SHEETS).map((t) => b.sheets.find((s) => s.type === t || s.id === t)).filter(Boolean) as Raw[];
  if (!sheetDefs.length && b.sheets.length) sheetDefs.push(b.sheets[0]);

  type Found = { printer: string; model: string; values: Raw; origin: Root['origin']; short: string };
  const machines: RawFile[] = [];
  const found: Record<'print' | 'filament', Found[]> = { print: [], filament: [] };

  for (const p of b.printers) {
    const model = (p.model ?? {}) as Raw;
    const pv = new Map<string, Value>();
    pv.set('printer.model', String(model.model ?? p.id ?? ''));
    pv.set('printer.base_model', String(model.base_model ?? model.model ?? ''));
    prefixed('printer.', { ...defaults(vf.printer), ...defaults(p.features) }, pv);
    const toolCount = Number(p.tool_count ?? 1);
    pv.set('printer.tool_count', toolCount);
    if (!pv.has('printer.multi_extruder')) pv.set('printer.multi_extruder', toolCount > 1);
    pv.set('feeder.model', ''); pv.set('feeder.base_model', ''); pv.set('feeder.single_mode', true);
    const feederVars = varsFrom(new Map([['model', ''], ['base_model', ''], ['single_mode', true]] as [string, Value][]));

    // the plain 0.4 mm nozzle this printer takes (the high-flow one if that is all it takes)
    const toolDefaults = defaults(vf.tool);
    const tools = b.tools.map((t) => ({ t, f: { ...toolDefaults, ...defaults(t.features) } }))
      .filter(({ t }) => !t.condition || test(String(t.condition), { vars: varsFrom(pv), lists: { feeder: [feederVars] } }));
    const tool = tools.find(({ f }) => Number(f.nozzle_diameter) === 0.4 && !f.nozzle_high_flow) ?? tools.find(({ f }) => Number(f.nozzle_diameter) === 0.4);
    if (!tool) continue;
    const tv = new Map<string, Value>();
    prefixed('tool.', tool.f, tv);
    const toolList = [varsFrom(new Map(Object.entries(tool.f) as [string, Value][]))];
    const lists = { tool: toolList, feeder: [feederVars] };

    const sheetVars = (s: Raw | undefined) => {
      const m = new Map<string, Value>();
      prefixed('sheet.', { ...defaults(vf.sheet), ...defaults(s?.features) }, m);
      m.set('sheet.type', String(s?.type ?? ''));
      return m;
    };
    const base = sheetVars(sheetDefs[sheetDefs.length - 1]);

    // 1. printer presets
    const printers = b.kinds.get('printer')?.evaluate(varsFrom(pv, base, tv), lists) ?? [];
    const sys = printers.find((x) => x.origin === 'system') ?? printers[0];
    if (!sys) continue;
    const pf = new Map<string, Value>();
    prefixed('printer.', { ...defaults(presetsF.printer), ...sys.features }, pf);
    // the model the presets' conditions name (MK4S, XLP, COREONE)
    const modelId = String(model.model ?? p.legacy_printer_model ?? p.id);
    const printerName = String(p.name ?? modelId);
    const firstMachine = machines.length;
    for (const x of printers) {
      if (x !== sys && x.origin === 'system') continue;
      const name = x === sys ? printerName : shortName(x.name);
      machines.push({
        kind: 'machine', system: x.origin === 'system', path: `${key}#printer:${name}`,
        data: slim({ ...x.values, name, printer_model: modelId, printer_variant: '0.4', nozzle_diameter: '0.4', instantiation: 'true', [DIALECT]: 'prusa', __vendor: vendorName }),
      });
    }

    // 2. print presets
    const allPrints = b.kinds.get('print')?.evaluate(varsFrom(pv, base, tv, pf), lists) ?? [];
    const printVarsOf = (x: (typeof allPrints)[number] | undefined) => {
      const m = new Map<string, Value>();
      prefixed('print.', { ...defaults(presetsF.print), ...(x?.features ?? {}) }, m);
      for (const [k, v] of Object.entries(x?.values ?? {})) {
        if (typeof v === 'number' || typeof v === 'boolean' || typeof v === 'string') m.set('print.' + k, v);
        else if (Array.isArray(v)) m.set('print.' + k, v.map(String).join(','));
      }
      const lh = Number(x?.values.layer_height);
      if (Number.isFinite(lh)) m.set('print.layer_height', lh);
      return m;
    };
    // 3. tool print presets, evaluated per print preset (their conditions test print.layer_height and
    // more) with the tool's variables. PrusaSlicer gives every FFF printer one per tool, single-tool
    // ones too, and the config layers them over the print: the tool's values win. It picks the one the
    // print names in default_tool_print, else the first. A printer with more than one tool drops the
    // print presets no tool print exists for (a bundle without any tool print included). All our tools
    // are the same nozzle, so tool 1's stands for every tool.
    const toolKind = b.kinds.get('tool_print');
    const needsToolPrint = toolCount > 1;
    const toolCache = new Map<string, ReturnType<Collection['evaluate']>>();
    const prints: typeof allPrints = [];
    const usable: { x: (typeof allPrints)[number]; values: Raw }[] = [];
    for (const x of allPrints) {
      let variants: ReturnType<Collection['evaluate']> = [];
      if (toolKind) {
        const vars = printVarsOf(x);
        const k = JSON.stringify(b.toolPrintVars.map((n) => vars.get(n) ?? null));
        if (!toolCache.has(k)) toolCache.set(k, toolKind.evaluate(varsFrom(pv, base, tv, pf, vars), lists));
        variants = toolCache.get(k)!;
      }
      if (needsToolPrint && !variants.length) continue;
      const def = String(x.values.default_tool_print ?? '');
      const tool = (def && variants.find((v) => shortName(v.name) === def)) || variants[0];
      const values: Raw = { ...x.values, ...tool?.values };
      delete values.default_tool_print;
      usable.push({ x, values });
    }
    // a printer left with no print preset can't be sliced in PrusaSlicer: not offered at all (rather
    // than simulated with another printer's process or generic speeds)
    if (!usable.length) { machines.splice(firstMachine); continue; }
    // a default print that was dropped: the first one left
    const usableNames = new Set(usable.map(({ x }) => shortName(x.name)));
    for (const m of machines.slice(firstMachine)) {
      if (!usableNames.has(String(m.data.default_print ?? ''))) m.data.default_print = shortName(usable[0].x.name);
    }
    for (const { x, values } of usable) {
      prints.push(x);
      found.print.push({ printer: printerName, model: modelId, values, origin: x.origin, short: shortName(x.name) });
    }
    // filaments are evaluated once per print preset in PrusaSlicer 3 (their conditions may test
    // print.layer_height or any other print value, of the print preset, not of the tool print): the
    // default print's give the preset, the others' differences are kept by print name
    const defPrint = String(sys.values.default_print ?? '');
    const print = prints.find((x) => shortName(x.name) === defPrint) ?? prints[0];
    // the default filament is a print preset setting in PrusaSlicer 3
    const sysMachine = machines.find((m) => m.data.name === printerName && m.system);
    if (sysMachine && sysMachine.data.default_material === undefined && print?.values.default_material !== undefined) sysMachine.data.default_material = print.values.default_material;

    // filaments under one print preset, once per sheet for the bed temperature on each
    const filamentsUnder = (printVars: Map<string, Value>) => {
      const perSheet = (sheetDefs.length ? sheetDefs : [undefined]).map((s) => ({
        type: String(s?.type ?? ''),
        list: b.kinds.get('filament')?.evaluate(varsFrom(pv, sheetVars(s), tv, pf, printVars), lists) ?? [],
      }));
      const out = new Map<string, { x: (typeof perSheet)[number]['list'][number]; values: Raw }>();
      for (const x of perSheet[perSheet.length - 1].list) {
        const values: Raw = { ...x.values };
        for (const s of perSheet) {
          const hit = s.list.find((y) => y.name === x.name && y.origin === x.origin);
          const bed = hit?.values.bed_temperature;
          if (bed === undefined || bed === null) continue;
          if (s.type === SHEETS.smooth) values.hot_plate_temp = String(bed);
          if (s.type === SHEETS.textured) values.textured_plate_temp = String(bed);
        }
        out.set(`${x.origin}|${x.name}`, { x, values });
      }
      return out;
    };
    const main = filamentsUnder(printVarsOf(print));
    // with filament conditions on print values: every print preset's filaments (prints that agree on
    // every print value tested share one evaluation), the default print first
    const under: { print: string; list: ReturnType<typeof filamentsUnder> }[] = [];
    if (b.filamentPrintVars.length && prints.length > 1) {
      const byKey = new Map<string, ReturnType<typeof filamentsUnder>>();
      const keyOf = (m: Map<string, Value>) => JSON.stringify(b.filamentPrintVars.map((n) => m.get(n) ?? null));
      byKey.set(keyOf(printVarsOf(print)), main);
      for (const x of [print, ...prints.filter((p) => p !== print)]) {
        const vars = printVarsOf(x);
        const k = keyOf(vars);
        if (!byKey.has(k)) byKey.set(k, filamentsUnder(vars));
        under.push({ print: shortName(x.name), list: byKey.get(k)! });
      }
    }
    const push = (x: { name: string; origin: Root['origin'] }, values: Raw) =>
      found.filament.push({ printer: printerName, model: modelId, values, origin: x.origin, short: shortName(x.name) });
    if (!under.length) for (const { x, values } of main.values()) push(x, values);
    else {
      const ids = new Set<string>();
      for (const u of under) for (const id of u.list.keys()) ids.add(id);
      for (const id of ids) {
        // the values under the default print (or the first print it exists under) give the preset;
        // the other prints' differences are kept by print name (null: not set there), and a filament
        // missing under some prints lists the ones it exists under
        const where = under.filter((u) => u.list.has(id));
        const { x, values: first } = where[0].list.get(id)!;
        const values: Raw = { ...first };
        const by: Record<string, Raw> = {};
        for (const u of where.slice(1)) {
          const v = u.list.get(id)!.values;
          const diff: Raw = {};
          for (const k of new Set([...Object.keys(first), ...Object.keys(v)])) {
            if (JSON.stringify(v[k]) !== JSON.stringify(first[k])) diff[k] = v[k] === undefined ? null : v[k];
          }
          if (Object.keys(diff).length) by[u.print] = diff;
        }
        if (Object.keys(by).length) values[BY_PRINT] = by;
        if (where.length < under.length) values[PROCESSES] = [...new Set(where.map((u) => u.print))];
        push(x, values);
      }
    }
  }

  // one preset per name, or per printer where the values differ
  const finalName = new Map<string, string>(); // `${kind}|${printer}|${short}` -> name in the library
  const presets: RawFile[] = [];
  for (const kind of ['print', 'filament'] as const) {
    const byName = new Map<string, Found[]>();
    for (const f of found[kind]) {
      const k = `${f.origin}|${f.short}`;
      if (!byName.has(k)) byName.set(k, []);
      byName.get(k)!.push(f);
    }
    for (const list of byName.values()) {
      const groups = new Map<string, Found[]>();
      for (const f of list) {
        const g = JSON.stringify(f.values);
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g)!.push(f);
      }
      // the same for every printer: one preset; else one per printer, "<name> @<model>" (as Bambu
      // Studio names its presets "@BBL X1C")
      const parts = groups.size === 1 ? [[...groups.values()][0]] : list.map((x) => [x]);
      for (const g of parts) {
        const f0 = g[0];
        const name = groups.size === 1 ? f0.short : `${f0.short} @${f0.model}`;
        for (const x of g) finalName.set(`${kind}|${x.printer}|${x.short}`, name);
        presets.push({
          kind: KIND_OUT[kind], system: f0.origin === 'system', path: `${key}#${kind}:${name}`,
          data: slim({ ...f0.values, name, instantiation: 'true', compatible_printers: [...new Set(g.map((x) => x.printer))], [DIALECT]: 'prusa', __vendor: vendorName }),
        });
      }
    }
  }
  // the printer defaults name presets by their short names
  for (const m of machines) {
    const printer = String(m.data.name);
    const dp = finalName.get(`print|${printer}|${String(m.data.default_print ?? '')}`);
    if (dp) m.data.default_print = dp;
    const dm = finalName.get(`filament|${printer}|${String(m.data.default_material ?? '')}`);
    if (dm) m.data.default_material = dm;
  }
  return [...machines, ...presets];
}
