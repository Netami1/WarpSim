// Auto-fix in the resin panel: a tile over the result cards (what was done, before / after, save) and the
// Fixes tab (how each issue fared, and every fix, each one to switch off).
import type { AutoFix, Outcome } from './fix/autofix';
import type { Fix, FixFor } from './fix/plan';

const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]!);
const KIND: Record<FixFor, string> = { island: 'Island', overhang: 'Overhang', weak: 'Weak spot', grip: 'Plate grip', cup: 'Suction cup', trap: 'Resin trap' };
const STATE: Record<Outcome['state'], { label: string; color: string; icon: string }> = {
  fixed: { label: 'Fixed', color: '#0aac23', icon: '✓' },
  improved: { label: 'Better', color: '#fbb315', icon: '◐' },
  left: { label: 'Left', color: '#dc3c3d', icon: '✕' },
  new: { label: 'New', color: '#dc3c3d', icon: '!' },
};

export function fixCounts(r: AutoFix) {
  const on = r.fixes.filter((f) => f.on);
  return {
    supports: on.filter((f) => f.what === 'support').length,
    holes: on.filter((f) => f.op === 'cut').length,
    fixed: r.outcomes.filter((o) => o.state === 'fixed').length,
    total: r.outcomes.filter((o) => o.state !== 'new').length,
    left: r.outcomes.filter((o) => o.state === 'left' || o.state === 'improved').length,
    fresh: r.outcomes.filter((o) => o.state === 'new').length,
  };
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The tile shown first among the result cards while an auto-fix is up. */
export function fixTileHtml(r: AutoFix, after: boolean, dirty: boolean, canSave: boolean) {
  const c = fixCounts(r);
  return `<div class="tile fix-tile"><div class="k">Auto-fix</div>
    <div class="v">${c.fixed} of ${c.total} fixed</div>
    <div class="s muted">${plural(c.supports, 'support')} added · ${plural(c.holes, 'hole')} drilled${c.fresh ? ` · ${plural(c.fresh, 'new issue')}` : ''}${dirty ? ' · <b>fixes changed: check again</b>' : ''}</div>
    <div class="fix-switch" role="group" aria-label="Show the print before or after fixing">
      <button data-fixshow="after" class="${after ? 'on' : ''}" title="The print with the fixes: the cards, views and issues of the re-check">After</button><button data-fixshow="before" class="${after ? '' : 'on'}" title="The print as loaded">Before</button>
      <button id="fix-save" class="link" ${canSave ? '' : 'disabled'} title="Save the part with the fixes, to print">Save fixed…</button>
    </div></div>`;
}

const where = (at: [number, number, number]) => `(${at[0].toFixed(1)}, ${at[1].toFixed(1)}) at ${at[2].toFixed(2)} mm`;

/** The Fixes tab. */
export function fixTabHtml(r: AutoFix, dirty: boolean) {
  const c = fixCounts(r);
  const outcome = r.outcomes.map((o, i) => {
    const s = STATE[o.state], why = r.skips.find((k) => k.for.kind === o.kind && Math.hypot(k.for.at[0] - o.at[0], k.for.at[1] - o.at[1]) < 3);
    return `<tr data-outcome="${i}" class="clickable"><td><span class="status-dot" style="background:${s.color}"></span>${s.icon} ${s.label}</td><td>${KIND[o.kind]}</td><td>${esc(o.text)}</td><td class="muted">${where(o.at)}${why && o.state !== 'fixed' ? `<br>${esc(why.why)}` : ''}</td></tr>`;
  }).join('');
  // fixes grouped by the issue they answer
  const groups = new Map<string, Fix[]>();
  for (const f of r.fixes) { const key = `${f.for.kind}|${f.for.at.join(',')}`; (groups.get(key) ?? groups.set(key, []).get(key)!).push(f); }
  const rows = [...groups.values()].map((list) => {
    const f0 = list[0], sup = list.filter((f) => f.what === 'support'), cut = list.filter((f) => f.op === 'cut');
    const allOn = list.every((f) => f.on), someOn = list.some((f) => f.on);
    const what = [sup.length ? plural(sup.length, 'support') : '', ...list.filter((f) => f.what === 'raft').map(() => 'raft'), ...cut.map((f) => (f.what === 'drain' ? 'drain hole' : 'vent hole'))].filter(Boolean).join(', ');
    return `<tr data-fixgroup="${list.map((f) => f.id).join(',')}" class="clickable"><td><input type="checkbox" data-fixon="${list.map((f) => f.id).join(',')}" ${allOn ? 'checked' : ''} ${!allOn && someOn ? 'data-mixed="1"' : ''} title="Switch these fixes on or off; then Check again"></td><td>${KIND[f0.for.kind]}</td><td>${what}</td><td class="muted">${where(f0.for.at)} · round ${f0.round}</td></tr>`;
  }).join('');
  return `<p>${c.fixed} of ${c.total} issues fixed with ${plural(c.supports, 'support')} and ${plural(c.holes, 'hole')}, in ${plural(r.rounds, 'round')} of fixing and checking again${c.left ? `; ${plural(c.left, 'issue')} could not be fixed fully` : ''}${c.fresh ? `; the re-check found ${plural(c.fresh, 'new issue')}` : ''}.
      Green in the views is what was added, red what was cut away.</p>
    <div class="file-row" style="gap:8px;margin:6px 0"><button id="fix-recheck" ${dirty ? 'class="primary"' : 'disabled'} title="Check the print again with only the fixes switched on">Check again</button><button id="fix-save2" title="Save the part with the fixes, to print">Save fixed…</button><button id="fix-drop" class="link" title="Forget the fixes and show the print as loaded">Discard fixes</button></div>
    <h4>Issues</h4>
    ${outcome ? `<table class="issues"><thead><tr><th>After fixing</th><th>Kind</th><th></th><th>Where</th></tr></thead><tbody>${outcome}</tbody></table>` : '<p class="muted">No issues to fix.</p>'}
    <h4>Fixes</h4>
    ${rows ? `<table class="issues"><thead><tr><th></th><th>For</th><th>What</th><th>Where</th></tr></thead><tbody>${rows}</tbody></table>` : '<p class="muted">Nothing was added or cut.</p>'}
    <p class="note">Auto-fix adds straight supports (a ${'0.4'} mm tip on a shaft, with a foot on the plate or a tip into the part below) under islands and overhangs, spread so every pixel is within the overhang reach of one, and thicker tips under pieces whose pull is too much for what holds them. Where a part's feet grip the plate too weakly for its largest layer, it lays a thin raft under them. It drills a hole through the floor of each suction cup and resin trap (sideways through the thinnest wall when the floor is on the plate) and a vent up through the top of each trap. It then checks the print again, and repeats for what is left. Supports on the part leave marks to sand; holes change the part. Check every fix before printing.</p>`;
}
