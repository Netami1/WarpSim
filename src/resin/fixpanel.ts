// Auto-fix in the resin panel: a tile over the result cards (what was done, before / after, save) and the
// Fixes tab (how each issue fared, and every fix, each one to switch off).
import type { AutoFix, Outcome } from './fix/autofix';
import type { Fix, FixFor } from './fix/plan';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const KIND: Record<FixFor, string> = { island: 'Island', overhang: 'Overhang', weak: 'Weak spot', grip: 'Plate grip', cup: 'Suction cup', trap: 'Resin trap' };
const STATE: Record<Outcome['state'], { label: string; color: string }> = {
  fixed: { label: 'Fixed', color: '#0aac23' },
  improved: { label: 'Better', color: '#fbb315' },
  left: { label: 'Left', color: '#dc3c3d' },
  new: { label: 'New', color: '#dc3c3d' },
};

export function fixCounts(r: AutoFix) {
  const on = r.fixes.filter((f) => f.on);
  return {
    supports: on.filter((f) => f.what === 'support').length,
    holes: on.filter((f) => f.op === 'cut').length,
    fills: on.filter((f) => f.what === 'fill').length,
    fixed: r.outcomes.filter((o) => o.state === 'fixed').length,
    total: r.outcomes.filter((o) => o.state !== 'new').length,
    left: r.outcomes.filter((o) => o.state === 'left' || o.state === 'improved').length,
    fresh: r.outcomes.filter((o) => o.state === 'new').length,
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The tile shown first among the result cards while an auto-fix is up. */
/** The Auto-fix card: what was fixed, and a small After / Before switch in its title row (saving is on the Fixes tab). */
export function fixTileHtml(r: AutoFix, after: boolean, dirty: boolean) {
  const c = fixCounts(r);
  const did = [c.supports ? `${plural(c.supports, 'support')} added` : '', c.holes ? `${plural(c.holes, 'hole')} drilled` : '', c.fills ? `${plural(c.fills, 'cup')} filled in` : '', c.fresh ? plural(c.fresh, 'new issue') : ''].filter(Boolean);
  return `<div class="tile fix-tile"><div class="k fix-k">Auto-fix
      <span class="fix-switch" role="group" aria-label="Show the print before or after fixing"><button data-fixshow="after" class="${after ? 'on' : ''}" title="The print with the fixes: the cards, views and issues of the re-check">After</button><button data-fixshow="before" class="${after ? '' : 'on'}" title="The print as loaded">Before</button></span></div>
    <div class="v">${c.fixed} of ${c.total} fixed</div>
    <div class="s muted">${did.join(' · ') || 'nothing added or cut'}${dirty ? ' · <b>fixes changed: check again</b>' : ''}</div></div>`;
}

const where = (at: [number, number, number]) => `(${at[0].toFixed(1)}, ${at[1].toFixed(1)}) at ${at[2].toFixed(2)} mm`;
/** An issue's text without its kind, which has a column of its own ("suction cup 6 mm²" → "6 mm²"). */
const detail = (kind: FixFor, text: string) => {
  const k = KIND[kind].toLowerCase();
  return text.split(' → ').map((t) => (t.toLowerCase().startsWith(`${k} `) ? t.slice(k.length + 1) : t)).join(' → ');
};

/** How the Fixes tab's tables are filtered and sorted (kept while the fix is up). */
export type FixFilter = 'open' | 'fixed' | 'all';
type FixShow = FixFilter;
export type IssueCol = 'state' | 'kind' | 'size' | 'z';
export type FixCol = 'kind' | 'what' | 'z' | 'round';
export interface FixView {
  /** which issues: not fixed (left, better or new), fixed, or all; null = not fixed when there are any */
  show: FixShow | null;
  kind: FixFor | 'all';
  sort: { col: IssueCol; dir: 1 | -1 };
  fsort: { col: FixCol; dir: 1 | -1 };
}
export const newFixView = (): FixView => ({ show: null, kind: 'all', sort: { col: 'state', dir: 1 }, fsort: { col: 'kind', dir: 1 } });
const isOpen = (o: Outcome) => o.state !== 'fixed';
/** The filter in force: an unset one shows what is not fixed, when anything is. */
export const fixShowOf = (r: AutoFix, v: FixView): FixShow => v.show ?? (r.outcomes.some(isOpen) ? 'open' : 'all');
const STATE_ORDER: Record<Outcome['state'], number> = { new: 0, left: 1, improved: 2, fixed: 3 };
const KIND_ORDER: FixFor[] = ['weak', 'grip', 'island', 'cup', 'trap', 'overhang'];
const arrow = (on: boolean, dir: number) => (on ? (dir > 0 ? ' ▲' : ' ▼') : '');

/** The Fixes tab. */
export function fixTabHtml(r: AutoFix, dirty: boolean, v: FixView = newFixView()) {
  const c = fixCounts(r), show = fixShowOf(r, v);
  const th = (col: IssueCol, label: string, title = 'Sort by this column') =>
    `<th class="sortable" data-sort="${col}" title="${title}; again to reverse">${label}${arrow(v.sort.col === col, v.sort.dir)}</th>`;
  const fth = (col: FixCol, label: string, title = 'Sort by this column') =>
    `<th class="sortable" data-fsort="${col}" title="${title}; again to reverse">${label}${arrow(v.fsort.col === col, v.fsort.dir)}</th>`;
  const inKind = (k: FixFor) => v.kind === 'all' || v.kind === k;
  const nOpen = r.outcomes.filter((o) => isOpen(o) && inKind(o.kind)).length, nFixed = r.outcomes.filter((o) => !isOpen(o) && inKind(o.kind)).length;
  const kinds = KIND_ORDER.filter((k) => r.outcomes.some((o) => o.kind === k) || r.fixes.some((f) => f.for.kind === k));
  const filters = `<div class="fix-filter-row">
      <div class="seg" role="group" aria-label="Which issues to list">
        <button data-fixfilter="open" class="${show === 'open' ? 'active' : ''}" title="Left as they were, made better but not fixed, or new after fixing">Not fixed (${nOpen})</button><button data-fixfilter="fixed" class="${show === 'fixed' ? 'active' : ''}">Fixed (${nFixed})</button><button data-fixfilter="all" class="${show === 'all' ? 'active' : ''}">All (${nOpen + nFixed})</button>
      </div>
      <label class="muted">Kind <select data-fixkind><option value="all">All kinds</option>${kinds.map((k) => `<option value="${k}" ${v.kind === k ? 'selected' : ''}>${KIND[k]} (${r.outcomes.filter((o) => o.kind === k).length})</option>`).join('')}</select></label>
    </div>`;
  const shown = r.outcomes.map((o, i) => ({ o, i })).filter(({ o }) => inKind(o.kind) && (show === 'all' || (show === 'open') === isOpen(o)));
  const key = (o: Outcome): number | string => v.sort.col === 'state' ? STATE_ORDER[o.state] : v.sort.col === 'kind' ? KIND_ORDER.indexOf(o.kind) : v.sort.col === 'size' ? o.size : o.at[2];
  // within equal keys: worst state, then biggest, then lowest
  shown.sort((a, b) => {
    const ka = key(a.o), kb = key(b.o);
    return (ka < kb ? -1 : ka > kb ? 1 : 0) * v.sort.dir || STATE_ORDER[a.o.state] - STATE_ORDER[b.o.state] || b.o.size - a.o.size || a.o.at[2] - b.o.at[2];
  });
  const outcome = shown.map(({ o, i }) => {
    const s = STATE[o.state], why = r.skips.find((k) => k.for.kind === o.kind && Math.hypot(k.for.at[0] - o.at[0], k.for.at[1] - o.at[1]) < 3);
    return `<tr data-outcome="${i}" class="clickable"><td class="nw"><span class="status-dot" style="background:${s.color}"></span> ${s.label}</td><td class="nw">${KIND[o.kind]}</td><td class="nw">${esc(detail(o.kind, o.text))}</td><td class="nw muted">${where(o.at)}</td><td class="why muted">${why && o.state !== 'fixed' ? esc(why.why.charAt(0).toUpperCase() + why.why.slice(1)) : ''}</td></tr>`;
  }).join('');
  // fixes grouped by the issue they answer
  const groups = new Map<string, Fix[]>();
  for (const f of r.fixes) { if (!inKind(f.for.kind)) continue; const key = `${f.for.kind}|${f.for.at.join(',')}`; (groups.get(key) ?? groups.set(key, []).get(key)!).push(f); }
  const what0 = (l: Fix[]) => l.filter((f) => f.what === 'support').length;
  const fkey = (l: Fix[]): number => v.fsort.col === 'kind' ? KIND_ORDER.indexOf(l[0].for.kind) : v.fsort.col === 'what' ? what0(l) : v.fsort.col === 'z' ? l[0].for.at[2] : l[0].round;
  const rows = [...groups.values()].sort((a, b) => (fkey(a) - fkey(b)) * v.fsort.dir || a[0].for.at[2] - b[0].for.at[2]).map((list) => {
    const f0 = list[0], sup = list.filter((f) => f.what === 'support'), cut = list.filter((f) => f.op === 'cut');
    const allOn = list.every((f) => f.on), someOn = list.some((f) => f.on);
    const what = [sup.length ? plural(sup.length, 'support') : '', ...list.filter((f) => f.what === 'raft').map(() => 'raft'), ...cut.map((f) => (f.what === 'drain' ? 'drain hole' : 'vent hole')), ...list.filter((f) => f.what === 'fill').map(() => 'filled in')].filter(Boolean).join(', ');
    return `<tr data-fixgroup="${list.map((f) => f.id).join(',')}" class="clickable"><td><input type="checkbox" data-fixon="${list.map((f) => f.id).join(',')}" ${allOn ? 'checked' : ''} ${!allOn && someOn ? 'data-mixed="1"' : ''} title="Switch these fixes on or off; then Check again"></td><td class="nw">${KIND[f0.for.kind]}</td><td>${what}</td><td class="nw muted">${where(f0.for.at)}</td><td class="muted">${f0.round}</td></tr>`;
  }).join('');
  return `<p>${c.fixed} of ${c.total} issues fixed with ${plural(c.supports, 'support')} and ${plural(c.holes, 'hole')}, in ${plural(r.rounds, 'round')} of fixing and checking again${c.left ? `; ${plural(c.left, 'issue')} could not be fixed fully` : ''}${c.fresh ? `; the re-check found ${plural(c.fresh, 'new issue')}` : ''}.
      Green in the views is what was added, blue the holes cut.</p>
    <div class="file-row" style="gap:8px;margin:6px 0"><button id="fix-recheck" ${dirty ? 'class="primary"' : 'disabled'} title="Check the print again with only the fixes switched on">Check again</button><button id="fix-save2" title="Save the part with the fixes, to print">Save fixed…</button><button id="fix-drop" class="link" title="Forget the fixes and show the print as loaded">Discard fixes</button></div>
    <h4>Issues</h4>
    ${r.outcomes.length ? filters : ''}
    ${outcome ? `<table class="fix-table"><thead><tr>${th('state', 'After fixing')}${th('kind', 'Kind')}${th('size', 'Detail', 'Sort by size: area, volume, or load for weak spots')}${th('z', 'Where', 'Sort by height')}<th>Why it is left</th></tr></thead><tbody>${outcome}</tbody></table>`
      : `<p class="muted">${r.outcomes.length ? 'None of these: pick another filter.' : 'No issues to fix.'}</p>`}
    <h4>Fixes${v.kind !== 'all' ? ` <span class="muted">(${KIND[v.kind as FixFor].toLowerCase()}s)</span>` : ''}</h4>
    ${rows ? `<table class="fix-table"><thead><tr><th>On</th>${fth('kind', 'For')}${fth('what', 'What', 'Sort by number of supports')}${fth('z', 'Where', 'Sort by height')}${fth('round', 'Round')}</tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">Nothing was added or cut.</p>'}
    <p class="note">Auto-fix adds supports (a ${'0.4'} mm tip ending in a ball half sunk into the part, on a shaft, with a foot on the plate or a tip into the part below) under islands and overhangs, spread so every pixel is within the overhang reach of one, and thicker tips under pieces whose pull is too much for what holds them. Supports stand on the plate wherever they can: where a face is too close above the part for a support straight down, or a support would stand on the part, it tries one standing beside it with its tip tilted in (30° or 45°, reaching up to about 4 mm past the part below), so the foot can stand on the plate. It makes no support shorter than 1 mm. The supports on the plate stand on a raft shaped like Blueprint Studio's, if that is on (Analysis): 1 mm thick, its edge flaring out 45° from the plate so a scraper gets under it, with holes between the supports. Where a part's own feet grip the plate too weakly for its largest layer, it lays a raft like that under them. It drills a hole through the floor of each suction cup and resin trap (sideways through the thinnest wall when the floor is on the plate) and a vent up through the top of each trap; a cup where no hole fits is filled in, if that is on (Analysis). Minor cups (a hole through a raft, or under 15 mm²) are left. It then checks the print again, and repeats for what is left. Supports on the part leave marks to sand; holes change the part. Check every fix before printing.</p>`;
}
