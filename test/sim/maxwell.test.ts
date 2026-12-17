import { expect, it } from 'vitest';
import { maxwell, type Branch } from '../../calibration/maxwell';
import { block } from '../../src/io/samples';
import { WarpSession } from '../../src/sim/warp';
import { petg } from './helpers';

function specimen(branches: Branch[]) {
  const law = maxwell(branches)(1);
  const birth = Float64Array.of(0.007, 0, 0), plane = new Float64Array(3);
  return (dose: number, strain: number) => {
    const tangent = law.prepare(0, dose, birth, plane);
    const stress = tangent * (birth[0] + strain - plane[0]);
    expect(strain - law.commit(0, strain)).toBeCloseTo(stress, 12);
    expect(law.commit(1, 0)).toBe(0);
    expect(law.commit(2, 0)).toBe(0);
    return stress;
  };
}

const spectrum = [{ weight: 0.65, tau: 1 }, { weight: 0.25, tau: 10 }];

it('relaxes a step strain to the equilibrium spring and responds elastically to instant unloading', () => {
  const step = specimen(spectrum);
  expect(step(0, 1)).toBeCloseTo(1, 12);
  expect(step(2, 1)).toBeCloseTo(0.1 + 0.65 * Math.exp(-2) + 0.25 * Math.exp(-0.2), 12);
  expect(step(1000, 1)).toBeCloseTo(0.1, 12);
  expect(step(0, 0)).toBeCloseTo(-0.9, 12);
});

it('gives the same stress for a ramp split into equal increments of reduced time', () => {
  const whole = specimen(spectrum), split = specimen(spectrum);
  for (let i = 1; i < 10; i++) split(0.3, i / 10);
  expect(split(0.3, 1)).toBeCloseTo(whole(3, 1), 12);
  expect(split(5, 1)).toBeCloseTo(whole(5, 1), 12);
});

it('rejects invalid spectra', () => {
  for (const [weight, tau] of [[1.1, 1], [-1, 2], [1, 0], [1, Infinity], [NaN, 1]])
    expect(() => maxwell([{ weight, tau }])).toThrow();
});

it('reproduces the original single branch through printing, cooling and removal', () => {
  const s = petg();
  s.resolution = 'fast';
  const session = new WarpSession(block(40, 40, 3));
  const original = session.run(s);
  const trial = session.run(s, undefined, true, undefined, maxwell([{ weight: 1, tau: 1 }]));
  expect(original.metrics.flatnessAfter).toBeGreaterThan(0);
  expect(trial.metrics.flatnessAfter).toBeCloseTo(original.metrics.flatnessAfter, 6);
  expect(trial.metrics.peelRisk).toBeCloseTo(original.metrics.peelRisk, 6);
});
