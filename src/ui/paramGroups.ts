import type { ParamKey, ParamSpec } from '../sim/types';

// Insertion order controls the picker only. Keep the search order in defaultParams.
const groupByKey: Record<ParamKey, string> = {
  bedTemp: 'Bed and adhesion',
  brimWidth: 'Bed and adhesion',
  glue: 'Bed and adhesion',
  fanMin: 'Fans',
  fanMax: 'Fans',
  closeFanFirstLayers: 'Fans',
  auxFan: 'Fans',
  exhaustFan: 'Fans',
  chamberAutoTemp: 'Chamber',
  chamberTarget: 'Chamber',
  doorOpen: 'Chamber',
  wallLoops: 'Strength',
  bottomLayers: 'Strength',
  topLayers: 'Strength',
  infill: 'Strength',
};

export function paramGroups(params: ParamSpec[]) {
  const available = new Map(params.map(p => [p.key, p]));
  const groups = new Map<string, ParamSpec[]>();
  for (const key of Object.keys(groupByKey) as ParamKey[]) {
    const param = available.get(key);
    if (!param) continue;
    const name = groupByKey[key];
    if (!groups.has(name)) groups.set(name, []);
    groups.get(name)!.push(param);
  }
  return groups;
}
