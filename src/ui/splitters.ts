// Draggable panel edges: the sidebar's width and the results panel's height. Each size lives in a CSS
// variable on <main>, is remembered between visits, and goes back to its default on double-click.
// The edges also work from the keyboard (focus them, then the arrow keys; Home resets).

export const LAYOUT_KEY = 'warpsim.layout';

interface Edge {
  el: HTMLElement;
  cssVar: string;
  key: 'sidebar' | 'results';
  def: number;
  min: number;
  /** the largest size that still leaves room for the rest */
  max: () => number;
  /** size for a pointer position */
  fromPointer: (e: PointerEvent) => number;
  /** +1 when the arrow right / down grows the panel, -1 when it shrinks it */
  grow: 1 | -1;
}

type Saved = Partial<Record<Edge['key'], number>>;
const load = (): Saved => { try { return JSON.parse(localStorage.getItem(LAYOUT_KEY) ?? '{}') as Saved; } catch { return {}; } };
const save = (s: Saved) => { try { localStorage.setItem(LAYOUT_KEY, JSON.stringify(s)); } catch { /* private mode */ } };

export function initSplitters(layout: HTMLElement, sidebarEdge: HTMLElement, stage: HTMLElement, resultsEdge: HTMLElement) {
  const saved = load();
  const edges: Edge[] = [
    {
      el: sidebarEdge, cssVar: '--sidebar-w', key: 'sidebar', def: 360, min: 260, grow: 1,
      max: () => Math.max(260, Math.min(720, layout.clientWidth - 360)),
      fromPointer: (e) => e.clientX - layout.getBoundingClientRect().left,
    },
    {
      el: resultsEdge, cssVar: '--results-h', key: 'results', def: 300, min: 120, grow: -1,
      max: () => Math.max(120, stage.clientHeight - 200),
      fromPointer: (e) => stage.getBoundingClientRect().bottom - e.clientY,
    },
  ];

  const current = new Map<Edge, number>();
  const apply = (edge: Edge, v: number, remember: boolean) => {
    const size = Math.round(Math.min(edge.max(), Math.max(edge.min, v)));
    current.set(edge, size);
    layout.style.setProperty(edge.cssVar, `${size}px`);
    edge.el.setAttribute('aria-valuenow', String(size));
    edge.el.setAttribute('aria-valuemin', String(edge.min));
    edge.el.setAttribute('aria-valuemax', String(Math.round(edge.max())));
    if (remember) {
      const s = load();
      if (size === edge.def) delete s[edge.key]; else s[edge.key] = size;
      save(s);
    }
  };

  for (const edge of edges) {
    apply(edge, saved[edge.key] ?? edge.def, false);
    const { el } = edge;
    el.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      e.preventDefault();
      el.setPointerCapture(e.pointerId);
      el.classList.add('dragging');
      document.body.classList.add(edge.key === 'sidebar' ? 'resizing-x' : 'resizing-y');
    });
    el.addEventListener('pointermove', (e) => { if (el.hasPointerCapture(e.pointerId)) apply(edge, edge.fromPointer(e), false); });
    const end = (e: PointerEvent) => {
      if (!el.hasPointerCapture(e.pointerId)) return;
      el.releasePointerCapture(e.pointerId);
      el.classList.remove('dragging');
      document.body.classList.remove('resizing-x', 'resizing-y');
      apply(edge, current.get(edge)!, true);
    };
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    el.addEventListener('dblclick', () => apply(edge, edge.def, true));
    el.addEventListener('keydown', (e) => {
      const step = e.shiftKey ? 64 : 16;
      const fwd = edge.key === 'sidebar' ? 'ArrowRight' : 'ArrowDown';
      const back = edge.key === 'sidebar' ? 'ArrowLeft' : 'ArrowUp';
      let v: number | null = null;
      if (e.key === fwd) v = current.get(edge)! + edge.grow * step;
      else if (e.key === back) v = current.get(edge)! - edge.grow * step;
      else if (e.key === 'Home') v = edge.def;
      if (v === null) return;
      e.preventDefault();
      apply(edge, v, true);
    });
  }

  // keep the sizes inside a window that got smaller, and give the remembered size back when it grows again
  window.addEventListener('resize', () => { const s = load(); for (const edge of edges) apply(edge, s[edge.key] ?? edge.def, false); });
}
