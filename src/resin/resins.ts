import type { ReleaseKind, ResinMaterial } from './types';

// Starting values from published datasheets and studies, rounded; every one is to be fitted to test prints
// on the HeyGears Reflex RS (calibration/resin-reflex). Until then they are estimates, except where noted.
/**
 * Green strength measured in calibration run 1 (Reflex RS, Sunlu ABS-Like, 1.9 s layers): three 800 mm² plates
 * pulled about 7 N each (the printer's load cell) through 32 tip contacts of 0.6 mm (9.05 mm²) and tore off them
 * after about six lifts: at most about 0.77 MPa, since they broke. 0.7 makes that run read as failing on the
 * sliced contacts (0.30 mm² each at a 50 µm grid). The datasheet-style estimate had been 25 MPa. It is the
 * strength of a fresh, thin section (a tip's contact), which is what the peel tears; the bulk may hold more.
 * One run, one tip size: plate B's tip ladder tests other sizes.
 */
const GREEN_RUN1 = 0.7;
/**
 * A fresh layer's own bending strength, for how far it may hang unsupported: the datasheet-style estimate for green
 * standard resin, which run 1's tip contacts say nothing about. At this strength the reach is set by how far the
 * strip sags (stiffness), about 0.87 mm on 50 µm layers on the Reflex's heated tank, rather than by breaking; that agrees
 * with Blueprint's supports on the Turbolaser, which leave no one-layer ledge WarpSim then finds past the reach.
 * Plate B's ledges (0.5–4 mm) measure it.
 */
const LAYER_STRENGTH = 25;
export const RESINS: ResinMaterial[] = [
  {
    id: 'standard', name: 'Standard resin (generic)',
    shrinkPrint: 0.07, shrinkPostCure: 0.02,
    eGreen: 1200, eCured: 2500, strengthGreen: GREEN_RUN1, strengthLayer: LAYER_STRENGTH,
    penetrationDepth: 0.12, criticalDose: 4,
    viscosity25: 250, viscosityPerC: 0.03, density: 1.12,
    note: 'Estimates from typical datasheets for standard acrylate resins, except the green strength, taken from the one measured resin (Sunlu ABS-Like on the Reflex RS). Cure: 2.5 s at 4 mW/cm² cures about two layers of 0.05 mm.',
  },
  {
    id: 'sunlu-abs-like', name: 'Sunlu ABS-Like',
    shrinkPrint: 0.06, shrinkPostCure: 0.02,
    eGreen: 1100, eCured: 2200, strengthGreen: GREEN_RUN1, strengthLayer: LAYER_STRENGTH,
    // Ec chosen so the Reflex RS profile (1.7 mW/cm² × 1.9 s) cures 2.5 layers of 0.05 mm with this Dp:
    // a working profile is taken to bond with some margin. Only meaningful on the same printer's light reading.
    penetrationDepth: 0.12, criticalDose: 1.14,
    viscosity25: 300, viscosityPerC: 0.03, density: 1.1,
    note: 'Green strength measured on the Reflex RS (calibration run 1: tip contacts tore at under 0.77 MPa; set to 0.7). Estimates otherwise: cure fitted to the HeyGears Reflex RS profile for this resin (taken to cure about 2.5 layers), stiffness and shrinkage as a standard resin.',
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
  // measured: the Reflex RS load cell read 0.009 MPa on every kind of layer of calibration run 1 (90 mm/min,
  // resin about 23.8 °C), on its heated resin tank. That tank also does pulsing release, but only with HeyGears'
  // separate pulsing module, which this printer doesn't have (the job record names a pulsing tank either way); with
  // the module the pull is unmeasured. HeyGears' non-heated tank is plain FEP film. This base gives the measured
  // pull through peelStress()'s speed and temperature scaling
  heated: { label: 'HeyGears heated tank (measured)', peelStress: 0.0081 },
  tilt: { label: 'Tilting vat', peelStress: 0.008 },
  flex: { label: 'Flexible film (peel)', peelStress: 0.006 },
};
