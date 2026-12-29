import { thermalBuffers } from './thermalStep';
import type { LayerStat, SimSettings } from './types';
import { count, lap, maxOf, now } from './perf';
import { layerFill, type VoxelModel } from './voxelize';

// Layer-by-layer transient heat conduction on the voxel grid (explicit finite volume), with
// deposition of hot material, bed contact, part-fan / aux-fan / natural convection and a
// temperature-dependent stress-relaxation law that tracks how much of each voxel's thermal
// shrinkage has been "forgiven" by creep while it was still warm.

export interface ThermalResult {
  tempEnd: Float32Array;
  depositTime: Float32Array;
  /** relaxed thermal strain (≤ 0) per voxel at the end of the print */
  relaxedStrain: Float32Array;
  /** temperatures (NaN = not printed yet) and relaxed strain at the end of some slabs */
  snapshots: { t: number; slab: number; temp: Float32Array; relaxed: Float32Array }[];
  layers: LayerStat[];
  printTime: number;
  chamberTemp: number;
  /** the cool-down on the plate after the print, before removal: temperatures every minute (t from the end of the print) */
  cool: { t: number; temp: Float32Array }[];
  /** temperatures and relaxed strain when the part is taken off */
  tempRemoval: Float32Array;
  /** s on the plate after the print before removal */
  coolTime: number;
  relaxedRemoval: Float32Array;
  /**
   * With a removal sweep: the bed temperatures it reached (within 4 h), warmest first, each with when
   * (s after the print), the last cool-down snapshot by then (-1: as the print ended) and the relaxed strain.
   */
  removals?: { bedC: number; t: number; cool: number; relaxed: Float32Array }[];
}

/** Air temperature inside the printer while printing. */
export function chamberTemperature(s: SimSettings): number {
  return chamberState(s).temp;
}

/**
 * Steady chamber air temperature and how hard the chamber fan runs (0–1). 'auto' is Bambu's
 * chamber auto-cooling (the air duct's cooling mode, top vent open): the start G-code's
 * M142 … U0.3 V0.5 keeps the fan between 30% and 50%, ramping up over the last 5 °C below
 * chamberAutoTemp, and an H2D logged it at 30–50% through a whole print with the chamber well
 * under its 40 °C. If even that cannot hold the target, the fan runs harder.
 */
export function chamberState(s: SimSettings): { temp: number; fan: number } {
  const { printer, temps, cooling, calib } = s;
  const room = temps.room;
  if (!printer.enclosed) return { temp: room + 0.04 * (temps.bed - room), fan: 0 };
  const door = cooling.doorOpen ? 0.3 : 1;
  const passive = (fan: number) => room + calib.passiveChamberGain * (temps.bed - room) * door * (1 - 0.5 * fan);
  let fan = cooling.chamberFan === 'fixed' ? cooling.exhaustFan / 100 : 0;
  let t = passive(fan);
  if (cooling.chamberFan === 'auto') {
    const target = Math.max(room, cooling.chamberAutoTemp);
    // the firmware's floor, rising from 30% at 5 °C under the target to 50% at it
    const ramp = (tt: number) => AUTO_FAN_MIN + (AUTO_FAN_MAX - AUTO_FAN_MIN) * Math.min(1, Math.max(0, (tt - (target - 5)) / 5));
    fan = AUTO_FAN_MIN;
    for (let i = 0; i < 4; i++) { t = passive(fan); fan = ramp(t); }
    t = passive(fan);
    if (t > target) {
      // the fan speed that brings the chamber down to the target, at most full speed
      const need = 2 * (1 - (target - room) / Math.max(1e-6, passive(0) - room));
      fan = Math.max(fan, Math.min(1, need));
      t = Math.max(target, passive(fan));
    }
  }
  if (printer.chamberHeaterMax > 0 && temps.chamberTarget > 0 && !cooling.doorOpen) {
    t = Math.max(t, Math.min(temps.chamberTarget, printer.chamberHeaterMax));
  }
  return { temp: t, fan };
}

/** Bambu's chamber auto-cooling fan range (M142 U / V). */
export const AUTO_FAN_MIN = 0.3, AUTO_FAN_MAX = 0.5;

/** Extra convection on an open-frame printer: room drafts reach every surface. */
export const OPEN_DRAFT_H = 15;

/**
 * Temperature of the plate surface the part sits on. The set point is measured in the heater;
 * the sheet, magnet and coating above it lose heat to the air, more so in drafts on an open frame.
 * (The chamber fan's draught is left out here: counting it on the plate made the scanned PLA / PETG
 * pieces fit worse.)
 */
export function bedSurfaceTemp(s: SimSettings): number {
  const air = chamberTemperature(s);
  const rh = s.calib.plateResistance * (s.calib.hNatural + (s.printer.enclosed ? 0 : OPEN_DRAFT_H));
  return s.temps.bed - (rh / (1 + rh)) * Math.max(0, s.temps.bed - air);
}

/** Bambu-style part-cooling fan speed for a layer (percent). */
export function layerFan(s: SimSettings, layerIndex: number, layerTime: number): number {
  const c = s.cooling;
  if (layerIndex < c.closeFanFirstLayers) return 0;
  let fan: number;
  if (layerTime <= c.slowDownLayerTime) fan = c.fanMax;
  else if (layerTime >= c.fanCoolingLayerTime) fan = c.fanMin;
  else {
    const f = (layerTime - c.slowDownLayerTime) / Math.max(1e-6, c.fanCoolingLayerTime - c.slowDownLayerTime);
    fan = c.fanMax - (c.fanMax - c.fanMin) * f;
  }
  // Slicer presets number the full-speed layer from 1, while layerIndex starts at 0.
  const layerNumber = layerIndex + 1;
  if (layerNumber < c.fullFanSpeedLayer) {
    fan *= (layerNumber - c.closeFanFirstLayers) / (c.fullFanSpeedLayer - c.closeFanFirstLayers);
  }
  return fan;
}

/** Squared Euclidean distance transform in place on an nx × ny grid (cells: 0 at the sources, a large number elsewhere), in cells². */
function edt2(f: Float64Array, nx: number, ny: number) {
  const m = Math.max(nx, ny);
  const g = new Float64Array(m), d = new Float64Array(m), z = new Float64Array(m + 1), w = new Int32Array(m);
  const pass = (len: number, get: (i: number) => number, set: (i: number, x: number) => void) => {
    for (let i = 0; i < len; i++) g[i] = get(i);
    let k = 0; w[0] = 0; z[0] = -Infinity; z[1] = Infinity;
    for (let q = 1; q < len; q++) {
      let s2 = (g[q] + q * q - (g[w[k]] + w[k] * w[k])) / (2 * q - 2 * w[k]);
      while (s2 <= z[k]) { k--; s2 = (g[q] + q * q - (g[w[k]] + w[k] * w[k])) / (2 * q - 2 * w[k]); }
      k++; w[k] = q; z[k] = s2; z[k + 1] = Infinity;
    }
    k = 0;
    for (let q = 0; q < len; q++) { while (z[k + 1] < q) k++; const p = w[k]; d[q] = (q - p) * (q - p) + g[p]; }
    for (let i = 0; i < len; i++) set(i, d[i]);
  };
  for (let j = 0; j < ny; j++) pass(nx, (i) => f[i + nx * j], (i, x) => { f[i + nx * j] = x; });
  for (let i = 0; i < nx; i++) pass(ny, (j) => f[i + nx * j], (j, x) => { f[i + nx * j] = x; });
}

export function runThermal(
  vm: VoxelModel, fill: Float32Array, s: SimSettings,
  onProgress?: (f: number) => void,
  /** bed temperatures to note the part at on the plate as it cools (a removal sweep); the cool-down runs to the coldest */
  removalAt?: number[],
): ThermalResult {
  const { grid, nbr, slabs, vi, vj, vk } = vm;
  const n = vm.voxels.length;
  const { dx, dz } = grid;
  const mat = s.material, proc = s.process, cal = s.calib;
  const Ts = mat.tSolid;
  const tCh = chamberTemperature(s);
  const tBed = bedSurfaceTemp(s);

  // --- material properties in mm units
  const rho = mat.density * 1e-6; // kg/mm³
  const kmm = mat.conductivity * 1e-3; // W/(mm·K)
  const hScale = 1e-6; // W/m²K -> W/mm²K
  const Vvox = dx * dx * dz;
  const Axy = dx * dz; // side face area
  const Az = dx * dx; // top/bottom face area

  // sparse infill conducts through its plastic and through the still air shut in its cells
  const kAir = 0.026e-3; // W/(mm·K)
  const kOf = (f: number) => kmm * f + kAir * (1 - f);
  // Up and down, heat crosses a voxel's layers one after another (shell over infill, say): the resistance
  // of each half of a voxel is that of its layers in series, not of their mean fill, or a coarse grid that
  // blends a plate's solid skins into its infill would let heat through the infill several times as easily.
  const { per, f: lf } = layerFill(vm, proc);
  // Float32 coverage can leave a trace of plastic at an exact layer boundary.
  const minFill = 1e-6;
  const halfR = (v: number, upper: boolean) => {
    let r = 0;
    for (let m = 0; m < per; m++) {
      const w = 2 * m + 1 === per ? 0.5 : (2 * m + 1 > per) === upper ? 1 : 0; // the middle layer of an odd count is split
      if (w) r += (w * dz) / per / kOf(lf[per * v + m]);
    }
    return r;
  };
  const decK = mat.relaxDecadeK;
  const relaxCutoff = Ts - 8 * decK; // below this, relaxation over a print is negligible
  const RELAX_DT = 0.01; // K
  const buffers = thermalBuffers(n, slabs.length, Math.ceil((Ts - relaxCutoff) / RELAX_DT) + 2);
  const { C, dep, eps, total, source, conductance, relaxTab, implicit, advanceFull } = buffers;
  const G = new Float64Array(6 * n);
  for (let v = 0; v < n; v++) {
    const f = Math.max(0.05, fill[v]);
    C[v] = rho * mat.specificHeat * Vvox * f;
    const kv = kOf(fill[v]);
    for (let d = 0; d < 6; d++) {
      const q = nbr[6 * v + d];
      if (q < 0) continue;
      if (d < 4) {
        const kq = kOf(fill[q]);
        G[6 * v + d] = ((2 * kv * kq) / (kv + kq) * Axy) / dx;
      } else G[6 * v + d] = Az / (d === 5 ? halfR(v, true) + halfR(q, false) : halfR(v, false) + halfR(q, true));
    }
  }
  const area = [Axy, Axy, Axy, Axy, Az, Az];
  // each voxel's own open faces: a side as tall as the part is in it, a top or bottom as much of it as the part covers
  const faceArea = new Float64Array(6 * n);
  for (let v = 0; v < n; v++) for (let d = 0; d < 6; d++) faceArea[6 * v + d] = area[d] * (d < 4 ? vm.zHi[v] - vm.zLo[v] : vm.occ[v]);
  // convective weights per face direction
  const wFan = [0.5, 0.5, 0.5, 0.5, 0.15, 1.0];
  const dir = s.printer.fanDirection;
  const wAux =
    dir === 'right' ? [0.35, 1, 0.6, 0.6, 0.2, 0.7]
      : dir === 'both' ? [1, 1, 0.6, 0.6, 0.2, 0.7]
        : [1, 0.35, 0.6, 0.6, 0.2, 0.7];
  const hasAux = s.printer.auxFan;
  const hBed = cal.hBedContact * hScale * Az; // a whole voxel's; one at the outline touches the bed over its share (occ)

  // --- layer schedule
  const lh = proc.layerHeight;
  const subPerSlab = Math.max(1, Math.round(dz / lh));
  const nz = slabs.length;
  const layers: LayerStat[] = [];
  const slabStart = new Float64Array(nz + 1);
  // each printed layer's start and time (a slab holds subPerSlab layers; only the very first is slowed to the first-layer speed)
  const subStart = new Float64Array(nz * subPerSlab);
  const subTime = new Float64Array(nz * subPerSlab);
  const slabFan = new Float64Array(nz * subPerSlab);
  const slabAux = new Float64Array(nz * subPerSlab);
  let t = 0;
  for (let k = 0; k < nz; k++) {
    slabStart[k] = t;
    for (let sub = 0; sub < subPerSlab; sub++) {
      const L = k * subPerSlab + sub;
      // this layer's own plastic (a slab can hold shell layers and infill ones, and a slow-down applies layer by layer)
      subStart[L] = t;
      let vol = 0, count = 0;
      for (const v of slabs[k]) {
        const fraction = lf[per * v + sub];
        if (fraction <= minFill) continue;
        vol += fraction * dx * dx * lh;
        count++;
      }
      // Keep internal slab indexing, but charge no overhead or minimum time for padding.
      if (!count) continue;
      const path = vol / (proc.lineWidth * lh);
      const flowT = vol / Math.max(1, 0.9 * proc.maxVolSpeed);
      const speedT = path / (L === 0 ? proc.firstLayerSpeed : proc.printSpeed);
      let lt = Math.max(speedT, flowT) + 1.5; // + layer change / travel overhead
      if (s.cooling.slowDownEnabled && lt < s.cooling.slowDownLayerTime) lt = s.cooling.slowDownLayerTime;
      subTime[L] = lt;
      const fan = layerFan(s, L, lt);
      const aux = hasAux && L >= s.cooling.closeFanFirstLayers ? s.cooling.auxFan : 0;
      slabFan[L] = fan; slabAux[L] = aux;
      layers.push({ z: (L + 1) * lh, layerTime: lt, fan, aux, area: count * dx * dx });
      t += lt;
    }
  }
  slabStart[nz] = t;
  const printTime = t;

  // --- deposition order inside a slab: serpentine raster
  const frac = new Float64Array(n);
  for (let k = 0; k < nz; k++) {
    const list = Array.from(slabs[k]);
    const flip = k % 2 === 1;
    list.sort((a, b) => {
      const ja = flip ? vi[a] : vj[a], jb = flip ? vi[b] : vj[b];
      if (ja !== jb) return ja - jb;
      const ia = flip ? vj[a] : vi[a], ib = flip ? vj[b] : vi[b];
      return ja % 2 === 0 ? ia - ib : ib - ia;
    });
    list.forEach((v, r) => { frac[v] = list.length > 1 ? r / list.length : 0; });
  }

  // --- explicit time step limit, set by whole voxels: one the part fills only a little of (at an outline, or
  // a face part way up it) holds too little heat for that step, and is stepped point-implicitly instead
  // (its new temperature from its neighbours' and the air's, stable at any step)
  const hMax = (cal.hNatural + cal.hFanMax + (hasAux ? cal.hAuxMax : 0) + (cal.hVent || 0) + 5) * hScale;
  let dtc = Infinity;
  const gMax = new Float64Array(n);
  for (let v = 0; v < n; v++) {
    let g = 0;
    for (let d = 0; d < 6; d++) g += G[6 * v + d] > 0 ? G[6 * v + d] : hMax * area[d];
    if (vk[v] === 0) g += hBed;
    gMax[v] = g;
    dtc = Math.min(dtc, C[v] / Math.max(1e-3, vm.occ[v] * (vm.zHi[v] - vm.zLo[v])) / g);
  }
  const dt = Math.min(0.9 * dtc, 2.0, Math.max(0.05, printTime / 50));
  // A neighbour in the finished mesh may not be printed yet. Forced convection on
  // that exposed face can exceed conduction into sparse infill, so also check the
  // actual conductance before taking an explicit step.
  const step = (v: number, Tv: number, q: number, gs: number, seconds = dt) =>
    dt * gMax[v] > 0.9 * C[v] || seconds * gs > 0.9 * C[v]
      ? (C[v] * Tv + seconds * (q + gs * Tv)) / (C[v] + seconds * gs)
      : Tv + (seconds * q) / C[v];

  // --- per-slab air temperature (hot bed warms the air near it; on an open frame drafts sweep most of that away)
  const tAir = new Float64Array(nz);
  const bedPlume = s.printer.enclosed ? 0.35 : 0.15;
  for (let k = 0; k < nz; k++) tAir[k] = tCh + (tBed - tCh) * bedPlume * Math.exp(-((k + 0.5) * dz) / 10);

  // Extra slots let a face read air or bed temperature just like a neighbouring voxel.
  const bedSlot = n + nz;
  let T = buffers.temperature.fill(NaN), Tn = buffers.next.fill(NaN);
  const depositTime = new Float32Array(n);
  const snapshots: ThermalResult['snapshots'] = [];
  const snapStride = Math.max(1, Math.ceil(nz / 120));
  const active: number[] = [];
  const tau0 = mat.relaxTau0 * cal.relaxScale;
  const cte = mat.cte;
  // open-frame printers see room drafts on every surface
  const hNat = (cal.hNatural + (s.printer.enclosed ? 0 : OPEN_DRAFT_H)) * hScale, hFan = cal.hFanMax * hScale, hAuxM = cal.hAuxMax * hScale;
  // the chamber fan's draught through the case (it stops with the print, so not in the cool-down)
  const hExh = (s.printer.enclosed ? (cal.hVent || 0) * chamberState(s).fan : 0) * hScale;
  // how far a voxel's strain moves to its target in one step, 1 - e^(-dt/τ(T)): tabulated finely over
  // the range where it relaxes (a power and an exponential per voxel per step otherwise)
  for (let i = 0; i < relaxTab.length; i++) relaxTab[i] = 1 - Math.exp(-dt / (tau0 * Math.pow(10, (Ts - (relaxCutoff + i * RELAX_DT)) / decK)));
  const relaxHot = 1 - Math.exp(-dt / (tau0 * 0.2));
  const relaxStep = (Tv: number, seconds = dt) => {
    if (seconds !== dt) return 1 - Math.exp(-seconds / (tau0 * (Tv >= Ts ? 0.2 : Math.pow(10, (Ts - Tv) / decK))));
    if (Tv >= Ts) return relaxHot;
    const x = (Tv - relaxCutoff) / RELAX_DT, i = x | 0;
    return relaxTab[i] + (x - i) * (relaxTab[i + 1] - relaxTab[i]);
  };
  const decay = new Float64Array(nz + 1);
  for (let d = 0; d <= nz; d++) decay[d] = Math.exp(-(d * dz) / cal.fanDecayMm);
  // The part fan blows where the nozzle is. Over a layer the nozzle visits everything printed in it, so
  // the fan reaches the columns being printed, and falls off with the distance from them as it falls off
  // with the depth below the layer: a part already finished elsewhere on the plate, waiting while the
  // rest prints, sees only the air the chamber's own fans stir.
  const ncol = grid.nx * grid.ny;
  const reach = new Float64Array(ncol);
  let reachSlab = -1;
  const setReach = (k: number) => {
    reachSlab = k;
    const INF = 1e20, d2 = new Float64Array(ncol).fill(INF);
    for (const v of slabs[k] ?? []) d2[vi[v] + grid.nx * vj[v]] = 0;
    edt2(d2, grid.nx, grid.ny);
    for (let c = 0; c < ncol; c++) reach[c] = d2[c] >= INF ? 0 : Math.exp(-(Math.sqrt(d2[c]) * dx) / cal.fanDecayMm);
  };

  // Face conductances stay fixed between layer changes except where a new
  // deposit replaces air. During cooling only the boundary temperatures change.
  // Interleave paired weights by face for SIMD. Neighbor indices stay in grid order.
  const firstFace = (v: number) => 12 * (v >> 1) + (v & 1);
  const prepare = (v: number, top: number, fan: number, aux: number) => {
    const k = vk[v], cooling = top < 0;
    const dk = cooling ? 0 : decay[Math.max(0, top - k)] * reach[vi[v] + grid.nx * vj[v]];
    let gs = 0;
    for (let d = 0; d < 6; d++) {
      const p = 6 * v + d, nb = nbr[p], face = firstFace(v) + 2 * d;
      if (nb >= 0 && dep[nb]) {
        source[p] = nb;
        conductance[face] = G[p];
      } else if (d === 4 && k === 0) {
        source[p] = bedSlot;
        conductance[face] = hBed * vm.occ[v];
      } else {
        source[p] = n + k;
        conductance[face] = (cooling ? hNat : hNat + hExh + fan * wFan[d] * dk + aux * wAux[d]) * faceArea[p];
      }
      gs += conductance[face];
    }
    total[v] = gs;
    // Cache only the full-step decision. A short layer-ending step must
    // still test its own duration against the actual face conductances.
    implicit[v] = dt * gMax[v] > 0.9 * C[v] || dt * gs > 0.9 * C[v] ? 1 : 0;
  };
  // Voxels are numbered in grid order. A raster can leave gaps below this
  // upper bound, so both passes of the full step still check deposition.
  let limit = 0;
  const advanceScalar = (seconds: number) => {
    const src = source, g = conductance, prev = T, next = Tn;
    for (let a = 0; a < active.length; a++) {
      const v = active[a], p = 6 * v, face = firstFace(v), t = prev[v];
      // Preserve face order, including the point-implicit stability check.
      const q = g[face] * (prev[src[p]] - t)
        + g[face + 2] * (prev[src[p + 1]] - t)
        + g[face + 4] * (prev[src[p + 2]] - t)
        + g[face + 6] * (prev[src[p + 3]] - t)
        + g[face + 8] * (prev[src[p + 4]] - t)
        + g[face + 10] * (prev[src[p + 5]] - t);
      const Tv = next[v] = step(v, t, q, total[v], seconds);
      if (Tv < relaxCutoff) continue;
      const target = Tv >= Ts ? 0 : cte * (Tv - Ts);
      eps[v] += (target - eps[v]) * relaxStep(Tv, seconds);
    }
  };
  const advance = (seconds: number) => {
    if (advanceFull && seconds === dt && limit) {
      advanceFull(dt, T, Tn, limit, relaxCutoff, Ts, cte, relaxHot, RELAX_DT);
    } else {
      advanceScalar(seconds);
    }
    const prev = T;
    T = Tn;
    Tn = prev;
  };
  T.set(tAir, n); Tn.set(tAir, n);
  T[bedSlot] = Tn[bedSlot] = tBed;
  let preparedSlab = -1, preparedFan = 0, preparedAux = 0;

  // pending deposition events, processed in time order slab by slab
  let curSlab = 0, curSub = 0;
  let slabOrder: number[] = Array.from(slabs[0] ?? []).sort((a, b) => frac[a] - frac[b]);
  let ptr = 0;
  let time = 0;
  const end = printTime;
  let nextProgress = 0;
  let nSteps = 0, nUpdates = 0, tPrint = now();

  while (curSlab < nz) {
    const oldCount = active.length;
    // deposit everything due by `time`
    while (curSlab < nz) {
      const L0 = curSlab * subPerSlab + curSub;
      const lt = subTime[L0], t0 = subStart[L0];
      while (ptr < slabOrder.length) {
        const v = slabOrder[ptr];
        const td = t0 + frac[v] * lt;
        if (td > time) break;
        if (lf[per * v + curSub] <= minFill) {
          ptr++;
          continue;
        }
        const L = curSlab * subPerSlab + curSub;
        const Tdep = L === 0 ? s.temps.nozzleFirst : s.temps.nozzle;
        if (dep[v] === 0) {
          T[v] = Tdep; eps[v] = 0; depositTime[v] = td; active.push(v);
          limit = Math.max(limit, v + 1);
        } else {
          T[v] += (Tdep - T[v]) / (dep[v] + 1);
        }
        dep[v]++;
        ptr++;
      }
      // The last raster deposit can precede the boundary by nearly a full layer.
      // Keep the current fan and let the layer cool before taking its snapshot.
      if (time < t0 + lt) break;
      // sublayer finished
      ptr = 0; curSub++;
      if (curSub >= subPerSlab) {
        if (curSlab % snapStride === 0 || curSlab === nz - 1) {
          const snap = new Float32Array(n).fill(NaN), rel = new Float32Array(n);
          for (const v of active) { snap[v] = T[v]; rel[v] = eps[v]; }
          // A wholly unfilled cell has no thermal load. Give the mechanical
          // projection a finite reference temperature even for zero infill.
          for (let v = 0; v < n; v++) if (!dep[v] && vk[v] <= curSlab && fill[v] <= 1e-6) snap[v] = tAir[vk[v]];
          snapshots.push({ t: slabStart[curSlab + 1], slab: curSlab, temp: snap, relaxed: rel });
        }
        curSub = 0; curSlab++;
        if (curSlab < nz) slabOrder = Array.from(slabs[curSlab]).sort((a, b) => frac[a] - frac[b]);
      }
    }
    if (curSlab === nz) break;

    // conditions for this step
    const Lnow = curSlab * subPerSlab + curSub;
    const boundary = subStart[Lnow] + subTime[Lnow];
    const seconds = Math.min(dt, boundary - time);
    const fanH = hFan * (slabFan[Lnow] / 100);
    const auxH = hAuxM * (slabAux[Lnow] / 100);
    const topSlab = Math.min(curSlab, nz - 1);
    if (topSlab !== reachSlab) setReach(topSlab);
    nSteps++; nUpdates += active.length;

    // Consecutive layers in one slab often have identical fan settings.
    if (preparedSlab !== topSlab || preparedFan !== fanH || preparedAux !== auxH) {
      for (const v of active) prepare(v, topSlab, fanH, auxH);
      preparedSlab = topSlab; preparedFan = fanH; preparedAux = auxH;
    } else {
      for (let a = oldCount; a < active.length; a++) {
        const v = active[a];
        prepare(v, topSlab, fanH, auxH);
        for (let d = 0; d < 6; d++) {
          const nb = nbr[6 * v + d];
          if (nb >= 0 && dep[nb]) prepare(nb, topSlab, fanH, auxH);
        }
      }
    }
    advance(seconds);
    time = seconds < dt ? boundary : time + dt;
    if (onProgress && time / end >= nextProgress) { onProgress(Math.min(1, time / end)); nextProgress += 0.02; }
  }

  tPrint = lap('thermal.print.ms', tPrint);
  count('thermal.printSteps', nSteps); count('thermal.printVoxelUpdates', nUpdates); count('thermal.snapshots', snapshots.length); maxOf('thermal.dt.ms', dt * 1000);
  const tempEnd = new Float32Array(n);
  const relaxedStrain = new Float32Array(n);
  for (let v = 0; v < n; v++) {
    if (!dep[v] && fill[v] <= 1e-6) T[v] = tAir[vk[v]];
    tempEnd[v] = T[v]; relaxedStrain[v] = eps[v];
  }

  // --- cool-down on the plate before the part is taken off: the fans stop, the bed heater goes off
  // and the plate and the air cool towards the room, so the gradient the fans and the bed held
  // through the part evens out while it is still on the plate.
  const cool: ThermalResult['cool'] = [];
  const room = s.temps.room;
  for (const v of active) prepare(v, -1, 0, 0);
  // Keep unprinted cells at their reference temperature in both buffers.
  Tn.set(T.subarray(0, n));
  let tc = 0, nextSnap = COOL_SNAP_S;
  // A removal sweep runs the cool-down on to the coldest of its bed temperatures and notes the part
  // as it is when the bed passes each one (one passed straight away is taken off as the print ends).
  const sweep = removalAt?.length ? [...removalAt].sort((a, b) => b - a) : null;
  const removals: NonNullable<ThermalResult['removals']> = [];
  // taken off after a set time, or once the bed has cooled to a set temperature (within 4 h)
  const byBed = sweep ? sweep[sweep.length - 1] : s.calib.removeBedC > 0 ? s.calib.removeBedC : 0;
  const coolS = byBed ? 4 * 3600 : s.calib.removeMin > 0 ? 60 * s.calib.removeMin : COOL_S;
  const tauAir = s.calib.chamberCoolMin > 0 ? 60 * s.calib.chamberCoolMin : COOL_TAU_AIR;
  let bedNow = tBed;
  const passed = () => !!sweep && removals.length < sweep.length && bedNow <= sweep[removals.length];
  const notePassed = () => {
    while (passed()) removals.push({ bedC: sweep![removals.length], t: tc, cool: cool.length - 1, relaxed: Float32Array.from(eps) });
  };
  notePassed();
  nSteps = 0;
  while (tc < coolS && !(byBed && bedNow <= byBed)) {
    const ch = room + (tCh - room) * Math.exp(-tc / tauAir);
    const bed = ch + (tBed - tCh) * Math.exp(-tc / (60 * (s.calib.bedCoolMin > 0 ? s.calib.bedCoolMin : COOL_TAU_BED / 60)));
    bedNow = bed;
    for (let k = 0; k < nz; k++) T[n + k] = ch + (bed - ch) * bedPlume * Math.exp(-((k + 0.5) * dz) / 10);
    T[bedSlot] = bed;
    advance(dt);
    tc += dt; nSteps++;
    const due = tc >= nextSnap;
    if (due || tc >= coolS || (byBed && bedNow <= byBed) || passed()) { cool.push({ t: tc, temp: Float32Array.from(T.subarray(0, n)) }); if (due) nextSnap += COOL_SNAP_S; }
    notePassed();
  }
  lap('thermal.cool.ms', tPrint);
  count('thermal.coolSteps', nSteps); count('thermal.coolSnapshots', cool.length);
  const tempRemoval = Float32Array.from(T.subarray(0, n));
  const relaxedRemoval = Float32Array.from(eps);
  buffers.release();
  return { tempEnd, depositTime, relaxedStrain, snapshots, layers, printTime, chamberTemp: tCh, cool, tempRemoval, relaxedRemoval, coolTime: tc, ...(sweep ? { removals } : {}) };
}

/** The bed's surface temperature t s after the print ends, as it and the air cool towards the room (as in runThermal's cool-down). */
export function coolDownBed(s: SimSettings, t: number): number {
  const room = s.temps.room, tCh = chamberTemperature(s), tBed = bedSurfaceTemp(s);
  const tauAir = s.calib.chamberCoolMin > 0 ? 60 * s.calib.chamberCoolMin : COOL_TAU_AIR;
  const tauBed = s.calib.bedCoolMin > 0 ? 60 * s.calib.bedCoolMin : COOL_TAU_BED;
  const ch = room + (tCh - room) * Math.exp(-t / tauAir);
  return ch + (tBed - tCh) * Math.exp(-t / tauBed);
}

/** The cool-down on the plate before removal: how long, and how fast the bed (unless the calibration sets it) and the air cool, s. */
const COOL_S = 1800, COOL_TAU_BED = 1200, COOL_TAU_AIR = 1800, COOL_SNAP_S = 60;
