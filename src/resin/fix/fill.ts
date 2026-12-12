// Filling a suction cup in: for a cup auto-fix cannot vent (its floor is too thick to drill and every wall too thick
// to drill sideways), the empty region it closes is cured solid instead, layer by layer, from its floor up to the
// layer where it opens to the vat. Each layer's region is grown one pixel into the walls around it (never into
// other empty space), so the fill overlaps the part on any screen, and its outline is traced along the pixel edges
// and simplified by under half a pixel. Layers with the same outline share one slab.
import type { Grid, Runs } from '../layerscan';
import type { Shape } from './shapes';

/** Most layers, and most resin (mm³), a fill may take: past these the cup is a design matter, not a fix. */
export const MAX_FILL_LAYERS = 400;
export const MAX_FILL_VOLUME = 2000;

export interface Spans { row: number[]; x0: number[]; x1: number[] }

/** How many layers a cup's `members` ((layer, hole) pairs) span. */
export function memberLayers(members: number[]): number {
  const ks = new Set<number>();
  for (let o = 0; o < members.length; o += 2) ks.add(members[o]);
  return ks.size;
}

/**
 * The slabs that fill a cup: `members` its (layer, hole) pairs, `solid(k)` a layer's cured runs, `hole(k, h)` the
 * runs of hole h of layer k. Null with the reason when it should not be filled.
 */
export function cupFill(g: Grid, members: number[], solid: (k: number) => Runs, hole: (k: number, h: number) => Spans): { shapes: Shape[]; volume: number } | { why: string } {
  // how deep first: a cup too deep to fill has not had its layers fetched (layersNeeded)
  const deep = memberLayers(members);
  if (deep > MAX_FILL_LAYERS) return { why: `it is ${deep} layers deep, too deep to fill in` };
  const byK = new Map<number, Spans[]>();
  for (let o = 0; o < members.length; o += 2) { const k = members[o]; (byK.get(k) ?? byK.set(k, []).get(k)!).push(hole(k, members[o + 1])); }
  const h = g.layerHeight, px2 = g.pitch * g.pitch, ks = [...byK.keys()].sort((a, b) => a - b);
  let volume = 0;
  for (const k of ks) for (const sp of byK.get(k)!) for (let q = 0; q < sp.row.length; q++) volume += (sp.x1[q] - sp.x0[q] + 1) * px2 * h;
  if (volume > MAX_FILL_VOLUME) return { why: `filling it would take ${Math.round(volume)} mm³ of resin` };
  const shapes: Shape[] = [];
  let prevKey = '', prev: Shape[] = [], prevK = -2;
  for (const k of ks) {
    const r = layerFill(g, byK.get(k)!, solid(k));
    if ('why' in r) return r;
    const z0 = g.z0 + k * h, z1 = g.z0 + (k + 1) * h;
    if (r.key === prevKey && k === prevK + 1) { for (const s of prev) if (s.t === 'slab') s.z1 = z1; }
    else {
      // the first layer reaches half a layer into the floor under it (solid there), so the fill joins it
      const lo = k === ks[0] ? z0 - 0.5 * h : z0;
      prev = r.loops.map((pts) => ({ t: 'slab', pts, z0: lo, z1 } as Shape));
      shapes.push(...prev);
    }
    prevKey = r.key; prevK = k;
  }
  return { shapes, volume };
}

/** One layer's fill: the outlines (x, y pairs, mm) of the cup's holes grown a pixel into the walls. */
function layerFill(g: Grid, holes: Spans[], R: Runs): { loops: number[][]; key: string } | { why: string } {
  let i0 = Infinity, i1 = -Infinity, j0 = Infinity, j1 = -Infinity;
  for (const sp of holes) for (let q = 0; q < sp.row.length; q++) { i0 = Math.min(i0, sp.x0[q]); i1 = Math.max(i1, sp.x1[q]); j0 = Math.min(j0, sp.row[q]); j1 = Math.max(j1, sp.row[q]); }
  if (!Number.isFinite(i0)) return { loops: [], key: '' };
  // a box with a margin of two pixels: the grown fill, and room round it
  i0 -= 2; j0 -= 2; i1 += 2; j1 += 2;
  const W = i1 - i0 + 1, H = j1 - j0 + 1, S = new Uint8Array(W * H), B = new Uint8Array(W * H);
  for (let j = Math.max(0, j0); j <= Math.min(R.start.length - 2, j1); j++)
    for (let q = R.start[j]; q < R.start[j + 1]; q++)
      for (let i = Math.max(i0, R.x0[q]); i <= Math.min(i1, R.x1[q]); i++) S[(j - j0) * W + i - i0] = 1;
  for (const sp of holes) for (let q = 0; q < sp.row.length; q++) for (let i = sp.x0[q]; i <= sp.x1[q]; i++) B[(sp.row[q] - j0) * W + i - i0] = 1;
  // grow a pixel into the solid around it
  const G = B.slice();
  for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
    const o = y * W + x;
    if (B[o] || !S[o]) continue;
    if (B[o - 1] || B[o + 1] || B[o - W] || B[o + W] || B[o - W - 1] || B[o - W + 1] || B[o + W - 1] || B[o + W + 1]) G[o] = 1;
  }
  // what the fill rings (a post standing in the cup) is filled over too, unless it is empty: an open channel
  // through the cup would be plugged
  const out = new Uint8Array(W * H), st: number[] = [];
  for (let x = 0; x < W; x++) { st.push(x, (H - 1) * W + x); }
  for (let y = 0; y < H; y++) { st.push(y * W, y * W + W - 1); }
  while (st.length) {
    const o = st.pop()!;
    if (out[o] || G[o]) continue;
    out[o] = 1;
    const x = o % W, y = (o - x) / W;
    if (x > 0) st.push(o - 1);
    if (x < W - 1) st.push(o + 1);
    if (y > 0) st.push(o - W);
    if (y < H - 1) st.push(o + W);
  }
  for (let o = 0; o < W * H; o++) if (!G[o] && !out[o]) {
    if (!S[o]) return { why: 'an open channel runs through it' };
    G[o] = 1;
  }
  const loops = trace(G, W, H).map((L) => simplify(L, 0.5).flatMap(([x, y]) => [g.origin[0] + (x + i0) * g.pitch, g.origin[1] + (y + j0) * g.pitch]));
  // two hashes of the bitmap: layers with the same outline share a slab
  let h1 = 2166136261, h2 = 5381, n = 0;
  for (let o = 0; o < G.length; o++) if (G[o]) { n++; h1 = Math.imul(h1 ^ o, 16777619); h2 = (Math.imul(h2, 33) + o) | 0; }
  return { loops, key: `${i0},${j0},${W},${H},${n},${h1},${h2}` };
}

/**
 * The outer outlines of a bitmap (no holes in it), along the pixel edges, anticlockwise (y up), as vertex
 * corners in pixel units. Pixels touching only at a corner make separate loops (each walk turns left there).
 */
export function trace(B: Uint8Array, W: number, H: number): [number, number][][] {
  const at = (x: number, y: number) => x >= 0 && y >= 0 && x < W && y < H && B[y * W + x] === 1;
  // directed edges, inside on the left: start corner → its outgoing directions (0 +x, 1 +y, 2 −x, 3 −y)
  const out = new Map<number, number[]>(), V = W + 1, key = (x: number, y: number) => y * V + x;
  const add = (x: number, y: number, d: number) => { const k = key(x, y); (out.get(k) ?? out.set(k, []).get(k)!).push(d); };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    if (!at(x, y)) continue;
    if (!at(x, y - 1)) add(x, y, 0);
    if (!at(x + 1, y)) add(x + 1, y, 1);
    if (!at(x, y + 1)) add(x + 1, y + 1, 2);
    if (!at(x - 1, y)) add(x, y + 1, 3);
  }
  const DX = [1, 0, -1, 0], DY = [0, 1, 0, -1], loops: [number, number][][] = [];
  for (const [k0, ds] of out) {
    while (ds.length) {
      let x = k0 % V, y = (k0 - x) / V, d = ds.pop()!;
      const sx = x, sy = y, L: [number, number][] = [];
      for (let guard = 0; guard < 4 * V * (H + 1) + 8; guard++) {
        L.push([x, y]);
        x += DX[d]; y += DY[d];
        if (x === sx && y === sy) break;
        const opts = out.get(key(x, y));
        if (!opts || !opts.length) break;
        // turn left if that edge is there, else straight, else right
        let pick = -1;
        for (const nd of [(d + 1) % 4, d, (d + 3) % 4]) { const i = opts.indexOf(nd); if (i >= 0) { pick = i; break; } }
        if (pick < 0) pick = 0;
        d = opts.splice(pick, 1)[0];
      }
      if (L.length >= 4) loops.push(L);
    }
  }
  // outer loops only: anticlockwise (holes were filled before)
  return loops.filter((L) => area(L) > 0);
}

const area = (L: [number, number][]) => {
  let a = 0;
  for (let i = 0; i < L.length; i++) { const p = L[i], q = L[(i + 1) % L.length]; a += p[0] * q[1] - q[0] * p[1]; }
  return a / 2;
};

/** A closed loop simplified (Douglas–Peucker) to within tol of it, corners on collinear runs dropped first. */
export function simplify(L: [number, number][], tol: number): [number, number][] {
  const n = L.length;
  if (n <= 4) return L;
  // split at the vertex farthest from the first, then simplify both chains
  let far = 0, fd = -1;
  for (let i = 1; i < n; i++) { const d = (L[i][0] - L[0][0]) ** 2 + (L[i][1] - L[0][1]) ** 2; if (d > fd) { fd = d; far = i; } }
  const keep = new Uint8Array(n);
  keep[0] = keep[far] = 1;
  const dp = (a: number, b: number) => {
    // chain a → b going forward round the loop
    const pts: number[] = [];
    for (let i = (a + 1) % n; i !== b; i = (i + 1) % n) pts.push(i);
    const stack: [number, number, number[]][] = [[a, b, pts]];
    while (stack.length) {
      const [s, e, mid] = stack.pop()!;
      if (!mid.length) continue;
      const [ax, ay] = L[s], [bx, by] = L[e], dx = bx - ax, dy = by - ay, len = Math.hypot(dx, dy) || 1;
      let best = -1, bd = -1, bi = -1;
      mid.forEach((i, m) => { const d = Math.abs((L[i][0] - ax) * dy - (L[i][1] - ay) * dx) / len; if (d > bd) { bd = d; best = i; bi = m; } });
      if (bd <= tol) continue;
      keep[best] = 1;
      stack.push([s, best, mid.slice(0, bi)], [best, e, mid.slice(bi + 1)]);
    }
  };
  dp(0, far); dp(far, 0);
  const out = L.filter((_, i) => keep[i]);
  return out.length >= 3 ? out : L;
}
