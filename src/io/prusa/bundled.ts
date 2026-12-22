import data from '../../data/prusa-presets.json';
import type { PresetSet } from '../profiles';

/** Prusa Research FFF presets from the pinned PrusaSlicer 2.9.8 release. */
export const PRUSA_PRESETS = data as PresetSet & { version: string };
