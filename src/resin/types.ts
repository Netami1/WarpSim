// Resin (bottom-up vat photopolymerisation) mode: shared types.
// Units: mm, s, N, MPa unless a name says otherwise.

/** How a layer comes off the vat floor: the film type, or the vat's release mechanism. */
export type ReleaseKind = 'fep' | 'nfep' | 'acf' | 'tilt' | 'flex';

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
  /** tensile strength green, MPa: what a support tip's or thin neck's cured section holds while printing */
  strengthGreen: number;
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
}

/**
 * The print as layer images. Each layer is a bitmap of `nx` × `ny` pixels at `pitch` mm, cropped to the
 * part's bounding box (`origin` is pixel (0, 0)'s corner in plate mm). A layer is a bitset, row-major,
 * `stride` 32-bit words per row; bit set = cured.
 */
export interface LayerStack {
  pitch: number;
  layerHeight: number;
  nx: number;
  ny: number;
  stride: number;
  origin: [number, number];
  /** z of layer 0's bottom, mm (0 on the plate) */
  z0: number;
  layers: Uint32Array[];
  /** per-layer exposure and lift, when the stack came from a sliced file */
  perLayer?: { exposure: number; liftDistance: number; liftSpeed: number }[];
  /** where it came from */
  source: 'model' | 'sliced';
}
