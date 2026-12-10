import type { ReleaseKind, ResinMaterial } from './types';

// Starting values from published datasheets and studies, rounded; every one is to be fitted to test prints
// on the HeyGears Reflex RS (calibration/resin-reflex). Until then they are estimates.
export const RESINS: ResinMaterial[] = [
  {
    id: 'standard', name: 'Standard resin (generic)',
    shrinkPrint: 0.07, shrinkPostCure: 0.02,
    eGreen: 1200, eCured: 2500, strengthGreen: 25,
    penetrationDepth: 0.12, criticalDose: 4,
    viscosity25: 250, viscosityPerC: 0.03, density: 1.12,
    note: 'Estimates from typical datasheets for standard acrylate resins; not yet checked against prints. Cure: 2.5 s at 4 mW/cm² cures about two layers of 0.05 mm.',
  },
  {
    id: 'sunlu-abs-like', name: 'Sunlu ABS-Like',
    shrinkPrint: 0.06, shrinkPostCure: 0.02,
    eGreen: 1100, eCured: 2200, strengthGreen: 25,
    // Ec chosen so the Reflex RS profile (1.7 mW/cm² × 1.9 s) cures 2.5 layers of 0.05 mm with this Dp:
    // a working profile is taken to bond with some margin. Only meaningful on the same printer's light reading.
    penetrationDepth: 0.12, criticalDose: 1.14,
    viscosity25: 300, viscosityPerC: 0.03, density: 1.1,
    note: 'Estimates: cure fitted to the HeyGears Reflex RS profile for this resin (taken to cure about 2.5 layers), mechanics as a standard resin. Not yet checked against prints.',
  },
];

export const DEFAULT_RESIN = RESINS[0];

export function findResin(id: string) {
  return RESINS.find((r) => r.id === id);
}

/**
 * Peel stress of each release kind, MPa (force per mm² of layer cured against it, pulled straight off).
 * Starting points from published load-cell measurements of FEP, nFEP and ACF films; tilt and flexible
 * film peel from one side, so they start lower. To be fitted.
 */
export const RELEASE: Record<ReleaseKind, { label: string; peelStress: number }> = {
  fep: { label: 'FEP film', peelStress: 0.017 },
  nfep: { label: 'nFEP film', peelStress: 0.013 },
  acf: { label: 'ACF film', peelStress: 0.012 },
  tilt: { label: 'Tilting vat', peelStress: 0.008 },
  flex: { label: 'Flexible film (peel)', peelStress: 0.006 },
};
