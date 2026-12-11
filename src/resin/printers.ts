import type { ResinPrinter } from './types';

// Build area, height and pixel pitch from the makers' pages and reviews (see `source`). Lift defaults are
// typical values, not each maker's own profile: the sliced file or the user's settings override them.
export const RESIN_PRINTERS: ResinPrinter[] = [
  { id: 'heygears-reflex-rs', name: 'HeyGears UltraCraft Reflex RS', build: [222, 122, 230], pixelUm: [29.7, 29.7], release: 'heated', liftDistance: 6, liftSpeed: 90,
    source: "Build volume and 29.7 µm pixels as given in reviews; the heated resin tank without the separate pulsing module (most owners' setup), its peel pull measured in calibration run 1; the non-heated tank is FEP film",
    profile: { resin: 'sunlu-abs-like', irradiance: 1.7, layerHeight: 0.05, bottomLayers: 1, bottomExposure: 10, secondExposure: 8, transition: 1.2, exposure: 1.9, supportExtra: 0.8,
      note: 'Exposure as HeyGears Blueprint sets it for Sunlu ABS-Like resin: 17 W/m², first layer 10 s, second 8 s, 1.2 mm transition, 1.9 s, +0.8 s on supports.' } },
  { id: 'elegoo-saturn4-ultra-16k', name: 'Elegoo Saturn 4 Ultra 16K', build: [211.7, 118.4, 220], pixelUm: [14, 19], release: 'tilt', liftDistance: 6, liftSpeed: 90,
    source: 'Build volume and 15120 × 6230 px screen as reviewed; tilting vat' },
  { id: 'anycubic-m7-pro', name: 'Anycubic Photon Mono M7 Pro', build: [223, 126, 230], pixelUm: [16.8, 24.8], release: 'fep', liftDistance: 6, liftSpeed: 90,
    source: "Anycubic's product page" },
  { id: 'phrozen-mighty-12k', name: 'Phrozen Sonic Mighty 12K', build: [218.9, 123.1, 235], pixelUm: [19, 24], release: 'fep', liftDistance: 6, liftSpeed: 90,
    source: "Phrozen's product page" },
  { id: 'prusa-sl1s', name: 'Original Prusa SL1S Speed', build: [127, 80, 150], pixelUm: [49.7, 49.4], release: 'tilt', liftDistance: 0, liftSpeed: 0,
    source: "Prusa's product page (2560 × 1620 px on a 5.96\" screen); tilting vat, no lift" },
  { id: 'formlabs-form4', name: 'Formlabs Form 4', build: [200, 125, 210], pixelUm: [50, 50], release: 'flex', liftDistance: 4, liftSpeed: 60,
    source: "Formlabs' tech specs; flexible-film tank" },
];

export const DEFAULT_RESIN_PRINTER = RESIN_PRINTERS[0];

export function findResinPrinter(id: string) {
  return RESIN_PRINTERS.find((p) => p.id === id);
}
