import type { ReleaseKind, ResinMaterial } from './types';

// Starting values from published datasheets and studies, rounded; every one is to be fitted to test prints
// on the HeyGears Reflex RS (calibration/resin-reflex). Until then they are estimates.
export const RESINS: ResinMaterial[] = [
  {
    id: 'standard', name: 'Standard resin (generic)',
    shrinkPrint: 0.07, shrinkPostCure: 0.02,
    eGreen: 1200, eCured: 2500, strengthGreen: 25,
    penetrationDepth: 0.1, criticalDose: 20,
    viscosity25: 250, viscosityPerC: 0.03, density: 1.12,
    note: 'Estimates from typical datasheets for standard acrylate resins; not yet checked against prints.',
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
