import { assemble, buildFEModel, solveFree, solveOnBed, type FEModel } from './mechanics';
import { bedSurfaceTemp, runThermal } from './thermal';
import type { MeshData, Metrics, SimResult, SimSettings } from './types';
import { chooseResolution, computeFill, voxelize, type VoxelModel } from './voxelize';

/** stage name and the fraction of the whole run done (one figure from 0 to 1, never per stage) */
export type Progress = (stage: string, fraction: number) => void;
// share of a typical run each stage takes, for one overall progress figure
const SPAN = { voxelise: [0, 0.06], thermal: [0.06, 0.55], onBed: [0.55, 0.88], free: [0.88, 1] } as const;
const at = (span: readonly [number, number], f: number) => span[0] + (span[1] - span[0]) * Math.min(1, Math.max(0, f));

/** Caches voxelisation / FE topology across runs on the same mesh (the optimizer re-runs a lot). */
export class WarpSession {
  private vmKey = '';
  private vm: VoxelModel | null = null;
  private feKey = '';
  private fe: FEModel | null = null;
  constructor(public mesh: MeshData) {}

  voxels(s: SimSettings) {
    const { dx, dz } = chooseResolution(this.mesh, s.process.layerHeight, s.resolution);
    const key = `${dx.toFixed(4)}|${dz.toFixed(4)}`;
    if (key !== this.vmKey || !this.vm) {
      this.vm = voxelize(this.mesh, dx, dz);
      this.vmKey = key;
      this.feKey = '';
    }
    return this.vm;
  }

  feModel(vm: VoxelModel, brim: number) {
    const key = `${this.vmKey}|${brim}`;
    if (key !== this.feKey || !this.fe) { this.fe = buildFEModel(vm, brim); this.feKey = key; }
    return this.fe;
  }

  run(s: SimSettings, progress?: Progress, full = true): SimResult {
    const timings: Record<string, number> = {};
    let t0 = performance.now();
    const lap = (name: string) => { const t = performance.now(); timings[name] = Math.round(t - t0); t0 = t; };

    progress?.('Voxelising', at(SPAN.voxelise, 0));
    const vm = this.voxels(s);
    const n = vm.voxels.length;
    if (n === 0) throw new Error('The mesh produced no voxels. Is it closed, and in millimetres?');
    const fill = computeFill(vm, s.process);
    lap('voxelise');

    const th = runThermal(vm, fill, s, (f) => progress?.('Thermal history', at(SPAN.thermal, f)));
    lap('thermal');

    const mat = s.material, cal = s.calib;
    const Ts = mat.tSolid;
    const { dx, dz } = vm.grid;
    const fe = this.feModel(vm, s.process.brimWidth);

    // --- eigenstrains and stiffness
    const Eon = new Float64Array(n), Eoff = new Float64Array(n);
    const eigOn = new Float64Array(n), eigOff = new Float64Array(n);
    const strainOnBed = new Float32Array(n), relaxed = new Float32Array(n);
    let wsum = 0, meanOff = 0;
    for (let v = 0; v < n; v++) {
      const T = th.tempEnd[v];
      const soft = Math.min(1, Math.max(0.02, (Ts - T) / 10));
      Eon[v] = mat.E * fill[v] * soft;
      Eoff[v] = mat.E * fill[v];
      const thermal = mat.cte * (Math.min(T, Ts) - Ts);
      eigOn[v] = cal.shrinkScale * (thermal - th.relaxedStrain[v]);
      eigOff[v] = cal.shrinkScale * (mat.cte * (s.temps.room - Ts) - th.relaxedStrain[v]);
      strainOnBed[v] = eigOn[v];
      const full = mat.cte * (s.temps.room - Ts);
      relaxed[v] = full < 0 ? Math.min(1, Math.max(0, th.relaxedStrain[v] / full)) : 0;
      wsum += Eoff[v]; meanOff += Eoff[v] * eigOff[v];
    }
    // uniform shrinkage is compensated by the slicer's shrink factor; keep only the distortion
    meanOff /= wsum || 1;
    for (let v = 0; v < n; v++) eigOff[v] -= meanOff;

    // --- bed adhesion
    const plateMul = mat.plateAdhesion[s.bed.plate] ?? 1;
    const bedFactor = Math.min(1, Math.max(0.25, (bedSurfaceTemp(s) - s.temps.room) / Math.max(5, Ts - 10 - s.temps.room)));
    const sigma = mat.adhesion * plateMul * (s.bed.glue ? mat.glueFactor : 1) * bedFactor * cal.adhesionScale;
    const nb = fe.bottom.length;
    const capacity = new Float64Array(nb), kBond = new Float64Array(nb);
    for (let b = 0; b < nb; b++) {
      capacity[b] = sigma * (fe.bottomArea[b] + fe.brimArea[b]);
      kBond[b] = (5 * mat.E * Math.max(fe.bottomArea[b], 0.25 * dx * dx)) / dz;
    }

    progress?.('Warp on the bed', at(SPAN.onBed, 0));
    const on = assemble(fe, dx, dz, mat.poisson, Eon, eigOn);
    lap('assemble');
    const rounds = full ? 8 : 1;
    const bed = solveOnBed(fe, on.A, on.load, capacity, kBond, rounds, (f) => progress?.('Warp on the bed', at(SPAN.onBed, 0.1 + 0.9 * f)));
    lap('solveOnBed');

    progress?.('Warp after removal', at(SPAN.free, 0));
    const off = assemble(fe, dx, dz, mat.poisson, Eoff, eigOff);
    const uFree = solveFree(fe, off.A, off.load);
    // Curl from edges that let go stays in the part: later layers were laid onto the lifted shape.
    // (Held parts only distort by what creep relaxed; the bonded-only quick mode adds nothing here.)
    for (let i = 0; i < uFree.length; i++) uFree[i] += bed.u[i] - bed.uBonded[i];
    lap('solveFree');

    // --- metrics
    let maxLift = 0, aTot = 0, aDet = 0, peakUse = 0;
    for (let b = 0; b < nb; b++) {
      const uz = bed.u[3 * fe.bottom[b] + 2];
      if (uz > maxLift) maxLift = uz;
      aTot += fe.bottomArea[b];
      if (bed.state[b] === 2) aDet += fe.bottomArea[b];
      else if (bed.use[b] > peakUse) peakUse = bed.use[b];
    }
    const flat = flatness(fe, uFree);
    let maxDispAfter = 0;
    for (let i = 0; i < fe.nNodes; i++) {
      const m = Math.hypot(uFree[3 * i] - flat.shift[0], uFree[3 * i + 1] - flat.shift[1], uFree[3 * i + 2]);
      if (m > maxDispAfter) maxDispAfter = m;
    }
    const detachedFraction = aTot > 0 ? aDet / aTot : 0;
    // robust peel risk: mean of the worst 3% of bonded utilisations
    const sortedUse = Array.from(bed.useBonded).sort((a, b) => b - a);
    const nTop = Math.max(3, Math.ceil(0.03 * sortedUse.length));
    const peelRisk = sortedUse.slice(0, nTop).reduce((a, b) => a + b, 0) / Math.min(nTop, Math.max(1, sortedUse.length));
    const metrics: Metrics = {
      maxLiftOnBed: maxLift,
      detachedFraction,
      peakAdhesionUse: peakUse,
      peelRisk,
      runaway: bed.runaway,
      flatnessAfter: flat.pv,
      rockAfter: flat.edgeRise,
      maxDispAfter,
      printTime: th.printTime,
      chamberTemp: th.chamberTemp,
      score: 0,
    };
    metrics.score = scoreOf(metrics);

    const bedState = new Uint8Array(fe.nNodes);
    const adhesionUse = new Float32Array(fe.nNodes);
    for (let b = 0; b < nb; b++) { bedState[fe.bottom[b]] = bed.state[b]; adhesionUse[fe.bottom[b]] = bed.use[b]; }

    const warnings = [...vm.warnings];
    if (detachedFraction > 0.6 || bed.runaway) warnings.push('The peel front keeps advancing: expect the part to come off the bed.');
    if (th.chamberTemp > mat.maxChamber) warnings.push(`Chamber ${th.chamberTemp.toFixed(0)} °C is above what ${mat.name} tolerates (~${mat.maxChamber} °C): heat creep / soft parts likely.`);

    return {
      grid: vm.grid,
      voxels: vm.voxels,
      slabOf: Int16Array.from(vm.vk),
      fill,
      tempEnd: th.tempEnd,
      depositTime: th.depositTime,
      strainOnBed,
      relaxed,
      nodes: fe.nodeGrid,
      dispOnBed: Float32Array.from(bed.u),
      dispAfter: Float32Array.from(uFree),
      bedState,
      adhesionUse,
      snapshots: full ? th.snapshots : [],
      layers: th.layers,
      metrics,
      warnings,
      timings,
    };
  }
}

/**
 * Single number to minimise: distortion after removal (mm) plus the peel risk while printing, with a
 * steep extra cost once the edges would actually let go. The quick (optimizer) mode computes the same
 * quantities, except that full runs add the curl of edges that let go to the distortion, which only
 * raises the score of settings the peel risk already marks as bad, so both rank settings alike.
 */
export function scoreOf(m: Metrics): number {
  return m.flatnessAfter + 2 * m.peelRisk + 4 * Math.max(0, m.peelRisk - 1);
}

/** Best-fit plane through the bottom face after removal: peak-to-valley and edge rise vs centre. */
function flatness(fe: FEModel, u: Float64Array) {
  const nb = fe.bottom.length;
  const xy = fe.bottomXY;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0, ux = 0, uy = 0;
  for (let b = 0; b < nb; b++) {
    const x = xy[2 * b], y = xy[2 * b + 1], z = u[3 * fe.bottom[b] + 2];
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z;
    ux += u[3 * fe.bottom[b]]; uy += u[3 * fe.bottom[b] + 1];
  }
  // solve [sxx sxy sx; sxy syy sy; sx sy n] [a b c] = [sxz syz sz]
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, nb]];
  const r = [sxz, syz, sz];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  const sol = [0, 0, 0];
  if (Math.abs(D) > 1e-12) {
    for (let c = 0; c < 3; c++) {
      const Mc = M.map((row, i) => row.map((v, j) => (j === c ? r[i] : v)));
      sol[c] = det(Mc) / D;
    }
  } else sol[2] = sz / Math.max(1, nb);
  let mn = Infinity, mx = -Infinity;
  const res = new Float64Array(nb);
  const cx = sx / nb, cy = sy / nb;
  const dist = new Float64Array(nb);
  for (let b = 0; b < nb; b++) {
    const x = xy[2 * b], y = xy[2 * b + 1];
    res[b] = u[3 * fe.bottom[b] + 2] - (sol[0] * x + sol[1] * y + sol[2]);
    if (res[b] < mn) mn = res[b];
    if (res[b] > mx) mx = res[b];
    dist[b] = Math.hypot(x - cx, y - cy);
  }
  const order = Array.from(dist.keys()).sort((a, b) => dist[a] - dist[b]);
  const inner = order.slice(0, Math.max(1, Math.floor(nb * 0.3)));
  const outer = order.slice(Math.floor(nb * 0.85));
  const mean = (ids: number[]) => ids.reduce((s, b) => s + res[b], 0) / Math.max(1, ids.length);
  return { pv: nb ? mx - mn : 0, edgeRise: nb ? mean(outer) - mean(inner) : 0, shift: [ux / Math.max(1, nb), uy / Math.max(1, nb)] };
}
