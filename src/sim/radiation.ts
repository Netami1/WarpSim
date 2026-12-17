import type { ProcessSettings } from './types';
import type { VoxelModel } from './voxelize';

const SIGMA = 5.670374419e-8; // W / (m² K⁴)

/** Direct view factor of equal coaxial disks. The disk diameter is a proxy for
 * the clear width between beads, not a reconstruction of the gyroid. */
export function diskView(gap: number, diameter: number): number {
  const s = 2 + (2 * gap / diameter) ** 2;
  return 2 / (s + Math.sqrt(s * s - 4));
}

/** Build one vertical skin-to-skin link across each enclosed sparse interval.
 * Both temperatures are sampled at the voxel containing the adjacent solid
 * layer. No link across exterior space, through solid plastic or inside one node.
 * The projected open area discounts perimeters and partially occupied columns. */
export function radiationLinks(vm: VoxelModel, proc: ProcessSettings, per: number, lf: Float32Array,
  emissivity: number, screening = 1) {
  if (!(emissivity > 0 && emissivity <= 1) || !(screening >= 0 && screening <= 1))
    throw new Error('Invalid infill radiation parameters');
  const { grid: { dx, dz }, nbr, occ, zLo, zHi } = vm;
  const area = dx * dx * 1e-6;
  const diameter = proc.lineWidth * (1 - proc.infill) / proc.infill;
  const links: { a: number; b: number; roof: number; factor: number }[] = [];
  for (let start = 0; start < occ.length; start++) {
    if (nbr[6 * start + 4] >= 0) continue;
    let floor = -1, gap = 0, open = 1;
    for (let v = start; v >= 0; v = nbr[6 * v + 5]) {
      for (let m = 0; m < per; m++) {
        const height = Math.min(m + 1, per * zHi[v]) - Math.max(m, per * zLo[v]);
        if (height < 1e-5) continue;
        // layerFill includes exterior air. Count only the void within the part.
        const voidArea = occ[v] - lf[per * v + m] / height;
        if (voidArea > 1e-5) {
          gap += height * dz / per;
          open = Math.min(open, voidArea);
          continue;
        }
        if (floor >= 0 && floor !== v && gap > 0) {
          const view = screening === 0 ? 1 : diskView(gap * screening, diameter);
          // Gray parallel surfaces, attenuated by the estimated direct view.
          const factor = SIGMA * area * Math.min(open, occ[floor], occ[v]) * view / (2 / emissivity - 1);
          links.push({ a: floor, b: v, roof: m + 1, factor });
        }
        floor = v;
        gap = 0;
        open = 1;
      }
    }
  }
  return links;
}

/** Split step after conduction. Freeze the secant conductance of T⁴ at the start
 * of this exchange and solve the pair implicitly. The same joules leave and
 * enter the two nodes even if either has very little thermal mass. */
export function exchangeRadiation(links: ReturnType<typeof radiationLinks>, temp: Float64Array,
  capacity: Float64Array, deposited: Uint8Array, dt: number) {
  for (let i = 0; i < links.length; i++) {
    const { a, b, roof, factor } = links[i];
    if (deposited[b] < roof) continue;
    const ta = temp[a] + 273.15, tb = temp[b] + 273.15;
    const gdt = dt * factor * (ta + tb) * (ta * ta + tb * tb);
    const heat = gdt * (ta - tb) / (1 + gdt * (1 / capacity[a] + 1 / capacity[b]));
    temp[a] -= heat / capacity[a];
    temp[b] += heat / capacity[b];
  }
}
