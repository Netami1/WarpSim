// Resin mode's sidebar sections, built with the shared form helpers.
import { formSection, type Field } from '../ui/form';
import { findResinPrinter, RESIN_PRINTERS } from './printers';
import { findResin, RELEASE, RESINS } from './resins';
import { applyProfile } from './settings';
import type { ReleaseKind, ResinSettings } from './types';

/**
 * The sections after Model: printer and resin, exposure, lift, analysis. `onChange` runs after any change,
 * with `rebuild` true when the sidebar must be drawn again (a choice that changes other fields).
 */
export function resinSections(s: ResinSettings, onChange: (rebuild: boolean) => void): HTMLElement[] {
  const sec = (title: string, fields: Field[], open = true, extra = '') =>
    formSection(title, fields, open, extra, (f) => onChange(!!f.rebuild));
  // a printer read from a sliced file is not one of the presets
  const printers = RESIN_PRINTERS.some((p) => p.id === s.printer.id) ? RESIN_PRINTERS : [s.printer, ...RESIN_PRINTERS];
  // a sliced file's own per-layer exposures give way once any exposure setting is changed
  const own = (set: (v: number) => void) => (v: number) => { set(v); s.layerExposures = null; };
  return [
    sec('Printer & resin', [
      { label: 'Printer', kind: 'select', options: printers.map((p) => ({ value: p.id, label: p.name })), get: () => s.printer.id, rebuild: true,
        hint: s.printer.source + (s.printer.profile ? `. ${s.printer.profile.note} Picking the printer sets these.` : ''),
        set: (v) => { const p = findResinPrinter(v); if (p) { applyProfile(s, p); s.layerExposures = null; } } },
      { label: 'Resin', kind: 'select', options: RESINS.map((r) => ({ value: r.id, label: r.name })), get: () => s.material.id, rebuild: true,
        hint: s.material.note, set: (v) => { s.material = findResin(v) ?? s.material; } },
      { label: 'Release', kind: 'select', options: (Object.keys(RELEASE) as ReleaseKind[]).map((k) => ({ value: k, label: RELEASE[k].label })), get: () => s.release,
        hint: 'What the cured layer is peeled off: the vat film, or a tilting vat or flexible film that peels it from one side.', set: (v) => { s.release = v; } },
    ]),
    sec('Exposure', [
      { label: 'Layer height (mm)', kind: 'number', min: 0.01, max: 0.3, step: 0.01, get: () => s.layerHeight, set: (v) => { s.layerHeight = v; } },
      { label: 'Exposure (s)', kind: 'number', min: 0.1, max: 60, step: 0.1, get: () => s.exposure, set: own((v) => { s.exposure = v; }) },
      { label: 'Bottom layers', kind: 'number', min: 0, max: 50, step: 1, get: () => s.bottomLayers, set: own((v) => { s.bottomLayers = Math.round(v); }) },
      { label: 'Bottom exposure (s)', kind: 'number', min: 0.1, max: 200, step: 0.5, get: () => s.bottomExposure, set: own((v) => { s.bottomExposure = v; }) },
      { label: 'Transition starts at (s)', kind: 'number', min: 0, max: 200, step: 0.5, get: () => s.secondExposure, set: own((v) => { s.secondExposure = v; }),
        hint: 'The exposure of the first layer after the bottom layers (a "second layer exposure"); 0 = the bottom exposure. From there it steps down to the normal exposure over the transition.' },
      { label: 'Transition (mm)', kind: 'number', min: 0, max: 10, step: 0.1, get: () => s.transition, set: own((v) => { s.transition = v; }),
        hint: 'How tall the step-down from the bottom exposure to the normal one is. 0 = straight to the normal exposure.' },
      { label: 'Support extra exposure (s)', kind: 'number', min: 0, max: 20, step: 0.1, get: () => s.supportExtra, set: (v) => { s.supportExtra = v; },
        hint: 'Added on supports by slicers that cure them longer. A mesh with supports merged in does not say which parts are supports, so WarpSim uses this only to tell how deep supports cure.' },
      { label: 'Light at the vat (mW/cm²)', kind: 'number', min: 0.5, max: 50, step: 0.5, get: () => s.irradiance, set: (v) => { s.irradiance = v; },
        hint: 'The screen\'s irradiance at the vat floor. With the exposure time it sets the dose, and so how deep each layer cures.' },
    ], true, s.layerExposures ? '<div class="note">Each layer\'s exposure comes from the sliced file, as the printer will run it. Changing an exposure here goes back to the schedule above.</div>' : ''),
    sec('Lift', [
      { label: 'Lift distance (mm)', kind: 'number', min: 0, max: 20, step: 0.5, get: () => s.liftDistance, set: (v) => { s.liftDistance = v; } },
      { label: 'Lift speed (mm/min)', kind: 'number', min: 1, max: 1000, step: 5, get: () => s.liftSpeed, set: (v) => { s.liftSpeed = v; },
        hint: 'Faster lifts peel harder: the film has less time to let go and the resin has less time to flow in under the part.' },
      { label: 'Retract speed (mm/min)', kind: 'number', min: 1, max: 1000, step: 5, get: () => s.retractSpeed, set: (v) => { s.retractSpeed = v; } },
      { label: 'Wait before exposure (s)', kind: 'number', min: 0, max: 30, step: 0.5, get: () => s.waitBefore, set: (v) => { s.waitBefore = v; } },
      { label: 'Resin temperature (°C)', kind: 'number', min: 10, max: 50, step: 1, get: () => s.resinTemp, set: (v) => { s.resinTemp = v; },
        hint: 'Cold resin is thicker: it peels harder and flows back under the part more slowly.' },
    ], false),
    sec('Analysis', [
      { label: 'Pixel size (mm, 0 = auto)', kind: 'number', min: 0, max: 1, step: 0.01, get: () => s.pitch, set: (v) => { s.pitch = v; },
        hint: "The pixel WarpSim checks each layer at. Auto uses the printer's own pixel, but no finer than 0.05 mm: finer finds nothing new about supports and takes longer." },
      { label: 'Work out curl', kind: 'check', get: () => s.curl, set: (v) => { s.curl = !!v; },
        hint: 'Follows the cure shrinkage through the print on a coarse voxel model: how the part curls on the plate, after removal and after post-cure. Runs after the layer checks, in the background.' },
      { label: 'Auto-fix stands supports on a raft', kind: 'check', get: () => s.raft !== false, set: (v) => { s.raft = !!v; },
        hint: "The supports Auto-fix stands on the plate get a raft under them, shaped like Blueprint Studio's: 1 mm thick, its edge flaring out 45° from the plate so a scraper gets under it, with holes between the supports to loosen its hold. Supports close together share one. None where the part comes within 0.5 mm of its top: raise the part 1.5 mm or more. Off, each support stands on its own foot." },
      { label: 'Auto-fix fills cups it cannot vent', kind: 'check', get: () => s.fillCups !== false, set: (v) => { s.fillCups = !!v; },
        hint: 'Auto-fix vents a suction cup with a hole through its floor, or sideways through a wall. Where neither fits (a thick floor and thick walls), this cures the cup solid instead, from its floor up to where it opens. That adds resin and weight, and changes the part: leave it off to keep the cup and vent it yourself.' },
    ], false),
  ];
}
