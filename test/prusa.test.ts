import fs from 'node:fs';
import { DOMParser } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildSettings, filamentsFor, findPrinter, findProcess, parseBambuConfig, PRESETS, processesFor, setLibrary } from '../src/io/bambu';
import { parse3MF } from '../src/io/loadMesh';
import { buildLocalLibrary, systemPresets, type RawFile } from '../src/io/profiles';
import { evaluate, test as cond } from '../src/io/prusa/expr';
import { bundlePresets, userPreset } from '../src/io/prusa/ini';
import { fromPrusa } from '../src/io/prusa/keys';
import { deriveName, shortName } from '../src/io/prusa/presets3';
import { prusa3ProjectConfig, prusaIniConfig } from '../src/io/prusa/project';
import { block } from '../src/io/samples';
import { filesFrom, finishScan } from '../src/io/slicerFiles';
import { scanSlicer, slicerDir } from '../server/slicers';

afterEach(() => vi.unstubAllGlobals());
const id = <T,>(x: T) => x;

describe('PrusaSlicer conditions', () => {
  const v2: Record<string, string> = {
    printer_notes: 'Don\'t remove!\\nPRINTER_VENDOR_PRUSA3D\\nPRINTER_MODEL_MK4S\\n',
    printer_model: 'MK4S', nozzle_diameter: '0.4', single_extruder_multi_material: '0', nozzle_high_flow: '0',
  };
  const vars2 = (n: string) => (n === 'num_extruders' ? 1 : v2[n]);
  it('evaluates 2.x compatible_printers_condition', () => {
    expect(evaluate('printer_notes=~/.*PRINTER_VENDOR_PRUSA3D.*/ and printer_notes=~/.*PRINTER_MODEL_MK4S.*/ and nozzle_diameter[0]==0.4', { vars: vars2 })).toBe(true);
    expect(evaluate('printer_notes=~/.*PRINTER_MODEL_MK4.*/ and nozzle_diameter[0]!=0.4', { vars: vars2 })).toBe(false);
    expect(evaluate('printer_model=="MK4S" and num_extruders==1 and ! single_extruder_multi_material', { vars: vars2 })).toBe(true);
    expect(evaluate('printer_notes!~/.*PRINTER_MODEL_XL.*/ and nozzle_high_flow[0]==0', { vars: vars2 })).toBe(true);
    // the regex must match the whole value
    expect(evaluate('printer_model=~/MK4/', { vars: vars2 })).toBe(false);
  });
  it('evaluates 3.x conditions, failing closed on unknown variables', () => {
    const v3: Record<string, unknown> = { 'printer.model': 'COREONE', 'printer.base_model': 'COREONE', 'tool.nozzle_diameter': 0.4, 'tool.nozzle_high_flow': false, 'feeder.base_model': '', 'feeder.single_mode': true };
    const vars = (n: string) => v3[n] as never;
    expect(evaluate('printer.base_model=~/(COREONE|MK4|XL)/ and tool.nozzle_diameter == 0.4', { vars })).toBe(true);
    expect(evaluate('tool.nozzle_high_flow', { vars })).toBe(false);
    expect(evaluate('(feeder.base_model!~/.*MMU.*/ or feeder.single_mode) && !tool.nozzle_high_flow', { vars })).toBe(true);
    expect(evaluate('any_tool(nozzle_diameter == 0.4)', { vars, lists: { tool: [(n) => (n === 'nozzle_diameter' ? 0.4 : undefined)] } })).toBe(true);
    expect(cond('printer.unknown == 1', { vars })).toBe(false);
    expect(() => evaluate('printer.unknown == 1', { vars })).toThrow(/Unknown variable/);
  });
  it('derives preset names as PrusaSlicer 3 does', () => {
    expect(deriveName('Generic PLA @COREONE 0.4', 'Generic PLA')).toBe('Generic PLA @COREONE 0.4');
    expect(shortName(deriveName('Generic PLA @COREONE HF0.4', 'Generic PLA @COREONE 0.4'))).toBe('Generic PLA');
    expect(deriveName('', 'X @a')).toBe('X @a');
  });
});

describe('PrusaSlicer 2.x presets', () => {
  const bundle = `[vendor]
name = Test
[printer_model:MK9]
name = Test MK9
[printer:*common*]
bed_shape = 0x0,250x0,250x210,0x210
max_print_height = 220
printer_notes = PRINTER_VENDOR_PRUSA3D\\nPRINTER_MODEL_MK9\\n
nozzle_diameter = 0.4
default_filament_profile = "Test PLA";"Test PETG"
[printer:*hf*]
nozzle_high_flow = 1
[printer:Original Prusa MK9 0.4 nozzle]
inherits = *common*
printer_model = MK9
printer_variant = 0.4
default_print_profile = 0.20mm SPEED @MK9
[printer:Original Prusa MK9 0.6 nozzle]
inherits = *common*
printer_model = MK9
printer_variant = 0.6
nozzle_diameter = 0.6
[printer:Original Prusa SL9]
printer_technology = SLA
printer_model = SL9
[filament:*PLA*]
filament_type = PLA
temperature = 215
first_layer_temperature = 220
bed_temperature = 60
cooling = 1
fan_always_on = 1
min_fan_speed = 100
max_fan_speed = 100
fan_below_layer_time = 100
slowdown_below_layer_time = 10
disable_fan_first_layers = 1
filament_max_volumetric_speed = 0
[filament:Test PLA]
inherits = *PLA*
compatible_printers_condition = printer_notes=~/.*PRINTER_MODEL_MK9.*/ and nozzle_diameter[0]==0.4
[filament:Test ABS]
inherits = *PLA*
filament_type = ABS
temperature = 255
bed_temperature = 100
fan_always_on = 0
min_fan_speed = 15
max_fan_speed = 30
compatible_printers_condition = printer_notes=~/.*PRINTER_MODEL_MK9.*/ and nozzle_diameter[0]==0.4
[filament:Test PLA 0.6]
inherits = *PLA*
compatible_printers_condition = printer_model=="MK9" and nozzle_diameter[0]==0.6
[print:*common*]
perimeters = 2
fill_density = 15%
top_solid_layers = 5
bottom_solid_layers = 4
layer_height = 0.2
first_layer_height = 0.2
perimeter_speed = 120
external_perimeter_speed = 50%
infill_speed = 200
solid_infill_speed = 75%
first_layer_speed = 25%
extrusion_width = 0.45
brim_width = 0
[print:*speed*]
perimeter_speed = 140
[print:0.20mm SPEED @MK9]
inherits = *common*; *speed*
compatible_printers_condition = printer_model=="MK9"
`;
  const files = () => bundlePresets('PrusaSlicer/vendor/Test.ini', bundle, 'Test', id);
  const sys = () => {
    const f = files();
    const of = (k: string) => f.filter((x) => x.kind === k).map((x) => x.data);
    return systemPresets(of('machine'), of('filament'), of('process'), 'system');
  };

  it('reads vendor bundles: abstract presets, several parents, SLA skipped', () => {
    const f = files();
    expect(f.find((x) => x.data.name === 'Original Prusa SL9')).toBeUndefined();
    expect(f.find((x) => x.data.name === '*common*' && x.kind === 'machine')?.data.instantiation).toBe('false');
    const p = f.find((x) => x.data.name === '0.20mm SPEED @MK9')!.data;
    expect(p.inherits).toBe('*common*');
    expect(p.include).toEqual(['*speed*']);
  });

  it('builds printers, filaments and processes, compatibility by condition', () => {
    const s = sys();
    expect(s.printers.map((p) => p.id)).toEqual(['MK9']);
    const mk9 = s.printers[0];
    expect(mk9).toMatchObject({ name: 'Original Prusa MK9', bed: [250, 210], height: 220, auxFan: false, chamberHeaterMax: 0, defaultFilament: 'Test PLA', defaultProcess: '0.20mm SPEED @MK9' });
    // the 0.6 nozzle filament fits no 0.4 printer
    expect(s.filaments.map((f) => f.name)).toEqual(['Test ABS', 'Test PLA']);
    const pla = s.filaments.find((f) => f.name === 'Test PLA')!;
    expect(pla).toMatchObject({ type: 'PLA', printers: ['MK9'], nozzleTemp: 215, nozzleTempFirst: 220, bed_smooth_pei: 60, bed_textured_pei: 60, fanMin: 100, fanMax: 100, fanCoolingLayerTime: 100, slowDownLayerTime: 10, closeFanFirstLayers: 1 });
    expect(pla.maxVolSpeed).toBeUndefined(); // 0 = no limit
    // fan_always_on = 0: off on slow layers
    expect(s.filaments.find((f) => f.name === 'Test ABS')).toMatchObject({ fanMin: 0, fanMax: 30, bed_textured_pei: 100 });
    // the second parent overrides the first; percentages resolve against what they refer to
    expect(s.processes[0]).toMatchObject({
      name: '0.20mm SPEED @MK9', printers: ['MK9'], wallLoops: 2, infill: 0.15, topLayers: 5, bottomLayers: 4, layerHeight: 0.2,
      innerWallSpeed: 140, outerWallSpeed: 70, infillSpeed: 200, solidInfillSpeed: 150, firstLayerSpeed: 35, lineWidth: 0.45, brimType: 'no_brim',
    });
  });

  it('resolves complete user presets named by their file', () => {
    const user: RawFile[] = [
      ...userPreset('PrusaSlicer/filament/My PLA.ini', '# generated by PrusaSlicer 2.8.1\ninherits = Test PLA\nfilament_type = PLA\ntemperature = 205\nbed_temperature = 55\ncompatible_printers_condition = printer_notes=~/.*PRINTER_MODEL_MK9.*/ and nozzle_diameter[0]==0.4\n', id),
      ...userPreset('PrusaSlicer/printer/My MK9.ini', 'inherits = Original Prusa MK9 0.4 nozzle\nbed_shape = 0x0,240x0,240x200,0x200\nprinter_model = MK9\nprinter_notes = PRINTER_MODEL_MK9\nnozzle_diameter = 0.4\n', id),
    ];
    const lib = buildLocalLibrary([...files(), ...user], PRESETS);
    expect(lib.warnings).toEqual([]);
    expect(lib.systemFromInstall).toBe(true);
    expect(lib.set.filaments.find((f) => f.name === 'My PLA')).toMatchObject({ source: 'user', inherits: 'Test PLA', nozzleTemp: 205, bed_textured_pei: 55, printers: ['MK9'] });
    expect(lib.set.printers.find((p) => p.name === 'My MK9')).toMatchObject({ model: 'MK9', bed: [240, 200], source: 'user' });
  });

  it('translates percentages and auto widths', () => {
    const r = fromPrusa({ perimeter_speed: '60', external_perimeter_speed: '50%', first_layer_height: '150%', layer_height: '0.2', extrusion_width: '0', brim_width: '3' });
    expect(r).toMatchObject({ inner_wall_speed: '60', outer_wall_speed: '30', initial_layer_print_height: '0.3', line_width: '0.45', brim_type: 'outer_only' });
  });

  it('works out percentage widths against the layer height, as PrusaSlicer does', () => {
    const w = (r: Record<string, string>) => Number(fromPrusa({ nozzle_diameter: '0.4', ...r }).line_width);
    expect(w({ layer_height: '0.2', extrusion_width: '225%' })).toBeCloseTo(0.45);
    expect(w({ layer_height: '0.16', extrusion_width: '225%' })).toBeCloseTo(0.36);
    expect(w({ layer_height: '0.16', perimeter_extrusion_width: '225%', extrusion_width: '0.5' })).toBeCloseTo(0.36);
    // 0 falls back to the general width, then to auto (1.125 x nozzle); absolute widths stay
    expect(w({ layer_height: '0.2', perimeter_extrusion_width: '0', extrusion_width: '225%' })).toBeCloseTo(0.45);
    expect(w({ layer_height: '0.2', perimeter_extrusion_width: '0', extrusion_width: '0' })).toBeCloseTo(0.45);
    expect(w({ layer_height: '0.2', perimeter_extrusion_width: '0.42' })).toBeCloseTo(0.42);
  });

  it('applies imported speeds to the layer timing as a selected process would', () => {
    const ini = 'first_layer_speed = 12\nperimeter_speed = 40\nexternal_perimeter_speed = 30\ninfill_speed = 50\n';
    const s = buildSettings('X1 Carbon', '', '', 'smooth_pei');
    parseBambuConfig(prusaIniConfig(ini)!).apply(s);
    expect(s.process.firstLayerSpeed).toBe(12);
    expect(s.process.printSpeed).toBeCloseTo(0.55 * (30 + 40 + 50) / 3);
    expect(s.process.maxSpeed).toBe(50);
    // the same values as a selected process give the same settings
    setLibrary(sys());
    try {
      const fromPreset = buildSettings('MK9', 'Test PLA', '0.20mm SPEED @MK9', 'smooth_pei');
      const imported = buildSettings('MK9', 'Test PLA', '0.20mm SPEED @MK9', 'smooth_pei');
      imported.process.printSpeed = 1; imported.process.firstLayerSpeed = 1;
      parseBambuConfig(prusaIniConfig('perimeter_speed = 140\nexternal_perimeter_speed = 50%\ninfill_speed = 200\nfirst_layer_speed = 25%\n')!).apply(imported, findProcess('0.20mm SPEED @MK9'));
      expect(imported.process.printSpeed).toBeCloseTo(fromPreset.process.printSpeed);
      expect(imported.process.firstLayerSpeed).toBe(fromPreset.process.firstLayerSpeed);
      // a filament-only import leaves the process speeds alone
      const filamentOnly = buildSettings('MK9', 'Test PLA', '0.20mm SPEED @MK9', 'smooth_pei');
      parseBambuConfig(prusaIniConfig('filament_type = PLA\ntemperature = 210\n')!).apply(filamentOnly, findProcess('0.20mm SPEED @MK9'));
      expect(filamentOnly.process).toEqual(fromPreset.process);
      expect(filamentOnly.temps.nozzle).toBe(210);
      // the remaining speeds come from the selected process
      const partial = buildSettings('MK9', 'Test PLA', '0.20mm SPEED @MK9', 'smooth_pei');
      parseBambuConfig(prusaIniConfig('infill_speed = 100\n')!).apply(partial, findProcess('0.20mm SPEED @MK9'));
      expect(partial.process.printSpeed).toBeCloseTo(0.55 * (70 + 140 + 100) / 3);
    } finally { setLibrary(null); }
  });

  it('leaves out user presets whose condition fits none of the printers', () => {
    const print = (name: string, body: string) => userPreset(`PrusaSlicer/print/${name}.ini`, body, id);
    const user: RawFile[] = [
      // an empty condition in a saved (complete) user preset: every printer
      ...print('Open', 'inherits = 0.20mm SPEED @MK9\ncompatible_printers =\ncompatible_printers_condition =\n'),
      // a restrictive child of that unrestricted parent, matching nothing
      ...print('Fine 0.6', 'inherits = Open\ncompatible_printers_condition = nozzle_diameter[0] == 0.6\n'),
      ...print('Fine 0.4', 'inherits = Open\ncompatible_printers_condition = nozzle_diameter[0] == 0.4\n'),
      // no condition of its own: the parent's restriction (or exclusion) carries over
      ...print('Inherits SPEED', 'inherits = 0.20mm SPEED @MK9\n'),
      ...print('Inherits Fine 0.6', 'inherits = Fine 0.6\n'),
    ];
    const lib = buildLocalLibrary([...files(), ...user], PRESETS);
    expect(lib.warnings).toEqual([]);
    const got = Object.fromEntries(lib.set.processes.filter((p) => p.source === 'user').map((p) => [p.name, p.printers]));
    expect(got).toEqual({ 'Fine 0.4': ['MK9'], 'Inherits SPEED': ['MK9'], Open: [] });
  });

  it('leaves out user presets whose printer list names none of the printers', () => {
    const print = (name: string, body: string) => userPreset(`PrusaSlicer/print/${name}.ini`, body, id);
    const filament = (name: string, body: string) => userPreset(`PrusaSlicer/filament/${name}.ini`, body, id);
    const user: RawFile[] = [
      ...print('Open', 'inherits = 0.20mm SPEED @MK9\ncompatible_printers =\ncompatible_printers_condition =\n'),
      ...print('Other', 'inherits = Open\ncompatible_printers = "Other Printer"\ncompatible_printers_condition =\n'),
      ...print('Mixed', 'inherits = Open\ncompatible_printers = "Other Printer";"Original Prusa MK9 0.4 nozzle"\n'),
      ...print('Match', 'inherits = Open\ncompatible_printers = "Original Prusa MK9 0.4 nozzle"\n'),
      ...print('Inherits Other', 'inherits = Other\n'),
      ...filament('Other PLA', 'inherits = Test PLA\ncompatible_printers = "Other Printer"\n'),
      ...filament('Mixed PLA', 'inherits = Test PLA\ncompatible_printers = "Other Printer";"Original Prusa MK9 0.4 nozzle"\n'),
    ];
    const lib = buildLocalLibrary([...files(), ...user], PRESETS);
    expect(lib.warnings).toEqual([]);
    const got = (l: { name: string; printers: string[]; source?: string }[]) => Object.fromEntries(l.filter((p) => p.source === 'user').map((p) => [p.name, p.printers]));
    expect(got(lib.set.processes)).toEqual({ Match: ['MK9'], Mixed: ['MK9'], Open: [] });
    expect(got(lib.set.filaments)).toEqual({ 'Mixed PLA': ['MK9'] });
  });
});

describe('PrusaSlicer 3 presets', () => {
  const vendor = `kind: vendor
id: Test
name: Test FFF
features:
  printer:
    supports_04_nozzle:
      default: true
    supports_high_flow_nozzle:
      default: false
  tool:
    nozzle_high_flow:
      default: false
    nozzle_diameter:
      default: 0.4
  sheet:
    cold:
      default: false
---
kind: printer
technology: FFF
name: Test Alpha
id: alpha
model:
  base_model: ALPHA
  model: ALPHA
---
kind: printer
technology: FFF
name: Test Beta
id: beta
model:
  base_model: ALPHA
  model: BETA
features:
  supports_high_flow_nozzle:
    default: true
---
kind: tool
technology: FFF
id: '0.4'
name: '0.4'
condition: printer.supports_04_nozzle and (feeder.base_model!~/.*MMU.*/ or feeder.single_mode)
features:
  nozzle_diameter:
    default: 0.4
---
kind: tool
technology: FFF
id: '0.6'
name: '0.6'
features:
  nozzle_diameter:
    default: 0.6
---
kind: sheet
id: pei_smooth
name: PEI Smooth
type: pei_smooth
---
kind: sheet
id: pei_textured
name: PEI Textured
type: pei_textured
`;
  const printers = `id: '*base*'
kind: printer
values:
  max_print_height: 200
variants:
- condition: tool.nozzle_diameter == 0.4
  id: a1
  values:
    default_print: 0.20mm FAST
---
id: p1
kind: printer
inherits:
- '*base*'
variants:
- condition: printer.model == "ALPHA"
  name: Alpha printer
  id: p1a
  values:
    bed_shape: ['0x0', 200x0, 200x200, '0x200']
- condition: printer.model == "BETA"
  name: Beta printer
  id: p1b
  values:
    bed_shape: ['0x0', 300x0, 300x250, '0x250']
    max_print_height: 300
`;
  const prints = `kind: print
id: '*common*'
values:
  perimeters: 2
  fill_density: 15%
  layer_height: 0.2
  default_material: Test PLA
---
kind: print
id: fast
inherits:
- '*common*'
name: 0.20mm FAST
variants:
- condition: printer.base_model == "ALPHA"
  id: fa
  values:
    perimeter_speed: 150
  variants:
  - condition: printer.model == "BETA"
    id: fb
    name: 0.20mm FAST @BETA
    values:
      perimeter_speed: 200
---
kind: print
id: fine
inherits:
- '*common*'
name: 0.10mm FINE
values:
  layer_height: 0.1
`;
  const filaments = `kind: filament
id: '*PLA*'
values:
  filament_type: PLA
  temperature: 215
  first_layer_temperature: 220
  cooling: 1
  fan_always_on: 1
  min_fan_speed: 100
  max_fan_speed: 100
---
kind: filament
id: Test PLA
name: Test PLA
inherits:
- '*PLA*'
condition: printer.base_model=~/(ALPHA)/
variants:
- condition: sheet.type == "pei_smooth"
  id: s1
  values:
    bed_temperature: 60
- id: s2
  values:
    bed_temperature: 65
---
kind: filament
id: Test PETG
name: Test PETG
inherits:
- '*PLA*'
values:
  filament_type: PETG
  temperature: 240
variants:
- condition: printer.model == "ALPHA"
  id: g1
  values:
    bed_temperature: 80
- name: '*quit*'
  id: g2
---
kind: filament
id: Test LH
name: Test LH
inherits:
- Test PLA
variants:
- condition: 'print.layer_height < 0.15'
  id: lh1
  values:
    temperature: 205
- id: lh2
  values:
    temperature: 220
---
kind: filament
id: Fine Only
name: Fine Only
inherits:
- '*PLA*'
condition: 'print.layer_height < 0.15'
values:
  temperature: 210
---
kind: filament
id: Normal Only
name: Normal Only
inherits:
- '*PLA*'
condition: 'print.layer_height >= 0.15'
values:
  temperature: 225
---
kind: filament
id: Test PLA2
name: Test PLA2
inherits:
- '*PLA*'
variants:
- condition: 'print.layer_height < 0.15'
  id: p2a
  values:
    temperature: 205
- id: p2b
  values:
    temperature: 220
    bed_temperature: 75
`;
  const userPla = `kind: filament
id: u1
name: My PLA
inherits:
- Test PLA
values:
  temperature: 205
`;
  const dir = 'PrusaSlicer3-dev/presets/local/test-fff/Test';
  const read = async (defaultPrint = '0.20mm FAST') => {
    const raw: RawFile[] = [];
    const add = (path: string, text: string) => raw.push(...filesFrom('prusa3', path, strToU8(text)));
    add(`${dir}/vendor.yaml`, vendor);
    add(`${dir}/preset-printer-a.yaml`, printers.replace('default_print: 0.20mm FAST', `default_print: ${defaultPrint}`));
    add(`${dir}/preset-print-a.yaml`, prints);
    add(`${dir}/preset-filament-a.yaml`, filaments);
    add('PrusaSlicer3-dev/presets/user/test-fff/Test/filament-My PLA.yaml', userPla);
    return await finishScan('prusa3', raw);
  };

  it('evaluates preset trees per printer, nozzle and sheet', async () => {
    const lib = buildLocalLibrary(await read(), PRESETS);
    const byName = <T extends { name: string }>(l: T[], n: string) => l.find((x) => x.name === n);
    expect(lib.set.printers.filter((p) => p.source === 'system').map((p) => [p.id, p.name, p.bed, p.height])).toEqual([
      ['ALPHA', 'Test Alpha', [200, 200], 200],
      ['BETA', 'Test Beta', [300, 250], 300],
    ]);
    // prints: the same name, different values -> one per printer
    expect(byName(lib.set.processes, '0.20mm FAST @ALPHA')).toMatchObject({ printers: ['ALPHA'], innerWallSpeed: 150, wallLoops: 2, infill: 0.15 });
    expect(byName(lib.set.processes, '0.20mm FAST @BETA')).toMatchObject({ printers: ['BETA'], innerWallSpeed: 200 });
    // the printer's defaults point at the names used here
    expect(findIn(lib.set.printers, 'ALPHA')).toMatchObject({ defaultProcess: '0.20mm FAST @ALPHA', defaultFilament: 'Test PLA' });
    // sheet-dependent bed temperature; identical on both printers -> one preset
    expect(byName(lib.set.filaments, 'Test PLA')).toMatchObject({ type: 'PLA', printers: ['ALPHA', 'BETA'], nozzleTemp: 215, bed_smooth_pei: 60, bed_textured_pei: 65, fanMin: 100 });
    // '*quit*' hides the preset where no variant applies (BETA)
    expect(byName(lib.set.filaments, 'Test PETG')).toMatchObject({ printers: ['ALPHA'], bed_textured_pei: 80 });
    // a user preset inheriting a system id
    expect(byName(lib.set.filaments, 'My PLA')).toMatchObject({ source: 'user', nozzleTemp: 205, bed_smooth_pei: 60 });
  });

  it('evaluates filaments under each print preset', async () => {
    const lib = buildLocalLibrary(await read(), PRESETS);
    const lh = lib.set.filaments.find((f) => f.name === 'Test LH')!;
    // the default print (0.20 mm) gives the preset; the 0.10 mm print's difference is kept by process
    expect(lh).toMatchObject({ nozzleTemp: 220, bed_smooth_pei: 60, bed_textured_pei: 65, byProcess: { '0.10mm FINE': { nozzleTemp: 205 } } });
    expect(lib.set.filaments.find((f) => f.name === 'Test PLA')?.byProcess).toBeUndefined();
    const temps = (set: typeof lib.set) => {
      setLibrary(set);
      try {
        return ['0.20mm FAST @ALPHA', '0.10mm FINE', '0.20mm FAST @ALPHA'].map((proc) => {
          const s = buildSettings('ALPHA', 'Test LH', proc, 'textured_pei');
          return [s.temps.nozzle, s.temps.bed];
        });
      } finally { setLibrary(null); }
    };
    expect(temps(lib.set)).toEqual([[220, 65], [205, 65], [220, 65]]);
    // as cached (IndexedDB stores a structured clone of the library)
    expect(temps(structuredClone(lib.set))).toEqual([[220, 65], [205, 65], [220, 65]]);
  });

  it('applies tool print presets per layer height, as the print names them', async () => {
    const duoVendor = vendor.replace(/kind: printer\n[\s\S]*?(?=kind: tool\n)/, `kind: printer
technology: FFF
name: Test Duo
id: duo
model:
  base_model: DUO
  model: DUO
tool_count: 2
---
`);
    const duoPrinter = `id: dp
kind: printer
name: Duo printer
values:
  default_print: 0.20mm FAST
`;
    const duoPrints = `kind: print
id: '*duo*'
values:
  perimeters: 2
  perimeter_speed: 100
---
kind: print
id: d20
name: 0.20mm FAST
inherits: ['*duo*']
values:
  layer_height: 0.2
  default_tool_print: 0.20mm FAST
---
kind: print
id: d10
name: 0.10mm FINE
inherits: ['*duo*']
values:
  layer_height: 0.1
---
kind: print
id: d30
name: 0.30mm DRAFT
inherits: ['*duo*']
values:
  layer_height: 0.3
`;
    const duoTools = `kind: tool_print
id: tp
variants:
- condition: printer.model == "DUO" and tool.nozzle_diameter == 0.4
  id: t1
  values:
    perimeters: 3
  variants:
  - condition: print.layer_height == 0.2
    id: t20
    variants:
    - name: 0.20mm OTHER @DUO 0.4
      id: t20o
      values:
        perimeter_speed: 90
    - name: 0.20mm FAST @DUO 0.4
      id: t20f
      values:
        perimeter_speed: 140
  - condition: print.layer_height == 0.1
    id: t10
    name: 0.10mm FINE @DUO 0.4
    values:
      perimeter_speed: 60
`;
    const raw: RawFile[] = [];
    const add = (path: string, text: string) => raw.push(...filesFrom('prusa3', path, strToU8(text)));
    const duo = 'PrusaSlicer3-dev/presets/local/test-fff/Duo';
    add(`${duo}/vendor.yaml`, duoVendor);
    add(`${duo}/preset-printer-d.yaml`, duoPrinter);
    add(`${duo}/preset-print-d.yaml`, duoPrints);
    add(`${duo}/preset-tool-d.yaml`, duoTools);
    add(`${duo}/preset-filament-d.yaml`, 'kind: filament\nid: Duo PLA\nname: Duo PLA\nvalues:\n  filament_type: PLA\n  temperature: 215\n');
    const lib = buildLocalLibrary(await finishScan('prusa3', raw), PRESETS);
    const proc = (n: string) => lib.set.processes.find((x) => x.name === n);
    // the print's default_tool_print, not the first variant; the tool print's values win
    expect(proc('0.20mm FAST')).toMatchObject({ printers: ['DUO'], innerWallSpeed: 140, wallLoops: 3 });
    // no default named: the first (only) one
    expect(proc('0.10mm FINE')).toMatchObject({ innerWallSpeed: 60, wallLoops: 3 });
    // two tools and no tool print for 0.30 mm: PrusaSlicer drops the print preset
    expect(proc('0.30mm DRAFT')).toBeUndefined();
  });

  it('drops a multi-tool printer\'s prints when no tool print exists, and a printer left with none', async () => {
    const twoTools = vendor.replace(/kind: printer\n[\s\S]*?(?=kind: tool\n)/, `kind: printer
technology: FFF
name: Test Duo
id: duo
model:
  base_model: DUO
  model: DUO
tool_count: 2
---
kind: printer
technology: FFF
name: Test Solo
id: solo
model:
  base_model: SOLO
  model: SOLO
---
`);
    const prints2 = `kind: print
id: n
name: Normal
values:
  layer_height: 0.2
  perimeter_speed: 100
---
kind: print
id: f
name: Fine
values:
  layer_height: 0.1
  perimeter_speed: 100
`;
    const build = async (tools?: string) => {
      const raw: RawFile[] = [];
      const add = (path: string, text: string) => raw.push(...filesFrom('prusa3', path, strToU8(text)));
      const d = 'PrusaSlicer3-dev/presets/local/test-fff/Duo';
      add(`${d}/vendor.yaml`, twoTools);
      add(`${d}/preset-printer-d.yaml`, 'id: dp\nkind: printer\nname: Duo printer\nvalues:\n  default_print: Normal\n');
      add(`${d}/preset-print-d.yaml`, prints2);
      add(`${d}/preset-filament-d.yaml`, 'kind: filament\nid: Duo PLA\nname: Duo PLA\nvalues:\n  filament_type: PLA\n  temperature: 215\n');
      if (tools) add(`${d}/preset-tool-d.yaml`, tools);
      return buildLocalLibrary(await finishScan('prusa3', raw), PRESETS);
    };
    const procs = (lib: Awaited<ReturnType<typeof build>>, model: string) =>
      lib.set.processes.filter((p) => p.printers.length === 0 || p.printers.includes(model)).map((p) => [p.name.replace(/ @.*$/, ''), p.innerWallSpeed]);
    // no tool print documents at all: the two-tool printer has no usable print, so it is not offered;
    // the single-tool printer keeps its prints (generic values, as PrusaSlicer has no tool print there)
    const none = await build();
    expect(none.set.printers.map((p) => p.id)).toEqual(['SOLO']);
    expect(procs(none, 'SOLO')).toEqual(expect.arrayContaining([['Normal', 100], ['Fine', 100]]));
    // a tool print for Fine only: the two-tool printer gets Fine alone, with the tool print's speed
    const fineOnly = await build(`kind: tool_print
id: tp
variants:
- condition: 'print.layer_height < 0.15'
  id: t1
  name: Tool
  values:
    perimeter_speed: 77
`);
    expect(fineOnly.set.printers.map((p) => p.id).sort()).toEqual(['DUO', 'SOLO']);
    expect(procs(fineOnly, 'DUO')).toEqual([['Fine', 77]]);
    // its default print was dropped: the first one left
    expect(fineOnly.set.printers.find((p) => p.id === 'DUO')?.defaultProcess).toMatch(/^Fine/);
    // a collection whose variants match nothing: as if there were none
    const noMatch = await build(`kind: tool_print
id: tp
variants:
- condition: 'print.layer_height > 1'
  id: t1
  name: Tool
  values:
    perimeter_speed: 77
`);
    expect(noMatch.set.printers.map((p) => p.id)).toEqual(['SOLO']);
  });

  it.each(['0.20mm FAST', '0.10mm FINE'])('keeps per-process availability and unset values (default print %s)', async (def) => {
    const lib = buildLocalLibrary(await read(def), PRESETS);
    const FAST = '0.20mm FAST @ALPHA', FINE = '0.10mm FINE';
    const check = (set: typeof lib.set) => {
      setLibrary(set);
      try {
        const offered = (proc: string) => filamentsFor('ALPHA', proc).map((f) => f.name);
        expect(offered(FINE)).toContain('Fine Only');
        expect(offered(FINE)).not.toContain('Normal Only');
        expect(offered(FAST)).toContain('Normal Only');
        expect(offered(FAST)).not.toContain('Fine Only');
        // without a process (as before): every filament for the printer
        expect(filamentsFor('ALPHA').map((f) => f.name)).toEqual(expect.arrayContaining(['Fine Only', 'Normal Only']));
        // filaments exist under both processes: both offered
        expect(processesFor('ALPHA').map((p) => p.name).sort()).toEqual([FINE, FAST]);
        // Normal -> Fine -> Normal; Fine sets no bed temperature: the default (60 °C), not Normal's 75
        const run = (proc: string, fil: string) => { const s = buildSettings('ALPHA', fil, proc, 'textured_pei'); return [s.temps.nozzle, s.temps.bed]; };
        expect([run(FAST, 'Test PLA2'), run(FINE, 'Test PLA2'), run(FAST, 'Test PLA2')]).toEqual([[220, 75], [205, 60], [220, 75]]);
        expect(run(FINE, 'Fine Only')).toEqual([210, 60]);
        expect(run(FAST, 'Normal Only')).toEqual([225, 60]);
        // the sheet-dependent filament is unchanged
        expect(run(FINE, 'Test LH')).toEqual([205, 65]);
        expect(run(FAST, 'Test LH')).toEqual([220, 65]);
      } finally { setLibrary(null); }
    };
    check(lib.set);
    check(structuredClone(lib.set));
  });

  it('leaves out a process no filament exists under', async () => {
    const raw: RawFile[] = [];
    const add = (path: string, text: string) => raw.push(...filesFrom('prusa3', path, strToU8(text)));
    add(`${dir}/vendor.yaml`, vendor);
    add(`${dir}/preset-printer-a.yaml`, printers);
    add(`${dir}/preset-print-a.yaml`, prints);
    add(`${dir}/preset-filament-a.yaml`, `kind: filament
id: Normal Only
name: Normal Only
condition: 'print.layer_height >= 0.15'
values:
  filament_type: PLA
  temperature: 225
`);
    const lib = buildLocalLibrary(await finishScan('prusa3', raw), PRESETS);
    setLibrary(lib.set);
    try {
      expect(filamentsFor('ALPHA', '0.10mm FINE')).toEqual([]);
      // Fine has nothing to simulate with: not offered, so it can't be selected with a stale filament
      expect(processesFor('ALPHA').map((p) => p.name)).toEqual(['0.20mm FAST @ALPHA']);
      expect(buildSettings('ALPHA', 'Normal Only', '0.20mm FAST @ALPHA', 'textured_pei').temps.nozzle).toBe(225);
    } finally { setLibrary(null); }
  });

  it('reads a 3.x project configuration', () => {
    const cfg = prusa3ProjectConfig({
      config_containers: [{
        preset: { hw_config: { name: 'My Alpha', model: { model: 'ALPHA', base_model: 'ALPHA' } }, print: { name: '0.20mm FAST @ALPHA 0.4' }, materials: [[{ name: 'Test PLA @ALPHA' }]] },
        configuration: { printer: { bed_shape: ['0x0', '200x0', '200x200', '0x200'] }, print: { perimeters: 3, fill_density: { value: 20, is_percent: true } }, filaments: [{ temperature: [230], bed_temperature: [70], filament_type: ['PETG'] }] },
      }],
    })!;
    expect(cfg).toMatchObject({ printer_model: 'ALPHA', print_settings_id: '0.20mm FAST', filament_settings_id: 'Test PLA', wall_loops: '3', sparse_infill_density: '20', nozzle_temperature: '230', textured_plate_temp: '70' });
    expect(cfg.printable_area).toEqual(['0x0', '200x0', '200x200', '0x200']);
  });
});
const findIn = (l: { id: string }[], id: string) => l.find((x) => x.id === id);

describe('PrusaSlicer 2.x project 3MF', () => {
  it('reads settings, object names and per-object settings', () => {
    vi.stubGlobal('DOMParser', DOMParser);
    const { positions, indices } = block(10, 10, 10);
    let v = '', t = '';
    for (let i = 0; i < positions.length; i += 3) v += `<vertex x="${positions[i]}" y="${positions[i + 1]}" z="${positions[i + 2]}"/>`;
    for (let i = 0; i < indices.length; i += 3) t += `<triangle v1="${indices[i]}" v2="${indices[i + 1]}" v3="${indices[i + 2]}"/>`;
    const bytes = zipSync({
      '3D/3dmodel.model': strToU8(`<model><resources><object id="1" type="model"><mesh><vertices>${v}</vertices><triangles>${t}</triangles></mesh></object></resources><build><item objectid="1" transform="1 0 0 0 1 0 0 0 1 125 105 0"/></build></model>`),
      'Metadata/Slic3r_PE.config': strToU8('; generated by PrusaSlicer 2.8.1\n\n; bed_shape = 0x0,250x0,250x210,0x210\n; printer_model = MK4S\n; printer_settings_id = Original Prusa MK4S 0.4 nozzle\n; filament_settings_id = "Prusament PETG"\n; print_settings_id = 0.20mm SPEED @MK4S 0.4\n; filament_type = PETG\n; temperature = 250\n; bed_temperature = 85\n; perimeters = 3\n; fill_density = 25%\n; brim_width = 0\n'),
      'Metadata/Slic3r_PE_model.config': strToU8('<?xml version="1.0"?><config><object id="1" instances_count="1"><metadata type="object" key="name" value="Bracket"/><metadata type="object" key="perimeters" value="5"/><metadata type="object" key="fill_density" value="40%"/></object></config>'),
    });
    const m = parse3MF(bytes, 'p.3mf');
    expect(m.configFrom).toBe('PrusaSlicer');
    expect(m.parts[0].name).toBe('Bracket');
    expect(m.parts[0].process).toMatchObject({ wallLoops: 5, infill: 0.4 });
    expect(m.layoutBed).toEqual({ x0: 0, y0: 0, w: 250, d: 210 });
    expect(m.bambuConfig).toMatchObject({ printer_model: 'MK4S', filament_settings_id: 'Prusament PETG', nozzle_temperature: '250', wall_loops: '3', sparse_infill_density: '25', brim_type: 'no_brim' });
    const imp = parseBambuConfig(m.bambuConfig!);
    const s = buildSettings('X1 Carbon', '', '', 'textured_pei');
    imp.apply(s);
    expect(s).toMatchObject({ filamentType: 'PETG', temps: { nozzle: 250, bed: 85 }, process: { wallLoops: 3, infill: 0.25, brimType: 'none' } });
  });
});

describe('PrusaSlicer on this computer', () => {
  it.skipIf(!fs.existsSync(slicerDir('prusa')))('reads the installed PrusaSlicer 2 folder', async () => {
    const scan = await scanSlicer('prusa');
    const lib = buildLocalLibrary(scan.files, PRESETS);
    console.log('prusa', scan.version, lib.counts, 'system printers', lib.set.printers.filter((p) => p.source === 'system').length, 'warnings', lib.warnings);
    if (!lib.systemFromInstall) return; // no vendor bundle installed
    setLibrary(lib.set);
    try {
      for (const p of lib.set.printers.filter((x) => x.source === 'system').slice(0, 3)) {
        const s = buildSettings(p.id, p.defaultFilament, p.defaultProcess, 'textured_pei');
        expect(s.temps.nozzle, p.name).toBeGreaterThan(150);
        expect(findPrinter(p.id)?.bed[0]).toBeGreaterThan(100);
      }
    } finally { setLibrary(null); }
  });
  it.skipIf(!fs.existsSync(slicerDir('prusa3')))('reads the installed PrusaSlicer 3 folder', async () => {
    const scan = await scanSlicer('prusa3');
    const lib = buildLocalLibrary(scan.files, PRESETS);
    console.log('prusa3', scan.version, lib.counts, 'system printers', lib.set.printers.filter((p) => p.source === 'system').length, 'warnings', lib.warnings);
    expect(lib.warnings).toEqual([]);
  });
});

