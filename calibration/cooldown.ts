import { pcg } from '../src/sim/fem';
import type { FEModel } from '../src/sim/mechanics';
import { addDiag, buildMultigrid } from '../src/sim/multigrid';
import { coolDownBed } from '../src/sim/thermal';
import type { SimSettings } from '../src/sim/types';
import type { CooldownTrial } from '../src/sim/warp';

export interface Release {
  mode: 'held' | 'center' | 'edge' | 'slide' | 'abrupt';
  start: number;
  end: number;
  tol?: number;
  contactScale?: number;
  refineAfterFirst?: number;
  /** Fraction of the footprint allowed to release over the whole interval. */
  maxLoss?: number;
}
export interface Trace {
  min: number; bed: number; solveBed: number; released: number; contact: number;
  creep: number; rounds: number; residual: number; penetration: number;
}

export function lostFraction(c: Release, bed: number) {
  if (c.mode === 'held' || bed >= c.start) return 0;
  if (c.mode === 'abrupt') return 1;
  if (!(c.end < c.start)) throw Error('Release must proceed toward colder temperatures');
  return (c.maxLoss ?? 1) * Math.min(1, (c.start - bed) / (c.start - c.end));
}

// Nested square fronts on each calibration plate independently. The square
// radius squared is its area fraction. Give all nodes in a ring the same rank.
export function ranks(fe: FEModel, edge: boolean) {
  const boxes = Array.from({ length: fe.nComp }, () => [Infinity, Infinity, -Infinity, -Infinity]);
  const xy = fe.bottomXY;
  for (let b = 0; b < fe.bottom.length; b++) {
    const box = boxes[fe.nodeComp[fe.bottom[b]]];
    for (let j = 0; j < 2; j++) {
      box[j] = Math.min(box[j], xy[2 * b + j]);
      box[j + 2] = Math.max(box[j + 2], xy[2 * b + j]);
    }
  }
  return Float64Array.from(fe.bottom, (node, b) => {
    const box = boxes[fe.nodeComp[node]];
    let r = 0;
    for (let j = 0; j < 2; j++) {
      const size = box[j + 2] - box[j];
      r = Math.max(r, Math.abs(2 * xy[2 * b + j] - box[j] - box[j + 2]) / (size + fe.spacing[j]));
    }
    return edge ? 1 - r * r : r * r;
  });
}

/** Mechanics only. A detached node loses tangential and tensile restraint.
 * Its compressive spring can still push on the bed. Fully free components
 * can translate away from the bed without strain (gravity is absent). */
export function cooldownTrial(s: SimSettings, opt: Release, rects: number[][]) {
  let order: Float64Array | undefined;
  let previous: Float64Array | undefined;
  let released = rects.map(() => 0), contact = rects.map(() => 0);
  let solveBed = coolDownBed(s, 0), rounds = 0, residual = 0, penetration = 0;
  const traces: Trace[][] = rects.map(() => []);
  const shapes: Float32Array[] = [];
  let indices: number[] | undefined;
  const trial: CooldownTrial = {
    refineAfterFirst: opt.refineAfterFirst,
    solve(t, fe, k, system) {
      rounds = 0; residual = 0; penetration = 0;
      solveBed = coolDownBed(s, t);
      const fraction = lostFraction(opt, solveBed);
      if (!fraction) return undefined;
      order ??= ranks(fe, opt.mode === 'edge');
      const { A, load } = system();
      const nb = fe.bottom.length, slide = opt.mode === 'slide';
      const bonded = new Uint8Array(nb), touching = new Uint8Array(nb);
      const anchors = new Int32Array(fe.nComp);
      const total = new Float64Array(fe.nComp), lost = total.slice(), compressed = total.slice();
      for (let b = 0; b < nb; b++) {
        const node = fe.bottom[b], c = fe.nodeComp[node];
        total[c] += fe.bottomArea[b];
        if (slide || order[b] > fraction) {
          bonded[b] = 1; anchors[c]++;
          const shear = k[b] * s.calib.bondShear * (slide ? 1 - fraction : 1);
          addDiag(A, 3 * node, shear); addDiag(A, 3 * node + 1, shear);
          addDiag(A, 3 * node + 2, k[b]);
        } else lost[c] += fe.bottomArea[b];
      }
      // Stabilize the multigrid preconditioner for rigid modes. Subtract the
      // shift in the actual matrix product so no fictitious bonds remain.
      const shift = 1e-9 * s.material.E * fe.spacing[0];
      for (let i = 0; i < A.n; i++) addDiag(A, i, shift);
      let u: Float64Array = previous ?? new Float64Array(A.n);
      for (;;) {
        const old = rounds >= 10 ? u.slice() : undefined;
        const mg = buildMultigrid(A, fe.nodeIJK, fe.dims, fe.spacing);
        const cg = pcg(A.n, (x, y) => {
          mg.mul(x, y);
          for (let i = 0; i < A.n; i++) y[i] -= shift * x[i];
        }, load, u, mg.apply, rounds < 10 ? opt.tol ?? 1e-5 : Math.min(opt.tol ?? 1e-5, 1e-7), 1200);
        residual = Math.max(residual, cg.residual);
        rounds++;
        // With stiff contact, changing all spring states at once can cycle.
        // Minimize the unilateral elastic potential along the Newton step
        // before choosing the next active set. Its derivative is monotone.
        let position: Float64Array = u;
        if (old) {
          // The unshortened Newton solution is already an equilibrium if
          // it satisfies every unilateral constraint in this active set.
          if (fe.bottom.every((node, b) => bonded[b] || !anchors[fe.nodeComp[node]] ||
            (touching[b] ? u[3 * node + 2] <= 1e-6 : u[3 * node + 2] >= -1e-6))) break;
          const d = u.map((v, i) => v - old[i]), ad = new Float64Array(A.n);
          mg.mul(d, ad);
          let start = 0, slope = 0;
          for (let i = 0; i < A.n; i++) {
            ad[i] -= shift * d[i];
            start += old[i] * ad[i] - load[i] * d[i];
            slope += d[i] * ad[i];
          }
          let lo = 0, hi = 1;
          for (let step = 0; step < 24; step++) {
            const a = (lo + hi) / 2;
            let grad = start + a * slope;
            for (let b = 0; b < nb; b++) {
              const node = fe.bottom[b], i = 3 * node + 2;
              if (bonded[b] || !anchors[fe.nodeComp[node]]) continue;
              const z = old[i] + a * d[i];
              grad += k[b] * (opt.contactScale ?? 0.01) * d[i] * (Math.min(z, 0) - touching[b] * z);
            }
            if (grad > 0) hi = a; else lo = a;
          }
          position = old.map((v, i) => v + hi * d[i]);
        }
        let changed = false;
        for (let b = 0; b < nb; b++) {
          const node = fe.bottom[b];
          if (bonded[b] || !anchors[fe.nodeComp[node]]) continue;
          const uz = position[3 * node + 2];
          if (touching[b] ? uz <= 1e-6 : uz >= -1e-6) continue;
          touching[b] ^= 1;
          addDiag(A, 3 * node + 2, (touching[b] ? k[b] : -k[b]) * (opt.contactScale ?? 0.01));
          changed = true;
        }
        if (!changed && (position === u || position.every((x, i) => Math.abs(x - u[i]) < 1e-7))) break;
        u = position;
        if (rounds >= 50) throw Error('Contact did not settle at ' + solveBed + ' ' + JSON.stringify(opt));
      }
      if (!Number.isFinite(residual) || !u.every(Number.isFinite)) throw Error('Invalid contact solution');
      for (let b = 0; b < nb; b++) if (touching[b]) {
        compressed[fe.nodeComp[fe.bottom[b]]] += fe.bottomArea[b];
        penetration = Math.max(penetration, -u[3 * fe.bottom[b] + 2]);
      }
      released = indices!.map(c => lost[c] / total[c]);
      contact = indices!.map(c => compressed[c] / total[c]);
      previous = u;
      return u;
    },
    observe(t, vm, fill, creep) {
      const { origin, dx } = vm.grid;
      indices ??= rects.map(([x0, x1, y0, y1]) => {
        const i = Math.floor(((x0 + x1) / 2 - origin[0]) / dx);
        const j = Math.floor(((y0 + y1) / 2 - origin[1]) / dx);
        const v = vm.map[i + vm.grid.nx * j];
        if (v < 0) throw Error('No plate at center');
        return vm.comp[v];
      });
      // Mean biaxial viscous strain in bottom minus top voxel, microstrain.
      for (let p = 0; p < rects.length; p++) {
        let bot = 0, top = 0, wb = 0, wt = 0;
        for (let v = 0; v < fill.length; v++) if (vm.comp[v] === indices[p]) {
          const e = 5e5 * (creep[3 * v] + creep[3 * v + 1]) * fill[v];
          if (vm.vk[v] === 0) { bot += e; wb += fill[v]; }
          if (vm.nbr[6 * v + 5] < 0) { top += e; wt += fill[v]; }
        }
        traces[p].push({ min: t / 60, bed: coolDownBed(s, t), solveBed, released: released[p],
          contact: contact[p], creep: bot / wb - top / wt, rounds, residual, penetration });
      }
    },
    removed(_, displacement) { shapes.push(Float32Array.from(displacement)); },
  };
  return { trial, traces, shapes };
}
