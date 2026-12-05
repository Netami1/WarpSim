import { brickMatrices, pcg, type CSR } from './fem';
import { buildMultigrid } from './multigrid';
import type { VoxelModel } from './voxelize';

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
  /** tributary first-layer area and brim area per bottom node */
  bottomArea: Float64Array;
  brimArea: Float64Array;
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
  const brim: number[] = [];
  const addB = (node: number) => {
    let b = bottomIdx.get(node);
    if (b === undefined) { b = bList.length; bottomIdx.set(node, b); bList.push(node); bArea.push(0); brim.push(0); }
    return b;
  };
  const brimEff = 0.6;
  for (let e = 0; e < n; e++) {
    if (vm.vk[e] !== 0) continue;
    const ids = [0, 1, 2, 3].map((c) => addB(elemNodes[8 * e + c]));
    for (const b of ids) bArea[b] += (dx * dx) / 4;
    const brimWidth = brimAt(e);
    if (brimWidth > 0) {
      // edges of this bottom face that lie on the part outline get brim area
      const edges: [number, number, number][] = [[0, 0, 3], [1, 1, 2], [2, 0, 1], [3, 3, 2]]; // dir -x,+x,-y,+y
      for (const [d, c0, c1] of edges) {
        if (vm.nbr[6 * e + d] >= 0) continue;
        const a = brimEff * brimWidth * dx / 2;
        brim[ids[c0]] += a; brim[ids[c1]] += a;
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
    bottomArea: Float64Array.from(bArea), brimArea: Float64Array.from(brim),
    bottomXY, nodeComp, nComp: vm.nComp,
    nodeIJK, dims: [NX, NY, vm.grid.nz + 1], spacing: [dx, dx, vm.grid.dz],
  };
}

/**
 * Assemble K (CSR) and the eigenstrain load for per-element modulus E, isotropic eigenstrain `eig`
 * and, optionally, an in-plane eigenstrain (εxx, εyy, γxy per element) on top of it.
 */
export function assemble(fe: FEModel, dx: number, dz: number, nu: number, E: Float64Array, eig: Float64Array, plane?: Float64Array) {
  const { K: Ke, f: fe0, fPlane } = brickMatrices(dx, dx, dz, nu);
  const nN = fe.nNodes;
  const blocks = new Float64Array(27 * 9 * nN);
  const load = new Float64Array(3 * nN);
  const nE = E.length;
  for (let e = 0; e < nE; e++) {
    const Ee = E[e];
    for (let a = 0; a < 8; a++) {
      const NA = fe.elemNodes[8 * e + a];
      for (let c = 0; c < 3; c++) {
        let f = eig[e] * fe0[3 * a + c];
        if (plane) f += plane[3 * e] * fPlane[0][3 * a + c] + plane[3 * e + 1] * fPlane[1][3 * a + c] + plane[3 * e + 2] * fPlane[2][3 * a + c];
        load[3 * NA + c] += Ee * f;
      }
      for (let b = 0; b < 8; b++) {
        const s = (CORNER[b][0] - CORNER[a][0] + 1) + 3 * (CORNER[b][1] - CORNER[a][1] + 1) + 9 * (CORNER[b][2] - CORNER[a][2] + 1);
        const o = (27 * NA + s) * 9;
        for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) blocks[o + 3 * r + c] += Ee * Ke[(3 * a + r) * 24 + 3 * b + c];
      }
    }
  }
  // scalar CSR
  let nnz = 0;
  for (let i = 0; i < nN; i++) for (let s = 0; s < 27; s++) if (fe.slotNbr[27 * i + s] >= 0) nnz += 9;
  const n = 3 * nN;
  const rowPtr = new Int32Array(n + 1), col = new Int32Array(nnz), val = new Float64Array(nnz), diag = new Int32Array(n);
  let p = 0;
  for (let i = 0; i < nN; i++) {
    for (let r = 0; r < 3; r++) {
      const row = 3 * i + r;
      rowPtr[row] = p;
      for (let s = 0; s < 27; s++) {
        const j = fe.slotNbr[27 * i + s];
        if (j < 0) continue;
        const o = (27 * i + s) * 9;
        for (let c = 0; c < 3; c++) {
          col[p] = 3 * j + c;
          val[p] = blocks[o + 3 * r + c];
          if (j === i && c === r) diag[row] = p;
          p++;
        }
      }
    }
  }
  rowPtr[n] = p;
  const A: CSR = { n, rowPtr, col, val, diag };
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
export function solveOnBed(fe: FEModel, A: CSR, load: Float64Array, capacity: Float64Array, kBond: Float64Array, maxRounds = 8, onRound?: (f: number) => void, guess?: Float64Array, tol = 1e-5, shear = 1): BedSolve {
  const nb = fe.bottom.length;
  const state = new Uint8Array(nb).fill(1); // 1 bonded, 2 free, 3 free-in-contact
  const hood = peelNeighbourhoods(fe, Math.max(PEEL_LENGTH, 1.01 * fe.spacing[0]));
  const base = A.val.slice();
  const u = guess ? guess.slice() : new Float64Array(A.n);
  const use = new Float64Array(nb);
  let useBonded = new Float64Array(nb);
  let uBonded = new Float64Array(A.n);
  let iter = 0;
  let runaway = false;
  for (; iter < maxRounds; iter++) {
    onRound?.(iter / maxRounds);
    A.val.set(base);
    for (let b = 0; b < nb; b++) {
      const node = fe.bottom[b];
      const k = kBond[b];
      if (state[b] === 1) {
        const ks = k * shear;
        A.val[A.diag[3 * node]] += ks; A.val[A.diag[3 * node + 1]] += ks; A.val[A.diag[3 * node + 2]] += k;
      } else if (state[b] === 3) {
        A.val[A.diag[3 * node + 2]] += k;
      }
    }
    // coarse levels must see the current bonds, so the hierarchy is rebuilt every round
    const mg = buildMultigrid(A, fe.nodeIJK, fe.dims, fe.spacing);
    const cg = pcg(A, load, u, mg.apply, tol, 400);
    if ((globalThis as any).WARP_DEBUG) console.log('contact round', iter, cg, 'bonded', state.filter((x) => x === 1).length);
    let changed = 0;
    // bond tension, averaged over a fixed physical length so results don't depend on voxel size
    const tension = new Float64Array(nb);
    for (let b = 0; b < nb; b++) {
      const uz = u[3 * fe.bottom[b] + 2];
      tension[b] = state[b] === 1 ? Math.max(0, kBond[b] * uz) : 0;
      if (state[b] === 2 && uz < -1e-4) { state[b] = 3; changed++; }
      else if (state[b] === 3 && uz > 1e-4) { state[b] = 2; changed++; }
    }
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

function peelNeighbourhoods(fe: FEModel, R: number) {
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
export function solveFree(fe: FEModel, A: CSR, load: Float64Array): Float64Array {
  const kPen = (() => { let s = 0; for (let i = 0; i < A.n; i++) s += A.val[A.diag[i]]; return (10 * s) / A.n; })();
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
    A.val[A.diag[3 * n0]] += kPen; A.val[A.diag[3 * n0 + 1]] += kPen; A.val[A.diag[3 * n0 + 2]] += kPen;
    // n1: fix y (or x if the pair lies along y) and z; n2: fix z
    if (Math.abs(ax) >= Math.abs(ay)) A.val[A.diag[3 * n1 + 1]] += kPen; else A.val[A.diag[3 * n1]] += kPen;
    A.val[A.diag[3 * n1 + 2]] += kPen;
    A.val[A.diag[3 * n2 + 2]] += kPen;
  }
  const u = new Float64Array(A.n);
  const mg = buildMultigrid(A, fe.nodeIJK, fe.dims, fe.spacing);
  const cg = pcg(A, load, u, mg.apply, 1e-6, 1000);
  if ((globalThis as any).WARP_DEBUG) console.log('free solve', cg);
  return u;
}
