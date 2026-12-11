import { DEVIATION, deviationGradient, type LegendSpec } from './viewer';
import { overlayButton } from './overlay';

/** Draws a view's legend into its box (hidden when there is none). */
export function drawLegend(el: HTMLElement, l: LegendSpec | null) {
  if (!l) { el.hidden = true; return; }
  el.hidden = false;
  if (l.kind === 'deviation') {
    const R = l.range!, d = R < 0.1 ? 3 : R < 10 ? 2 : 1;
    const f = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v).toFixed(d)}`;
    const ticks = [1, 0.5, 0, -0.5, -1].map((k, i) => `<span style="top:${i * 25}%">${f(k * R)}</span>`).join('');
    const [lo, hi] = l.peak ?? [0, 0];
    const off = lo < -R || hi > R;
    el.innerHTML = `<div class="title"><span>${l.title}</span>${overlayButton('legend', 'legend')}</div>
      <div class="dev">
        <div class="dev-end">+ proud of the original</div>
        <div class="dev-body">
          <div class="dev-ramp">
            <div class="dev-cap" style="background:${DEVIATION.over}" title="Beyond +${R} mm"></div>
            <div class="dev-bar" style="background:${deviationGradient(!!l.stepped)}"></div>
            <div class="dev-cap" style="background:${DEVIATION.under}" title="Beyond −${R} mm"></div>
          </div>
          <div class="dev-ticks">${ticks}</div>
        </div>
        <div class="dev-end">− sunk into it</div>
      </div>
      <div class="note">Range ${f(lo)} to ${f(hi)} mm${off ? ' · past the scale in the dark caps' : ''}</div>
      ${l.note ? `<div class="note">${l.note}</div>` : ''}`;
  } else if (l.kind === 'ramp') {
    const digits = (l.max! - l.min!) < 1 ? 2 : (l.max! - l.min!) < 10 ? 1 : 0;
    el.innerHTML = `<div class="title"><span>${l.title}</span>${overlayButton('legend', 'legend')}</div>
      <div class="bar" style="background:linear-gradient(90deg, ${l.stops!.join(',')})"></div>
      <div class="ticks"><span>${l.min!.toFixed(digits)}</span><span>${((l.min! + l.max!) / 2).toFixed(digits)}</span><span>${l.max!.toFixed(digits)}</span></div>
      ${l.note ? `<div class="note">${l.note}</div>` : ''}`;
  } else {
    el.innerHTML = `<div class="title"><span>${l.title}</span>${overlayButton('legend', 'legend')}</div>` + l.items!.map((i) => `<div class="row"><span class="swatch" style="background:${i.color}"></span>${i.label}</div>`).join('')
      + (l.note ? `<div class="note">${l.note}</div>` : '');
  }
}
