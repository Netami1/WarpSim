// Checks that a Bambu Studio user preset JSON maps onto simulation settings.
// Usage: npx vite-node scripts/import-check.ts "<path to preset .json>"
import fs from 'node:fs';
import { buildSettings, parseBambuConfig, PRESETS } from '../src/io/bambu';
const cfg = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const imp = parseBambuConfig(cfg);
const printer = imp.printerId ?? (PRESETS.filaments.find((f) => f.name === imp.filamentName)?.printers[0] ?? 'X1 Carbon');
const s = buildSettings(printer, imp.filamentName ?? '', '', imp.plate ?? 'textured_pei');
if (imp.filamentName && !PRESETS.filaments.find((f) => f.name === imp.filamentName)!.printers.includes(printer)) console.log('note: base preset is for', PRESETS.filaments.find((f) => f.name === imp.filamentName)!.printers.join(','));
imp.apply(s);
console.log({ inherits: cfg.inherits, printer, base: imp.filamentName, type: s.filamentType, material: s.material.name, nozzle: s.temps.nozzle, bed: s.temps.bed, fan: [s.cooling.fanMin, s.cooling.fanMax], aux: s.cooling.auxFan, exhaust: s.cooling.exhaustFan, chamber: s.temps.chamberTarget });
console.log('applied:', imp.summary.join(', '));
