import type { Accelerator } from './multigrid';
import { createAssembler, BRIM_JOINT_MPA, bondPatches, bondTension, bottomFaceStrain, buildFEModel, elemPlaneStrain, peelUse, solveFree, solveOnBed, type FEModel } from './mechanics';
import { bedSurfaceTemp, runThermal, type ThermalResult } from './thermal';
import { exterior, partBrims, type PartBrim } from './autobrim';
import type { MeshData, Metrics, PieceMetrics, QuickBed, SimResult, SimSettings } from './types';
import { chooseResolution, computeFill, voxelizePlate, type VoxelModel } from './voxelize';
import { count, lap as perfLap, now } from './perf';

/** stage name and the fraction of the whole run done (one figure from 0 to 1, never per stage) */
export type Progress = (stage: string, fraction: number) => void;

/** Only time after the first deposit contributes to a voxel's creep dose. */
export function printedSeconds(start: number, end: number, deposit: number) {
  return Math.max(0, end - Math.max(start, deposit));
}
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
    const { dx, dz } = chooseResolution(this.mesh, s.process.layerHeight, s.resolution, true);
    const key = `${dx.toFixed(4)}|${dz.toFixed(4)}`;
    if (key !== this.vmKey || !this.vm) {
      this.vm = voxelizePlate(this.mesh, dx, dz);
      this.vmKey = key;
      this.feKey = '';
    }
    return this.vm;
  }

  private brimKey = '';
  private brims: PartBrim[] = [];
  /** The brim each part gets (auto brim per part, like the slicer); cached, the first layer takes a moment to fill. */
  partBrims(s: SimSettings) {
    const p = s.process;
    const key = `${p.brimType}|${p.brimWidth}|${p.maxSpeed}|${p.firstLayerHeight}|${p.lineWidth}|${s.filamentType}|${JSON.stringify(p.byPart)}`;
    if (key !== this.brimKey) { this.brims = partBrims(this.mesh, s); this.brimKey = key; }
    return this.brims;
  }

  feModel(vm: VoxelModel, s: SimSettings) {
    const brims = this.partBrims(s);
    const key = `${this.vmKey}|${JSON.stringify(brims)}`;
    if (key !== this.feKey || !this.fe) {
      const byPart = new Map(brims.map(b => [b.part, b]));
      const { nx, ny } = vm.grid;
      const outside = brims.some(b => b.type !== 'both')
        ? exterior(Uint8Array.from(vm.map.subarray(0, nx * ny), v => Number(v >= 0)), nx, ny) : null;
      const brimAt = (e: number, dir: number) => {
        const b = byPart.get(vm.part?.[e] ?? 0);
        if (!b) return 0;
        if (b.type === 'both') return b.width;
        const x = vm.vi[e] + (dir === 0 ? -1 : dir === 1 ? 1 : 0);
        const y = vm.vj[e] + (dir === 2 ? -1 : dir === 3 ? 1 : 0);
        const outer = x < 0 || x >= nx || y < 0 || y >= ny || !!outside![x + y * nx];
        return outer === (b.type !== 'inner') ? b.width : 0;
      };
      this.fe = buildFEModel(vm, brimAt);
      this.feKey = key;
    }
    return this.fe;
  }

  /** With `removalAt` (bed temperatures), also how flat the part comes out if taken off at each (SimResult.removal); the main result is then at the coldest. */
  run(s: SimSettings, progress?: Progress, full = true, removalAt?: number[]): SimResult {
    const step = this.steps(s, progress, full, removalAt).next();
    if (!step.done) throw Error('Unexpected async CPU solve');
    return step.value;
  }

  async runAccelerated(gpu: Accelerator, s: SimSettings, progress?: Progress, full = true, removalAt?: number[]) {
    const steps = this.steps(s, progress, full, removalAt, gpu);
    for (let step = steps.next(); ; step = steps.next()) {
      if (step.done) return step.value;
      await step.value;
    }
  }

  private *steps(s: SimSettings, progress: Progress | undefined, full: boolean, removalAt?: number[], gpu?: Accelerator): Generator<Promise<void>, SimResult> {
    const timings: Record<string, number> = {};
    let t0 = performance.now();
    const lap = (name: string) => { const t = performance.now(); timings[name] = Math.round(t - t0); t0 = t; };

    progress?.('Voxelising', at(SPAN.voxelise, 0));
    const vm = this.voxels(s);
    const n = vm.voxels.length;
    if (n === 0) throw new Error('The mesh produced no voxels. Is it closed, and in millimetres?');
    const fill = computeFill(vm, s.process);
    lap('voxelise');

    const th = runThermal(vm, fill, s, (f) => progress?.('Thermal history', at(SPAN.thermal, f)), removalAt);
    lap('thermal');

    const mat = s.material, cal = s.calib;
    const Ts = mat.tSolid;
    const { dx, dz } = vm.grid;
    const fe = this.feModel(vm, s);
    const assemble = createAssembler(fe, dx, dz, mat.poisson, true);

    // --- bed adhesion
    const nb = fe.bottom.length;
    const { capacity, kBond } = bonds(vm, fe, s);
    const soften = (T: number) => Math.min(1, Math.max(0.02, (Ts - T) / 10));

    // --- the build, in steps of `buildStep` mm: each new step is laid stress-free onto the part as it
    // is by then, already shrunk wherever it has cooled and the bed does not hold it, so it starts life
    // that much shorter (its in-plane "birth strain"). Upper layers laid onto a cooled, contracted body
    // end up shorter than the bed-held bottom: that mismatch is what bends a part once it comes off.
    // (A real layer lands on a body its heat has just softened and expanded again, so the per-layer
    // mismatch is smaller than this steps-apart solve gives; the step length stands in for that and
    // is a calibration value, not a mesh setting: finer steps lock in more.)
    const n0 = n;
    const birth = new Float64Array(3 * n0);
    const vk = vm.vk;
    const stages = pickStages(th.snapshots, vm.grid.nz, dz, cal.buildStep > 0 ? cal.buildStep : 10, full ? 32 : 8);
    let uPrev: Float64Array | null = null, bornTo = -1;
    count('build.stages', stages.length);
    let tB = now();
    const Es = new Float64Array(n0), eigS = new Float64Array(n0), planeS = new Float64Array(3 * n0);
    // --- creep (Maxwell): over each step the in-plane stress in every printed voxel relaxes at a rate
    // set by its temperature over that time (from the thermal snapshots); what relaxes becomes part of
    // its stress-free in-plane state. Each slice of time is solved with the creep it allows built in
    // (creepPrep / creepCommit below), so the answer doesn't hang on how finely time is cut. Meanwhile the warm first layer gives way in shear: the
    // build steps hold the part down but let it slide (bondShear); the end-of-print check that
    // follows uses the bond as it grips when fresh, the worst case for peeling.
    const creep = new Float64Array(3 * n0);
    const tauC0 = mat.relaxTau0 * cal.creepScale;
    const decK = cal.creepDecadeK > 0 ? cal.creepDecadeK : mat.relaxDecadeK;
    const creepOn = tauC0 > 0;
    let tCreep = 0, snapAt = 0;
    const dose = new Float64Array(n0);
    const eps3 = new Float64Array(3);
    /** Σ dt/τ(T) per printed voxel over (tCreep, tEnd]. */
    const doseTo = (tEnd: number) => {
      dose.fill(0);
      let tLast = tCreep;
      const add = (t: number, temp: Float32Array) => {
        const end = Math.min(t, tEnd);
        if (end <= tLast) return;
        for (let v = 0; v < n0; v++) {
          const T = temp[v];
          if (!(T === T) || vk[v] > bornTo) continue;
          const dt = printedSeconds(tLast, end, th.depositTime[v]);
          dose[v] += dt / (T >= Ts ? 0.2 * tauC0 : tauC0 * Math.pow(10, (Ts - T) / decK));
        }
        tLast = end;
      };
      while (snapAt < th.snapshots.length && th.snapshots[snapAt].t <= tEnd) { add(th.snapshots[snapAt].t, th.snapshots[snapAt].temp); snapAt++; }
      if (tLast < tEnd) add(tEnd, snapAt < th.snapshots.length ? th.snapshots[snapAt].temp : th.tempEnd);
      tCreep = tEnd;
    };
    // Creep over a slice is integrated exactly for a strain that changes steadily through it (the
    // exponential rule for a Maxwell element): with x = the slice's dose, the stress a voxel carried into
    // the slice decays by e^-x and what the slice adds is resisted by E (1 - e^-x) / x. So in the solve
    // each printed voxel's modulus is scaled by g = (1 - e^-x) / x and its stress-free strain moved
    // to where that leaves the carried stress at e^-x of itself. A hot voxel then ends the slice relaxed
    // in a single solve, however many slices there are, instead of shedding its stress one solve at a
    // time; a cold one (x near 0) is solved as it was.
    const elastic = new Float64Array(3 * n0); // in-plane elastic strain at the last solve
    const gain = new Float64Array(n0);
    /** Scale the modulus and shift the stress-free strain of each printed voxel for this slice's dose. */
    const creepPrep = () => {
      for (let v = 0; v < n0; v++) {
        gain[v] = 1;
        if (vk[v] > bornTo || dose[v] <= 0) continue;
        const x = dose[v];
        const g = x < 1e-6 ? 1 - x / 2 : Math.max(1e-3, (1 - Math.exp(-x)) / x);
        const keep = Math.exp(-x) / g; // carried strain kept, in units of the slice's own stiffness
        gain[v] = g;
        Es[v] *= g;
        for (let k = 0; k < 3; k++) planeS[3 * v + k] += elastic[3 * v + k] * (1 - keep);
      }
    };
    /** After the solve: what isn't elastic now has crept. */
    const creepCommit = (u: Float64Array) => {
      for (let v = 0; v < n0; v++) {
        if (vk[v] > bornTo) continue;
        elemPlaneStrain(fe, u, v, dx, eps3, 0);
        const g = gain[v];
        for (let k = 0; k < 3; k++) {
          const m = eps3[k] - (k < 2 ? eigS[v] : 0); // strain less the thermal part
          const c = (1 - g) * m + g * planeS[3 * v + k]; // the slice's creep, from the shifted stress-free strain
          elastic[3 * v + k] = m - c;
          creep[3 * v + k] = c - birth[3 * v + k];
        }
      }
    };
    const setState = (upTo: number, temp: Float32Array, relaxedNow: Float32Array) => {
      for (let v = 0; v < n0; v++) {
        if (vk[v] <= upTo) {
          const T = temp[v];
          Es[v] = mat.E * fill[v] * soften(T);
          eigS[v] = cal.shrinkScale * (mat.cte * (Math.min(T, Ts) - Ts) - relaxedNow[v]);
          planeS[3 * v] = birth[3 * v] + creep[3 * v]; planeS[3 * v + 1] = birth[3 * v + 1] + creep[3 * v + 1]; planeS[3 * v + 2] = birth[3 * v + 2] + creep[3 * v + 2];
        } else {
          // not printed yet: a near-weightless placeholder that just follows the surface below
          Es[v] = 1e-3 * mat.E * fill[v];
          eigS[v] = 0; planeS[3 * v] = planeS[3 * v + 1] = planeS[3 * v + 2] = 0;
        }
      }
    };
    // Creep over a step is walked through time in `subs` slices, each solved at the temperatures of its
    // own moment (the thermal snapshot then, with only what was printed by then), so the stress that
    // relaxes is the stress the part carried at the time. One slice judges a whole step by its end: for
    // a part lower than one build step that is the whole print, judged at its last layer, still hot.
    const subs = creepOn ? Math.max(1, Math.round(cal.creepSubsteps || 1)) : 1;
    const snaps = th.snapshots;
    /** Solve on the bed; with `ref`, the bonds hold the bottom in-plane at ref (not at where it was printed) with `shear` of their grip. */
    const solveAt = function* (guess: Float64Array | null, shear = cal.bondShear, ref?: Float64Array) {
      const st = assemble(Es, eigS, planeS);
      if (ref) for (let b = 0; b < nb; b++) {
        const node = fe.bottom[b], ks = kBond[b] * shear;
        st.load[3 * node] += ks * ref[3 * node]; st.load[3 * node + 1] += ks * ref[3 * node + 1];
      }
      return (yield* solveOnBed(fe, st.A, st.load, capacity, kBond, 1, undefined, guess ?? undefined, 1e-4, shear, gpu)).u as Float64Array;
    };
    /** Creep from the last creep time to tEnd, ending at this state; returns the solve at that end state. */
    const creepTo = function* (tEnd: number, upTo: number, temp: Float32Array, relaxedNow: Float32Array) {
      const t0 = tCreep;
      let u: Float64Array | null = null;
      for (let j = 1; j <= subs; j++) {
        let slab = upTo, T = temp, rel = relaxedNow, tj = tEnd;
        if (j < subs) {
          tj = t0 + ((tEnd - t0) * j) / subs;
          let sn = null;
          for (const x of snaps) { if (x.t > tj) break; if (x.slab <= upTo) sn = x; }
          if (!sn || sn.t <= t0) continue; // nothing printed in this slice yet: its time joins the next
          slab = sn.slab; T = sn.temp; rel = sn.relaxed;
        }
        bornTo = slab;
        setState(slab, T, rel);
        if (creepOn) { doseTo(tj); creepPrep(); }
        u = yield* solveAt(u ?? uPrev);
        if (creepOn) creepCommit(u);
      }
      bornTo = upTo;
      return u!;
    };
    for (let si = 0; si < stages.length; si++) {
      const snap = stages[si];
      progress?.('Warp on the bed', at(SPAN.onBed, (0.5 * si) / Math.max(1, stages.length)));
      for (let v = 0; v < n0; v++) {
        if (vk[v] <= bornTo || vk[v] > snap.slab) continue;
        if (uPrev) bottomFaceStrain(fe, uPrev, v, dx, birth, 3 * v);
      }
      bornTo = snap.slab;
      uPrev = yield* creepTo(snap.t, snap.slab, snap.temp, snap.relaxed);
      count('build.stageSlabSum', snap.slab + 1);
    }
    for (let v = 0; v < n0; v++) if (vk[v] > bornTo && uPrev) bottomFaceStrain(fe, uPrev, v, dx, birth, 3 * v);
    tB = perfLap('build.stages.ms', tB);
    let uEnd: Float64Array | null = null;
    if (creepOn) {
      // the rest of the print, to its end (the whole print, for a part lower than one build step)
      uEnd = yield* creepTo(th.printTime, vm.grid.nz, th.tempEnd, th.relaxedStrain);
    }
    // what crept is part of each voxel's stress-free in-plane state from here on, like its birth strain
    tB = perfLap('build.printEnd.ms', tB);
    const birthEnd = birth.slice();
    for (let i = 0; i < 3 * n0; i++) birthEnd[i] += creep[i];
    // The cool-down on the plate before removal: the part still slides on the bed and creeps, walked
    // through in the same slices. A slice with `end` finishes where the part comes off: the last one,
    // or, in a removal sweep, each bed temperature the sweep reached (every stretch between two of them
    // cut finer the nearer it is to the end of the print, as one run to that point would cut it).
    type CoolSlice = { upto: number; end?: { temp: Float32Array; relaxed: Float32Array; bedC: number; t: number } };
    const slices: CoolSlice[] = [];
    if (th.removals) {
      let tPrev = 0;
      for (const r of th.removals) {
        const m = subs === 1 || r.t <= tPrev ? 1 : Math.max(1, Math.round((subs * (r.t - tPrev)) / r.t));
        for (let j = 1; j < m; j++) slices.push({ upto: tPrev + ((r.t - tPrev) * j) / m });
        slices.push({ upto: r.t, end: { temp: r.cool >= 0 ? th.cool[r.cool].temp : th.tempEnd, relaxed: r.relaxed, bedC: r.bedC, t: r.t } });
        tPrev = r.t;
      }
    } else {
      const coolEnd = th.cool.length ? th.cool[th.cool.length - 1].t : 0;
      for (let j = 1; j < subs; j++) slices.push({ upto: coolEnd * (j / subs) });
      slices.push({ upto: Infinity, end: { temp: th.tempRemoval, relaxed: th.relaxedRemoval, bedC: NaN, t: th.coolTime } });
    }
    /** the stress-free in-plane state and relaxed strain at each removal point of a sweep */
    const removedAt: { bedC: number; t: number; birth: Float64Array; relaxed: Float32Array }[] = [];
    const noteRemoval = (e: NonNullable<CoolSlice['end']>) => {
      if (!th.removals) return;
      const b = birth.slice();
      for (let i = 0; i < 3 * n0; i++) b[i] += creep[i];
      removedAt.push({ bedC: e.bedC, t: e.t, birth: b, relaxed: e.relaxed });
    };
    if (!creepOn) for (const sl of slices) if (sl.end) noteRemoval(sl.end);
    if (creepOn) {
      let tLast = 0, ci = 0, sliceStart = 0;
      for (let j = 1; j <= slices.length; j++) {
        const sl = slices[j - 1];
        const last = !!sl.end;
        const upto = sl.upto;
        dose.fill(0);
        let lastTemp: Float32Array | null = null;
        for (; ci < th.cool.length && th.cool[ci].t <= upto + 1e-9; ci++) {
          const c = th.cool[ci];
          const dt = c.t - tLast; tLast = c.t; lastTemp = c.temp;
          for (let v = 0; v < n0; v++) {
            const T = c.temp[v];
            if (T === T) dose[v] += dt / (T >= Ts ? 0.2 * tauC0 : tauC0 * Math.pow(10, (Ts - T) / decK));
          }
        }
        if (!last && !lastTemp) continue;
        // at the temperatures in the middle of the slice: the bed cools fastest at its start, and judging a
        // slice by its end would miss the gradient the part sat in first
        const k = Math.floor((sliceStart + ci - 1) / 2);
        if (subs === 1 && sl.end) setState(bornTo, sl.end.temp, sl.end.relaxed);
        else setState(bornTo, k >= 0 && k < th.cool.length ? th.cool[k].temp : lastTemp ?? sl.end?.temp ?? th.tempRemoval, sl.end ? sl.end.relaxed : th.relaxedStrain);
        sliceStart = ci;
        creepPrep();
        // once the print is done the first layer cools and may grip the plate, holding the bottom where it was
        const grip = cal.coolGrip > cal.bondShear && uEnd;
        creepCommit(yield* (grip ? solveAt(uEnd, cal.coolGrip, uEnd!) : solveAt(uPrev)));
        if (sl.end) noteRemoval(sl.end);
      }
    }
    perfLap('build.cooling.ms', tB); count('build.coolSlices', slices.length);
    // birth: the stress-free in-plane state when the part comes off; birthEnd: at the end of the print
    for (let i = 0; i < 3 * n0; i++) birth[i] += creep[i];
    lap('build');

    // --- eigenstrains and stiffness at the end of the print, and after removal at room temperature
    const Eon = new Float64Array(n), Eoff = new Float64Array(n);
    const eigOn = new Float64Array(n);
    const strainOnBed = new Float32Array(n), relaxed = new Float32Array(n);
    for (let v = 0; v < n; v++) {
      const T = th.tempEnd[v];
      Eon[v] = mat.E * fill[v] * soften(T);
      Eoff[v] = mat.E * fill[v];
      const thermal = mat.cte * (Math.min(T, Ts) - Ts);
      eigOn[v] = cal.shrinkScale * (thermal - th.relaxedStrain[v]);
      strainOnBed[v] = eigOn[v] + 0.5 * (birthEnd[3 * v] + birthEnd[3 * v + 1]);
      const full = mat.cte * (s.temps.room - Ts);
      relaxed[v] = full < 0 ? Math.min(1, Math.max(0, th.relaxedRemoval[v] / full)) : 0;
    }
    /** The part's shape once off the plate and at room temperature, from its stress-free in-plane state and relaxed strain when it came off. */
    const freeShape = function* (birthR: Float64Array, relaxedR: Float32Array, curl: Float64Array | null) {
      const eigOff = new Float64Array(n);
      let wsum = 0, meanOff = 0, meanXX = 0, meanYY = 0;
      for (let v = 0; v < n; v++) {
        eigOff[v] = cal.shrinkScale * (mat.cte * (s.temps.room - Ts) - relaxedR[v]);
        wsum += Eoff[v]; meanOff += Eoff[v] * eigOff[v];
        meanXX += Eoff[v] * birthR[3 * v]; meanYY += Eoff[v] * birthR[3 * v + 1];
      }
      // uniform shrinkage is compensated by the slicer's shrink factor; keep only the distortion
      meanOff /= wsum || 1; meanXX /= wsum || 1; meanYY /= wsum || 1;
      const birthOff = birthR.slice();
      for (let v = 0; v < n; v++) { eigOff[v] -= meanOff; birthOff[3 * v] -= meanXX; birthOff[3 * v + 1] -= meanYY; }
      const off = assemble(Eoff, eigOff, birthOff);
      const u = yield* solveFree(fe, off.A, off.load, gpu);
      // Curl from edges that let go stays in the part: later layers were laid onto the lifted shape.
      // (Held parts only distort by what creep relaxed; the bonded-only quick mode adds nothing here.)
      if (curl) for (let i = 0; i < u.length; i++) u[i] += curl[i];
      // each part comes off on its own: fit each one's bottom separately and report the worst
      const flat = { pv: 0, edgeRise: 0 };
      const shift = new Float64Array(2 * fe.nComp);
      for (let c = 0; c < fe.nComp; c++) {
        const f = flatness(fe, u, c);
        if (f.pv > flat.pv) flat.pv = f.pv;
        if (f.edgeRise > flat.edgeRise) flat.edgeRise = f.edgeRise;
        shift[2 * c] = f.shift[0]; shift[2 * c + 1] = f.shift[1];
      }
      return { u, flat, shift };
    };

    progress?.('Warp on the bed', at(SPAN.onBed, 0.5));
    const on = assemble(Eon, eigOn, birthEnd);
    lap('assemble');
    // Allow narrow peel fronts to settle before estimating the remaining grip.
    // solveOnBed exits early as soon as contacts stop changing.
    const rounds = full ? 24 : 1;
    const bed = yield* solveOnBed(fe, on.A, on.load, capacity, kBond, rounds, (f) => progress?.('Warp on the bed', at(SPAN.onBed, 0.55 + 0.45 * f)), undefined, 1e-5, 1, gpu);
    lap('solveOnBed');

    progress?.('Warp after removal', at(SPAN.free, 0));
    // Only the curl's height is kept, not its sideways part: the nozzle lays each layer at its own x and y
    // whatever the part below has done, and the in-plane mismatch that leaves is the birth strain's, already in
    // the free solve. Carrying the sideways part too bent the ABS drawer front (calibration/abs-drawer-h2d) the
    // wrong way along its bottom: its peeled ends swung towards the smooth face, where the scans have them
    // swung back. Every calibration piece scores the same either way (they're measured on their bottom's height).
    const curl = new Float64Array(bed.u.length);
    for (let i = 2; i < curl.length; i += 3) curl[i] = bed.u[i] - bed.uBonded[i];
    const { u: uFree, flat, shift } = yield* freeShape(birth, th.relaxedRemoval, curl);
    lap('solveFree');
    // a removal sweep: the shape after removal at each bed temperature it reached
    const removal: SimResult['removal'] = th.removals ? [] : undefined;
    if (removal) for (const r of removedAt) {
      // The last slice already supplied the main result's birth strain. Only
      // reuse it if cooling actually ended there (a sweep can time out).
      const f = r === removedAt.at(-1) && r.t === th.coolTime
        ? flat : (yield* freeShape(r.birth, r.relaxed, curl)).flat;
      removal.push({ bedC: r.bedC, coolTime: r.t, flatnessAfter: f.pv, rockAfter: f.edgeRise });
    }
    if (removal) lap('removalSweep');

    // --- metrics
    let maxDispAfter = 0;
    for (let i = 0; i < fe.nNodes; i++) {
      const c = fe.nodeComp[i];
      const m = Math.hypot(uFree[3 * i] - shift[2 * c], uFree[3 * i + 1] - shift[2 * c + 1], uFree[3 * i + 2]);
      if (m > maxDispAfter) maxDispAfter = m;
    }
    const doneAt = new Float64Array(fe.nComp);
    for (let v = 0; v < n; v++) if (th.depositTime[v] > doneAt[vm.comp[v]]) doneAt[vm.comp[v]] = th.depositTime[v];
    const uzBottom = new Float64Array(nb);
    for (let b = 0; b < nb; b++) uzBottom[b] = bed.u[3 * fe.bottom[b] + 2];
    const metrics = bedMetrics(fe, vm.grid.origin, capacity, s.calib.nozzleForce, { uz: uzBottom, state: bed.state, use: bed.use, useBonded: bed.useBonded, runaway: bed.runaway, full }, doneAt, {
      flatnessAfter: flat.pv, rockAfter: flat.edgeRise, maxDispAfter, printTime: th.printTime, chamberTemp: th.chamberTemp, coolTime: th.coolTime,
    });
    const detachedFraction = metrics.detachedFraction;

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
      snapshots: full ? th.snapshots.map(({ t, slab, temp }) => ({ t, slab, temp })) : [],
      layers: th.layers,
      metrics,
      warnings,
      timings,
      ...(removal ? { removal } : {}),
      // a quick run's bed solve is one fully bonded round: the same run with other bonds moves the same way
      ...(!full && !removalAt ? { quickBed: { uz: uzBottom, doneAt, metrics } } : {}),
    };
  }

  /**
   * The metrics of a quick run (full = false) of `s`, from the bed solve of a quick run of settings that
   * differ from `s` only in glue stick or brim (see mechanicsKey): exactly what run(s) would give.
   * Those only set how much the bonds hold. A quick run solves the part fully bonded, so it moves the
   * same either way. Recalculate peel and knock-over load with the new capacities.
   */
  rescore(s: SimSettings, from: QuickBed): Metrics {
    const vm = this.voxels(s);
    const fe = this.feModel(vm, s);
    const nb = fe.bottom.length;
    if (from.uz.length !== nb) throw new Error('rescore: not the same part');
    const { capacity, kBond } = bonds(vm, fe, s);
    const state = new Uint8Array(nb).fill(1), tension = new Float64Array(nb), use = new Float64Array(nb);
    for (let b = 0; b < nb; b++) tension[b] = bondTension(kBond[b], from.uz[b]);
    peelUse(fe, state, tension, capacity, use);
    return bedMetrics(fe, vm.grid.origin, capacity, s.calib.nozzleForce, { uz: from.uz, state, use, useBonded: use, runaway: false }, from.doneAt, from.metrics);
  }
}

/**
 * Settings with the glue stick and brim taken out: two settings with the same key give the same quick
 * run but for how much the bonds hold, so one is scored from the other (WarpSession.rescore).
 */
export function mechanicsKey(s: SimSettings): string {
  const byPart = s.process.byPart?.map(({ brimType, brimWidth, ...rest }) => rest);
  return JSON.stringify({ ...s, bed: { ...s.bed, glue: false }, process: { ...s.process, byPart, brimType: 'none', brimWidth: 0 } });
}

/** What each bottom node's bond can carry before it lets go (N), and its stiffness. */
function bonds(vm: VoxelModel, fe: FEModel, s: SimSettings) {
  const mat = s.material, cal = s.calib;
  const Ts = mat.tSolid;
  const { dx, dz } = vm.grid;
  const plateMul = mat.plateAdhesion[s.bed.plate] ?? 1;
  const bedFactor = Math.min(1, Math.max(0.25, (bedSurfaceTemp(s) - s.temps.room) / Math.max(5, Ts - 10 - s.temps.room))) ** (cal.adhesionBedPower > 0 ? cal.adhesionBedPower : 1);
  const sigma = mat.adhesion * plateMul * (s.bed.glue ? mat.glueFactor : 1) * bedFactor * cal.adhesionScale;
  const nb = fe.bottom.length;
  const brimJoint = BRIM_JOINT_MPA * s.process.firstLayerHeight; // N per mm of brimmed outline
  const capacity = new Float64Array(nb), kBond = new Float64Array(nb);
  for (let b = 0; b < nb; b++) {
    // the brim's hold, but no more than its join to the part can pass on
    capacity[b] = sigma * fe.bottomArea[b] + Math.min(sigma * fe.brimArea[b], brimJoint * fe.brimEdge[b]);
    kBond[b] = (5 * mat.E * Math.max(fe.bottomArea[b], 0.25 * dx * dx)) / dz;
  }
  return { capacity, kBond };
}

/** The bed solve, node by node (FEModel.bottom order). */
interface BedOutcome { uz: Float64Array; state: Uint8Array; use: Float64Array; useBonded: Float64Array; runaway: boolean; full?: boolean }

/**
 * Approximate the remaining contact by a rectangle with the same
 * total bond strength and weakest principal second moment. For a rectangle the RMS
 * distance from its centre line is width / sqrt(12), and a linear traction profile
 * reaches the edge strength at moment = total strength * width / 6 (N mm).
 * Brim forces act at the joint, where they enter the part.
 */
export function resistingMoment(fe: FEModel, capacity: Float64Array, nodes: number[], contact?: Pick<BedOutcome, 'state' | 'use'>) {
  const xy = fe.bottomXY;
  let force = 0, sx = 0, sy = 0;
  for (const b of nodes) {
    force += capacity[b];
    sx += capacity[b] * xy[2 * b];
    sy += capacity[b] * xy[2 * b + 1];
  }
  if (force <= 0) return 0;
  let xx = 0, yy = 0, cross = 0;
  for (const b of nodes) {
    const x = xy[2 * b] - sx / force, y = xy[2 * b + 1] - sy / force;
    xx += capacity[b] * x * x;
    yy += capacity[b] * y * y;
    cross += capacity[b] * x * y;
  }
  const weak = (xx + yy - Math.hypot(xx - yy, 2 * cross)) / 2;
  let limit = Math.sqrt(force * Math.max(0, weak) / 3);
  const det = xx * yy - cross * cross;
  if (!contact || det <= 0) return limit;

  // A rigid base tilting under moment M adds linear bond traction. Inverting
  // the centred second-moment matrix gives the traction per unit M in X/Y.
  // Average over the same physical patches as peelUse, then choose the push
  // direction that loads each patch most. A patch can only take the fraction
  // of its strength not already used by thermal peel.
  const hood = bondPatches(fe);
  for (const b of nodes) {
    let x = 0, y = 0, sum = 0;
    for (let q = hood.ptr[b]; q < hood.ptr[b + 1]; q++) {
      const i = hood.idx[q];
      if (contact.state[i] !== 1) continue;
      x += capacity[i] * (xy[2 * i] - sx / force);
      y += capacity[i] * (xy[2 * i + 1] - sy / force);
      sum += capacity[i];
    }
    const demand = Math.hypot(yy * x - cross * y, xx * y - cross * x);
    if (demand > 0) limit = Math.min(limit, Math.max(0, 1 - contact.use[b]) * sum * det / demand);
  }
  return limit;
}

export const TOPPLE_CAUTION = 0.7;

function bedMetrics(fe: FEModel, origin: number[], capacity: Float64Array, nozzleForce = 1, bed: BedOutcome, doneAt: Float64Array, rest: Pick<Metrics, 'flatnessAfter' | 'rockAfter' | 'maxDispAfter' | 'printTime' | 'chamberTemp' | 'coolTime'>): Metrics {
  const nb = fe.bottom.length;
  let maxLift = 0, aTot = 0, aDet = 0, peakUse = 0;
  for (let b = 0; b < nb; b++) {
    const uz = bed.uz[b];
    if (uz > maxLift) maxLift = uz;
    aTot += fe.bottomArea[b];
    if (bed.state[b] === 2) aDet += fe.bottomArea[b];
    else if (bed.use[b] > peakUse) peakUse = bed.use[b];
  }
  const detachedFraction = aTot > 0 ? aDet / aTot : 0;
  // robust peel risk: mean of the worst 3% of bonded utilisations, piece by piece (a small piece beside a
  // big one is judged on its own edges, not diluted by the big one's); the plate's is the worst piece's
  const topMean = (v: number[]) => {
    v.sort((a, b) => b - a);
    const k = Math.max(3, Math.ceil(0.03 * v.length));
    return v.slice(0, k).reduce((a, b) => a + b, 0) / Math.min(k, Math.max(1, v.length));
  };
  const pieces: PieceMetrics[] = [];
  const heights = new Float64Array(fe.nComp);
  for (let i = 0; i < fe.nNodes; i++) {
    const c = fe.nodeComp[i];
    heights[c] = Math.max(heights[c], fe.nodeIJK[3 * i + 2] * fe.spacing[2]);
  }
  for (let c = 0; c < fe.nComp; c++) {
    const nodes: number[] = [];
    const use: number[] = [];
    let area = 0, det = 0, lift = 0, sx = 0, sy = 0;
    for (let b = 0; b < nb; b++) {
      if (fe.nodeComp[fe.bottom[b]] !== c) continue;
      const a = fe.bottomArea[b];
      use.push(bed.useBonded[b]);
      // Only still-bonded contacts can resist an overturning moment. The quick
      // solve stops before release, so its estimate describes the intact base.
      if (bed.state[b] === 1) nodes.push(b);
      area += a; sx += a * fe.bottomXY[2 * b]; sy += a * fe.bottomXY[2 * b + 1];
      if (bed.state[b] === 2) det += a;
      lift = Math.max(lift, bed.uz[b]);
    }
    if (!use.length || area <= 0) continue; // not standing on the bed
    const [ox, oy] = origin;
    const height = heights[c];
    const toppleRisk = nozzleForce * height / Math.max(1e-6, resistingMoment(fe, capacity, nodes, bed.full ? bed : undefined));
    pieces.push({ at: [ox + sx / area, oy + sy / area], area, height, toppleRisk, peelRisk: topMean(use), maxLiftOnBed: lift, detachedFraction: det / area, doneTime: doneAt[c] });
  }
  pieces.sort((a, b) => b.area - a.area);
  const peelRisk = pieces.length ? Math.max(...pieces.map((p) => p.peelRisk)) : topMean(Array.from(bed.useBonded));
  const metrics: Metrics = {
    nozzleForce,
    toppleRisk: Math.max(0, ...pieces.map((p) => p.toppleRisk)),
    maxLiftOnBed: maxLift,
    detachedFraction,
    offBed: detachedFraction >= OFF_BED_FRACTION,
    peakAdhesionUse: peakUse,
    peelRisk,
    pieces,
    runaway: bed.runaway,
    flatnessAfter: rest.flatnessAfter,
    rockAfter: rest.rockAfter,
    maxDispAfter: rest.maxDispAfter,
    printTime: rest.printTime,
    chamberTemp: rest.chamberTemp,
    coolTime: rest.coolTime,
    score: 0,
  };
  metrics.score = scoreOf(metrics);
  return metrics;
}

/**
 * Snapshots at which the part so far is solved on the bed: one every `step` mm of height (fewer and
 * wider apart if that would make more than `maxCount`). The last slab is left out: the end-of-print
 * solve covers it. A part lower than one step has none, and comes out as before.
 */
function pickStages(snaps: ThermalResult['snapshots'], nz: number, dz: number, step: number, maxCount: number) {
  const pool = snaps.filter((x) => x.slab < nz - 1);
  const height = nz * dz;
  // heights at which to solve: every `step` mm below the top, or maxCount evenly spread
  let heights: number[] = [];
  for (let h = step; h < height - 0.5 * dz; h += step) heights.push(h);
  if (heights.length > maxCount) heights = Array.from({ length: maxCount }, (_, i) => ((i + 1) * height) / (maxCount + 1));
  const out: typeof pool = [];
  for (const h of heights) {
    const want = h / dz - 1; // the slab whose top is at h
    let best = pool[0];
    for (const p of pool) if (Math.abs(p.slab - want) < Math.abs(best.slab - want)) best = p;
    if (best && !out.includes(best)) out.push(best);
  }
  return out.sort((x, y) => x.slab - y.slab);
}

/** Let go over this much of the first layer and the part is taken to come off the bed (see Metrics.offBed). */
export const OFF_BED_FRACTION = 0.9;

/** Full runs include the curl and lost mechanical resistance of released contacts.
 * Quick runs score thermal peel on the intact base before those effects occur. */
export function scoreOf(m: Metrics): number {
  // Leave ordinary prints alone. Seek a margin below overload on vulnerable parts.
  const topple = 2 * Math.max(0, m.toppleRisk - TOPPLE_CAUTION) + 4 * Math.max(0, m.toppleRisk - 1);
  return m.flatnessAfter + 2 * m.peelRisk + 4 * Math.max(0, m.peelRisk - 1) + topple;
}

/** Best-fit plane through one part's bottom face after removal: peak-to-valley and edge rise vs centre. */
function flatness(fe: FEModel, u: Float64Array, comp: number) {
  const own = fe.bottom.filter((node) => fe.nodeComp[node] === comp);
  const nb = own.length;
  const xy = new Float64Array(2 * nb);
  for (let b = 0, o = 0; b < fe.bottom.length; b++) {
    if (fe.nodeComp[fe.bottom[b]] !== comp) continue;
    xy[2 * o] = fe.bottomXY[2 * b]; xy[2 * o + 1] = fe.bottomXY[2 * b + 1]; o++;
  }
  if (nb < 3) return { pv: 0, edgeRise: 0, shift: [0, 0] };
  fe = { ...fe, bottom: own };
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
