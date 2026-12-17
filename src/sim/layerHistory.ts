import { bottomFaceStrain, elemPlaneStrain, type FEModel } from './mechanics';
import { layerPositions, section, type Section } from './moments';
import { runThermal, type ThermalResult } from './thermal';
import type { SimSettings } from './types';
import { layerFill, type VoxelModel } from './voxelize';

/** Offline ablations. The mechanical mesh, build stages and material constants stay fixed. */
export interface LayerStudy {
  mode: 'control' | 'thermal' | 'slabs' | 'layers' | 'geometry' | 'moments';
  dt: number;
}

// Keep the parent voxel's shell calculation, XY coverage and layer order. Empty
// slices of partial-height voxels must neither receive hot plastic nor conduct.
export function splitThermalGrid(vm: VoxelModel, s: SimSettings) {
  const { per, f } = layerFill(vm, s.process);
  const n = f.length, nz = vm.grid.nz * per;
  const grid = { ...vm.grid, nz, dz: s.process.layerHeight };
  const vi = new Int32Array(n), vj = new Int32Array(n), vk = new Int32Array(n);
  const voxels = new Int32Array(n), map = new Int32Array(vm.map.length * per).fill(-1);
  const occ = new Float32Array(n), zLo = new Float32Array(n), zHi = new Float32Array(n);
  const nbr = new Int32Array(6 * n).fill(-1), comp = new Int32Array(n);
  const slabs = Array.from({ length: nz }, () => [] as number[]);
  const weights = new Float64Array(n);
  for (let v = 0; v < vm.voxels.length; v++) {
    let total = 0;
    for (let m = 0; m < per; m++) {
      const i = per * v + m;
      vi[i] = vm.vi[v]; vj[i] = vm.vj[v]; vk[i] = per * vm.vk[v] + m;
      comp[i] = vm.comp[v];
      zLo[i] = Math.max(0, per * vm.zLo[v] - m);
      zHi[i] = Math.min(1, per * vm.zHi[v] - m);
      if (zHi[i] - zLo[i] < 1e-6) { f[i] = zLo[i] = zHi[i] = 0; continue; }
      occ[i] = vm.occ[v];
      voxels[i] = vi[i] + grid.nx * (vj[i] + grid.ny * vk[i]);
      map[voxels[i]] = i;
      slabs[vk[i]].push(i);
      total += f[i];
    }
    for (let i = per * v; i < per * (v + 1); i++) weights[i] = f[i] / (total || 1);
  }
  for (let i = 0; i < n; i++) {
    if (!occ[i]) continue;
    for (let d = 0; d < 6; d++) {
      const parent = vm.nbr[6 * Math.floor(i / per) + d];
      const q = d < 4 ? parent * per + i % per : map[voxels[i] + (d === 4 ? -1 : 1) * grid.nx * grid.ny];
      if (q >= 0 && occ[q]) nbr[6 * i + d] = q;
    }
  }
  const fine: VoxelModel = { ...vm, grid, vi, vj, vk, voxels, map, occ, zLo, zHi, comp, nbr,
    slabs: slabs.map(a => Int32Array.from(a)) };
  return { fine, per, weights, f };
}

export function layerThermal(vm: VoxelModel, s: SimSettings, opt: LayerStudy, progress?: (p: number) => void) {
  const { fine, per, weights, f } = splitThermalGrid(vm, s);
  const n = vm.voxels.length;
  const trackDose = opt.mode !== 'thermal';
  const heat = runThermal(fine, f, s, progress, undefined, undefined, { dt: opt.dt, rasterPeriod: per, trackDose });
  const project = (x: Float32Array) => {
    const out = new Float32Array(n);
    for (let v = 0; v < n; v++) {
      let sum = 0;
      for (let i = per * v; i < per * (v + 1); i++) if (weights[i]) sum += weights[i] * x[i];
      out[v] = sum;
    }
    return out;
  };
  const depositTime = new Float32Array(n).fill(Infinity);
  for (let i = 0; i < f.length; i++) if (weights[i]) {
    const v = Math.floor(i / per);
    depositTime[v] = Math.min(depositTime[v], heat.depositTime[i]);
  }
  const stride = Math.max(1, Math.ceil(vm.grid.nz / 120));
  const snapshots = heat.snapshots.filter(({ slab }) => (slab + 1) % per === 0 &&
    (Math.floor(slab / per) % stride === 0 || slab === fine.grid.nz - 1))
    .map(x => ({ slab: Math.floor(x.slab / per), t: x.t, temp: project(x.temp), relaxed: project(x.relaxed) }));
  const th: ThermalResult = { ...heat, depositTime, snapshots, tempEnd: project(heat.tempEnd),
    relaxedStrain: project(heat.relaxedStrain), tempRemoval: project(heat.tempRemoval),
    relaxedRemoval: project(heat.relaxedRemoval), cool: heat.cool.map(x => ({ t: x.t, temp: project(x.temp) })) };
  return { th, heat, per, weights, f, pos: opt.mode === 'moments' ? layerPositions(vm, per) : undefined };
}

/** Parallel layers with shared displacement unknowns. When pos is supplied,
 * integrate in-plane moments and sample each layer at its own centroid. */
export function layerCreep(data: ReturnType<typeof layerThermal>, s: SimSettings, fe: FEModel, dx: number,
  fill: Float32Array, birth: Float64Array, creep: Float64Array, Es: Float64Array, eig: Float64Array, plane: Float64Array) {
  const { heat, per, weights, f, pos } = data;
  const { material: mat, calib: cal } = s;
  const n = f.length;
  const elastic = new Float64Array(3 * n), visc = new Float64Array(3 * n);
  const dose = new Float64Array(n), gain = new Float64Array(n), thermal = new Float64Array(n);
  const strain = new Float64Array(3);
  const bottom = new Float64Array(3);
  const tangent = pos && new Float64Array(n);
  let current: Section | undefined;
  const tau = mat.relaxTau0 * cal.creepScale, dec = cal.creepDecadeK || mat.relaxDecadeK;
  let next = 0;
  return {
    get current() { return current; },
    // Capture the committed state before the next phase changes visc. At
    // release the uniform room-temperature modulus restores volume weights.
    finalSection(onBed: boolean) {
      if (!pos || !tangent) return undefined;
      const relaxed = onBed ? heat.relaxedStrain : heat.relaxedRemoval;
      for (let i = 0; i < n; i++) {
        if (!weights[i]) { tangent[i] = 0; continue; }
        const T = onBed ? heat.tempEnd[i] : s.temps.room;
        tangent[i] = f[i] * (onBed ? Math.min(1, Math.max(0.02, (mat.tSolid - T) / 10)) : 1);
        thermal[i] = cal.shrinkScale * (mat.cte * (Math.min(T, mat.tSolid) - mat.tSolid) - relaxed[i]);
      }
      return section(pos, tangent, thermal, visc);
    },
    nextPrint(t: number, slabsOnly: boolean) {
      while (next < heat.snapshots.length && heat.snapshots[next].t <= t) {
        const snap = heat.snapshots[next++];
        for (let i = 0; i < n; i++) dose[i] += snap.dose![i];
        if (!slabsOnly || next % per === 0) return snap;
      }
      return undefined;
    },
    addCool(index: number, dt: number) {
      const temp = heat.cool[index].temp;
      for (let i = 0; i < n; i++) {
        const T = temp[i];
        if (Number.isFinite(T)) dose[i] += dt / (T >= mat.tSolid ? 0.2 * tau : tau * Math.pow(10, (mat.tSolid - T) / dec));
      }
    },
    prepare(temp: Float32Array, relaxed: Float32Array) {
      plane.fill(0); eig.fill(0); Es.fill(0); gain.fill(0);
      tangent?.fill(0);
      for (let i = 0; i < n; i++) {
        const T = temp[i];
        if (!weights[i] || !Number.isFinite(T)) continue;
        const v = Math.floor(i / per);
        const x = dose[i], g = x < 1e-6 ? 1 - x / 2 : Math.max(1e-3, -Math.expm1(-x) / x);
        const keep = Math.exp(-x) / g;
        gain[i] = g;
        thermal[i] = cal.shrinkScale * (mat.cte * (Math.min(T, mat.tSolid) - mat.tSolid) - relaxed[i]);
        const stiffness = mat.E * f[i] / per * Math.min(1, Math.max(0.02, (mat.tSolid - T) / 10)) * g;
        if (tangent) tangent[i] = stiffness;
        Es[v] += stiffness;
        eig[v] += stiffness * thermal[i];
        for (let k = 0; k < 3; k++) {
          const j = 3 * i + k;
          visc[j] += (1 - keep) * elastic[j];
          plane[3 * v + k] += stiffness * visc[j];
        }
      }
      dose.fill(0);
      if (pos && tangent) current = section(pos, tangent, thermal, visc);
      for (let v = 0; v < fill.length; v++) {
        if (!Es[v]) { Es[v] = 1e-3 * mat.E * fill[v]; continue; }
        eig[v] /= Es[v];
        for (let j = 3 * v; j < 3 * v + 3; j++) plane[j] = birth[j] + plane[j] / Es[v];
      }
    },
    commit(u: Float64Array) {
      creep.fill(0);
      for (let v = 0; v < fill.length; v++) {
        elemPlaneStrain(fe, u, v, dx, strain, 0);
        if (pos) bottomFaceStrain(fe, u, v, dx, bottom, 0);
        for (let i = v * per; i < (v + 1) * per; i++) {
          if (!gain[i]) continue;
          for (let k = 0; k < 3; k++) {
            const j = 3 * i + k, p = 3 * v + k;
            const local = strain[k] + (pos ? pos.z[i] * (strain[k] - bottom[k]) : 0);
            const m = local - birth[p] - (k < 2 ? thermal[i] : 0);
            elastic[j] = gain[i] * (m - visc[j]);
            visc[j] = m - elastic[j];
            creep[p] += weights[i] * visc[j];
          }
        }
      }
    },
  };
}
