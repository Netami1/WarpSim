// The boxes over the 3D view (the legend, the view controls) can be minimized, so the view is usable on a small
// screen. Each one's state is kept between visits; with none kept, they start minimized on a narrow screen.
export const OVERLAY_KEY = 'warpsim.overlayMin';
const NARROW = 760;

const stored = (): Record<string, boolean> => { try { return JSON.parse(localStorage.getItem(OVERLAY_KEY) ?? '{}'); } catch { return {}; } };

/** Is overlay `id` minimized? */
export function overlayMin(id: string): boolean {
  const s = stored()[id];
  return s ?? window.innerWidth < NARROW;
}

/** The minimize / show button for overlay `id`, to put in its markup. */
export const overlayButton = (id: string, what: string) => {
  const min = overlayMin(id);
  return `<button type="button" class="ov-min" data-ovmin="${id}" aria-expanded="${!min}" title="${min ? `Show the ${what}` : `Minimize the ${what}`}" aria-label="${min ? `Show the ${what}` : `Minimize the ${what}`}"></button>`;
};

function toggle(el: HTMLElement) {
  const min = !el.classList.contains('min');
  el.classList.toggle('min', min);
  try { localStorage.setItem(OVERLAY_KEY, JSON.stringify({ ...stored(), [el.id]: min })); } catch { /* private mode */ }
  const b = el.querySelector<HTMLButtonElement>('.ov-min');
  if (b) {
    const what = (b.title.match(/the (.+)$/) ?? [])[1] ?? '';
    b.title = b.ariaLabel = `${min ? 'Show' : 'Minimize'} the ${what}`;
    b.setAttribute('aria-expanded', String(!min));
  }
}

/** Sets each overlay's state from what was kept, and wires their buttons (a minimized legend opens on a click anywhere). */
export function wireOverlays(ids: string[]) {
  for (const id of ids) {
    const el = document.getElementById(id);
    if (!el) continue;
    el.classList.toggle('min', overlayMin(id));
    el.addEventListener('click', (e) => {
      const t = e.target as HTMLElement;
      if (t.closest('.ov-min') || (el.classList.contains('min') && el.classList.contains('legend'))) { e.stopPropagation(); toggle(el); }
    });
  }
}
