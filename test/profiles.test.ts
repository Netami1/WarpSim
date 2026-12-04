import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { buildSettings, chamberFanFor, findPrinter, PRESETS, setLibrary } from '../src/io/bambu';
import { buildLocalLibrary, classifyPath, type RawFile } from '../src/io/profiles';
import type { PlateType } from '../src/sim/types';

const user = (kind: RawFile['kind'], data: Record<string, unknown>): RawFile => ({ kind, system: false, path: `user/1/${kind}/${data.name}.json`, data });

describe('Bambu Studio presets', () => {
  it('bundles the "0.4 nozzle" system presets (e.g. Generic ASA for H3C)', () => {
    const f = PRESETS.filaments.find((x) => x.name === 'Generic ASA @BBL H3C 0.4 nozzle');
    expect(f?.printers).toContain('H3C');
    expect(f?.exhaustFan).toBeTypeOf('number');
  });

  it('derives the chamber fan the way the printers actually run it', () => {
    const fan = (printer: string, filament: string, plate: PlateType = 'textured_pei') => {
      expect(findPrinter(printer), printer).toBeTruthy();
      const s = buildSettings(printer, filament, '', plate);
      return { mode: s.cooling.chamberFan, auto: s.cooling.chamberAutoTemp, pct: s.cooling.exhaustFan, chamber: s.temps.chamberTarget };
    };
    // the profile's 70% exhaust speed is only sent where the printer supports air filtration (X1E)
    expect(PRESETS.filaments.find((f) => f.name === 'Bambu ABS @BBL X1C')?.exhaustFan).toBe(70);
    expect(fan('X1 Carbon', 'Bambu ABS @BBL X1C').mode).toBe('off');
    expect(fan('P1S', 'Bambu ASA @BBL X1C 0.4 nozzle').mode).toBe('off');
    expect(fan('X1E', 'Bambu ABS @BBL X1E')).toMatchObject({ mode: 'fixed', pct: 70 });
    expect(fan('X1 Carbon', 'Bambu PLA Basic @BBL X1C')).toMatchObject({ mode: 'fixed', pct: 70 });
    expect(fan('H2D', 'Bambu ABS @BBL H2D').mode).toBe('off');
    expect(fan('H2D', 'Bambu PLA Basic @BBL H2D')).toMatchObject({ mode: 'auto', auto: 40 });
    expect(fan('H3C', 'Generic ASA @BBL H3C 0.4 nozzle').mode).toBe('off');
    expect(fan('A1', 'Bambu PLA Basic @BBL A1').mode).toBe('off');
    // an unheated H2D with ABS would fall back to auto-cooling
    const h2d = findPrinter('H2D')!;
    expect(chamberFanFor(h2d, { type: 'ABS', vendor: 'Bambu Lab', airFiltration: 1, exhaustFan: 70, vitrification: 100 }, 0, 90)).toMatchObject({ chamberFan: 'auto', chamberAutoTemp: 50 });
  });

  it('classifies preset paths', () => {
    expect(classifyPath('BambuStudio/user/123/filament/base/X.json')).toEqual({ kind: 'filament', system: false });
    expect(classifyPath('BambuStudio/system/BBL/filament/SUNLU/X.json')).toEqual({ kind: 'filament', system: true });
    expect(classifyPath('BambuStudio/user/123/process/X.info')).toBeNull();
    expect(classifyPath('BambuStudio/log/x.json')).toBeNull();
  });

  it('resolves user presets over bundled system presets, user chains and machine presets', () => {
    const lib = buildLocalLibrary([
      user('machine', { name: 'Bambu Lab H2D 0.4 nozzle - No aux', inherits: 'Bambu Lab H2D 0.4 nozzle', auxiliary_fan: '0' }),
      user('filament', { name: 'My ABS', inherits: 'Bambu ABS @BBL H2D', during_print_exhaust_fan_speed: ['0'], fan_max_speed: ['15'] }),
      user('filament', { name: 'My ABS hotter', inherits: 'My ABS', nozzle_temperature: ['275'] }),
      user('filament', { name: 'Standalone', inherits: '', filament_type: ['PETG'], compatible_printers: ['Bambu Lab H2D 0.4 nozzle'], fan_max_speed: ['90'] }),
      user('process', { name: 'Thick walls', inherits: '0.20mm Standard @BBL H2D', wall_loops: '6', sparse_infill_density: '35%' }),
    ], PRESETS);
    expect(lib.warnings).toEqual([]);
    expect(lib.counts).toEqual({ printers: 1, filaments: 3, processes: 1 });
    setLibrary(lib.set);
    try {
      const s = buildSettings('Bambu Lab H2D 0.4 nozzle - No aux', 'My ABS hotter', 'Thick walls', 'textured_pei');
      expect(s.printer.auxFan).toBe(false);
      expect(s.cooling.auxFan).toBe(0);
      expect(s.cooling.chamberFan).toBe('off'); // ABS on an H2D: heated chamber, air duct on recirculation
      expect(s.cooling.fanMax).toBe(15);
      expect(s.temps.nozzle).toBe(275);
      expect(s.filamentType).toBe('ABS');
      expect(s.process.wallLoops).toBe(6);
      expect(s.process.infill).toBeCloseTo(0.35);
      const st = lib.set.filaments.find((f) => f.name === 'Standalone')!;
      expect(st.printers).toEqual(['H2D']);
      expect(st.type).toBe('PETG');
    } finally { setLibrary(null); }
  });

  // the developer's own Bambu Studio folder, when present
  const root = process.env.APPDATA ? path.join(process.env.APPDATA, 'BambuStudio') : '';
  it.skipIf(!root || !fs.existsSync(path.join(root, 'system/BBL/machine')))('reads a real Bambu Studio folder', () => {
    const files: RawFile[] = [];
    const walk = (dir: string, rel: string) => {
      for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
        const p = path.join(dir, e.name), r = `${rel}/${e.name}`;
        if (e.isDirectory()) { if (/^(user|system|BBL|machine|filament|process|base|default|\d+)$/.test(e.name) || r.includes('system/BBL/filament')) walk(p, r); }
        else {
          const c = classifyPath(r);
          if (c) { try { files.push({ ...c, path: r, data: JSON.parse(fs.readFileSync(p, 'utf8')) }); } catch { /* not JSON */ } }
        }
      }
    };
    walk(root, 'BambuStudio');
    const t0 = performance.now();
    const lib = buildLocalLibrary(files, PRESETS);
    const ms = performance.now() - t0;
    expect(lib.systemFromInstall).toBe(true);
    expect(lib.set.filaments.length).toBeGreaterThan(500);
    const asa = lib.set.filaments.find((f) => f.name === 'Generic ASA @BBL H3C 0.4 nozzle')!;
    console.log(`${files.length} files, built in ${ms.toFixed(0)} ms; user`, lib.counts, 'warnings', lib.warnings,
      '\nGeneric ASA H3C:', { exhaust: asa.exhaustFan, aux: asa.auxFan, chamber: asa.chamberTemp, fanMax: asa.fanMax });
    for (const f of lib.set.filaments.filter((x) => x.source === 'user'))
      console.log(`  ${f.name} [${f.type}] <- ${f.inherits ?? '-'} | printers ${f.printers.join(',') || 'all'} | exhaust ${f.exhaustFan} aux ${f.auxFan} fan ${f.fanMin}-${f.fanMax}`);
    for (const p of lib.set.printers.filter((x) => x.source === 'user')) console.log(`  printer ${p.name}: model ${p.model} aux ${p.auxFan}`);
    for (const p of lib.set.processes.filter((x) => x.source === 'user')) console.log(`  process ${p.name}: printers ${p.printers.join(',') || 'all'} walls ${p.wallLoops} infill ${p.infill}`);
  });
});
