import type { CreepFactory } from '../src/sim/warp';

/** Fraction of the instantaneous modulus and multiple of WarpSim's local relaxation time. */
export interface Branch { weight: number; tau: number }

/**
 * Generalized Maxwell experiment for WarpSim's in-plane creep approximation.
 * All branches see the same mechanical strain m and temperature shift. The remaining
 * fraction of E is elastic. During one slice, m varies linearly in reduced time.
 * For one branch with viscous strain q, x = integral(dt/tau), a = exp(-x),
 * g = (1-a)/x, the elastic strain at the end is
 *   a (m_old - q_old) + g (m_new - m_old) = g m_new - history.
 * Summing these affine laws gives one FE solve. Recover q after the solve. The
 * instantaneous removal solve freezes q, so it needs only the weighted sum.
 */
export function maxwell(spectrum: readonly Branch[]): CreepFactory {
  const branches = spectrum.map(({ weight, tau }) => {
    if (!Number.isFinite(weight) || weight < 0 || !Number.isFinite(tau) || tau <= 0)
      throw new Error('Expected a nonnegative weight and positive time multiplier');
    return { weight, tau };
  });
  const equilibrium = 1 - branches.reduce((s, b) => s + b.weight, 0);
  if (equilibrium < -1e-12) throw new Error('Maxwell weights exceed one');
  return (n) => {
    const previous = new Float64Array(3 * n);
    const states = branches.map(b => ({ ...b, gain: new Float64Array(n), q: new Float64Array(3 * n) }));
    return {
      prepare(v, dose, birth, plane) {
        let tangent = Math.max(0, equilibrium);
        const j = 3 * v;
        plane.fill(0, j, j + 3);
        for (const b of states) {
          const x = dose / b.tau;
          const a = Math.exp(-x);
          const g = x === 0 ? 1 : -Math.expm1(-x) / x;
          b.gain[v] = g;
          tangent += b.weight * g;
          for (let i = j; i < j + 3; i++) {
            // Reuse q for the history between prepare and commit.
            b.q[i] = (g - a) * previous[i] + a * b.q[i];
            plane[i] += b.weight * b.q[i];
          }
        }
        for (let i = j; i < j + 3; i++) plane[i] = birth[i] + plane[i] / tangent;
        return tangent;
      },
      commit(i, m) {
        previous[i] = m;
        let viscous = 0;
        for (const b of states) {
          b.q[i] += (1 - b.gain[Math.floor(i / 3)]) * m;
          viscous += b.weight * b.q[i];
        }
        return viscous;
      },
    };
  };
}
