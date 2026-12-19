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
