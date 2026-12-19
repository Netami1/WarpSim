import { formatMetric } from './metrics';
import type { LayerStat, SensitivityEntry } from '../sim/types';

// Small hand-rolled SVG charts with a hover layer. Colours come from CSS roles (--series-1/2).

const NS = 'http://www.w3.org/2000/svg';
function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number>, parent?: Element) {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  parent?.appendChild(e);
  return e;
}
function niceTicks(min: number, max: number, n = 4) {
  const span = max - min || 1;
  const step0 = span / n;
  const mag = Math.pow(10, Math.floor(Math.log10(step0)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= step0) ?? step0;
  const out: number[] = [];
  for (let v = Math.ceil(min / step) * step; v <= max + 1e-9; v += step) out.push(+v.toFixed(10));
  return out;
}

function tooltip(host: HTMLElement) {
  let t = host.querySelector<HTMLDivElement>(':scope > .tooltip');
  if (!t) { t = document.createElement('div'); t.className = 'tooltip'; t.hidden = true; host.appendChild(t); }
  return t;
}

/** Positions a tooltip near (x, y) inside `box`, flipping to the left of the pointer when it would run off the right. */
function placeTip(tip: HTMLElement, box: HTMLElement, x: number, y: number) {
  tip.style.left = `${x + 12}px`;
  tip.style.top = `${y}px`;
  if (x + 12 + tip.offsetWidth > box.clientWidth) tip.style.left = `${Math.max(0, x - 12 - tip.offsetWidth)}px`;
}

/** Width of `text` in the font the chart labels use (11px, see .chart svg text). */
let measureCtx: CanvasRenderingContext2D | null = null;
function textW(text: string, ref: Element) {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 6.5;
  measureCtx.font = `11px ${getComputedStyle(ref).fontFamily}`;
  return Math.ceil(measureCtx.measureText(text).width);
}

/** Draws with the host's current width, and again whenever that width changes (panel resize). */
function fitWidth(host: HTMLElement, draw: (width: number) => void) {
  let last = -1;
  const run = () => {
    const w = Math.floor(host.clientWidth);
    if (w <= 0 || w === last) return;
    last = w;
    draw(w);
  };
  run();
  const ro = new ResizeObserver(() => { if (!host.isConnected) ro.disconnect(); else requestAnimationFrame(run); });
  ro.observe(host);
}

interface LineSeries { name: string; color: string; values: number[] }

/** Line chart over layer height with crosshair + tooltip. One y scale only. */
function lineChart(host: HTMLElement, title: string, x: number[], series: LineSeries[], yUnit: string, yMax?: number, w = 420, h = 170) {
  const wrap = document.createElement('div');
  wrap.className = 'chart';
  wrap.innerHTML = `<h4>${title}</h4>`;
  if (series.length > 1) {
    const lg = document.createElement('div');
    lg.className = 'chart-legend';
    lg.innerHTML = series.map((s) => `<span style="--c:${s.color}">${s.name}</span>`).join('');
    wrap.appendChild(lg);
  }
  host.appendChild(wrap);
  const m = { l: 38, r: Math.max(46, ...(series.length > 1 ? series.map((s) => textW(s.name, host) + 8) : [])), t: 6, b: 24 };
  const svg = el('svg', { width: w, height: h, role: 'img', 'aria-label': title }, wrap);
  const x0 = Math.min(...x), x1 = Math.max(...x);
  const ymax = yMax ?? Math.max(1e-6, ...series.flatMap((s) => s.values)) * 1.08;
  const sx = (v: number) => m.l + ((v - x0) / (x1 - x0 || 1)) * (w - m.l - m.r);
  const sy = (v: number) => h - m.b - (v / ymax) * (h - m.t - m.b);
  for (const t of niceTicks(0, ymax)) {
    el('line', { x1: m.l, x2: w - m.r, y1: sy(t), y2: sy(t), class: 'gridline' }, svg);
    el('text', { x: m.l - 6, y: sy(t) + 4, 'text-anchor': 'end' }, svg).textContent = `${t}`;
  }
  for (const t of niceTicks(x0, x1, 5)) {
    el('text', { x: sx(t), y: h - 6, 'text-anchor': 'middle' }, svg).textContent = `${t}`;
  }
  el('text', { x: w - m.r + 4, y: h - 6 }, svg).textContent = 'z mm';
  el('text', { x: 2, y: m.t + 8 }, svg).textContent = yUnit;
  for (const s of series) {
    const d = s.values.map((v, i) => `${i ? 'L' : 'M'}${sx(x[i]).toFixed(1)},${sy(v).toFixed(1)}`).join('');
    el('path', { d, fill: 'none', stroke: s.color, 'stroke-width': 2, 'stroke-linejoin': 'round' }, svg);
    if (series.length > 1) {
      const last = s.values[s.values.length - 1];
      el('text', { x: w - m.r + 4, y: sy(last) + 4 }, svg).textContent = s.name;
    }
  }
  const cross = el('line', { y1: m.t, y2: h - m.b, stroke: 'currentColor', 'stroke-opacity': 0.35, visibility: 'hidden' }, svg);
  const dots = series.map((s) => el('circle', { r: 4, fill: s.color, stroke: 'var(--surface-1)', 'stroke-width': 2, visibility: 'hidden' }, svg));
  const tip = tooltip(wrap);
  const hit = el('rect', { x: m.l, y: m.t, width: w - m.l - m.r, height: h - m.t - m.b, fill: 'transparent' }, svg);
  hit.addEventListener('pointermove', (e) => {
    const rect = svg.getBoundingClientRect();
    const px = e.clientX - rect.left;
    let bi = 0, bd = Infinity;
    for (let i = 0; i < x.length; i++) { const d = Math.abs(sx(x[i]) - px); if (d < bd) { bd = d; bi = i; } }
    cross.setAttribute('x1', String(sx(x[bi]))); cross.setAttribute('x2', String(sx(x[bi]))); cross.setAttribute('visibility', 'visible');
    dots.forEach((d, k) => { d.setAttribute('cx', String(sx(x[bi]))); d.setAttribute('cy', String(sy(series[k].values[bi]))); d.setAttribute('visibility', 'visible'); });
    tip.hidden = false;
    tip.innerHTML = `<b>z ${x[bi].toFixed(2)} mm</b><br>` + series.map((s) => `${s.name}: ${s.values[bi].toFixed(s.values[bi] < 10 ? 1 : 0)} ${yUnit}`).join('<br>');
    placeTip(tip, wrap, sx(x[bi]), 30);
  });
  hit.addEventListener('pointerleave', () => { tip.hidden = true; cross.setAttribute('visibility', 'hidden'); dots.forEach((d) => d.setAttribute('visibility', 'hidden')); });
}

export function renderLayerCharts(host: HTMLElement, layers: LayerStat[]) {
  host.innerHTML = '';
  const row = document.createElement('div');
  row.className = 'chart-row';
  host.appendChild(row);
  fitWidth(row, (W) => { row.innerHTML = ''; drawLayerCharts(row, layers, W >= 600 ? Math.min(560, (W - 20) / 2) : W); });
}

function drawLayerCharts(row: HTMLElement, layers: LayerStat[], w: number) {
  // thin out very tall prints for drawing
  const stride = Math.max(1, Math.ceil(layers.length / 400));
  const L = layers.filter((_, i) => i % stride === 0);
  const z = L.map((l) => l.z);
  const css = getComputedStyle(document.documentElement);
  const c1 = css.getPropertyValue('--series-1').trim(), c2 = css.getPropertyValue('--series-2').trim();
  lineChart(row, 'Cooling per layer (Bambu fan logic)', z, [
    { name: 'Part fan', color: c1, values: L.map((l) => l.fan) },
    { name: 'Aux fan', color: c2, values: L.map((l) => l.aux) },
  ], '%', 105, w);
  lineChart(row, 'Estimated layer time', z, [{ name: 'Layer time', color: c1, values: L.map((l) => l.layerTime) }], 's', undefined, w);
}

/** Tornado: change in warp score when each setting goes to its lowest / highest value.
 *  Fits the panel: labels sit left of the bars when there is room, otherwise on their own line above them. */
export function renderTornado(host: HTMLElement, baseline: number, entries: SensitivityEntry[], units: Record<string, string>) {
  host.innerHTML = '';
  const css = getComputedStyle(document.documentElement);
  const c1 = css.getPropertyValue('--series-1').trim(), c2 = css.getPropertyValue('--series-2').trim();
  const wrap = document.createElement('div');
  wrap.className = 'chart';
  wrap.innerHTML = `<h4>What moves the warp score (baseline ${formatMetric(baseline)}, lower is better)</h4>
    <div class="chart-legend"><span style="--c:${c1}">Setting at its lowest</span><span style="--c:${c2}">Setting at its highest</span></div>`;
  host.appendChild(wrap);
  const plotHost = document.createElement('div');
  wrap.appendChild(plotHost);
  const tip = tooltip(wrap);

  const fmtV = (key: string, v: number) => { const u = units[key] ?? ''; return u === 'bool' ? (v ? 'on' : 'off') : `${v}${u}`; };
  const fmtD = (d: number) => (Math.abs(d) < 0.005 ? '±0.00' : formatMetric(d, false, true));
  const rows = entries.map((e) => ({
    e,
    label: `${e.label} (now ${fmtV(e.key, e.base)})`,
    sides: ([[e.low, c1], [e.high, c2]] as const).map(([side, color]) => {
      const d = side.score - baseline;
      return { side, color, d, text: `${fmtV(e.key, side.value)}: ${fmtD(d)}` };
    }),
  }));
  const maxD = Math.max(1e-6, ...rows.flatMap((r) => r.sides.map((s) => Math.abs(s.d))));
  const labelMax = Math.max(0, ...rows.map((r) => textW(r.label, wrap)));
  const valW = Math.max(0, ...rows.flatMap((r) => r.sides.map((s) => textW(s.text, wrap)))) + 8;

  fitWidth(plotHost, (W) => {
    plotHost.innerHTML = '';
    const minPlot = 220;
    const inline = W >= labelMax + 10 + 2 * valW + minPlot;
    const labelW = inline ? labelMax + 10 : 0;
    const w = Math.min(W, labelW + 2 * valW + 640); // very wide panels: don't stretch the bars without end
    const barsH = 22, labelH = inline ? 0 : 15, rowH = barsH + labelH + 4;
    const h = rows.length * rowH + 22;
    const svg = el('svg', { width: w, height: h, role: 'img', 'aria-label': 'Sensitivity of warp score to each setting' }, plotHost);
    const plotL = labelW + valW, plotR = w - valW;
    const cx = (plotL + plotR) / 2;
    const sx = (d: number) => cx + (d / maxD) * ((plotR - plotL) / 2);
    el('line', { x1: cx, x2: cx, y1: 0, y2: h - 18, stroke: 'currentColor', 'stroke-opacity': 0.4 }, svg);
    el('text', { x: plotL, y: h - 4, 'text-anchor': 'start' }, svg).textContent = '← less warp';
    el('text', { x: plotR, y: h - 4, 'text-anchor': 'end' }, svg).textContent = 'more warp →';
    rows.forEach((r, i) => {
      const y = i * rowH + 2;
      const by0 = y + labelH;
      if (inline) el('text', { x: labelW - 6, y: by0 + barsH / 2 + 4, 'text-anchor': 'end' }, svg).textContent = r.label;
      else el('text', { x: 0, y: y + 11 }, svg).textContent = r.label;
      const bh = (barsH - 2) / 2;
      r.sides.forEach(({ side, color, d, text }, k) => {
        const x1 = sx(Math.min(0, d)), x2 = sx(Math.max(0, d));
        const by = by0 + k * (bh + 2);
        el('rect', { x: x1, y: by, width: Math.max(1.5, x2 - x1), height: bh, rx: 3, fill: color }, svg);
        // value label at the outer end (required: orange is under 3:1 on light surfaces)
        el('text', { x: d >= 0 ? x2 + 4 : x1 - 4, y: by + bh - 1, 'text-anchor': d >= 0 ? 'start' : 'end' }, svg).textContent = text;
        const hitR = el('rect', { x: 0, y: by - 1, width: w, height: bh + 2, fill: 'transparent' }, svg);
        hitR.addEventListener('pointermove', (ev) => {
          tip.hidden = false;
          tip.innerHTML = `<b>${r.e.label} = ${fmtV(r.e.key, side.value)}</b><br>Warp score ${formatMetric(side.score)} (${fmtD(d)})<br>Distortion after removal ${side.flat.toFixed(2)} mm`;
          const b = wrap.getBoundingClientRect();
          placeTip(tip, wrap, ev.clientX - b.left, ev.clientY - b.top + 8);
        });
        hitR.addEventListener('pointerleave', () => { tip.hidden = true; });
      });
    });
  });

  // table view
  const det = document.createElement('details');
  det.innerHTML = `<summary class="muted">Table view</summary><table class="data"><tr><th>Setting</th><th>Now</th><th>Lowest</th><th>Score</th><th>Highest</th><th>Score</th></tr>${entries.map((e) => `<tr><td>${e.label}</td><td>${e.base}</td><td>${e.low.value}</td><td>${formatMetric(e.low.score)}</td><td>${e.high.value}</td><td>${formatMetric(e.high.score)}</td></tr>`).join('')}</table>`;
  wrap.appendChild(det);
}
