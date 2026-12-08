import type { Metrics, PieceMetrics } from './types';

/**
 * What the first layer does, judged by the outcome and not by the peel load alone. The peel load is the
 * worst edge spots with every bond intact; past 100% the bond lets go there, but at a sharp corner (a
 * Benchy's bow) it may let go over a few points and stop at once, lifting a hundredth of a millimetre:
 * that holds in practice. The full solve lets bonds go and says how far the peel got and how high.
 *
 * "Holds" needs the peel load under half the bond's strength. A 200 mm ASA bar printed beside a tall
 * block lifted at 57% (asa-bar-h2d run 1) while the same bar printed with only low bars beside it held at
 * 56-58% (asa-thin-h2d run 5): the model can't tell those apart, so anything from half up is called
 * close to lifting rather than safe. A part that does lift costs a print; a warning that didn't come
 * true costs a look.
 */
export type LiftKind = 'holds' | 'marginal' | 'eases' | 'slight' | 'lifts' | 'off';
export const HOLDS_BELOW = 0.5;
/** Edge lift on the bed too small to see or matter (mm); and up to about a layer, a slight lift. */
export const LIFT_UNSEEN = 0.05, LIFT_SLIGHT = 0.2;
const OFF = 0.9;

type Judged = Pick<PieceMetrics, 'peelRisk' | 'maxLiftOnBed' | 'detachedFraction'> & { runaway: boolean };
function kindOf(p: Judged): LiftKind {
  if (p.detachedFraction >= OFF) return 'off';
  if (p.peelRisk < HOLDS_BELOW) return 'holds';
  if (p.peelRisk <= 1) return 'marginal';
  if (p.runaway) return 'lifts';
  // a few corner points letting go by a hair holds in practice; a whole end letting go (ASA run 3's bar,
  // 8% of it in the model, 0.04 mm high) lifted for real
  if (p.maxLiftOnBed < LIFT_UNSEEN && p.detachedFraction < 0.02) return 'eases';
  if (p.maxLiftOnBed < LIFT_SLIGHT && p.detachedFraction < 0.25) return 'slight';
  return 'lifts';
}
const RANK: Record<LiftKind, number> = { holds: 0, eases: 1, marginal: 2, slight: 3, lifts: 4, off: 5 };

/** One piece on its own (the plate's runaway counts for a piece that is itself overloaded). */
export function pieceKind(p: PieceMetrics, m: Pick<Metrics, 'runaway'>): LiftKind {
  return kindOf({ ...p, runaway: m.runaway && p.peelRisk > 1 });
}

/** The plate: its worst piece. */
export function liftKind(m: Metrics): { kind: LiftKind; worst: Judged } {
  if (m.offBed) return { kind: 'off', worst: m };
  const ps = m.pieces ?? [];
  if (!ps.length) return { kind: kindOf(m), worst: m };
  let best: { kind: LiftKind; worst: Judged } | null = null;
  for (const p of ps) {
    const k = pieceKind(p, m);
    if (!best || RANK[k] > RANK[best.kind] || (RANK[k] === RANK[best.kind] && p.peelRisk > best.worst.peelRisk)) best = { kind: k, worst: { ...p, runaway: m.runaway && p.peelRisk > 1 } };
  }
  return best!;
}

/** What the call means for "will it stay down": down (holds), close (a warning) or lift. */
export const callOf = (k: LiftKind): 'down' | 'close' | 'lift' => (k === 'holds' || k === 'eases' ? 'down' : k === 'marginal' ? 'close' : 'lift');
