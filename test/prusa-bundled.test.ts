import { describe, expect, it } from 'vitest';
import { PRUSA_PRESETS } from '../src/io/prusa/bundled';
import { buildSettings, filamentsFor, processesFor, setLibrary, LIB, PRESETS } from '../src/io/bambu';
import { buildLocalLibrary } from '../src/io/profiles';
import { filesFrom } from '../src/io/slicerFiles';
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';

describe('Bundled PrusaSlicer 2.9.8', () => {
  it('offers compatible resolved profiles without an installation and switches back to Bambu', () => {
    setLibrary(PRUSA_PRESETS);
    try {
      expect(LIB.printers).toHaveLength(35);
      for (const printer of LIB.printers) {
        expect(filamentsFor(printer.id).length).toBeGreaterThan(0);
        expect(processesFor(printer.id).length).toBeGreaterThan(0);
      }
      const p = LIB.printers.find((printer) => printer.id === 'MK4S')!;
      expect(filamentsFor(p.id).map((f) => f.name)).toContain(p.defaultFilament);
      expect(processesFor(p.id).map((f) => f.name)).toContain(p.defaultProcess);
      expect(filamentsFor('MK4S').map((f) => f.name)).not.toContain('Prusament PLA @COREONE HF0.4');
      expect(buildSettings(p.id, p.defaultFilament, p.defaultProcess, 'textured_pei')).toMatchObject({
        printer: { bed: [250, 210] }, temps: { nozzle: 225, nozzleFirst: 230, bed: 60 },
        cooling: { fanMin: 70, fanMax: 100 }, process: { layerHeight: 0.2, lineWidth: 0.45 },
      });
      expect(buildLocalLibrary([], PRUSA_PRESETS).set.printers).toEqual(PRUSA_PRESETS.printers);
    } finally { setLibrary(null); }
    expect(LIB.printers).toBe(PRESETS.printers);
  });
  it('checks the packaged upstream source and resolves a local printer over its bundled parent', () => {
    const root = 'public/presets/prusa-2.9.8/';
    const manifest = JSON.parse(readFileSync(root + 'provenance.json', 'utf8'));
    for (const asset of manifest.files) {
      const bytes = readFileSync(root + asset.name);
      expect(bytes.length).toBe(asset.size);
      expect(createHash('sha256').update(bytes).digest('hex')).toBe(asset.sha256);
    }
    const files = filesFrom('prusa', 'printer/My MK4S.ini', new TextEncoder().encode('inherits = Original Prusa MK4S 0.4 nozzle\nmax_print_height = 200'));
    const library = buildLocalLibrary(files, PRUSA_PRESETS);
    expect(library.warnings).toEqual([]);
    expect(library.set.printers.find((p) => p.id === 'My MK4S')).toMatchObject({ model: 'MK4S', bed: [250, 210], height: 200, source: 'user' });
  });
});
