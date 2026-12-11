import type { ReleaseKind, ResinMaterial } from './types';

// Starting values from published datasheets and studies, rounded; every one is to be fitted to test prints
// on the HeyGears Reflex RS (calibration/resin-reflex). Until then they are estimates, except where noted.
/**
 * Green strength at a 0.5 mm tip contact, MPa (see greenHolds in peel.ts for other sizes), measured on the Reflex
 * RS with Sunlu ABS-Like at 1.9 s layers. Plate B's tip ladder (pads pulled by their first layer, 0.009 MPa): 0.3
 * and 0.45 mm tips held to 0.5 MPa and tore at 0.7, 0.6 and 0.8 mm tips held to 0.35 and tore at 0.5. With the
 * strength falling as 1/√d, 0.44–0.49 on the sliced contacts (29.7 µm) puts every one of the 28 pads on the right side
 * of 1; 0.47 is set. Run 1's flat plates (0.6 mm tips, about 0.8 MPa) agree.
 * It is the strength of a fresh, thin section (a tip's contact), which is what the peel tears. (It had been 25 MPa,
 * a datasheet-style estimate, then 0.7 from run 1.)
 */
const GREEN_TIP = 0.47;
/**
 * A fresh layer's own bending strength, for how far it may hang unsupported (overhangReach): fitted so the Reflex
 * profile reaches 2 mm. Plate B's ledges, 0.2 to 2 mm long, all printed full length with no droop; 2 mm is taken
 * as the limit (no longer ledges were tried): 2.03 mm, so the 2 mm ledge clears on the sliced pixels. An effective
 * value on the strut thickness overhangReach uses.
 */
const LAYER_STRENGTH = 40;
export const RESINS: ResinMaterial[] = [
  {
    id: 'standard', name: 'Standard resin (generic)',
    shrinkPrint: 0.07, shrinkPostCure: 0.02,
    eGreen: 1200, eCured: 2500, strengthGreen: GREEN_TIP, strengthLayer: LAYER_STRENGTH,
    penetrationDepth: 0.12, criticalDose: 4,
    viscosity25: 250, viscosityPerC: 0.03, density: 1.12,
    note: 'Estimates from typical datasheets for standard acrylate resins, except the green strengths (tip contacts and overhangs), taken from the one measured resin (Sunlu ABS-Like on the Reflex RS). Cure: 2.5 s at 4 mW/cm² cures about two layers of 0.05 mm.',
  },
  {
    id: 'sunlu-abs-like', name: 'Sunlu ABS-Like',
    shrinkPrint: 0.06, shrinkPostCure: 0.02,
    eGreen: 1100, eCured: 2200, strengthGreen: GREEN_TIP, strengthLayer: LAYER_STRENGTH,
    // Ec chosen so the Reflex RS profile (1.7 mW/cm² × 1.9 s) cures 2.5 layers of 0.05 mm with this Dp:
    // a working profile is taken to bond with some margin. Only meaningful on the same printer's light reading.
    penetrationDepth: 0.12, criticalDose: 1.14,
    viscosity25: 300, viscosityPerC: 0.03, density: 1.1,
    note: 'Measured on the Reflex RS: green strength at tip contacts (0.47 MPa at a 0.5 mm tip, less on bigger ones), overhang reach (2 mm), curl. Estimates otherwise: cure fitted to the HeyGears Reflex RS profile for this resin (taken to cure about 2.5 layers), stiffness and shrinkage as a standard resin.',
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
