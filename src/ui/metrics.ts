import type { LiftKind } from '../sim/lift';
import { esc } from './html';

// Keep extreme solver outputs compact without changing the values used for ranking.
const limit = 999.99;

export function formatMetric(value: number, percent = false, signed = false): string {
  if (!Number.isFinite(value)) return '–';
  const magnitude = Math.abs(value) * (percent ? 100 : 1);
  const negative = value < 0 && magnitude >= 0.005;
  const bound = magnitude > limit ? (negative ? '<' : '>') : '';
  const sign = negative ? '−' : signed ? '+' : '';
  return bound + sign + Math.min(magnitude, limit).toFixed(2) + (percent ? '%' : '');
}

export function statusOf(k: LiftKind) {
  switch (k) {
    case 'holds': return { color: 'var(--good)', label: 'Holds', icon: '✓' };
    case 'eases': return { color: 'var(--good)', label: 'Holds · corners barely lift', icon: '✓' };
    case 'marginal': return { color: 'var(--warning)', label: 'Close to lifting', icon: '!' };
    case 'slight': return { color: 'var(--warning)', label: 'Corners lift slightly', icon: '!' };
    case 'lifts': return { color: 'var(--critical)', label: 'Will lift', icon: '✕' };
    case 'off': return { color: 'var(--critical)', label: 'Comes off', icon: '✕' };
  }
}

interface PartMetric {
  name: string;
  kind: LiftKind;
  peelRisk: number;
  toppleRisk: number;
}

export function partMetricsHtml(parts: PartMetric[], showKnockOver: boolean): string {
  if (parts.length < 2) return '';
  return `<div class="tile by-part"><div class="k">By part</div>${parts.map(p => {
    const status = statusOf(p.kind);
    return `<div class="part-row">
      <span class="status-dot" style="background:${status.color}"></span>
      <div>
        <div class="part-heading"><strong>${esc(p.name)}</strong>${showKnockOver ? `<span>Knock-over ${formatMetric(p.toppleRisk, true)}</span>` : ''}</div>
        Peel ${formatMetric(p.peelRisk, true)} · ${status.label}
      </div>
    </div>`;
  }).join('')}</div>`;
}
