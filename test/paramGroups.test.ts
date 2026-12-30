import { expect, it } from 'vitest';
import { buildSettings } from '../src/io/bambu';
import { defaultParams } from '../src/sim/optimize';
import { paramGroups } from '../src/ui/paramGroups';

it.each([
  { printer: 'H2D', fans: ['auxFan'], chamber: ['chamberAutoTemp', 'chamberTarget', 'doorOpen'] },
  { printer: 'X1 Carbon', fans: ['auxFan', 'exhaustFan'], chamber: ['doorOpen'] },
  { printer: 'A1 mini', fans: [], chamber: [] },
])('groups each available $printer setting once', ({ printer, fans, chamber }) => {
  const open = printer === 'A1 mini';
  const settings = buildSettings(printer, 'Bambu PLA Basic @BBL X1C', '0.20mm Standard @BBL X1C',
    open ? 'supertack' : 'textured_pei');
  settings.cooling.chamberFan = printer === 'H2D' ? 'auto' : 'fixed';
  const params = defaultParams(settings);
  const keys = params.map(p => p.key);
  const groups = paramGroups(params);
  expect(params.map(p => p.key)).toEqual(keys);
  expect([...groups.values()].flat().map(p => p.key).sort()).toEqual([...keys].sort());
  expect(Array.from(groups, ([name, items]) => [name, items.map(p => p.key)])).toEqual([
    ['Bed and adhesion', open ? ['bedTemp', 'brimWidth'] : ['bedTemp', 'brimWidth', 'glue']],
    ['Fans', ['fanMin', 'fanMax', 'closeFanFirstLayers', ...fans]],
    ...(open ? [] : [['Chamber', chamber]]),
    ['Strength', ['wallLoops', 'bottomLayers', 'topLayers', 'infill']],
  ]);
});
