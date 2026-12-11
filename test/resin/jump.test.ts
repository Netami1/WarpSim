import { describe, expect, it } from 'vitest';
import { gapLayers } from '../../src/resin/cure';
import { overhangReach } from '../../src/resin/issues';
import { gridFor, LayerSweep, scanLayers } from '../../src/resin/layerscan';
import { findResinPrinter } from '../../src/resin/printers';
import { JUMP_MM2, resinRun } from '../../src/resin/result';
import { defaultResinSettings } from '../../src/resin/settings';
import { issueList } from '../../src/resin/panel';
import { boxes } from './shapes';

type Box = [number, number, number, number, number, number];
function run(list: Box[]) {
  const s = { ...defaultResinSettings(findResinPrinter('heygears-reflex-rs')!), pitch: 0.1 };
  const m = boxes(list), t = { P: m.positions, I: m.indices }, g = gridFor(t, 0.1, s.layerHeight), gaps = gapLayers(s, g.nLayers);
  const sw = new LayerSweep(t, g);
  return resinRun(scanLayers((k) => sw.at(k), g, overhangReach(s) / g.pitch, 0, g.nLayers, gaps), g, s, overhangReach(s), gaps);
}

describe('sudden large layers', () => {
  it('flags a flat plate appearing at once on a few thin posts (calibration run 1), once', () => {
    const posts: Box[] = [];
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) posts.push([3 + 7 * i, 3 + 7 * j, 1, 3.6 + 7 * i, 3.6 + 7 * j, 5]);
    const r = run([[0, 0, 0, 28, 28, 1], ...posts, [0, 0, 5, 28, 28, 6]]);
    expect(r.jumps.length).toBe(1);
    const j = r.jumps[0];
    expect(j.total).toBeGreaterThan(700);
    expect(j.under).toBeLessThan(10);
    expect(j.at[2]).toBeCloseTo(5, 0);
    expect(issueList(r).some((i) => i.kind === 'jump')).toBe(true);
  });
  it('leaves a block standing on the plate alone, and a ledge that adds less than the threshold', () => {
    expect(run([[0, 0, 0, 20, 20, 10]]).jumps.length).toBe(0);
    // a 4 x 5 mm ledge (20 mm²) off a 20 x 20 block: under JUMP_MM2, and small beside what it sits on
    expect(JUMP_MM2).toBeGreaterThan(20);
    expect(run([[0, 0, 0, 20, 20, 10], [20, 0, 5, 24, 5, 10]]).jumps.length).toBe(0);
  });
  it('flags a mushroom cap on a thin stem', () => {
    expect(run([[8, 8, 0, 11, 11, 6], [0, 0, 6, 19, 19, 7]]).jumps.length).toBe(1);
  });
});
