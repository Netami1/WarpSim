import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { readOpc } from '../src/io/orcaOpc';

const dir = process.env.APPDATA ? path.join(process.env.APPDATA, 'OrcaSlicer/system') : '';
const opcs = dir && fs.existsSync(dir) ? fs.readdirSync(dir).filter((x) => x.endsWith('.opc')) : [];

describe('OrcaSlicer .opc system caches', () => {
  it.skipIf(!opcs.length)('parses every installed vendor cache to the end', () => {
    for (const f of opcs) {
      const t0 = performance.now();
      const o = readOpc(new Uint8Array(fs.readFileSync(path.join(dir, f))));
      const by = (k: string) => o.presets.filter((p) => p.kind === k).length;
      console.log(f, o.vendor, o.version, { process: by('process'), filament: by('filament'), machine: by('machine') }, `${(performance.now() - t0).toFixed(0)} ms`);
      expect(o.presets.length).toBeGreaterThan(0);
      for (const want of ['Voron 0.1 0.4 nozzle', 'fdm_klipper_common', 'Overture ASA @System', 'Generic ASA @System', 'Bambu Lab H2D 0.4 nozzle', 'Generic ASA @BBL H3C 0.4 nozzle', '0.20mm Standard @Voron']) {
        const p = o.presets.find((x) => x.data.name === want);
        if (p) console.log('   ', want, JSON.stringify(Object.fromEntries(Object.entries(p.data).filter(([k]) => /inherits|include|instantiation|printer_model|printable_area|auxiliary_fan|chamber|exhaust|additional_cooling|fan_m|filament_type|nozzle_temperature$|compatible_printers|support_chamber|wall_loops|sparse_infill_density|brim_type|printer_variant/.test(k)))).slice(0, 700));
      }
    }
  });
});

import { PRESETS, buildSettings, setLibrary } from '../src/io/bambu';
import { buildLocalLibrary } from '../src/io/profiles';
import { scanSlicer, slicerDir } from '../server/slicers';

describe('OrcaSlicer presets end to end', () => {
  it.skipIf(!fs.existsSync(slicerDir('orca')))('resolves user presets through Orca system caches (incl. other vendors)', async () => {
    const scan = await scanSlicer('orca');
    const lib = buildLocalLibrary(scan.files, PRESETS);
    console.log('orca user', lib.counts, 'system printers', lib.set.printers.filter((p) => p.source === 'system').length, 'warnings', lib.warnings);
    expect(lib.systemFromInstall).toBe(true);
    const voron = lib.set.printers.find((p) => p.name === 'Voron 0.2R1 0.4 nozzle - Beacon');
    const asa = lib.set.filaments.find((f) => f.name === 'Overture ASA @System - Copy');
    if (!voron || !asa) return; // someone else's Orca folder
    expect(voron.model).toBe('Voron 0.1');
    expect(voron.bed).toEqual([120, 118]);
    expect(asa.type).toBe('ASA');
    expect(asa.exhaustFan).toBe(100);
    expect(asa.nozzleTemp).toBeGreaterThan(200);
    setLibrary(lib.set);
    try {
      const s = buildSettings(voron.id, asa.name, '0.20mm Standard @Voron', 'textured_pei');
      expect(s.filamentType).toBe('ASA');
      // Orca sends the filament's exhaust speed only to printers with "support air filtration"
      console.log('voron air filtration', voron.airFiltration, 'asa activate', asa.airFiltration, '->', s.cooling.chamberFan, s.cooling.exhaustFan);
      if (voron.airFiltration && (asa.airFiltration ?? 0) > 0) expect(s.cooling).toMatchObject({ chamberFan: 'fixed', exhaustFan: 100 });
      else expect(s.cooling.chamberFan).toBe('off');
    } finally { setLibrary(null); }
  });
});
