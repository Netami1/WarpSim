import { DEFAULT_RESIN_PRINTER } from './printers';
import { DEFAULT_RESIN } from './resins';
import type { ResinPrinter, ResinSettings } from './types';

/** Typical settings for a standard resin on a mono LCD printer; the sliced file or the user overrides them. */
export function defaultResinSettings(printer: ResinPrinter = DEFAULT_RESIN_PRINTER): ResinSettings {
  return {
    printer,
    material: DEFAULT_RESIN,
    release: printer.release,
    layerHeight: 0.05,
    bottomLayers: 4,
    exposure: 2.5,
    bottomExposure: 25,
    irradiance: 4,
    liftDistance: printer.liftDistance,
    liftSpeed: printer.liftSpeed,
    retractSpeed: 150,
    waitBefore: 1,
    resinTemp: 25,
    pitch: 0,
  };
}
