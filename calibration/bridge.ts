import type { DepositionTrial } from '../src/sim/thermal';
import type { SimSettings } from '../src/sim/types';
import { layerFill, type VoxelModel } from '../src/sim/voxelize';

export interface BridgeOptions {
  clock?: boolean; // M73 layer intervals on the thickness prints
  timing?: boolean;
  fan?: boolean;
  mass?: number; // relative heat capacity of the first roof road
  stiffness?: number; // relative load-bearing area of that road
  strain?: number; // free axial strain along the bridge at birth
}

// Only the broad plate roofs, in the box layouts of fit-core.ts. Layer times
// come from M73 (minute precision). Extrusion durations and directions from
// bridge-paths.mjs. The walls and turnarounds are approximated by a raster.
function roofs(id: string) {
  const pla = id.startsWith('PLA');
  if (id === 'PLA1' || id === 'PETG2')
    return [{ layer: 11, x: 0, y: 45, angle: pla ? 170.595 : 154.529, minutes: 17, duration: 979, first: true }];
  if (!['PETG3', 'PETG3b', 'PLA4'].includes(id)) throw Error('No measured plate roof for ' + id);
  return [
    { layer: 11, x: 65, y: -65, angle: 165.669, minutes: 13, duration: 624, first: false },
    { layer: 16, x: -65, y: 65, angle: 111.43, minutes: pla ? 11 : 12, duration: 624, first: false },
    { layer: 21, x: 65, y: 65, angle: 57.984, minutes: 11, duration: 623, first: true },
  ];
}

export function bridgeTrial(id: string, options: BridgeOptions) {
  return (vm: VoxelModel, fill: Float32Array, s: SimSettings): DepositionTrial => {
    const { grid: { dx, nx, origin }, comp, vi, vj, slabs, nbr } = vm;
    const { per, f } = layerFill(vm, s.process);
    const n = fill.length, birth = new Float64Array(n * 3);
    const trial: DepositionTrial = { layers: new Map(), mix: new Map(), capacityFill: fill.slice(), stiffnessFill: fill.slice(), birth };
    if (options.clock) {
      if (!['PETG3', 'PETG3b', 'PLA4'].includes(id)) throw Error('No thickness-series clock for ' + id);
      const minutes = id === 'PLA4'
        ? [191,165,153,141,130,118,112,106,100,95,88,75,70,65,60,54,43,39,34,30,25,14,11,8,5,1]
        : [195,169,156,144,132,120,114,108,102,96,89,76,71,66,61,55,43,39,35,31,26,15,12,8,5,1];
      // Only 25 body layers. Share the last minute across any remaining partial voxel layers.
      trial.durations = Array.from({ length: per * slabs.length }, (_, i) =>
        i < 25 ? 60 * (minutes[i] - minutes[i + 1]) : 60 / (per * slabs.length - 25));
    }
    if (s.process.layerHeight !== 0.2 || s.process.topLayers !== 5 || s.process.infill !== 0.1)
      throw Error('Bridge observations require the original 0.2 mm, 5 top, 10% layout');
    for (const { layer, x, y, angle, minutes, duration, first } of roofs(id)) {
      const L = layer - 1, k = Math.floor(L / per), m = L % per;
      const center = vm.map[Math.floor((x - origin[0]) / dx) + nx * Math.floor((y - origin[1]) / dx)];
      if (center < 0) throw Error('Plate centre not found');
      const component = comp[center], slab = Array.from(slabs[k]);
      const ax = Math.cos(angle * Math.PI / 180), ay = Math.sin(angle * Math.PI / 180);
      const plate = slab.filter(v => comp[v] === component);
      if (!plate.length) throw Error('No roof on layer ' + layer);
      if (options.timing) {
        const seconds = 60 * minutes, start = first ? 0 : seconds - duration;
        const fraction = new Float64Array(n);
        // Keep the time on the bridge local to this plate. Other components
        // (sparse infill and small marks) take the remaining part of the layer.
        plate.sort((a, b) => (vj[a] - vj[b]) * ax - (vi[a] - vi[b]) * ay);
        plate.forEach((v, i) => { fraction[v] = (start + duration * (i + 0.5) / plate.length) / seconds; });
        const rest = slab.filter(v => comp[v] !== component);
        rest.forEach((v, i) => { fraction[v] = ((first ? duration : 0) + (seconds - duration) * (i + 0.5) / rest.length) / seconds; });
        const order = slab.sort((a, b) => fraction[a] - fraction[b]);
        const fan = options.fan ? (id.startsWith('PLA') ? 100 : 50) : undefined;
        trial.layers.set(L, { seconds, start, duration, fan, order, fraction, component });
      }
      for (const v of plate) {
        // Previous sublayer's void fraction excludes perimeters and exterior air.
        const below = m ? v : nbr[6 * v + 4];
        if (below < 0) continue;
        const interior = Math.max(0, Math.min(f[v * per + m],
          (vm.occ[below] - f[below * per + (m || per) - 1]) / (1 - s.process.infill)));
        if (interior < 1e-5) continue;
        const added = ((options.mass ?? 1) - 1) * interior;
        trial.capacityFill[v] += added / per;
        if (options.mass !== undefined) {
          // Mix sublayers by deposited mass just within the roof-bearing voxel.
          // mass=1 is the control for changing the original equal-share mixing.
          let total = 0;
          for (let j = 0; j < per; j++) {
            const index = k * per + j, amount = f[v * per + j] + (j === m ? added : 0);
            total += amount;
            if (!trial.mix.has(index)) trial.mix.set(index, new Float64Array(n).fill(-1));
            trial.mix.get(index)![v] = total > 0 ? amount / total : 0;
          }
        }
        const stiffness = options.stiffness ?? 1;
        trial.stiffnessFill[v] += (stiffness - 1) * interior / per;
        const eps = (options.strain ?? 0) * stiffness * interior / (per * trial.stiffnessFill[v]);
        birth[3 * v] = eps * ax * ax;
        birth[3 * v + 1] = eps * ay * ay;
        birth[3 * v + 2] = eps * 2 * ax * ay;
      }
    }
    return trial;
  };
}
