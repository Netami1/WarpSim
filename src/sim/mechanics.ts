import { brickMatrices, pcg } from './fem';
import { addDiag, buildMultigrid, diagOf, type BlockOp } from './multigrid';
import type { VoxelModel } from './voxelize';
import type { Section } from './moments';

// Builds the FE system on the voxel grid and solves
//  (1) the part bonded to the bed at the end of the print, with bonds that let go when the peel
//      force exceeds the local adhesion capacity (iterated until stable), and
//  (2) the free part after removal and cool-down (3-2-1 constraints per connected body).

export interface FEModel {
  nNodes: number;
  /** grid node index per FE node */
  nodeGrid: Int32Array;
  /** 8 FE nodes per element (= voxel) */
  elemNodes: Int32Array;
  /** neighbour FE node for each of 27 slots per node, -1 = none */
  slotNbr: Int32Array;
  /** bottom (z = 0) FE nodes */
  bottom: Int32Array;
  /** tributary first-layer area and brim area per bottom node (the brim's as much as holds: brimHold) */
  bottomArea: Float64Array;
  brimArea: Float64Array;
  /** length of part outline with a brim per bottom node, mm: the brim holds the part only through this join */
  brimEdge: Float64Array;
  /** x, y of bottom nodes (for flatness fitting) */
  bottomXY: Float64Array;
  /** component id per FE node */
  nodeComp: Int32Array;
  nComp: number;
  /** grid coordinates per node and node-grid dims/spacing (for multigrid) */
  nodeIJK: Int32Array;
  dims: number[];
  spacing: number[];
}

/**
 * How much of a brim actually holds the part down. A brim is one thin layer: when the part's edge pulls
 * up, the brim nearest it takes the load and the far side of a wide brim hardly any, so its hold
 * levels off with width (most of it is in the first BRIM_HOLD_LENGTH mm), and per mm² it holds
 * BRIM_EFF as well as the part's own first layer.
 */
export const BRIM_HOLD_LENGTH = 5;
export const BRIM_EFF = 0.6;
/** a brim of width w (mm) holds like a bonded strip this wide (mm) */
export function brimHold(w: number) {
  return w > 0 ? BRIM_EFF * BRIM_HOLD_LENGTH * (1 - Math.exp(-w / BRIM_HOLD_LENGTH)) : 0;
}
/**
 * The join between brim and part: the brim touches the part only along the first layer's edge, across
 * the slicer's brim gap (0.1 mm by default, so it snaps off clean), a partial weld that is loaded in peel.
 * It can pass on at most this stress over the first layer's height: past that, the part tears off its
 * brim and a wider brim doesn't help (a strong bond, PETG on PEI say, gets there with a few mm of brim).
 */
export const BRIM_JOINT_MPA = 8;

// local corner offsets in the order used by brickMatrices
const CORNER = [[0, 0, 0], [1, 0, 0], [1, 1, 0], [0, 1, 0], [0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]];

/** `brimAt(e)`: the brim width (mm) around bottom voxel e's part, 0 = none. */
export function buildFEModel(vm: VoxelModel, brimAt: (e: number) => number): FEModel {
  const { nx, ny, dx } = vm.grid;
  const NX = nx + 1, NY = ny + 1;
  const n = vm.voxels.length;
  const used = new Map<number, number>();
  const gridIds: number[] = [];
  for (let v = 0; v < n; v++) {
    for (const [a, b, c] of CORNER) gridIds.push(vm.vi[v] + a + NX * (vm.vj[v] + b + NY * (vm.vk[v] + c)));
  }
  const sorted = Array.from(new Set(gridIds)).sort((p, q) => p - q);
  sorted.forEach((g, i) => used.set(g, i));
  const nNodes = sorted.length;
  const nodeGrid = Int32Array.from(sorted);
  const elemNodes = new Int32Array(8 * n);
  for (let i = 0; i < gridIds.length; i++) elemNodes[i] = used.get(gridIds[i])!;

  const slotNbr = new Int32Array(27 * nNodes).fill(-1);
  for (let e = 0; e < n; e++) {
    for (let a = 0; a < 8; a++) {
      const A = elemNodes[8 * e + a];
      for (let b = 0; b < 8; b++) {
        const s = (CORNER[b][0] - CORNER[a][0] + 1) + 3 * (CORNER[b][1] - CORNER[a][1] + 1) + 9 * (CORNER[b][2] - CORNER[a][2] + 1);
        slotNbr[27 * A + s] = elemNodes[8 * e + b];
      }
    }
  }

  // bottom nodes, tributary areas, brim
  const bottomIdx = new Map<number, number>();
  const bList: number[] = [];
  const bArea: number[] = [];
  const brim: number[] = [], brimEdge: number[] = [];
  const addB = (node: number) => {
    let b = bottomIdx.get(node);
    if (b === undefined) { b = bList.length; bottomIdx.set(node, b); bList.push(node); bArea.push(0); brim.push(0); brimEdge.push(0); }
    return b;
  };
  for (let e = 0; e < n; e++) {
    if (vm.vk[e] !== 0) continue;
    const ids = [0, 1, 2, 3].map((c) => addB(elemNodes[8 * e + c]));
    for (const b of ids) bArea[b] += (vm.occ[e] * dx * dx) / 4; // a voxel at the outline stands on its share
    const brimWidth = brimAt(e);
    if (brimWidth > 0) {
      // edges of this bottom face that lie on the part outline get brim area
      const edges: [number, number, number][] = [[0, 0, 3], [1, 1, 2], [2, 0, 1], [3, 3, 2]]; // dir -x,+x,-y,+y
      for (const [d, c0, c1] of edges) {
        if (vm.nbr[6 * e + d] >= 0) continue;
        const a = brimHold(brimWidth) * dx / 2;
        brim[ids[c0]] += a; brim[ids[c1]] += a;
        brimEdge[ids[c0]] += dx / 2; brimEdge[ids[c1]] += dx / 2;
      }
    }
  }
  const bottom = Int32Array.from(bList);
  const bottomXY = new Float64Array(2 * bottom.length);
  for (let b = 0; b < bottom.length; b++) {
    const g = nodeGrid[bottom[b]];
    bottomXY[2 * b] = (g % NX) * dx;
    bottomXY[2 * b + 1] = (Math.floor(g / NX) % NY) * dx;
  }
  const nodeComp = new Int32Array(nNodes);
  for (let e = 0; e < n; e++) for (let a = 0; a < 8; a++) nodeComp[elemNodes[8 * e + a]] = vm.comp[e];

  const nodeIJK = new Int32Array(3 * nNodes);
  for (let i = 0; i < nNodes; i++) {
    const g = nodeGrid[i];
    nodeIJK[3 * i] = g % NX; nodeIJK[3 * i + 1] = Math.floor(g / NX) % NY; nodeIJK[3 * i + 2] = Math.floor(g / (NX * NY));
  }
  return {
    nNodes, nodeGrid, elemNodes, slotNbr, bottom,
    bottomArea: Float64Array.from(bArea), brimArea: Float64Array.from(brim), brimEdge: Float64Array.from(brimEdge),
    bottomXY, nodeComp, nComp: vm.nComp,
    nodeIJK, dims: [NX, NY, vm.grid.nz + 1], spacing: [dx, dx, vm.grid.dz],
  };
}

/**
 * Assemble K (27 blocks per node, see BlockOp) and the eigenstrain load for per-element modulus E, isotropic eigenstrain `eig`
 * and, optionally, an in-plane eigenstrain (εxx, εyy, γxy per element) on top of it.
 */
export function assemble(fe: FEModel, dx: number, dz: number, nu: number, E: Float64Array, eig: Float64Array, plane?: Float64Array, section?: Section) {
  const { K: Ke, f: fe0, fPlane } = brickMatrices(dx, dx, dz, nu);
  const nN = fe.nNodes;
  const blocks = new Float64Array(27 * 9 * nN);
  const load = new Float64Array(3 * nN);
  const nE = E.length;
  // The XY-averaged in-plane strain is B0 u + z B1 u. B0 has signed
  // derivatives 1/(4 dx), B1 multiplies each column by its face sign.
  // Replace just this plane-stress energy in the uniform Wilson brick.
  // The transverse, shear and nonuniform XY terms are unchanged.
  const g = (1 - nu) / 2, scale = dz / (16 * (1 - nu * nu));
  for (let e = 0; e < nE; e++) {
    const Ee = E[e];
    const m = section ? section.first[e] : 0;
    const delta = section ? section.secondDelta[e] : 0;
    let xx = 0, yy = 0, xy = 0;
    if (section) {
      const i = 3 * e;
      const ex = m * (eig[e] + (plane?.[i] ?? 0)) + section.cov[i];
      const ey = m * (eig[e] + (plane?.[i + 1] ?? 0)) + section.cov[i + 1];
      const f = Ee * scale * 4 * dx;
      xx = f * (ex + nu * ey); yy = f * (ey + nu * ex);
      xy = f * g * (m * (plane?.[i + 2] ?? 0) + section.cov[i + 2]);
    }
    for (let a = 0; a < 8; a++) {
      const NA = fe.elemNodes[8 * e + a];
      const ax = 2 * CORNER[a][0] - 1, ay = 2 * CORNER[a][1] - 1, az = a < 4 ? -1 : 1;
      if (section) {
        load[3 * NA] += az * (ax * xx + ay * xy);
        load[3 * NA + 1] += az * (ay * yy + ax * xy);
      }
      for (let c = 0; c < 3; c++) {
        let f = eig[e] * fe0[3 * a + c];
        if (plane) f += plane[3 * e] * fPlane[0][3 * a + c] + plane[3 * e + 1] * fPlane[1][3 * a + c] + plane[3 * e + 2] * fPlane[2][3 * a + c];
        load[3 * NA + c] += Ee * f;
      }
      for (let b = 0; b < 8; b++) {
        const s = (CORNER[b][0] - CORNER[a][0] + 1) + 3 * (CORNER[b][1] - CORNER[a][1] + 1) + 9 * (CORNER[b][2] - CORNER[a][2] + 1);
        const o = (27 * NA + s) * 9;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) blocks[o + 3 * r + c] += Ee * Ke[(3 * a + r) * 24 + 3 * b + c];
        if (section) {
          const bx = 2 * CORNER[b][0] - 1, by = 2 * CORNER[b][1] - 1, bz = b < 4 ? -1 : 1;
          const w = Ee * scale * ((az + bz) * m + az * bz * delta);
          blocks[o] += w * (ax * bx + g * ay * by);
          blocks[o + 1] += w * (nu * ax * by + g * ay * bx);
          blocks[o + 3] += w * (nu * ay * bx + g * ax * by);
          blocks[o + 4] += w * (ay * by + g * ax * bx);
        }
      }
    }
  }
  const A: BlockOp = { n: 3 * nN, nN, nbr: fe.slotNbr, blk: blocks };
  return { A, load };
}

export interface BedSolve {
  u: Float64Array;
  state: Uint8Array; // per bottom node: 1 bonded, 2 detached
  use: Float64Array; // peel utilisation per bottom node (final state)
  /** utilisation per bottom node with every bond intact (smooth "how hard is the part pulling" measure) */
  useBonded: Float64Array;
  /** displacement with every bond intact: u − uBonded is the curl the part took on by letting go */
  uBonded: Float64Array;
  iterations: number;
  /** the peel front was still advancing when iterations ran out: the part is likely to pop off */
  runaway: boolean;
}

/**
 * Part bonded to the bed. capacity[b] is the peel force (N) a bottom node's bond can carry.
 * Bonds over capacity release; released nodes may still push against the bed (contact).
 * With maxRounds = 1 only the fully bonded state is solved. A bond holds the part down with kBond
 * and against sliding with shear × kBond.
 */
export function solveOnBed(fe: FEModel, A: BlockOp, load: Float64Array, capacity: Float64Array, kBond: Float64Array, maxRounds = 8, onRound?: (f: number) => void, guess?: Float64Array, tol = 1e-5, shear = 1): BedSolve {
  const nb = fe.bottom.length;
  const state = new Uint8Array(nb).fill(1); // 1 bonded, 2 free, 3 free-in-contact
  // the bonds go on the diagonal of the bottom nodes: keep it as assembled to start each round from
  const base = new Float64Array(3 * nb);
  for (let b = 0; b < nb; b++) for (let c = 0; c < 3; c++) base[3 * b + c] = diagOf(A, 3 * fe.bottom[b] + c);
  const u = guess ? guess.slice() : new Float64Array(A.n);
  const use = new Float64Array(nb);
  let useBonded = new Float64Array(nb);
  let uBonded = new Float64Array(A.n);
  let iter = 0;
  let runaway = false;
  for (; iter < maxRounds; iter++) {
    onRound?.(iter / maxRounds);
    for (let b = 0; b < nb; b++) {
      const node = fe.bottom[b];
      const k = kBond[b];
      const sx = state[b] === 1 ? k * shear : 0, sz = state[b] === 1 || state[b] === 3 ? k : 0;
      for (let c = 0; c < 3; c++) addDiag(A, 3 * node + c, base[3 * b + c] - diagOf(A, 3 * node + c) + (c < 2 ? sx : sz));
    }
    // coarse levels must see the current bonds, so the hierarchy is rebuilt every round
    const mg = buildMultigrid(A, fe.nodeIJK, fe.dims, fe.spacing);
    const cg = pcg(A.n, mg.mul, load, u, mg.apply, tol, 400);
    if ((globalThis as any).WARP_DEBUG) console.log('contact round', iter, cg, 'bonded', state.filter((x) => x === 1).length);
    let changed = 0;
    // bond tension, averaged over a fixed physical length so results don't depend on voxel size
    const tension = new Float64Array(nb);
    for (let b = 0; b < nb; b++) {
      const uz = u[3 * fe.bottom[b] + 2];
      tension[b] = state[b] === 1 ? bondTension(kBond[b], uz) : 0;
      if (state[b] === 2 && uz < -1e-4) { state[b] = 3; changed++; }
      else if (state[b] === 3 && uz > 1e-4) { state[b] = 2; changed++; }
    }
    peelUse(fe, state, tension, capacity, use);
    if (iter === 0) { useBonded = use.slice(); uBonded = u.slice(); }
    if (iter === maxRounds - 1) {
      runaway = maxRounds > 1 && use.some((x, b) => state[b] === 1 && x > 1);
      break;
    }
    // release overloaded bonds (a peel front propagating in from the edges)
    let bonded = 0;
    for (let b = 0; b < nb; b++) if (state[b] === 1) bonded++;
    for (let b = 0; b < nb; b++) {
      if (state[b] === 1 && use[b] > 1 && bonded > 3) { state[b] = 2; changed++; bonded--; }
    }
    if (!changed) break;
  }
  const out = new Uint8Array(nb);
  for (let b = 0; b < nb; b++) out[b] = state[b] === 1 ? 1 : 2;
  return { u, state: out, use, useBonded, uBonded, iterations: iter + 1, runaway };
}

/**
 * Peel utilisation of each bonded bottom node (state 1): the bond tension around it over what the bonds
 * there can carry, both summed over the peel process zone (PEEL_LENGTH), so results don't depend on
 * voxel size. Nodes not bonded get 0.
 */
export function peelUse(fe: FEModel, state: Uint8Array, tension: Float64Array, capacity: Float64Array, use: Float64Array) {
  const hood = peelNeighbourhoods(fe, Math.max(PEEL_LENGTH, 1.01 * fe.spacing[0]));
  const nb = fe.bottom.length;
  for (let b = 0; b < nb; b++) {
    if (state[b] !== 1) { use[b] = 0; continue; }
    let t = 0, c = 0;
    for (let q = hood.ptr[b]; q < hood.ptr[b + 1]; q++) {
      const o = hood.idx[q];
      if (state[o] !== 1) continue;
      t += tension[o]; c += capacity[o];
    }
    use[b] = c > 0 ? t / c : (t > 0 ? 1e3 : 0);
  }
}

/** Bond tension of a bonded bottom node with lift uz: the bond is a spring that only pulls. */
export const bondTension = (kBond: number, uz: number) => Math.max(0, kBond * uz);

/**
 * In-plane strain (εxx, εyy, γxy) of the bottom face of element e under displacement u: the surface
 * a voxel is laid onto. Bottom corners are 0 (0,0), 1 (1,0), 2 (1,1), 3 (0,1).
 */
export function bottomFaceStrain(fe: FEModel, u: Float64Array, e: number, dx: number, out: Float64Array, o: number) {
  const n = fe.elemNodes;
  const a = 3 * n[8 * e], b = 3 * n[8 * e + 1], c = 3 * n[8 * e + 2], d = 3 * n[8 * e + 3];
  out[o] = (u[b] - u[a] + u[c] - u[d]) / (2 * dx);
  out[o + 1] = (u[d + 1] - u[a + 1] + u[c + 1] - u[b + 1]) / (2 * dx);
  out[o + 2] = (u[d] - u[a] + u[c] - u[b] + u[b + 1] - u[a + 1] + u[c + 1] - u[d + 1]) / (2 * dx);
}

/**
 * In-plane strain (εxx, εyy, γxy) of element e as a whole: the mean of its bottom and top faces.
 * Top corners are 4..7, laid out as the bottom's 0..3.
 */
export function elemPlaneStrain(fe: FEModel, u: Float64Array, e: number, dx: number, out: Float64Array, o: number) {
  const n = fe.elemNodes;
  let xx = 0, yy = 0, xy = 0;
  for (const k of [0, 4]) {
    const a = 3 * n[8 * e + k], b = 3 * n[8 * e + k + 1], c = 3 * n[8 * e + k + 2], d = 3 * n[8 * e + k + 3];
    xx += (u[b] - u[a] + u[c] - u[d]) / (2 * dx);
    yy += (u[d + 1] - u[a + 1] + u[c + 1] - u[b + 1]) / (2 * dx);
    xy += (u[d] - u[a] + u[c] - u[b] + u[b + 1] - u[a + 1] + u[c + 1] - u[d + 1]) / (2 * dx);
  }
  out[o] = xx / 2; out[o + 1] = yy / 2; out[o + 2] = xy / 2;
}

/** Peel process-zone length (mm) over which bond demand and capacity are averaged. */
export const PEEL_LENGTH = 10;

const hoods = new WeakMap<FEModel, { R: number; ptr: Int32Array; idx: Int32Array }>();
/** bottom nodes within R of each bottom node (CSR); kept per model */
function peelNeighbourhoods(fe: FEModel, R: number) {
  const kept = hoods.get(fe);
  if (kept && kept.R === R) return kept;
  const h = { R, ...findNeighbourhoods(fe, R) };
  hoods.set(fe, h);
  return h;
}

function findNeighbourhoods(fe: FEModel, R: number) {
  const nb = fe.bottom.length, xy = fe.bottomXY;
  const cell = R;
  const grid = new Map<string, number[]>();
  for (let b = 0; b < nb; b++) {
    const key = `${Math.floor(xy[2 * b] / cell)},${Math.floor(xy[2 * b + 1] / cell)}`;
    let l = grid.get(key);
    if (!l) grid.set(key, (l = []));
    l.push(b);
  }
  const ptr = new Int32Array(nb + 1);
  const idx: number[] = [];
  for (let b = 0; b < nb; b++) {
    const cx = Math.floor(xy[2 * b] / cell), cy = Math.floor(xy[2 * b + 1] / cell);
    for (let dy = -1; dy <= 1; dy++) for (let dxc = -1; dxc <= 1; dxc++) {
      for (const o of grid.get(`${cx + dxc},${cy + dy}`) ?? []) {
        if ((xy[2 * o] - xy[2 * b]) ** 2 + (xy[2 * o + 1] - xy[2 * b + 1]) ** 2 <= R * R) idx.push(o);
      }
    }
    ptr[b + 1] = idx.length;
  }
  return { ptr, idx: Int32Array.from(idx) };
}

/** Free body after removal: 3-2-1 support per connected component (supports carry ~no load). */
export function solveFree(fe: FEModel, A: BlockOp, load: Float64Array): Float64Array {
  const kPen = (() => { let s = 0; for (let i = 0; i < A.n; i++) s += diagOf(A, i); return (10 * s) / A.n; })();
  for (let c = 0; c < fe.nComp; c++) {
    // pick three well-spread bottom nodes of this component
    const cand: number[] = [];
    for (let b = 0; b < fe.bottom.length; b++) if (fe.nodeComp[fe.bottom[b]] === c) cand.push(b);
    if (cand.length < 3) continue;
    const xy = fe.bottomXY;
    let p0 = cand[0];
    let p1 = cand[0], best = -1;
    for (const b of cand) { const d = (xy[2 * b] - xy[2 * p0]) ** 2 + (xy[2 * b + 1] - xy[2 * p0 + 1]) ** 2; if (d > best) { best = d; p1 = b; } }
    p0 = p1; best = -1;
    for (const b of cand) { const d = (xy[2 * b] - xy[2 * p0]) ** 2 + (xy[2 * b + 1] - xy[2 * p0 + 1]) ** 2; if (d > best) { best = d; p1 = b; } }
    let p2 = cand[0]; best = -1;
    const ax = xy[2 * p1] - xy[2 * p0], ay = xy[2 * p1 + 1] - xy[2 * p0 + 1];
    for (const b of cand) {
      const area = Math.abs(ax * (xy[2 * b + 1] - xy[2 * p0 + 1]) - ay * (xy[2 * b] - xy[2 * p0]));
      if (area > best) { best = area; p2 = b; }
    }
    const n0 = fe.bottom[p0], n1 = fe.bottom[p1], n2 = fe.bottom[p2];
    addDiag(A, 3 * n0, kPen); addDiag(A, 3 * n0 + 1, kPen); addDiag(A, 3 * n0 + 2, kPen);
    // n1: fix y (or x if the pair lies along y) and z; n2: fix z
    addDiag(A, Math.abs(ax) >= Math.abs(ay) ? 3 * n1 + 1 : 3 * n1, kPen);
    addDiag(A, 3 * n1 + 2, kPen);
    addDiag(A, 3 * n2 + 2, kPen);
  }
  const u = new Float64Array(A.n);
  const mg = buildMultigrid(A, fe.nodeIJK, fe.dims, fe.spacing);
  const cg = pcg(A.n, mg.mul, load, u, mg.apply, 1e-6, 1000);
  if ((globalThis as any).WARP_DEBUG) console.log('free solve', cg);
  return u;
}
