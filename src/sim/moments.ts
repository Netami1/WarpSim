import { layerFill, type VoxelModel } from './voxelize';
import type { ProcessSettings } from './types';

/** Through-height integrals in natural coordinates z = -1 at bottom, +1 at top.
 * The existing element already includes the uniform section's moments (0, 1/3).
 * cov = <z eigenstrain> - <z><eigenstrain>, with stiffness-weighted means. */
export interface Section {
  first: Float64Array;
  secondDelta: Float64Array;
  cov: Float64Array;
}

export function layerPositions(vm: VoxelModel, per: number) {
  const z = new Float64Array(vm.voxels.length * per), z2 = new Float64Array(z.length);
  for (let i = 0; i < z.length; i++) {
    const v = Math.floor(i / per), m = i % per;
    const a = 2 * Math.max(vm.zLo[v], m / per) - 1;
    const b = 2 * Math.min(vm.zHi[v], (m + 1) / per) - 1;
    if (b <= a) continue;
    z[i] = (a + b) / 2;
    z2[i] = z[i] ** 2 + (b - a) ** 2 / 12;
  }
  return { z, z2, per };
}

/** Plastic volume weights for a shared voxel state, tangent stiffness weights
 * for separate layer states. Uniform birth or shrink offsets cancel from cov. */
export function section(pos: ReturnType<typeof layerPositions>, stiffness: Float32Array | Float64Array,
  thermal?: Float64Array, visc?: Float64Array): Section {
  const { z, z2, per } = pos;
  const n = z.length / per;
  const first = new Float64Array(n), secondDelta = new Float64Array(n), cov = new Float64Array(3 * n);
  for (let v = 0; v < n; v++) {
    let w = 0, a = 0, b = 0;
    for (let i = v * per; i < (v + 1) * per; i++) {
      w += stiffness[i];
      a += stiffness[i] * z[i];
      b += stiffness[i] * z2[i];
    }
    if (!w) continue;
    first[v] = a / w;
    secondDelta[v] = b / w - 1 / 3;
    if (thermal && visc) for (let i = v * per; i < (v + 1) * per; i++) {
      if (!stiffness[i]) continue;
      const factor = stiffness[i] * (z[i] - first[v]) / w;
      for (let k = 0; k < 3; k++) cov[3 * v + k] += factor * (visc[3 * i + k] + (k < 2 ? thermal[i] : 0));
    }
  }
  return { first, secondDelta, cov };
}

export function geometrySection(vm: VoxelModel, proc: ProcessSettings) {
  const { per, f } = layerFill(vm, proc);
  return section(layerPositions(vm, per), f);
}
