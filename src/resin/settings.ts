import { DEFAULT_RESIN_PRINTER } from './printers';
import { DEFAULT_RESIN, findResin } from './resins';
import type { ResinPrinter, ResinSettings } from './types';

/**
 * Typical settings for a standard resin on a mono LCD printer, or the printer's own profile where it has one;
 * the sliced file or the user overrides them.
 */
export function defaultResinSettings(printer: ResinPrinter = DEFAULT_RESIN_PRINTER): ResinSettings {
  return applyProfile({
    printer,
    material: DEFAULT_RESIN,
    release: printer.release,
    layerHeight: 0.05,
    bottomLayers: 4,
    exposure: 2.5,
    bottomExposure: 25,
    secondExposure: 0,
    transition: 0,
    supportExtra: 0,
    irradiance: 4,
    liftDistance: printer.liftDistance,
    liftSpeed: printer.liftSpeed,
    retractSpeed: 150,
    waitBefore: 1,
    resinTemp: 25,
    pitch: 0,
    curl: true,
    fillCups: true,
    raft: true,
  }, printer);
}

/** Puts `printer` and its lift defaults and exposure profile (and the profile's resin) into `s`. */
export function applyProfile(s: ResinSettings, printer: ResinPrinter): ResinSettings {
  s.printer = printer; s.release = printer.release; s.liftDistance = printer.liftDistance; s.liftSpeed = printer.liftSpeed;
  const p = printer.profile;
  if (p) {
    const { resin, note: _note, ...exposure } = p;
    Object.assign(s, exposure);
    if (resin) s.material = findResin(resin) ?? s.material;
  }
  return s;
}
