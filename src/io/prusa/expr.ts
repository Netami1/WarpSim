// The condition language of PrusaSlicer presets, for both generations:
//  2.x  compatible_printers_condition = printer_notes=~/.*PRINTER_MODEL_MK4.*/ and nozzle_diameter[0]==0.4
//  3.x  condition: printer.base_model=~/(COREONE|MK4)/ and tool.nozzle_diameter == 0.4
// Operators: or/||, and/&&, not/!, == != < > <= >=, =~ and !~ (a regex that must match the whole
// string, as PrusaSlicer's std::regex_match does), + - * /, parentheses, `any_<list>(expr)`.
// A variable that is not defined makes the whole condition fail to evaluate (PrusaSlicer then
// treats the preset as not matching), so `evaluate` throws and `test` answers false.

export type Value = number | string | boolean | RegExp | null;
export type Vars = (name: string) => Value | undefined;
export interface Scope { vars: Vars; lists?: Record<string, Vars[]> }

type Node =
  | { t: 'lit'; v: Value }
  | { t: 'var'; name: string; index?: number }
  | { t: 'un'; op: '!' | '-' | '+'; e: Node }
  | { t: 'bin'; op: string; l: Node; r: Node }
  | { t: 'call'; name: string; args: Node[] };

type Tok = { k: 'num'; v: number } | { k: 'str'; v: string } | { k: 're'; v: string } | { k: 'id'; v: string } | { k: 'op'; v: string };

const OPS = ['==', '!=', '<=', '>=', '=~', '!~', '&&', '||', '<', '>', '!', '+', '-', '*', '/', '(', ')', ',', '[', ']'];

function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  let i = 0;
  // a '/' starts a regex only right after =~ or !~; elsewhere it divides
  const regexNext = () => { const p = out[out.length - 1]; return p?.k === 'op' && (p.v === '=~' || p.v === '!~'); };
  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { i++; continue; }
    if (c === '"' || c === "'") {
      let s = '';
      i++;
      while (i < src.length && src[i] !== c) { if (src[i] === '\\' && i + 1 < src.length) i++; s += src[i++]; }
      i++;
      out.push({ k: 'str', v: s });
      continue;
    }
    if (c === '/' && regexNext()) {
      let s = '';
      i++;
      while (i < src.length && src[i] !== '/') { if (src[i] === '\\' && i + 1 < src.length) { s += src[i++]; } s += src[i++]; }
      i++;
      out.push({ k: 're', v: s });
      continue;
    }
    const n = /^(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?/.exec(src.slice(i));
    if (n) { out.push({ k: 'num', v: parseFloat(n[0]) }); i += n[0].length; continue; }
    const id = /^[A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*/.exec(src.slice(i));
    if (id) { out.push({ k: 'id', v: id[0] }); i += id[0].length; continue; }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new Error(`Unexpected "${c}" in condition`);
    out.push({ k: 'op', v: op });
    i += op.length;
  }
  return out;
}

const cache = new Map<string, Node>();
export function parse(src: string): Node {
  const hit = cache.get(src);
  if (hit) return hit;
  const toks = tokenize(src);
  let p = 0;
  const peek = () => toks[p];
  const isOp = (v: string) => peek()?.k === 'op' && peek().v === v;
  const isKw = (v: string) => peek()?.k === 'id' && peek().v === v;
  const expect = (v: string) => { if (!isOp(v)) throw new Error(`Expected "${v}" in condition`); p++; };
  const or = (): Node => { let l = and(); while (isOp('||') || isKw('or')) { p++; l = { t: 'bin', op: '||', l, r: and() }; } return l; };
  const and = (): Node => { let l = eq(); while (isOp('&&') || isKw('and')) { p++; l = { t: 'bin', op: '&&', l, r: eq() }; } return l; };
  const eq = (): Node => { let l = rel(); while (isOp('==') || isOp('!=')) { const op = String(toks[p++].v); l = { t: 'bin', op, l, r: rel() }; } return l; };
  const rel = (): Node => {
    let l = add();
    for (;;) {
      if (isOp('<=') || isOp('>=') || isOp('<') || isOp('>')) { const op = String(toks[p++].v); l = { t: 'bin', op, l, r: add() }; continue; }
      if (isOp('=~') || isOp('!~')) {
        const op = String(toks[p++].v);
        const re = toks[p++];
        if (re?.k !== 're') throw new Error('Expected a /regex/ in condition');
        const m: Node = { t: 'bin', op: '=~', l, r: { t: 'lit', v: new RegExp(`^(?:${re.v})$`, 's') } };
        l = op === '!~' ? { t: 'un', op: '!', e: m } : m;
        continue;
      }
      return l;
    }
  };
  const add = (): Node => { let l = mul(); while (isOp('+') || isOp('-')) { const op = String(toks[p++].v); l = { t: 'bin', op, l, r: mul() }; } return l; };
  const mul = (): Node => { let l = unary(); while (isOp('*') || isOp('/')) { const op = String(toks[p++].v); l = { t: 'bin', op, l, r: unary() }; } return l; };
  const unary = (): Node => {
    if (isOp('!') || isKw('not')) { p++; return { t: 'un', op: '!', e: unary() }; }
    if (isOp('-') || isOp('+')) { const op = String(toks[p++].v) as '-' | '+'; return { t: 'un', op, e: unary() }; }
    return factor();
  };
  const factor = (): Node => {
    const t = toks[p++];
    if (!t) throw new Error('Unexpected end of condition');
    if (t.k === 'num' || t.k === 'str') return { t: 'lit', v: t.v };
    if (t.k === 're') return { t: 'lit', v: new RegExp(`^(?:${t.v})$`, 's') };
    if (t.k === 'op' && t.v === '(') { const e = or(); expect(')'); return e; }
    if (t.k === 'id') {
      if (t.v === 'true' || t.v === 'false') return { t: 'lit', v: t.v === 'true' };
      if (isOp('(')) {
        p++;
        const args: Node[] = [];
        if (!isOp(')')) { do { args.push(or()); } while (isOp(',') && ++p); }
        expect(')');
        return { t: 'call', name: t.v, args };
      }
      if (isOp('[')) {
        p++;
        const ix = toks[p++];
        if (ix?.k !== 'num') throw new Error('Expected an index in condition');
        expect(']');
        return { t: 'var', name: t.v, index: ix.v };
      }
      return { t: 'var', name: t.v };
    }
    throw new Error(`Unexpected "${t.v}" in condition`);
  };
  const e = or();
  if (p < toks.length) throw new Error(`Unexpected "${toks[p].v}" in condition`);
  cache.set(src, e);
  return e;
}

const asNum = (v: Value): number | undefined => {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(+v)) return +v;
  return undefined;
};
const truthy = (v: Value) => (typeof v === 'string' ? v !== '' && v !== '0' && v !== 'false' : !!v);
/** 2.x config values are all strings, so "0.4" == 0.4 and "1" == true compare as numbers. */
function same(a: Value, b: Value) {
  if (typeof a === typeof b) return a === b;
  const x = asNum(a), y = asNum(b);
  return x !== undefined && y !== undefined && Math.abs(x - y) < 1e-9;
}
function order(a: Value, b: Value) {
  const x = asNum(a), y = asNum(b);
  if (x !== undefined && y !== undefined) return x - y;
  return String(a).localeCompare(String(b));
}

function lookup(scope: Scope, inner: Vars[], name: string): Value {
  for (let i = inner.length - 1; i >= 0; i--) { const v = inner[i](name); if (v !== undefined) return v; }
  const v = scope.vars(name);
  if (v === undefined) throw new Error(`Unknown variable "${name}"`);
  return v;
}

function ev(n: Node, scope: Scope, inner: Vars[]): Value {
  switch (n.t) {
    case 'lit': return n.v;
    case 'var': {
      const v = lookup(scope, inner, n.name);
      if (n.index === undefined) return v;
      // 2.x vectors arrive as "0.4,0.4" (or arrays from 3.x)
      const items = Array.isArray(v) ? v : String(v ?? '').split(',');
      const it = items[n.index];
      if (it === undefined) throw new Error(`Index ${n.index} out of range for "${n.name}"`);
      return typeof it === 'string' ? it.trim() : it;
    }
    case 'un': {
      const v = ev(n.e, scope, inner);
      if (n.op === '!') return !truthy(v);
      const x = asNum(v);
      if (x === undefined) throw new Error('Not a number');
      return n.op === '-' ? -x : x;
    }
    case 'call': {
      const m = /^any_(.+)$/.exec(n.name);
      const list = m ? scope.lists?.[m[1]] : undefined;
      if (!list || n.args.length !== 1) throw new Error(`Unknown function "${n.name}"`);
      return list.some((el) => truthy(ev(n.args[0], scope, [...inner, el])));
    }
    case 'bin': {
      const l = ev(n.l, scope, inner);
      switch (n.op) {
        case '&&': return truthy(l) && truthy(ev(n.r, scope, inner));
        case '||': return truthy(l) || truthy(ev(n.r, scope, inner));
      }
      const r = ev(n.r, scope, inner);
      switch (n.op) {
        case '==': return same(l, r);
        case '!=': return !same(l, r);
        case '<': return order(l, r) < 0;
        case '>': return order(l, r) > 0;
        case '<=': return order(l, r) <= 0;
        case '>=': return order(l, r) >= 0;
        case '=~': return (r as RegExp).test(String(l ?? ''));
      }
      const x = asNum(l), y = asNum(r);
      if (x === undefined || y === undefined) throw new Error('Not a number');
      return n.op === '+' ? x + y : n.op === '-' ? x - y : n.op === '*' ? x * y : x / y;
    }
  }
}

/** Evaluates a condition; throws on a syntax error or an unknown variable. */
export function evaluate(src: string, scope: Scope): boolean {
  return truthy(ev(parse(src), scope, []));
}
/** Same, false where it cannot be evaluated (as PrusaSlicer treats such a preset). */
export function test(src: string, scope: Scope): boolean {
  try { return evaluate(src, scope); } catch { return false; }
}
/** Variables from a flat object (2.x: a resolved printer preset). */
export const varsOf = (o: Record<string, unknown>): Vars => (name) => {
  const v = o[name];
  return v === undefined ? undefined : Array.isArray(v) ? (v as Value[]).join(',') : (v as Value);
};
