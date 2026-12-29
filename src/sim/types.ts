// Shared types between the UI thread and the simulation worker.
// Units: mm, s, °C, MPa (N/mm²), W.

import type { OrientResult } from '../io/orient';
import type { MeshScore, OrientScale, SliceScore } from '../resin/orient';
import type { HollowResult } from '../resin/hollow';

export type PlateType = 'textured_pei' | 'smooth_pei' | 'cool' | 'engineering' | 'supertack';
export type FanDirection = 'left' | 'right' | 'both' | 'undefine';
export type Resolution = 'fast' | 'normal' | 'fine';

export interface MaterialProps {
  /** Display name of the physical model used (e.g. "ABS"). */
  name: string;
  /** Effective linear shrinkage coefficient below the stress-free temperature, 1/K. */
  cte: number;
  /** Stress-free / solidification temperature (Tg for amorphous, effective set point for semi-crystalline), °C. */
  tSolid: number;
  /** Young's modulus at room temperature, MPa. */
  E: number;
  poisson: number;
  /** Density, g/cm³. */
  density: number;
  /** Thermal conductivity, W/(m·K). */
  conductivity: number;
  /** Specific heat, J/(kg·K). */
  specificHeat: number;
  /** Peel strength of the first layer on a textured PEI plate at the ideal bed temperature, MPa (voxel-averaged). */
  adhesion: number;
  /** Per-plate multiplier on adhesion. */
  plateAdhesion: Record<PlateType, number>;
  /** Multiplier when glue stick is used. */
  glueFactor: number;
  /** Stress relaxation: time constant at tSolid (s; ~100 s at a DSC glass transition) and kelvin per decade of slow-down below it. */
  relaxTau0: number;
  relaxDecadeK: number;
  /** Highest chamber temperature before heat creep / softening problems, °C. */
  maxChamber: number;
  /** Recommended bed temperature range, °C. */
  bedRange: [number, number];
}

export interface PrinterSpec {
  id: string;
  name: string;
  bed: [number, number];
  height: number;
  enclosed: boolean;
  auxFan: boolean;
  fanDirection: FanDirection;
  chamberHeaterMax: number;
  /** hottest the bed heater can go, °C; unset = not known, no limit */
  bedMax?: number;
  /** hottest the hotend can go, °C; unset = not known, no limit */
  nozzleMax?: number;
}

export type ObjectProcess = Partial<Pick<ProcessSettings,
  'brimType' | 'brimWidth' | 'infill' | 'wallLoops' | 'topLayers' | 'bottomLayers'>>;

export interface ProcessSettings {
  /** Mixed plate, in the same order as MeshData.parts. */
  byPart?: ObjectProcess[];
  layerHeight: number;
  firstLayerHeight: number;
  lineWidth: number;
  wallLoops: number;
  topLayers: number;
  bottomLayers: number;
  /** 0..1 */
  infill: number;
  /** Auto uses Bambu Studio's per-part rule. Explicit types use brimWidth. */
  brimType: 'auto' | 'outer' | 'inner' | 'both' | 'none';
  /** mm */
  brimWidth: number;
  /** fastest print speed in the process, mm/s (the auto brim scales with it) */
  maxSpeed: number;
  /** representative print speed, mm/s */
  printSpeed: number;
  firstLayerSpeed: number;
  /** filament max volumetric speed, mm³/s */
  maxVolSpeed: number;
}

export type ChamberFanMode = 'off' | 'auto' | 'fixed';

export interface CoolingSettings {
  fanMin: number; // %
  fanMax: number; // %
  fanCoolingLayerTime: number; // s, layer time above which fan = min
  slowDownLayerTime: number; // s, layer time below which fan = max and printing slows
  slowDownEnabled: boolean;
  closeFanFirstLayers: number;
  fullFanSpeedLayer: number;
  auxFan: number; // %
  /**
   * What the chamber / exhaust fan does during the print, as the printer's firmware runs it:
   * off (heat stays in), auto (vents to hold the chamber near chamberAutoTemp) or a fixed speed.
   */
  chamberFan: ChamberFanMode;
  chamberAutoTemp: number; // °C, for 'auto'
  exhaustFan: number; // %, for 'fixed'
  doorOpen: boolean;
}

export interface TempSettings {
  nozzle: number;
  nozzleFirst: number;
  bed: number;
  /** active chamber heater target, 0 = off (passive) */
  chamberTarget: number;
  room: number;
}

export interface BedSettings {
  plate: PlateType;
  glue: boolean;
  /** the hottest bed this plate takes, °C, when lower than the filament's range (0 = no limit of its own): the optimizer never goes past it */
  maxTemp?: number;
}

/** Tunable model constants; exposed in the UI so the model can be calibrated against real prints. */
export interface Calibration {
  hNatural: number; // W/m²K natural convection + linearised radiation
  hFanMax: number; // W/m²K part cooling fan at 100% on the freshly printed surface
  hAuxMax: number; // W/m²K aux fan at 100% on surfaces facing it
  /** W/m²K on every open surface of the part from the draught the chamber / exhaust fan draws through the case, at 100% */
  hVent: number;
  hBedContact: number; // W/m²K part/bed contact conductance
  plateResistance: number; // m²K/W from the heater to the plate surface (sheet, magnet, coating)
  /**
   * mm of build between the on-bed solves that lay new material onto the part as it is by then.
   * Each step is laid onto a body that has cooled and shrunk since the last, so the step sets how
   * much layer-on-layer mismatch is locked in: smaller steps, more curl after removal.
   */
  buildStep: number;
  fanDecayMm: number; // how fast part-fan influence fades below the print height
  passiveChamberGain: number; // fraction of (bed - room) the closed enclosure reaches
  adhesionScale: number;
  /** Assumed horizontal nozzle load in N, zero disables the check. */
  nozzleForce: number;
  shrinkScale: number;
  relaxScale: number; // multiplies relaxation time constants
  /**
   * Multiplies the time constants of creep: the stress the rest of the part puts on a voxel relaxing
   * while it is warm (a hot, soft bottom on the bed gives way under the layers above it). 0 = no creep.
   */
  creepScale: number;
  /** kelvin per decade of creep slow-down below tSolid; 0 = the material's relaxDecadeK */
  creepDecadeK: number;
  /**
   * How hard the bed bond resists sliding during the build, as a fraction of how hard it holds the
   * part down: the warm first layer gives way in shear. (The end-of-print peel check uses the bond
   * as it grips when fresh.)
   */
  bondShear: number;
  /** slices each creep step is walked through in time, each solved at its own moment's temperatures (1 = one per step) */
  creepSubsteps: number;
  /** minutes: time constant of the bed falling to the chamber's temperature after the print, heater off (0 = 20; an H2D at a 60 °C bed measured 18-20) */
  bedCoolMin: number;
  /** how hard the bed holds the part against sliding through the cool-down, as a fraction of its full grip, from where the part sat at the end of the print (0 = it slides, as while printing) */
  coolGrip: number;
  /** minutes the part sits on the plate after the print before it is taken off (0 = 30) */
  removeMin: number;
  /** °C: take the part off once the bed has cooled to this, instead of after removeMin (0 = by time) */
  removeBedC: number;
  /** minutes: time constant of the enclosure air falling to the room's after the print (0 = 30) */
  chamberCoolMin: number;
  /** how steeply the bed's grip falls as the bed runs cooler than the plastic's softening point (1 = in proportion) */
  adhesionBedPower: number;
}

export interface SimSettings {
  printer: PrinterSpec;
  material: MaterialProps;
  filamentType: string;
  process: ProcessSettings;
  cooling: CoolingSettings;
  temps: TempSettings;
  bed: BedSettings;
  calib: Calibration;
  resolution: Resolution;
  /** Worker compute preference. Omitted = automatic. */
  compute?: 'auto' | 'cpu';
}

export interface MeshData {
  positions: Float32Array; // xyz triplets
  indices: Uint32Array; // triangles
  /** first triangle of each part, when several parts were merged (a plate); unset = one part */
  parts?: Uint32Array;
}

export interface LayerStat {
  z: number;
  layerTime: number;
  fan: number;
  aux: number;
  area: number;
}

/** One separate piece on the plate (a connected part that stands on the bed), judged on its own. */
export interface PieceMetrics {
  /** Height in mm and demand / capacity for a sideways push at the top. */
  height: number;
  toppleRisk: number;
  /** centre of its first layer, x, y mm (the simulated mesh's frame) */
  at: [number, number];
  /** first-layer area, mm² */
  area: number;
  /** peel demand / bond capacity at its worst edge spots with every bond intact */
  peelRisk: number;
  /** max lift of its first layer off the bed at the end of the print, mm */
  maxLiftOnBed: number;
  /** fraction of its first-layer area detached from the bed */
  detachedFraction: number;
  /** s into the print its last layer went down */
  doneTime: number;
}

export interface Metrics {
  /** Worst component's overturning moment ratio and the assumed push in N. */
  toppleRisk: number;
  nozzleForce: number;
  /** max lift of the first layer off the bed at the end of the print, mm */
  maxLiftOnBed: number;
  /** fraction of the first-layer area detached from the bed */
  detachedFraction: number;
  /** highest bed-bond utilisation (peel force / capacity) among still-attached nodes */
  peakAdhesionUse: number;
  /** peel demand / bond capacity at the worst edge spots with every bond intact (>1 = it will lift): the worst piece's */
  peelRisk: number;
  /** each piece on the plate on its own, largest first */
  pieces: PieceMetrics[];
  /** the peel front kept advancing: the part is likely to come off the bed */
  runaway: boolean;
  /**
   * Nearly all the first layer let go (OFF_BED_FRACTION): the part comes off the bed partway through
   * the print. The solve then hangs the part on its last few bonds, so the lift, the shape on the bed
   * and the curl it carries into the shape after removal are where the solver stopped, not an outcome.
   */
  offBed: boolean;
  /** after removal & cool-down: deviation of the bottom face from flat (peak-to-valley), mm */
  flatnessAfter: number;
  /** after removal: max corner/edge rise when resting on a table, mm */
  rockAfter: number;
  /** max total displacement magnitude after removal, mm */
  maxDispAfter: number;
  printTime: number;
  chamberTemp: number;
  /** s on the plate after the print before removal */
  coolTime: number;
  /** single score the optimizer minimises */
  score: number;
}

export interface GridInfo {
  nx: number; ny: number; nz: number;
  dx: number; dz: number;
  origin: [number, number, number];
}

export interface SimResult {
  backend?: 'CPU' | 'WebGPU';
  grid: GridInfo;
  /** grid index (i + nx*(j + ny*k)) per active voxel */
  voxels: Int32Array;
  slabOf: Int16Array;
  fill: Float32Array;
  /** temperature at the end of the print */
  tempEnd: Float32Array;
  /** time each voxel was first deposited */
  depositTime: Float32Array;
  /** locked (unrelaxed) eigenstrain driving warp while on the bed */
  strainOnBed: Float32Array;
  /** relaxed fraction of the thermal strain, 0..1 */
  relaxed: Float32Array;
  /** node grid index per FE node, and its displacement (on bed / after removal) */
  nodes: Int32Array;
  dispOnBed: Float32Array;
  dispAfter: Float32Array;
  /** per FE node: 1 = bottom node attached, 2 = bottom node detached, 0 = not a bottom node */
  bedState: Uint8Array;
  adhesionUse: Float32Array;
  snapshots: { t: number; slab: number; temp: Float32Array }[];
  layers: LayerStat[];
  metrics: Metrics;
  warnings: string[];
  timings: Record<string, number>;
  /** with a removal sweep: the warp after removal if the part is taken off as the bed passes each temperature, warmest first */
  removal?: RemovalPoint[];
  /** a quick run's bed solve, from which the same run with another glue or brim is scored without solving again (WarpSession.rescore) */
  quickBed?: QuickBed;
  /** resin mode's curl: dispOnBed is on the plate, dispAfter after removal, and this after post-cure */
  dispPost?: Float32Array;
  resin?: boolean;
}

/**
 * What a quick run (one fully bonded solve on the bed) leaves for scoring the same settings with other
 * bond strengths: the glue stick and the brim only set how much the bonds hold, not how the part moves,
 * so the same run with either changed gives the same lifts and the same shape after removal.
 */
export interface QuickBed {
  /** lift of each bottom node, mm (FEModel.bottom order) */
  uz: Float64Array;
  /** when each piece was done printing, s */
  doneAt: Float64Array;
  /** The run's metrics before recalculating peel, knock-over load and score. */
  metrics: Metrics;
}

/** How flat the part comes out if taken off once the bed has cooled to bedC, coolTime s after the print ends. */
export interface RemovalPoint {
  bedC: number;
  coolTime: number;
  flatnessAfter: number;
  rockAfter: number;
}

/**
 * When to take the part off the plate. The points are the sweep, warmest (soonest) first; `good` are
 * those whose warp is within `tolerance` of the least (`best`): the stretch of them around the best,
 * from `from` (warmest) to `to` (coldest), is what the advice names:
 * wait = at points[from] or colder; early = before the bed drops below points[to]; window = in between;
 * any = it hardly matters. `nowToo`: taking it off straight away is good as well (outside that stretch).
 */
export interface RemovalAdvice {
  points: RemovalPoint[];
  kind: 'wait' | 'early' | 'window' | 'any';
  from: number;
  to: number;
  best: number;
  tolerance: number;
  nowToo: boolean;
  /** the bed temperature set for the print (points[0] is taken off as it ends) */
  printBedC: number;
}

export type ParamKey =
  | 'wallLoops' | 'bottomLayers' | 'topLayers'
  | 'bedTemp' | 'chamberTarget' | 'doorOpen' | 'fanMin' | 'fanMax' | 'auxFan'
  | 'exhaustFan' | 'chamberAutoTemp' | 'closeFanFirstLayers' | 'brimWidth' | 'infill' | 'glue';

export interface ParamSpec {
  key: ParamKey;
  label: string;
  min: number;
  max: number;
  step: number;
  integer?: boolean;
  boolean?: boolean;
  /** listed for Sensitivity and Optimize, but left unticked until the user ticks it */
  offByDefault?: boolean;
}

export interface SensitivityEntry {
  key: ParamKey;
  label: string;
  base: number;
  low: { value: number; score: number; lift: number; flat: number };
  high: { value: number; score: number; lift: number; flat: number };
}

export interface OptimizeResult {
  /** Independent reductions from the final settings, never included in values. */
  suggestions: { key: ParamKey; current: number; tested: number; gain: number }[];
  suggestionRuns: number;
  baseline: Metrics;
  best: Metrics;
  values: Partial<Record<ParamKey, number>>;
  baseValues: Partial<Record<ParamKey, number>>;
  evaluations: number;
  history: { score: number; values: Partial<Record<ParamKey, number>> }[];
  /** per changed setting: how much the warp score rises if just that change is left out (bigger = matters more) */
  impact: Partial<Record<ParamKey, number>>;
  /** with the suggested settings: when to take the part off the plate */
  removal?: RemovalAdvice;
}

export type WorkerRequest =
  | { id: number; type: 'simulate'; mesh: MeshData; settings: SimSettings }
  /** one optimizer / sensitivity run: quick mode, metrics only */
  | { id: number; type: 'evaluate'; mesh: MeshData; settings: SimSettings }
  /** an optimizer run scored from the bed solve of a quick run that differs from it only in glue or brim */
  | { id: number; type: 'rescore'; mesh: MeshData; settings: SimSettings; from: QuickBed }
  /** a quick-mode run with a removal sweep at these bed temperatures */
  | { id: number; type: 'sweep'; mesh: MeshData; settings: SimSettings; temps: number[] }
  | { id: number; type: 'orient'; mesh: MeshData; toPlate?: number[] }
  /** resin orientation (src/resin/orient.ts): the candidates, their mesh scores, or their sliced scores */
  | { id: number; type: 'resin-orient'; mesh: MeshData; step: 'candidates' | 'mesh' | 'slice'; downs?: [number, number, number][]; plate?: [number, number]; clean?: number[]; toPlate?: number[] }
  /** resin hollowing (src/resin/hollow.ts): the cavity that leaves walls `wall` mm thick */
  | { id: number; type: 'resin-hollow'; mesh: MeshData; wall: number };

export type WorkerResponse =
  | { id: number; type: 'progress'; stage: string; fraction: number }
  | { id: number; type: 'simulate'; result: SimResult }
  | { id: number; type: 'evaluate'; metrics: Metrics; quickBed?: QuickBed }
  | { id: number; type: 'sweep'; points?: RemovalPoint[] }
  | { id: number; type: 'orient'; result: OrientResult }
  | { id: number; type: 'resin-orient'; downs?: [number, number, number][]; scale?: OrientScale; mesh?: MeshScore[]; slice?: SliceScore[] }
  | { id: number; type: 'resin-hollow'; result: HollowResult }
  | { id: number; type: 'error'; message: string };
