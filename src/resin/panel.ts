// Resin mode's cards, advice and issue list, as HTML for the results panel.
import { MINOR_ISLAND_LAYERS, type Issue as GeoIssue } from './issues';
import { AT_RISK, PLATE_GRIP, type WeakSpot } from './peel';

export type Issue = GeoIssue | WeakSpot;
import type { ResinRun } from './result';
import type { ResinSettings } from './types';

export const ISSUE_COLORS: Record<Issue['kind'], string> = { island: '#dc3c3d', overhang: '#fbb315', cup: '#9b6cf0', trap: '#e85aad', weak: '#ff6b2c' };

const mm = (run: ResinRun, k: number) => run.grid.z0 + (k + 1) * run.grid.layerHeight;
const f1 = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));

/** The layer an issue is shown at: where it starts, or an overhang's worst layer. */
export const issueLayer = (i: Issue) => (i.kind === 'overhang' || i.kind === 'weak' ? i.peak : i.start);
export const issueSpans = (i: Issue, k: number) => k >= i.start && k <= i.end;

/**
 * Worst first: breaking pieces and islands nothing reaches, traps, longer islands and pieces at risk, cups by
 * size, overhangs by size, then minor islands.
 */
export function issueList(run: ResinRun): Issue[] {
  const iss = run.issues;
  const rank = (i: Issue) =>
    i.kind === 'weak' ? (i.ratio >= 1 ? 0 : 2)
      : i.kind === 'island' ? (i.attached === null ? 0 : i.minor ? 5 : 2) : i.kind === 'trap' ? 1 : i.kind === 'cup' ? 3 : 4;
  const size = (i: Issue) => (i.kind === 'trap' ? i.volume : i.kind === 'weak' ? i.ratio * 1e4 : i.area);
  return [...run.loads.weak, ...iss.islands, ...iss.traps, ...iss.cups, ...iss.overhangs].sort((a, b) => rank(a) - rank(b) || size(b) - size(a));
}

const layers = (run: ResinRun, a: number, b: number) =>
  a === b ? `layer ${a + 1} (${mm(run, a).toFixed(2)} mm)` : `layers ${a + 1}–${b + 1} (${mm(run, a).toFixed(1)}–${mm(run, b).toFixed(1)} mm)`;

export function issueTitle(i: Issue) {
  switch (i.kind) {
    case 'island': return i.attached === null ? 'Island, never joined to the part' : i.minor ? 'Minor island' : 'Island';
    case 'overhang': return 'Unsupported overhang';
    case 'cup': return i.sealed ? 'Suction cup, then a resin trap' : 'Suction cup';
    case 'trap': return 'Resin trap';
    case 'weak': return i.ratio >= 1 ? 'Too weak for the peel' : 'Close to its limit in the peel';
  }
}

export function issueText(i: Issue, run: ResinRun) {
  const h = run.grid.layerHeight;
  switch (i.kind) {
    case 'island':
      return i.attached === null
        ? `A ${f1(i.area)} mm² piece starts at ${layers(run, i.start, i.start)} with nothing under it, and nothing printed later joins it to the part. It will stay on the film or fall into the vat: put a support under it.`
        : i.minor ? `A ${f1(i.area)} mm² piece at ${layers(run, i.start, i.start)} has nothing under it for ${i.attached! - i.start} layer${i.attached! - i.start > 1 ? 's' : ''} before the part reaches it. Usually the next layer pulls it in, at worst leaving a small blemish; a support removes the doubt.`
        : `A ${f1(i.area)} mm² piece starts at ${layers(run, i.start, i.start)} with nothing under it and floats for ${i.end - i.start + 1} layers (${((i.end - i.start + 1) * h).toFixed(1)} mm) until the part reaches it at layer ${i.attached + 1}. Until then only the film holds it: put a support under it.`;
    case 'overhang':
      return `At ${layers(run, i.start, i.end)}, up to ${f1(i.area)} mm² hangs more than ${run.reach.toFixed(2)} mm past the layer below (worst at layer ${i.peak + 1}). Expect sagging or a rough underside there: add supports, or tilt the part so the face slopes.`;
    case 'cup':
      return `A ${f1(i.area)} mm² opening, ${layers(run, i.start, i.end)}, closed toward the plate and open to the film: every lift pulls a vacuum in it, adding to the peel force. `
        + (i.vented !== null ? `It opens to the vat at layer ${i.vented + 1}; a vent nearer the plate would remove the suction sooner.`
          : i.sealed ? 'It is then closed over and ends as a resin trap. A drain hole near its plate end removes both.'
            : 'A vent hole near its plate end lets resin in and removes the suction.');
    case 'trap':
      return `${f1(i.volume)} mm³ of liquid resin sealed inside, ${layers(run, i.start, i.end)}. It cannot drain or be washed out, and can crack the part as it cures later: add a drain hole, ideally one near each end.`;
    case 'weak': {
      const own = i.neckLayer === i.peak;
      return `At layer ${i.peak + 1} (${mm(run, i.peak).toFixed(1)} mm) the film pulls ${f1(i.force)} N on a piece ` +
        (own ? `whose own ${f1(i.neckArea)} mm² section holds only ${f1(i.capacity)} N` :
          `held by ${f1(i.neckArea)} mm² at its narrowest, at layer ${i.neckLayer + 1} (${mm(run, i.neckLayer).toFixed(1)} mm, near x ${i.neckAt[0].toFixed(1)}, y ${i.neckAt[1].toFixed(1)}), good for ${f1(i.capacity)} N`) +
        `: ${(i.ratio * 100).toFixed(0)}% of what it holds${i.end > i.start ? ` (over ${layers(run, i.start, i.end)})` : ''}. ` +
        (i.ratio >= 1 ? 'Expect the supports there to snap or the piece to stay on the film. ' : 'A little more pull (a faster lift, cold resin) could break it. ') +
        (own ? 'Thicken it or support it from below.' : 'Add supports or use thicker tips at that spot, or lift slower.');
    }
  }
}

/** The result cards. */
export function resinMetricsHtml(run: ResinRun, s: ResinSettings, stale: boolean, fmtTime: (s: number) => string) {
  const g = run.grid, iss = run.issues;
  const tile = (k: string, v: string, sub: string, bad = false) =>
    `<div class="tile"${bad ? ' style="border-color:#dc3c3d"' : ''}><div class="k">${k}</div><div class="v">${v}</div><div class="s muted">${sub}</div></div>`;
  const lost = iss.islands.filter((i) => i.attached === null).length;
  const minor = iss.islands.filter((i) => i.minor).length, real = iss.islands.length - minor;
  const worstOver = iss.overhangs.reduce((m, o) => Math.max(m, o.area), 0);
  const bigCup = iss.cups.reduce((m, c) => Math.max(m, c.area), 0);
  const trapVol = iss.traps.reduce((m, t) => m + t.volume, 0);
  const L = run.loads, piece = L.worst, grip = L.grip[0];
  const risk = Math.max(piece?.ratio ?? 0, grip?.ratio ?? 0);
  const verdict = risk >= 1 ? 'Breaks' : risk >= AT_RISK ? 'At risk' : 'Holds';
  const where = !piece && !grip ? 'nothing to peel'
    : grip && grip.ratio >= (piece?.ratio ?? 0) ? `plate grip: ${f1(grip.force)} N on ${f1(grip.area)} mm² (layer ${grip.layer + 1})`
      : `layer ${piece!.layer + 1}: ${f1(piece!.force)} N on a section good for ${f1(piece!.capacity)} N`;
  return [
    tile('Peel risk', `${(risk * 100).toFixed(0)}% · ${verdict}`, where, risk >= AT_RISK),
    tile('Islands', String(real), real ? (lost ? `${lost} never joined to the part` : 'all reached later') + (minor ? `, plus ${minor} minor` : '') : minor ? `${minor} minor (reached within ${MINOR_ISLAND_LAYERS} layers)` : 'none', real > 0),
    tile('Overhangs', String(iss.overhangs.length), iss.overhangs.length ? `worst ${f1(worstOver)} mm² past ${run.reach.toFixed(2)} mm` : `none past ${run.reach.toFixed(2)} mm`),
    tile('Suction cups', String(iss.cups.length), iss.cups.length ? `largest ${f1(bigCup)} mm²` : 'none', iss.cups.length > 0),
    tile('Resin traps', String(iss.traps.length), iss.traps.length ? `${f1(trapVol)} mm³ sealed in` : 'none', iss.traps.length > 0),
    tile('Print time (est.)', fmtTime(run.printTime), `${g.nLayers.toLocaleString()} layers of ${s.layerHeight} mm, checked at ${(g.pitch * 1000).toFixed(0)} µm`),
    stale ? '<div class="tile" style="align-self:center;border-style:dashed"><div class="k">Settings changed</div><div class="s">Press Simulate to update</div></div>' : '',
  ].join('');
}

export function resinSummaryHtml(run: ResinRun) {
  const list = issueList(run);
  const top = list.slice(0, 6).map((i) => `<li><b>${issueTitle(i)}.</b> ${issueText(i, run)}</li>`).join('');
  const none = !list.length
    ? `<p>No islands, unsupported overhangs, suction cups or resin traps found at ${(run.grid.pitch * 1000).toFixed(0)} µm pixels.</p>` : '';
  return `${none}${top ? `<h4>What to fix first</h4><ul class="warnings">${top}</ul>${list.length > 6 ? `<p class="muted">${list.length - 6} more on the Issues tab.</p>` : ''}` : ''}
    <p class="note">Checked layer by layer at ${(run.grid.pitch * 1000).toFixed(0)} µm pixels, from the plate up as the print grows. Supports in the model are part of the geometry, so a supported spot is not flagged. The overhang reach (${run.reach.toFixed(2)} mm) is how far a fresh layer can hang past the one below before the peel bends or breaks it, from the layer height, the film's peel stress and the green resin's stiffness and strength (estimates until calibrated).</p>
    <p class="note">Peel: each piece of each layer is pulled by the film (${run.loads.peelStress.toFixed(3)} MPa for this film, lift speed and resin temperature) plus the suction of any open cup it rings. That pull must pass through the narrowest section between it and the plate, and parallel supports share it; the strength is that section times the green resin's strength. The plate grip (${PLATE_GRIP} MPa over the bottom layers) is checked for each separate body. The peel and grip numbers are estimates until the calibration prints.</p>`;
}

/** The Issues tab: one row per issue; rows carry data-issue (their index in `list`). */
export function resinIssuesHtml(run: ResinRun, list: Issue[]) {
  if (!list.length) return '<p class="muted">No issues found.</p>';
  return `<table class="issues"><tbody>${list.map((i, n) => `<tr data-issue="${n}" style="cursor:pointer" title="Show this layer">
      <td><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${ISSUE_COLORS[i.kind]}"></span></td>
      <td><b>${issueTitle(i)}</b><div class="muted">${issueText(i, run)}</div></td></tr>`).join('')}</tbody></table>`;
}
