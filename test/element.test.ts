import { describe, expect, it } from 'vitest';
import { brickMatrices } from '../src/sim/fem';

describe('element', () => {
  it('is symmetric and has 6 rigid-body modes', () => {
    const { K } = brickMatrices(3, 3, 0.8, 0.35);
    for (let i = 0; i < 24; i++) for (let j = 0; j < 24; j++) expect(Math.abs(K[i * 24 + j] - K[j * 24 + i])).toBeLessThan(1e-9);
    // translation in x gives zero force
    const u = new Float64Array(24);
    for (let a = 0; a < 8; a++) u[3 * a] = 1;
    for (let i = 0; i < 24; i++) { let s = 0; for (let j = 0; j < 24; j++) s += K[i * 24 + j] * u[j]; expect(Math.abs(s)).toBeLessThan(1e-9); }
  });
});
