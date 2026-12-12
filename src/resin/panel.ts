// Resin mode's cards, advice and issue list, as HTML for the results panel.
import { SLOPE_DEG } from './layerscan';
import { BOND_FAIL, BOND_WEAK, type CureStep, type Gap } from './cure';
import { MINOR_CUP_AREA, MINOR_ISLAND_LAYERS, MINOR_ISLAND_VOLUME, MINOR_OVERHANG_AREA, type Issue as GeoIssue } from './issues';
import { AT_RISK, CUP_PRESSURE, HELD_PEEL, PLATE_GRIP, type WeakSpot } from './peel';

/** Layers whose cure barely reaches, or does not reach, into the layer before. */
export interface Bond { kind: 'bond'; start: number; end: number; step: CureStep }
export type Issue = GeoIssue | WeakSpot | Gap | Bond | Jump;
import type { CurlResult } from './curl';
import type { Jump, ResinRun } from './result';
import type { ResinSettings } from './types';

export const ISSUE_COLORS: Record<Issue['kind'], string> = { island: '#dc3c3d', overhang: '#fbb315', cup: '#9b6cf0', trap: '#e85aad', weak: '#d08a5c', gap: '#f0f0f0', bond: '#dc3c3d', jump: '#22c3d6' };

const mm = (run: ResinRun, k: number) => run.grid.z0 + (k + 1) * run.grid.layerHeight;
const f1 = (v: number) => (v >= 100 ? v.toFixed(0) : v >= 10 ? v.toFixed(1) : v.toFixed(2));

/** The layer an issue is shown at: where it starts, or an overhang's worst layer. */
export const issueLayer = (i: Issue) => (i.kind === 'overhang' || i.kind === 'weak' || i.kind === 'gap' ? i.peak : i.start);
export const issueSpans = (i: Issue, k: number) => k >= i.start && k <= i.end;

/**
 * Worst first: layers that will not bond, breaking pieces and islands nothing reaches, traps, weak bonds, longer
 * islands and pieces at risk, cups by size, gaps that fill in, overhangs by size, then minor islands, cups and overhangs.
 */
/**
 * Minor issues, listed and drawn only when all are asked for: islands the part soon reaches or with under
 * MINOR_ISLAND_VOLUME floating, overhangs under MINOR_OVERHANG_AREA in all, raft holes and cups pulling under
 * MINOR_CUP_AREA (a cup that ends as a trap still counts). Auto-fix leaves them too.
 */
export const isMinor = (i: Issue) => (i.kind === 'island' || i.kind === 'overhang' ? i.minor : i.kind === 'cup' ? i.minor && !i.sealed : false);

export function issueList(run: ResinRun, all = false): Issue[] {
  const iss = run.issues;
  const bonds: Bond[] = run.cure.steps.filter((c) => c.ratio < BOND_WEAK).map((c) => ({ kind: 'bond', start: c.layers[0], end: c.layers[1], step: c }));
  const rank = (i: Issue) =>
    i.kind === 'bond' ? (i.step.ratio < BOND_FAIL ? 0 : 2)
      : i.kind === 'weak' ? (i.ratio >= 1 ? 0 : 2)
      : i.kind === 'island' ? (i.attached === null ? 0 : i.minor ? 6 : 2) : i.kind === 'jump' ? 2 : i.kind === 'trap' ? 1 : i.kind === 'cup' ? (i.minor ? 6 : 3) : i.kind === 'gap' ? 4 : i.kind === 'overhang' && i.minor ? 7 : 5;
  const size = (i: Issue) => (i.kind === 'trap' ? i.volume : i.kind === 'weak' ? i.ratio * 1e4 : i.kind === 'bond' ? -i.step.ratio : i.area);
  const list = [...bonds, ...run.loads.weak, ...iss.islands, ...run.jumps, ...iss.traps, ...iss.cups, ...run.gaps, ...iss.overhangs].sort((a, b) => rank(a) - rank(b) || size(b) - size(a));
  return all ? list : list.filter((i) => !isMinor(i));
}

/** Weak spots under one piece within this distance of each other (mm) share a row: a row of support tips, say. */
const WEAK_GROUP_MM = 10;
/** A row of the Issues tab: an issue, and for a weak spot every weak section under the same piece (itself first). */
export interface IssueRow { issue: Issue; group: WeakSpot[] }
/** One row per issue, but the weak spots of one piece (same worst layer, near each other) together, worst first. */
export function issueRows(list: Issue[]): IssueRow[] {
  const rows: IssueRow[] = [], groups: WeakSpot[][] = [];
  for (const i of list) {
    if (i.kind !== 'weak') { rows.push({ issue: i, group: [] }); continue; }
    const near = (w: WeakSpot) => Math.hypot(w.neckAt[0] - i.neckAt[0], w.neckAt[1] - i.neckAt[1]) <= WEAK_GROUP_MM;
    const g = groups.find((gr) => gr[0].peak === i.peak && gr.some(near));
    if (g) { g.push(i); continue; }
    groups.push([i]);
    rows.push({ issue: i, group: groups[groups.length - 1] });
  }
  return rows;
}
const sections = (g: WeakSpot[]) => g.reduce((s, w) => s + w.count, 0);
export const rowTitle = (r: IssueRow) => issueTitle(r.issue) + (r.group.length > 1 ? ` · ${sections(r.group)} sections` : '');
export function rowText(r: IssueRow, run: ResinRun) {
  const g = r.group;
  if (g.length < 2) return issueText(r.issue, run);
  const pc = (v: number) => (v * 100).toFixed(0), lo = pc(Math.min(...g.map((w) => w.ratio))), hi = pc(g[1].ratio), n = sections(g) - g[0].count;
  return `${issueText(r.issue, run)} The same piece pulls on ${n} more section${n > 1 ? 's' : ''} near it, at ${lo === hi ? hi : `${lo}–${hi}`}% (a row of support tips, typically): more or thicker supports under that piece relieve them all.`;
}

const layers = (run: ResinRun, a: number, b: number) =>
  a === b ? `layer ${a + 1} (${mm(run, a).toFixed(2)} mm)` : `layers ${a + 1}–${b + 1} (${mm(run, a).toFixed(1)}–${mm(run, b).toFixed(1)} mm)`;

export function issueTitle(i: Issue) {
  switch (i.kind) {
    case 'island': return i.attached === null ? 'Island, never joined to the part' : i.minor ? 'Minor island' : 'Island';
    case 'overhang': return i.minor ? 'Minor overhang' : 'Unsupported overhang';
    case 'cup': return i.sealed ? 'Suction cup, then a resin trap' : i.minor ? (i.start === 0 ? 'Suction cup on the plate' : 'Small suction cup') : 'Suction cup';
    case 'trap': return 'Resin trap';
    case 'weak': return i.ratio >= 1 ? 'Too weak for the peel' : 'Close to its limit in the peel';
    case 'gap': return 'Gap fills in';
    case 'jump': return 'Sudden large layer';
    case 'bond': return i.step.ratio < BOND_FAIL ? 'Layers will not bond' : 'Weak bond between layers';
  }
}

export function issueText(i: Issue, run: ResinRun) {
  const h = run.grid.layerHeight;
  switch (i.kind) {
    case 'island':
      return i.attached === null
        ? `A ${f1(i.area)} mm² piece starts at ${layers(run, i.start, i.start)} with nothing under it, and nothing printed later joins it to the part. It will stay on the film or fall into the vat: put a support under it.`
        : i.minor && i.attached! - i.start <= MINOR_ISLAND_LAYERS ? `A ${f1(i.area)} mm² piece at ${layers(run, i.start, i.start)} has nothing under it for ${i.attached! - i.start} layer${i.attached! - i.start > 1 ? 's' : ''} before the part reaches it. Usually the next layer pulls it in, at worst leaving a small blemish; a support removes the doubt.`
        : i.minor ? `A tiny piece (${f1(i.area)} mm² at most, ${f1(i.volume)} mm³ in all, under ${MINOR_ISLAND_VOLUME} mm³) floats from ${layers(run, i.start, i.start)} for ${i.attached! - i.start} layers before the part reaches it: the tip of a pin or a fine detail that may come out a little short or rough. Auto-fix leaves it; a support keeps the detail.`
        : `A ${f1(i.area)} mm² piece starts at ${layers(run, i.start, i.start)} with nothing under it and floats for ${i.end - i.start + 1} layers (${((i.end - i.start + 1) * h).toFixed(1)} mm) until the part reaches it at layer ${i.attached + 1}. Until then only the film holds it: put a support under it.`;
    case 'overhang':
      if (i.minor) return `A fringe of ${f1(i.total)} mm² in all at ${layers(run, i.start, i.end)} hangs past the reach or lies on a face flatter than ${SLOPE_DEG}°: a few pixels that may sag or come out a little rough, no more. Auto-fix leaves it.`;
      return `At ${layers(run, i.start, i.end)}, up to ${f1(i.area)} mm² of a layer hangs more than ${run.reach.toFixed(2)} mm past the layer below, or lies on a downward face flatter than ${SLOPE_DEG}° (worst at layer ${i.peak + 1}). Expect sagging, a shelf that peels away, or a rough underside there: add supports, or tilt the part so the face is steeper.`;
    case 'cup':
      if (i.minor && !i.sealed)
        return i.start === 0
          ? `A ${f1(i.area)} mm² opening, ${layers(run, i.start, i.end)}, standing on the plate (a hole through a raft, say). Its suction holds the film to the plate and to what is printed straight on it: the lift pulls a little harder, and that is in the plate grip check, but nothing on the part breaks. Nothing to fix.`
          : `A small cup, ${layers(run, i.start, i.end)}: its suction pulls the part by ${f1(i.pull)} mm², under ${(CUP_PRESSURE * MINOR_CUP_AREA).toFixed(2)} N. That pull is in the peel loads, so if it mattered the spot would show as a weak spot. A vent hole removes it if you want to be sure.`;
      return `A ${f1(i.area)} mm² opening, ${layers(run, i.start, i.end)}, closed toward the plate and open to the film: a lift can pull a vacuum in it, adding to the peel force. On the HeyGears heated tank, cups up to 20 mm across and 1.5 mm deep pulled no measurable suction (calibration plate B), so it counts for little there; deeper cups and stiffer films are untested. `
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
    case 'jump':
      return `At ${layers(run, i.start, i.start)} a piece grows to ${f1(i.total)} mm² at once, ${f1(i.area)} mm² of it new, standing on only ${f1(i.under)} mm² of the layer below (near x ${i.at[0].toFixed(1)}, y ${i.at[1].toFixed(1)}). `
        + 'On its first lift the film pulls on all of that through what holds it. A large flat face parallel to the film is a common cause of failed prints: it tears off its supports and stays on the film. '
        + 'Tilt the part 30–45° so the face builds up a strip at a time, or support it much more densely. (WarpSim\'s peel and tip strength are not yet calibrated for this, so the peel risk may not show it.)';
    case 'gap':
      return `At ${layers(run, i.start, i.end)}, up to ${f1(i.area)} mm² of downward face (worst at layer ${i.peak + 1}, near x ${i.at[0].toFixed(1)}, y ${i.at[1].toFixed(1)}) sits over a gap no taller than ${i.upTo.toFixed(2)} mm. `
        + 'The light of this layer and the next ones shines through the face and cures the resin under it, so the gap closes up: a slot, a hinge clearance or a fine vent there prints solid. Make it taller, or lower the exposure.';
    case 'bond': {
      const c = i.step;
      return `${c.label} (${layers(run, i.start, i.end)}): ${c.exposure.toFixed(2)} s at ${(c.dose / c.exposure).toFixed(2)} mW/cm² is ${c.dose.toFixed(1)} mJ/cm², which cures ${c.depth.toFixed(3)} mm, `
        + (c.ratio < BOND_FAIL ? `less than the ${h} mm layer: the layers will not join, and the print comes apart or stays on the film. Raise the exposure.`
          : `only ${((c.ratio - 1) * 100).toFixed(0)}% of a layer into the one before. The joint is weak and the peel can split the layers. A little more exposure makes it safe.`);
    }
  }
}

/** Curl past this (mm) gets the card's warning border: enough to show on a fitted part. */
export const CURL_NOTICE = 0.2;

/** The result cards; `curl` is the curl result, or the fraction done while it runs (null when off). */
export function resinMetricsHtml(run: ResinRun, s: ResinSettings, stale: boolean, fmtTime: (s: number) => string, curl: CurlResult | number | null = null) {
  const g = run.grid, iss = run.issues;
  const tile = (k: string, v: string, sub: string, bad = false) =>
    `<div class="tile"${bad ? ' style="border-color:#dc3c3d"' : ''}><div class="k">${k}</div><div class="v">${v}</div><div class="s muted">${sub}</div></div>`;
  const lost = iss.islands.filter((i) => i.attached === null).length;
  const minor = iss.islands.filter((i) => i.minor).length, real = iss.islands.length - minor;
  const overs = iss.overhangs.filter((o) => !o.minor), minorOver = iss.overhangs.length - overs.length;
  const worstOver = overs.reduce((m, o) => Math.max(m, o.area), 0);
  const cups = iss.cups.filter((c) => !c.minor || c.sealed), minorCups = iss.cups.length - cups.length;
  const bigCup = cups.reduce((m, c) => Math.max(m, c.area), 0);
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
    tile('Overhangs', String(overs.length), (overs.length ? `worst ${f1(worstOver)} mm² in one layer` : `none past ${run.reach.toFixed(2)} mm or flatter than ${SLOPE_DEG}°`) + (minorOver ? `${overs.length ? ', plus' : ';'} ${minorOver} minor (under ${MINOR_OVERHANG_AREA} mm² in all)` : '')),
    tile('Suction cups', String(cups.length), (cups.length ? `largest ${f1(bigCup)} mm²` : 'none') + (minorCups ? `${cups.length ? ', plus' : ';'} ${minorCups} minor (on the plate or under ${MINOR_CUP_AREA} mm²)` : ''), cups.length > 0),
    tile('Resin traps', String(iss.traps.length), iss.traps.length ? `${f1(trapVol)} mm³ sealed in` : 'none', iss.traps.length > 0),
    cureTile(run, tile),
    curl === null ? '' : typeof curl === 'number'
      ? tile('Curl', 'Working…', `${Math.round(curl * 100)}%: following the shrinkage through the print`)
      : tile('Curl', `${curl.free.max.toFixed(2)} mm`,
        `after removal, washed and dry; ${curl.plate.max.toFixed(2)} mm on the plate, ${curl.post.max.toFixed(2)} mm after post-cure` +
        (curl.across < 2 ? '; thin sections are finer than the curl grid, and their curl is understated' : ''), curl.free.max >= CURL_NOTICE),
    tile('Print time (est.)', fmtTime(run.printTime), `${g.nLayers.toLocaleString()} layers of ${s.layerHeight} mm, checked at ${(g.pitch * 1000).toFixed(0)} µm`),
    stale ? '<div class="tile" style="align-self:center;border-style:dashed"><div class="k">Settings changed</div><div class="s">Press Simulate to update</div></div>' : '',
  ].join('');
}

function cureTile(run: ResinRun, tile: (k: string, v: string, sub: string, bad?: boolean) => string) {
  const c = run.cure, n = c.normal, w = c.weakest;
  const verdict = c.verdict === 'fails' ? "Won't bond" : c.verdict === 'weak' ? 'Weak bond' : 'Bonds';
  const weakNote = w !== n ? `; ${w.label.toLowerCase()} ${w.depth.toFixed(2)} mm` : '';
  const sup = c.steps.find((x) => x.label === 'Supports');
  return tile('Cure depth', `${n.depth.toFixed(2)} mm · ${verdict}`,
    `${n.ratio.toFixed(1)} layers${weakNote}${sup ? `; supports ${sup.depth.toFixed(2)} mm` : ''}. Down faces grow ${c.bleed.toFixed(2)} mm${run.gaps.length ? `, ${run.gaps.length} gap${run.gaps.length > 1 ? 's' : ''} fill in` : ''}`,
    // red only when the layers may not bond: a gap that fills in loses a fine clearance, which the issue list names,
    // but the print still holds together
    c.verdict !== 'bonds');
}

export function resinSummaryHtml(run: ResinRun) {
  const list = issueRows(issueList(run));
  const top = list.slice(0, 6).map((r) => `<li><b>${rowTitle(r)}.</b> ${rowText(r, run)}</li>`).join('');
  const none = !list.length
    ? `<p>No cure problems, islands, unsupported overhangs, suction cups, resin traps or gaps that fill in found at ${(run.grid.pitch * 1000).toFixed(0)} µm pixels.</p>` : '';
  return `${none}${top ? `<h4>What to fix first</h4><ul class="warnings">${top}</ul>${list.length > 6 ? `<p class="muted">${list.length - 6} more on the Issues tab.</p>` : ''}` : ''}
    <p class="note">Checked layer by layer at ${(run.grid.pitch * 1000).toFixed(0)} µm pixels, from the plate up as the print grows. Supports in the model are part of the geometry, so a supported spot is not flagged. The overhang reach (${run.reach.toFixed(2)} mm) is how far a fresh layer can hang past the one below before the peel breaks it, from the layer height, the film's peel stress and the green resin's strength (on the HeyGears Reflex RS, measured: 2 mm ledges printed clean).</p>
    <p class="note">Cure: each layer's dose (light × time) cures ${run.cure.normal.depth.toFixed(3)} mm on normal layers, from the resin's penetration depth and critical dose (Dp·ln(dose ÷ Ec)); it must reach well into the layer before for the layers to bond. Under a downward face the light goes on into the resin, and the later layers shine through too: the face grows ${run.cure.bleed.toFixed(2)} mm down${run.cure.bleedBottom > run.cure.bleed ? ` (${run.cure.bleedBottom.toFixed(2)} mm in the bottom layers)` : ''}, and shorter gaps under it fill in. The resin's cure numbers are estimates until a cure test.</p>
    <p class="note">Curl: two causes. The shrinkage locked in after each layer gels onto the one before pulls like a bimetal strip, followed through the print on a coarse voxel model. And resin just under a face that looks away from the plate gets less light than resin deep in the part (nothing is printed over it), so it leaves the printer less cured and shrinks afterwards, in the wash and drying and more in post-cure: thin plates curl with that face concave, by about the thickness squared, so a 1 mm plate curls four times as much as a 2 mm one. Both are fitted on calibration scans of 45° plates 1–3 mm thick on the HeyGears Reflex RS with Sunlu ABS-Like; the distortion is reported with the overall shrink fitted out. Supports the curl grid resolves stay on after removal.</p>
    <p class="note">Peel: each piece of each layer is pulled by the film (${run.loads.peelStress.toFixed(3)} MPa for this film, lift speed and resin temperature) over its new area, the part that wasn't solid in the layer before, and by ${Math.round(HELD_PEEL * 100)}% of that over the rest: a piece pulls hardest on the layer it first appears. Plus the suction of any open cup it rings (${CUP_PRESSURE} MPa). That pull must pass through the narrowest section between it and the plate, and parallel supports share it; the strength is that section times the green resin's strength, which is higher per mm² for thin sections (a 0.3 mm tip contact holds about 0.61 MPa, a 0.8 mm one 0.37). The plate grip (${PLATE_GRIP} MPa over the bottom layers) is checked for each separate body. On the HeyGears heated tank the film's pull, the cup suction and the green strength are measured (calibration plates); the other films and the plate grip are estimates.</p>`;
}

/**
 * The Issues tab: one row per issue (a piece's weak spots together); rows carry data-issue (their index in `rows`).
 * `all`: minor issues are listed too; `hidden` is how many minor ones there are.
 */
export function resinIssuesHtml(run: ResinRun, rows: IssueRow[], all: boolean, hidden: number) {
  const toggle = hidden ? `<label class="muted" style="display:block;margin:2px 0 8px" title="Minor issues: raft holes, small cups, overhangs under ${MINOR_OVERHANG_AREA} mm² in all, islands the part soon reaches or with under ${MINOR_ISLAND_VOLUME} mm³ floating. Auto-fix leaves them. Also shows them in the Layers view.">
      <input type="checkbox" id="issues-all" ${all ? 'checked' : ''}> Show minor issues too (${hidden}: raft holes, small cups, fringes and tips)</label>` : '';
  if (!rows.length) return `${toggle}<p class="muted">${hidden ? 'Only minor issues found.' : 'No issues found.'}</p>`;
  return `${toggle}<table class="issues"><tbody>${rows.map((r, n) => `<tr data-issue="${n}" style="cursor:pointer" title="Show this layer">
      <td><span style="display:inline-block;width:10px;height:10px;border-radius:50%;background:${ISSUE_COLORS[r.issue.kind]}${isMinor(r.issue) ? ';opacity:0.45' : ''}"></span></td>
      <td><b>${rowTitle(r)}</b><div class="muted">${rowText(r, run)}</div></td></tr>`).join('')}</tbody></table>`;
}
