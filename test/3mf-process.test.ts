import { DOMParser } from '@xmldom/xmldom';
import { strToU8, zipSync } from 'fflate';
import { afterEach, expect, it, vi } from 'vitest';
import { parseBambuConfig } from '../src/io/bambu';
import { parse3MF } from '../src/io/loadMesh';
import { plateMesh, plateSettings, resetObjectProcess, toObject } from '../src/io/plates';
import { block } from '../src/io/samples';
import { setParam } from '../src/sim/optimize';
import { computeFill, voxelize } from '../src/sim/voxelize';
import { mechanicsKey, WarpSession } from '../src/sim/warp';
import { pla } from './sim/helpers';

afterEach(() => vi.unstubAllGlobals());
const layout = { n: 2, w: 100, d: 100 };

function project() {
  vi.stubGlobal('DOMParser', DOMParser);
  const { positions, indices } = block(12, 12, 12);
  let vertices = '', triangles = '';
  for (let i = 0; i < positions.length; i += 3)
    vertices += `<vertex x="${positions[i]}" y="${positions[i+1]}" z="${positions[i+2]}"/>`;
  for (let i = 0; i < indices.length; i += 3)
    triangles += `<triangle v1="${indices[i]}" v2="${indices[i+1]}" v3="${indices[i+2]}"/>`;
  const mesh = `<mesh><vertices>${vertices}</vertices><triangles>${triangles}</triangles></mesh>`;
  const bytes = zipSync({
    '3D/3dmodel.model': strToU8(`<model><resources>
      <object id="2">${mesh}</object><object id="9">${mesh}</object></resources><build>
      <item objectid="2" transform="1 0 0 0 1 0 0 0 1 20 20 0"/>
      <item objectid="9" transform="1 0 0 0 1 0 0 0 1 150 20 0"/>
      </build></model>`),
    'Metadata/project_settings.config': strToU8('{"brim_type":"auto_brim","brim_width":"5","sparse_infill_density":"8%"}'),
    'Metadata/model_settings.config': strToU8(`<config>
      <object id="9"><metadata key="brim_type" value="no_brim"/><metadata key="wall_loops" value="1"/>
        <part><metadata key="sparse_infill_density" value="99%"/></part></object>
      <object id="2"><metadata key="brim_type" value="outer_and_inner"/>
        <metadata key="sparse_infill_density" value="0%"/><metadata key="top_shell_layers" value="0"/></object>
      </config>`),
  });
  const model = parse3MF(bytes, 'plates.3mf');
  const s = pla();
  parseBambuConfig(model.bambuConfig!).apply(s);
  const objs = model.parts.map((p,i) => toObject(p.mesh, i, p.name, p.process));
  return { s, objs };
}

it('matches by build object ID, preserves zeroes and inherits missing fields across plate changes', () => {
  const { s, objs } = project();
  expect(plateSettings(s, objs, 0, layout).process).toMatchObject({ brimType: 'both', brimWidth: 5, infill: 0, topLayers: 0 });
  expect(plateSettings(s, objs, 1, layout).process).toMatchObject({ brimType: 'none', wallLoops: 1, infill: 0.08 });
  expect(s.process).toMatchObject({ brimType: 'auto', infill: 0.08 });
});

it('disables just the selected brim, inherits defaults and restores the original import', () => {
  const { s, objs } = project();
  const session = new WarpSession(plateMesh(objs, 0, layout)!);
  const active = () => plateSettings(s, objs, 0, layout);
  const part = objs[0];
  expect(session.partBrims(active())[0].type).toBe('both');
  part.process!.brimType = 'none';
  expect(session.partBrims(active())).toEqual([]);
  expect(active().process.infill).toBe(0);
  resetObjectProcess(part, 'defaults');
  expect(active().process).toMatchObject({ brimType: 'auto', infill: 0.08 });
  resetObjectProcess(part, 'file');
  expect(active().process).toMatchObject({ brimType: 'both', infill: 0 });
  expect(session.partBrims(active())[0].width).toBe(5);
  expect(objs[1].process).toEqual({ brimType: 'none', wallLoops: 1 });
});

it('moves overrides with the object and keeps different infill and brims on a shared plate', () => {
  const { s, objs } = project();
  objs[1].x = 50;
  const local = plateSettings(s, objs, 0, layout);
  const mesh = plateMesh(objs, 0, layout)!;
  const vm = voxelize(mesh, 1, 1);
  const fill = computeFill(vm, local.process);
  const mid = (i: number) => vm.map[i + vm.grid.nx * (6 + vm.grid.ny * 6)];
  expect(fill[mid(6)]).toBe(0);
  expect(fill[mid(36)]).toBeCloseTo(0.08);
  const session = new WarpSession(mesh);
  expect(session.partBrims(local).map(b => [b.part, b.width])).toEqual([[0, 5]]);
  const changed = structuredClone(local);
  setParam(changed, 'brimWidth', 7);
  expect(session.partBrims(changed).map(b => b.width)).toEqual([7, 7]);
  expect(session.partBrims(changed).map(b => b.type)).toEqual(['both', 'outer']);
  expect(mechanicsKey(changed)).toEqual(mechanicsKey(local));
  expect(session.partBrims(local)).toHaveLength(1);
});

it('applies inner and outer brim strength to the corresponding edges of a hollow base', () => {
  const { s, objs } = project();
  const hole = toObject(block(6, 6, 12), 3, 'hole');
  hole.x = objs[0].x;
  hole.y = objs[0].y;
  const mesh = plateMesh([objs[0], hole], 0, layout)!;
  delete mesh.parts; // one shell with two contours
  const session = new WarpSession(mesh);
  const vm = voxelize(mesh, 1, 1);
  for (const [type, length] of [['inner', 24], ['outer', 48], ['both', 72], ['none', 0]] as const) {
    s.process.brimType = type;
    expect(session.feModel(vm, s).brimEdge.reduce((a,b) => a+b, 0)).toBe(length);
  }
});
