import type { MaterialProps, PlateType } from '../sim/types';

// Physical models per filament family. Values are typical datasheet / literature numbers for
// unfilled grades; "adhesion" and the relaxation constants are model parameters that should be
// calibrated against real prints (see Calibration in the UI).

type Base = Omit<MaterialProps, 'name'>;

const plates = (t: number, s: number, c: number, e: number, st: number): Record<PlateType, number> => ({
  textured_pei: t, smooth_pei: s, cool: c, engineering: e, supertack: st,
});

const BASE: Record<string, Base> = {
  PLA: {
    cte: 68e-6, tSolid: 60, E: 3300, poisson: 0.35, density: 1.24, conductivity: 0.13, specificHeat: 1800,
    adhesion: 0.9, plateAdhesion: plates(1, 1.1, 1.05, 0.8, 1.5), glueFactor: 1.2,
    relaxTau0: 100, relaxDecadeK: 3.5, maxChamber: 38, bedRange: [35, 65],
  },
  PETG: {
    // tSolid below the usual ~80 °C glass transition: fitted to the scanned PETG plates and bars
    // (calibration/plate-thickness-h2d, 2/3/4/5 mm plates; at 80 the plates curled about twice the scan)
    cte: 68e-6, tSolid: 70, E: 2000, poisson: 0.38, density: 1.27, conductivity: 0.2, specificHeat: 1300,
    // adhesion fitted to the PETG prints on textured PEI (calibration/verdict.ts): a 150 mm wall and block
    // and a helmet shell that stayed down on a 70 °C bed (at 1.1 the model had them lifting), and the block
    // that lifted on a 50 °C bed with every fan at 100% and the door open (at 4 the model had it barely).
    adhesion: 3.5, plateAdhesion: plates(1, 1.2, 0.8, 0.9, 1.4), glueFactor: 1.1,
    relaxTau0: 100, relaxDecadeK: 3.5, maxChamber: 45, bedRange: [60, 85],
  },
  ABS: {
    cte: 90e-6, tSolid: 105, E: 2100, poisson: 0.35, density: 1.04, conductivity: 0.17, specificHeat: 1450,
    adhesion: 0.45, plateAdhesion: plates(1, 0.9, 0.35, 0.85, 1.3), glueFactor: 1.4,
    relaxTau0: 100, relaxDecadeK: 3.5, maxChamber: 80, bedRange: [80, 110],
  },
  ASA: {
    // cte fitted to eight scanned ASA prints on an H2D (calibration/asa-bar-h2d), down from 95e-6
    cte: 64e-6, tSolid: 104, E: 2000, poisson: 0.35, density: 1.07, conductivity: 0.17, specificHeat: 1400,
    adhesion: 0.45, plateAdhesion: plates(1, 0.9, 0.35, 0.85, 1.3), glueFactor: 1.4,
    relaxTau0: 100, relaxDecadeK: 3.5, maxChamber: 80, bedRange: [80, 110],
  },
  HIPS: {
    cte: 85e-6, tSolid: 100, E: 1900, poisson: 0.35, density: 1.04, conductivity: 0.17, specificHeat: 1400,
    adhesion: 0.45, plateAdhesion: plates(1, 0.9, 0.35, 0.85, 1.3), glueFactor: 1.4,
    relaxTau0: 100, relaxDecadeK: 3.5, maxChamber: 80, bedRange: [80, 110],
  },
  PC: {
    // fitted to a scanned PC bar and block on glued Textured PEI, bed 105 °C, chamber 65 °C
    // (calibration/pc-pa6cf-h2d): at the handbook values (adhesion 0.35, stress-free at the 145 °C glass
    // transition, relaxTau0 100) the model had the block curling 0.93 mm and coming off; it curled 0.17 mm,
    // lifting about 0.1 mm while printing, and the bar arched 0.13 mm. The stress-free point is an effective
    // one, well under the glass transition; the slow creep keeps the bar's arch as small as it came out.
    // The prints only show the grip with glue, so the fitted gain is all in glueFactor (from 1.5): without
    // glue PC keeps the handbook guess, untested, on the side of lifting.
    cte: 68e-6, tSolid: 115, E: 2300, poisson: 0.37, density: 1.2, conductivity: 0.2, specificHeat: 1250,
    adhesion: 0.35, plateAdhesion: plates(0.8, 1, 0.3, 1, 1.2), glueFactor: 5.1,
    relaxTau0: 2000, relaxDecadeK: 3.5, maxChamber: 90, bedRange: [90, 120],
  },
  PCTG: {
    cte: 70e-6, tSolid: 80, E: 1900, poisson: 0.38, density: 1.23, conductivity: 0.2, specificHeat: 1300,
    adhesion: 1.0, plateAdhesion: plates(1, 1.2, 0.8, 0.9, 1.4), glueFactor: 1.1,
    relaxTau0: 100, relaxDecadeK: 3.5, maxChamber: 45, bedRange: [60, 85],
  },
  // Semi-crystalline: shrinkage dominated by crystallisation, modelled as a high effective CTE and set point.
  PA: {
    // glueFactor fitted to a scanned PA6-CF bar and block on glued Textured PEI, bed 100 °C, chamber 60 °C
    // (calibration/pc-pa6cf-h2d): at 2.5 the model had the plate lifting (block peel 7); nothing lifted and the
    // block curled 0.10 mm after removal. The prints only show the grip with glue, so the fitted gain is all in
    // glueFactor: nylon grips PEI poorly without it, and Bambu Lab lists glue as required. Without glue,
    // and for plain (unfilled) nylon, the numbers are the handbook guess, untested.
    cte: 105e-6, tSolid: 120, E: 1800, poisson: 0.4, density: 1.12, conductivity: 0.25, specificHeat: 1700,
    adhesion: 0.25, plateAdhesion: plates(0.8, 0.7, 0.3, 1, 1.3), glueFactor: 40,
    relaxTau0: 100, relaxDecadeK: 5, maxChamber: 80, bedRange: [80, 110],
  },
  PP: {
    cte: 150e-6, tSolid: 95, E: 1300, poisson: 0.42, density: 0.9, conductivity: 0.2, specificHeat: 1900,
    adhesion: 0.08, plateAdhesion: plates(0.6, 0.4, 0.3, 0.6, 1.5), glueFactor: 1.5,
    relaxTau0: 100, relaxDecadeK: 5, maxChamber: 60, bedRange: [80, 100],
  },
  PE: {
    cte: 160e-6, tSolid: 90, E: 900, poisson: 0.42, density: 0.95, conductivity: 0.35, specificHeat: 1900,
    adhesion: 0.08, plateAdhesion: plates(0.6, 0.4, 0.3, 0.6, 1.5), glueFactor: 1.5,
    relaxTau0: 100, relaxDecadeK: 5, maxChamber: 60, bedRange: [70, 100],
  },
  PPS: {
    cte: 55e-6, tSolid: 130, E: 3500, poisson: 0.38, density: 1.35, conductivity: 0.25, specificHeat: 1100,
    adhesion: 0.3, plateAdhesion: plates(0.8, 0.8, 0.3, 1, 1.2), glueFactor: 2,
    relaxTau0: 100, relaxDecadeK: 5, maxChamber: 90, bedRange: [90, 120],
  },
  PPA: {
    cte: 70e-6, tSolid: 140, E: 3000, poisson: 0.38, density: 1.2, conductivity: 0.25, specificHeat: 1400,
    adhesion: 0.3, plateAdhesion: plates(0.8, 0.8, 0.3, 1, 1.2), glueFactor: 2,
    relaxTau0: 100, relaxDecadeK: 5, maxChamber: 90, bedRange: [90, 120],
  },
  TPU: {
    cte: 150e-6, tSolid: 60, E: 40, poisson: 0.45, density: 1.21, conductivity: 0.2, specificHeat: 1800,
    adhesion: 0.8, plateAdhesion: plates(1, 1.1, 1, 0.9, 1.2), glueFactor: 1,
    relaxTau0: 100, relaxDecadeK: 3.5, maxChamber: 38, bedRange: [30, 60],
  },
  PVA: {
    cte: 80e-6, tSolid: 75, E: 2500, poisson: 0.38, density: 1.23, conductivity: 0.2, specificHeat: 1600,
    adhesion: 0.6, plateAdhesion: plates(1, 1, 0.8, 0.9, 1.2), glueFactor: 1.2,
    relaxTau0: 100, relaxDecadeK: 3.5, maxChamber: 40, bedRange: [45, 65],
  },
};

/** Map a Bambu `filament_type` (e.g. "PA6-CF", "PLA-AERO", "ASA-CF") to a physical model. */
export function materialForType(filamentType: string): MaterialProps {
  const t = (filamentType || 'PLA').toUpperCase();
  const fiber = /-(CF|GF)\b|\bCF\b|\bGF\b/.test(t);
  let key = 'PLA';
  const order = ['PCTG', 'PETG', 'PET', 'PLA', 'ABS', 'ASA', 'HIPS', 'PPS', 'PPA', 'PA', 'PC', 'PP', 'PE', 'TPU', 'PVA', 'BVOH', 'EVA', 'PHA'];
  for (const k of order) {
    if (t.startsWith(k)) { key = k; break; }
  }
  const alias: Record<string, string> = { PET: 'PETG', BVOH: 'PVA', EVA: 'TPU', PHA: 'PLA' };
  key = alias[key] ?? key;
  const b = BASE[key] ?? BASE.PLA;
  const m: MaterialProps = { name: key, ...structuredClone(b) };
  if (fiber) {
    // Fibres roughly halve in-plane shrinkage and double stiffness; adhesion of filled grades is lower.
    m.name = `${key} (${t.includes('GF') ? 'glass' : 'carbon'} fibre)`;
    m.cte *= t.includes('GF') ? 0.6 : 0.5;
    m.E *= t.includes('GF') ? 1.7 : 2.2;
    m.conductivity *= 1.4;
    m.adhesion *= 0.85;
  }
  if (t.includes('AERO')) {
    // foaming grades: much lower density and stiffness
    m.name = `${key} (foamed)`;
    m.density *= 0.55;
    m.E *= 0.4;
  }
  return m;
}

export const MATERIAL_FAMILIES = Object.keys(BASE);

/**
 * Materials whose model has been checked against scanned test prints (calibration/asa-bar-h2d,
 * pla-petg-h2d, petg-back-h2d, pc-pa6cf-h2d), by model name. The rest run on textbook values the scans
 * have not tested.
 */
export const CHECKED_MATERIALS = ['PLA', 'PETG', 'ASA', 'PC', 'PA (carbon fibre)'];
/** Checked only as printed with glue stick (calibration/pc-pa6cf-h2d); without it the grip is a guess. */
const GLUE_ONLY = ['PC', 'PA (carbon fibre)'];

/** One short line on how far to trust a material's model: checked against prints, or not yet. */
export function materialNote(m: MaterialProps): string {
  const family = m.name.split(' ')[0];
  if (CHECKED_MATERIALS.includes(m.name)) return `${m.name}: checked against scanned test prints${GLUE_ONLY.includes(m.name) ? ', with glue stick only' : ''}.`;
  if (CHECKED_MATERIALS.includes(family)) return `${m.name}: an estimate from plain ${family}, not checked against prints.`;
  const kin = CHECKED_MATERIALS.find((c) => c.startsWith(`${family} (`));
  if (kin) return `${m.name}: an estimate from ${kin} prints, not checked against prints.`;
  return `${m.name}: textbook values, not yet checked against prints.`;
}
