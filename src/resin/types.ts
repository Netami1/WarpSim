// Resin (bottom-up vat photopolymerisation) mode: shared types.
// Units: mm, s, N, MPa unless a name says otherwise.

/** How a layer comes off the vat floor: the film type, or the vat's release mechanism. */
export type ReleaseKind = 'fep' | 'nfep' | 'acf' | 'heated' | 'tilt' | 'flex';

export interface ResinPrinter {
  id: string;
  name: string;
  /** build area and height, mm */
  build: [number, number, number];
  /** screen pixel pitch in x and y, µm */
  pixelUm: [number, number];
  release: ReleaseKind;
  /** default lift distance (mm) and speed (mm/min) */
  liftDistance: number;
  liftSpeed: number;
  /** where the numbers come from */
  source: string;
  /** a known-good exposure profile for this printer, with the resin it is for; applied when the printer is picked */
  profile?: Partial<Pick<ResinSettings, 'layerHeight' | 'bottomLayers' | 'bottomExposure' | 'secondExposure' | 'transition' | 'exposure' | 'supportExtra' | 'irradiance'>> & { resin?: string; note: string };
}

export interface ResinMaterial {
  id: string;
  name: string;
  /** volumetric cure shrinkage while printing, fraction (0.07 = 7%) */
  shrinkPrint: number;
  /** further volumetric shrinkage in post-cure, fraction */
  shrinkPostCure: number;
  /** Young's modulus green (as printed) and post-cured, MPa */
  eGreen: number;
  eCured: number;
  /** tensile strength green at a 0.5 mm section, MPa: what a support tip's or thin neck's cured section holds while printing (smaller sections hold more per mm², see greenHolds) */
  strengthGreen: number;
  /**
   * bending strength of a fresh layer's own body, MPa: what an overhanging strip holds (see overhangReach). Not a
   * tip's contact, which tears at stress concentrations well below it; defaults to strengthGreen when absent.
   */
  strengthLayer?: number;
  /** light penetration depth, mm, and the critical dose to start curing, mJ/cm² */
  penetrationDepth: number;
  criticalDose: number;
  /** viscosity at 25 °C, mPa·s, and how much it falls per °C warmer (fraction per °C) */
  viscosity25: number;
  viscosityPerC: number;
  density: number;
  /** what the numbers rest on */
  note: string;
}

export interface ResinSettings {
  printer: ResinPrinter;
  material: ResinMaterial;
  release: ReleaseKind;
  layerHeight: number;
  bottomLayers: number;
  /** exposure per layer and for the bottom layers, s */
  exposure: number;
  bottomExposure: number;
  /**
   * the exposure the transition starts from, s (0 = the bottom exposure), and how tall the transition is, mm:
   * after the bottom layers the exposure steps down evenly from this to the normal exposure over that height
   */
  secondExposure: number;
  transition: number;
  /** extra exposure on supports, s (some slicers cure supports longer) */
  supportExtra: number;
  /**
   * each layer's own exposure, s, from a sliced file whose printer takes it layer by layer; it stands in for the
   * bottom / transition / normal schedule above until one of those is changed
   */
  layerExposures?: Float32Array | null;
  /** screen irradiance at the vat floor, mW/cm² */
  irradiance: number;
  liftDistance: number;
  /** mm/min */
  liftSpeed: number;
  retractSpeed: number;
  /** wait before exposure, s (resin settles) */
  waitBefore: number;
  resinTemp: number;
  /** analysis pixel pitch, mm; 0 = automatic (the printer's pitch, coarsened to fit memory) */
  pitch: number;
  /** work out curl from cure shrinkage (a few seconds more, after the layer checks) */
  curl: boolean;
  /** auto-fix fills in a suction cup it cannot vent (missing in settings saved before it: on) */
  fillCups?: boolean;
  /** auto-fix stands the supports it puts on the plate on a raft (missing in settings saved before it: on) */
  raft?: boolean;
}
