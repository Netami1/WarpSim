import { esc } from './ui/html';
import { paramGroups } from './ui/paramGroups';
import { formatMetric, partMetricsHtml, statusOf } from './ui/metrics';
import { MATERIAL_FAMILIES, materialForType, materialNote } from './data/materials';
import { issueUrl, RELEASE_URL, VERSION_LABEL, VERSION_REPORT } from './version';
import { buildSettings, chamberFanFor, DEFAULT_CALIBRATION, filamentForProcess, filamentsFor, findFilament, findPrinter, findProcess, LIB, parseBambuConfig, PLATES, plateTemp, PRESETS, processesFor, setLibrary } from './io/bambu';
import { printerLimits, type LocalLibrary } from './io/profiles';
import { brimWidthFor, firstLayer, type BrimType } from './sim/autobrim';
import { prusaIniConfig } from './io/prusa/project';
import { PRUSA_PRESETS } from './io/prusa/bundled';
import { folderHint, isSlicerId, presetFileKind, SLICERS, slicerInfo, type SlicerId } from './io/slicerFiles';
import { buildLibrary, forget, permission, recall, remember, scanEntry, scanFileList, scanHandle, serverScan, serverSlicers, type ScanResult, type ServerSlicer } from './io/localProfiles';
import { loadModelFile, type LoadedModel } from './io/loadMesh';
import { axisRotation, downRotation, IDENTITY, isIdentity, mul3, type Mat3, type OrientResult } from './io/orient';
import { buildFit, centreOnPlate, orientObject, placement, plateMarks, plateMesh, plateOrigin, plateSettings, relayout, resetObjectProcess, scaledBase, scaleObject, SCALE_MAX, SCALE_MIN, toObject, type PlateLayout, type SceneObject } from './io/plates';
import { HOLDS_BELOW, liftKind, pieceKind, type LiftKind } from './sim/lift';
import { TOPPLE_CAUTION } from './sim/warp';
import { SAMPLES } from './io/samples';
import { MAX_DX } from './sim/voxelize';
import { applySuggestion, defaultOn, defaultParams, earlySweep, glueNotForPlate, optimize, removalAdvice, removalTemps, sensitivity, type OptContext } from './sim/optimize';
import { bedSurfaceTemp } from './sim/thermal';
import { createPool, poolOptContext, type DistOmit, type WorkerLike } from './sim/pool';
import type { ChamberFanMode, Metrics, MeshData, OptimizeResult, ParamKey, ParamSpec, PlateType, RemovalAdvice, SensitivityEntry, SimResult, SimSettings, WorkerRequest, WorkerResponse } from './sim/types';
import { renderLayerCharts, renderTornado } from './ui/charts';
import { initSplitters, LAYOUT_KEY } from './ui/splitters';
import { formSection, hideFieldTip, initFieldTips, type Field } from './ui/form';
import { drawLegend } from './ui/legend';
import { OVERLAY_KEY, overlayButton, wireOverlays } from './ui/overlay';
import { defaultResinSettings } from './resin/settings';
import type { ResinSettings } from './resin/types';
import { resinSections } from './resin/ui';
import { QSTRIDE } from './resin/fix/columns';
import { columnsWith, layersWith, releaseResinWorkers, scanWith, type LayerInput } from './resin/run';
import { autoFix, fixableCount, geomOf, recheck, type AutoFix, type FixEnv } from './resin/fix/autofix';
import { markedSpots } from './resin/fix/prefer';
import { fixLayer, fixedSource, moveGeom, noGeom, shapesTris, type FixGeom, type Shape } from './resin/fix/shapes';
import { cavityMesh, holeRods, placeHole, refitHoles, HOLE_DEFAULT, HOLE_OVER, HOLE_SIZES } from './resin/partcut';
import { MAX_DRILL } from './resin/fix/plan';
import { WALL_DEFAULT, WALL_MAX, WALL_MIN } from './resin/hollow';
import { fixedPieces, saveFixed, slicedExportExtension } from './resin/fix/export';
import { meshSoup, piecesStl, threeMfBytes, type Piece } from './io/exportPlate';
import { cleanRegion, DEFAULT_LIFT, pickResinOrient, regionCount, shortlist, type MeshScore, type ResinOrientResult, type SliceScore } from './resin/orient';
import { fixTabHtml, fixTileHtml, newFixView, type FixFilter, type FixView } from './resin/fixpanel';
import { gapLayers } from './resin/cure';
import { curlSimResult, type CurlResult } from './resin/curl';
import type { CurlReply, CurlRequest } from './resin/curlworker';
import { gridFor, runsOp, sliceOne, zRanges, type Grid, type LayerFacts, type Runs, type Tris } from './resin/layerscan';
import { decodeLayer, isSlicedName, parseSliced, toGrid, unreadableReason, type FileLayers, type SlicedFile } from './resin/formats/sliced';
import { allLayers, fileGrid, openSliced, type SlicedModel } from './resin/formats/load';
import { RESIN_PRINTERS } from './resin/printers';
import { FIX_LAYER_LEGEND, HOLES_LEGEND_ITEM, layerImage, resinRun, LAYER_LEGEND, PEEL_LEGEND, type ResinRun } from './resin/result';
import { PAINT_COLORS, PAINT_LEGEND, paintMesh, type Painted } from './resin/paint';
import { overhangReach } from './resin/issues';
import { issueLayer, issueList, issueRows, issueSpans, ISSUE_COLORS, resinIssuesHtml, resinMetricsHtml, resinSummaryHtml } from './resin/panel';
import { CLEAN_COLOR, fmtTime, isWarpMode, TO_PLATE_COLOR, Viewer, type LegendSpec, type ViewMode } from './ui/viewer';

// ------------------------------------------------------------------ state

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T;

interface State {
  printerId: string;
  filamentName: string;
  processName: string;
  plate: PlateType;
  /** the hottest bed the user's plate takes, °C (0 = no limit of its own); kept with the plate choice */
  plateMax: number;
  settings: SimSettings;
  /** what gets simulated: the selected plate's parts, in plate coordinates */
  mesh: MeshData | null;
  /** every part, on any plate or off them */
  objects: SceneObject[];
  /** number of build plates */
  plates: number;
  /** the selected plate (0-based) */
  plateSel: number;
  /** the part the Orient controls turn */
  selId: number | null;
  /** lay on face: waiting for a click on a face in the view */
  faceMode: boolean;
  /** what the last turn or auto-orient did */
  orientMsg: string;
  modelName: string;
  notes: string[];
  result: SimResult | null;
  /** when to take the part off, from the removal sweep Simulate runs beside the main run */
  simRemoval: RemovalAdvice | null;
  stale: boolean;
  sens: { baseline: Metrics; entries: SensitivityEntry[] } | null;
  opt: OptimizeResult | null;
  /** the optimizer's result card over the 3D view: shown until applied or dismissed */
  optState: 'new' | 'dismissed' | 'applied';
  paramsOn: Set<ParamKey>;
  tab: 'summary' | 'layers' | 'sens' | 'opt';
  busy: boolean;
  /** where presets come from: '' = built in, else the user's slicer */
  slicer: SlicerId | '';
  /** slicer folders WarpSim's local server found; null when there is no such server */
  server: ServerSlicer[] | null;
  /** presets read from the user's slicer */
  local: { lib: LocalLibrary; folderName: string; version?: string; when: number; live: boolean; via: 'server' | 'folder' } | null;
  localHandle: FileSystemDirectoryHandle | null;
  localMsg: string;
  /** the note about the browser's "upload" prompt is showing, before the folder picker opens */
  pickExplain: boolean;
  /** which kind of printer WarpSim simulates: FDM, or bottom-up resin (MSLA / DLP / SLA) */
  mode: 'fdm' | 'resin';
  resin: ResinSettings;
  resinRun: ResinRun | null;
  /** curl of the last resin run, and how far along it is while it runs (null: not running) */
  resinCurl: { result: CurlResult; sim: SimResult } | null;
  resinCurlF: number | null;
  /** the layer the resin Layer view shows */
  resinLayer: number;
  /**
   * a sliced file that was opened: its part (objId), and where that part's mesh had its centre and bottom in the
   * file's coordinates (toObject moves it from there). Its own layers are checked while it is alone on its plate.
   */
  sliced: { model: SlicedModel; objId: number; centre: [number, number]; minZ: number } | null;
  /** the last resin run's layers when they came from a sliced file: the grid they were decoded onto (file mm) */
  resinFile: { grid: Grid; src: FileLayers; cache: Map<string, Runs> } | null;
  resinTab: 'summary' | 'issues' | 'fixes';
  /** the last resin run's layer facts, and how far its layers sit from where they were made (a sliced file's own mm) */
  resinFacts: LayerFacts[] | null;
  resinOff: [number, number, number];
  /** auto-fix of the last resin run: shown after fixing or before; `dirty` once fixes are switched on or off */
  fix: { r: AutoFix; input: LayerInput; g0: Grid } | null;
  fixShow: 'after' | 'before';
  fixDirty: boolean;
  /** the Fixes tab's filter and sort */
  fixView: FixView;
  /** resin: list and draw minor issues too (raft holes, small cups, fringes, tips) */
  allIssues: boolean;
}

const defPrinter = PRESETS.printers.find((p) => p.id === 'X1 Carbon') ?? PRESETS.printers[0];
const SEL_KEY = 'warpsim.selection';
const MODE_KEY = 'warpsim.mode';
/** resin Issues view: how opaque the part is when see-through, percent */
const SEE_KEY = 'warpsim.seeOpacity';
const SEE_DEFAULT = 40;
const savedMode = (() => { try { return localStorage.getItem(MODE_KEY) === 'resin' ? 'resin' : 'fdm'; } catch { return 'fdm'; } })();
type Selection = Pick<State, 'printerId' | 'filamentName' | 'processName' | 'plate'> & { plateMax?: number };
const savedSel = (() => { try { return JSON.parse(localStorage.getItem(SEL_KEY) ?? 'null') as Selection | null; } catch { return null; } })();
const st: State = {
  printerId: defPrinter.id,
  filamentName: 'Bambu ABS @BBL X1C',
  processName: defPrinter.defaultProcess,
  plate: 'textured_pei',
  plateMax: 0,
  settings: null as unknown as SimSettings,
  mesh: null, objects: [], plates: 1, plateSel: 0, selId: null, faceMode: false, orientMsg: '', modelName: '', notes: [],
  result: null, simRemoval: null, stale: false, sens: null, opt: null, optState: 'new',
  paramsOn: new Set(),
  tab: 'summary',
  busy: false,
  slicer: '', server: null, local: null, localHandle: null, localMsg: '', pickExplain: false,
  mode: savedMode, resin: defaultResinSettings(), resinRun: null, resinCurl: null, resinCurlF: null, resinLayer: 0, sliced: null, resinFile: null, resinTab: 'summary',
  resinFacts: null, resinOff: [0, 0, 0], fix: null, fixShow: 'after', fixDirty: false, fixView: newFixView(), allIssues: false,
};
/** the chamber heater setting from before the enclosure was switched off or the door opened (see setEnclosed, setDoorOpen) */
let chamberBeforeOpen: number | null = null;
/**
 * What each run last ran on (the part on the plate and its settings), so a button rests while nothing has
 * changed since: running it again would give the same answer. `applied` is the optimizer's suggestion once
 * applied, so Optimize rests on it too. (Up here: settings are built, and the buttons asked, before the rest loads.)
 */
const lastRun = { sim: '', sens: '', opt: '', applied: '', resin: '' };
// Reuse each disclosure across tab redraws so the browser keeps the user's open state.
const pickers = { sens: document.createElement('details'), opt: document.createElement('details') };
pickers.sens.open = pickers.opt.open = true;
const meshIds = new WeakMap<object, number>();
let meshSeq = 0, runButtonsReady = false;
/** set once the viewer exists: settings change before it does, at start-up */
let viewerReady = false;
if (savedSel) restoreSelection(savedSel);
validateSelection();
rebuildSettings();

/** Applies a saved selection as far as the current library has those presets. */
function restoreSelection(sel: Selection) {
  if (!findPrinter(sel.printerId)) return;
  st.printerId = sel.printerId;
  st.filamentName = sel.filamentName;
  st.processName = sel.processName;
  if (PLATES.some((p) => p.id === sel.plate)) st.plate = sel.plate;
  if (typeof sel.plateMax === 'number' && sel.plateMax >= 0) st.plateMax = sel.plateMax;
}
/** Makes sure the printer / filament / process exist and fit together. */
function validateSelection() {
  // a library from another slicer (PrusaSlicer) may not have the built-in default printer: its first one
  if (!findPrinter(st.printerId)) st.printerId = findPrinter(defPrinter.id)?.id ?? (LIB.printers.find((x) => x.source !== 'user') ?? LIB.printers[0]).id;
  const p = findPrinter(st.printerId)!;
  const procs = processesFor(st.printerId);
  if (!procs.some((x) => x.name === st.processName)) st.processName = (procs.find((x) => x.name === p.defaultProcess) ?? procs[0])?.name ?? st.processName;
  // the process first: a PrusaSlicer 3 filament may exist under some processes only
  const fils = filamentsFor(st.printerId, st.processName);
  if (!fils.some((f) => f.name === st.filamentName)) {
    const stem = st.filamentName.replace(/ @.*$/, '');
    st.filamentName = (fils.find((f) => f.name.replace(/ @.*$/, '') === stem) ?? fils.find((f) => f.name === p.defaultFilament) ?? fils[0])?.name ?? st.filamentName;
  }
}
function saveSelection() {
  try { localStorage.setItem(SEL_KEY, JSON.stringify({ printerId: st.printerId, filamentName: st.filamentName, processName: st.processName, plate: st.plate, plateMax: st.plateMax })); } catch { /* private mode */ }
}

function rebuildSettings() {
  const keepRes = st.settings?.resolution;
  const keepRoom = st.settings?.temps.room;
  const keepCal = st.settings?.calib;
  st.settings = buildSettings(st.printerId, st.filamentName, st.processName, st.plate);
  st.settings.bed.maxTemp = st.plateMax;
  chamberBeforeOpen = null;
  saveSelection();
  if (keepRes) st.settings.resolution = keepRes;
  if (keepRoom !== undefined) st.settings.temps.room = keepRoom;
  if (keepCal) st.settings.calib = keepCal;
  st.paramsOn = defaultOn(st.settings);
  markStale();
}
function markStale() {
  if (viewerReady) showSettingsInView();
  if (st.fix) { dropFix(); if (viewerReady) showResinLayer(); }
  st.stale = st.mode === 'resin' ? !!st.resinRun : !!st.result;
  // Sidebar edits can change rows or reset ticks without redrawing the results tab.
  if ((st.tab === 'sens' || st.tab === 'opt') && pickers[st.tab].isConnected) paramPicker(st.tab);
  renderMetrics();
  updateRunButtons();
}

// ------------------------------------------------------------------ viewer

const viewer = new Viewer($('viewport'));
viewer.seeOpacity = (() => {
  try { const v = Number(localStorage.getItem(SEE_KEY)); return v >= 10 && v <= 90 ? v / 100 : SEE_DEFAULT / 100; } catch { return SEE_DEFAULT / 100; }
})();
viewerReady = true;
/** The aux fan arrow follows the printer's fan side and the speed set; at 0% it is hidden. */
/** What the 3D view draws from the settings: the aux fan arrow and the brim. */
function showSettingsInView() {
  if (st.mode === 'resin') {
    viewer.setAuxFan('none', 0);
    viewer.setBrim({ ...st.settings, process: { ...st.settings.process, brimType: 'none' } });
    return;
  }
  showAuxFan();
  viewer.setBrim(st.settings);
}
function showAuxFan() {
  const p = st.settings.printer;
  viewer.setAuxFan(p.auxFan ? (p.fanDirection === 'both' ? 'both' : p.fanDirection === 'right' ? 'right' : 'left') : 'none', st.settings.cooling.auxFan);
}
viewer.onLegend = renderLegend;
viewer.onHover = (h) => {
  const t = $('tooltip');
  if (!h) { t.hidden = true; return; }
  t.hidden = false;
  t.innerHTML = h.lines.join('<br>');
  t.style.left = `${h.x + 14}px`;
  t.style.top = `${h.y + 14}px`;
};
viewer.onPlateSelect = (i) => { st.plateSel = i; selectOnPlate(); updateBed(); sceneChanged(); };
viewer.onObjectSelect = (id) => { st.selId = id; st.orientMsg = ''; renderSidebar(); };
viewer.onFacePicked = (id, n) => {
  const o = st.objects.find((q) => q.id === id);
  setFaceMode(false);
  if (!o || st.busy) return;
  st.selId = id;
  turnPart(o, downRotation(n), 'Laid on the face you clicked.');
};
viewer.onCleanPicked = (id, tri) => {
  const o = st.objects.find((q) => q.id === id);
  if (!o || st.busy) return;
  st.selId = id;
  // a click on a marked side unmarks it; elsewhere it marks the side round the click
  const region = cleanRegion(o.mesh, tri), have = new Set(o.clean ?? []);
  if (have.has(tri)) for (const t of region) have.delete(t); else for (const t of region) have.add(t);
  o.clean = [...have].sort((a, b) => a - b);
  // a side is kept clean or faces the plate, not both
  if (o.toPlate?.length) { const now = new Set(o.clean); o.toPlate = o.toPlate.filter((t) => !now.has(t)); }
  st.orientMsg = '';
  viewer.setObjects(st.objects, st.mode === 'resin');
  renderSidebar();
};
viewer.onPlatePicked = (id, tri) => {
  const o = st.objects.find((q) => q.id === id);
  if (!o || st.busy) return;
  st.selId = id;
  // a click on a marked face unmarks it; elsewhere it marks the face round the click (the same region as Keep clean)
  const region = cleanRegion(o.mesh, tri), have = new Set(o.toPlate ?? []);
  if (have.has(tri)) for (const t of region) have.delete(t); else for (const t of region) have.add(t);
  o.toPlate = [...have].sort((a, b) => a - b);
  if (o.clean?.length) o.clean = o.clean.filter((t) => !have.has(t));
  st.orientMsg = '';
  viewer.setObjects(st.objects, st.mode === 'resin');
  renderSidebar();
};
viewer.onHolePicked = (id, p, n) => {
  const o = st.objects.find((q) => q.id === id);
  if (!o || st.busy) return;
  st.selId = id;
  // a click on a hole removes it; elsewhere it drills one
  const near = (o.holes ?? []).findIndex((h) => { const rods = holeRods({ ...o, holes: [h] }); const a = rods[0].a, b = rods[0].b; return segDist(p, a, b) <= h.d / 2 + 0.3; });
  if (near >= 0) { o.holes!.splice(near, 1); st.orientMsg = ''; sceneChanged(); return; }
  const h = placeHole(o, p, n, holeSize);
  if ('why' in h) { st.orientMsg = h.why; renderSidebar(); return; }
  (o.holes ??= []).push(h);
  st.orientMsg = '';
  sceneChanged();
};
/** Distance from p to the segment ab. */
function segDist(p: number[], a: number[], b: number[]) {
  const ab = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], ap = [p[0] - a[0], p[1] - a[1], p[2] - a[2]];
  const t = Math.max(0, Math.min(1, (ab[0] * ap[0] + ab[1] * ap[1] + ab[2] * ap[2]) / (ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2 || 1)));
  return Math.hypot(ap[0] - t * ab[0], ap[1] - t * ab[1], ap[2] - t * ab[2]);
}
viewer.onObjectRotated = (id, axis, deg) => {
  const o = st.objects.find((q) => q.id === id);
  if (!o || st.busy) return;
  st.selId = id;
  turnPart(o, axisRotation(axis, deg), `Turned ${deg > 0 ? '+' : ''}${deg}° about ${axis.toUpperCase()}.`);
};
viewer.onObjectMoved = (id, x, y) => {
  const o = st.objects.find((q) => q.id === id);
  if (o) { o.x = x; o.y = y; }
  sceneChanged();
};
/** The build plates: the FDM printer's bed, or the resin printer's build area. */
const layout = (): PlateLayout => st.mode === 'resin'
  ? { n: st.plates, w: st.resin.printer.build[0], d: st.resin.printer.build[1] }
  : { n: st.plates, w: st.settings.printer.bed[0], d: st.settings.printer.bed[1] };
let shownLayout: PlateLayout | null = null;
/** Draws the plates for the current printer; on a new bed size the parts keep their spot on their plate. */
function updateBed() {
  const L = layout();
  const resized = !!shownLayout && st.objects.length > 0 && (shownLayout.w !== L.w || shownLayout.d !== L.d);
  if (resized) relayout(st.objects, shownLayout!, L);
  shownLayout = L;
  viewer.setPlates(L, st.plateSel);
  showSettingsInView();
  if (resized) sceneChanged(true);
}
updateBed();

function renderLegend(l: LegendSpec | null) { drawLegend($('legend'), l); }

const VIEW_MODES: { id: ViewMode; label: string }[] = [
  { id: 'model', label: 'Model' },
  { id: 'onbed', label: 'Warp on the bed' },
  { id: 'bed', label: 'Bed bond' },
  { id: 'after', label: 'Distortion after removal' },
  { id: 'temp', label: 'Temperature during print' },
  { id: 'strain', label: 'Locked-in shrinkage' },
  { id: 'fill', label: 'Walls / infill' },
];

const RESIN_VIEW_MODES: { id: ViewMode; label: string }[] = [
  { id: 'model', label: 'Model' },
  { id: 'layer', label: 'Issues' },
  { id: 'peel', label: 'Peel load' },
  { id: 'onbed', label: 'Curl on the plate' },
  { id: 'after', label: 'Curl after removal' },
  { id: 'cured', label: 'Curl after post-cure' },
];
/** The resin run the panel shows: the re-check after auto-fix, or the run itself. */
function fixShown() { return !!st.fix && st.fixShow === 'after'; }
function shownRun() { return fixShown() ? st.fix!.r.after : st.resinRun; }
/** Whether resin view `m` has what it needs to draw. */
const resinViewReady = (m: ViewMode) => m === 'model' || (isWarpMode(m) ? !!st.resinCurl : !!st.resinRun);
const isLayerView = () => viewer.mode === 'layer' || viewer.mode === 'peel';
/** The Layer slider's readout: which layer, its height and its cured area. */
function resinLayerLabel() {
  const r = shownRun()!, k = Math.min(st.resinLayer, r.grid.nLayers - 1), g = r.grid;
  return `${k + 1} / ${g.nLayers} · ${(g.z0 + (k + 1) * g.layerHeight).toFixed(2)} mm · ${r.issues.perLayer.area[k].toFixed(0)} mm²`;
}

const plateCount = (i: number) => { const L = layout(); return st.objects.filter((o) => placement(o, L).plate === i).length; };

function renderViewControls() {
  const r = st.mode === 'resin' ? (st.resinCurl?.sim ?? null) : st.result;
  const host = $('view-controls');
  // The strip is rebuilt on selection changes and when background work finishes.
  // Restore only the control that owned focus, never steal it from another panel.
  const focusedId = host.contains(document.activeElement) ? document.activeElement?.id : null;
  const snaps = r?.snapshots ?? [];
  host.innerHTML = `${overlayButton('view-controls', 'view controls')}
    <label class="vc-keep">View <select id="vc-mode">${(st.mode === 'resin' ? RESIN_VIEW_MODES : VIEW_MODES).map((m) => `<option value="${m.id}" ${viewer.mode === m.id ? 'selected' : ''} ${!(st.mode === 'resin' ? resinViewReady(m.id) : (r && !(r.metrics.offBed && isWarpMode(m.id))) || m.id === 'model') ? 'disabled' : ''}>${m.label}</option>`).join('')}</select></label>
    ${st.mode === 'resin' && st.resinRun && isLayerView() ? `<label title="${viewer.mode === 'layer' ? 'Cuts the part away above this layer, its cut face coloured by issue; the top layer shows the whole part' : 'The layer shown'}">Layer <input id="vc-layer" type="range" min="1" max="${shownRun()!.grid.nLayers}" step="1" value="${st.resinLayer + 1}" style="width:180px"> <span id="vc-layerv">${resinLayerLabel()}</span></label>` : ''}
    ${st.mode === 'resin' && ((st.resinRun && viewer.mode === 'layer') || (viewer.mode === 'model' && st.objects.length)) ? `<label title="${viewer.mode === 'model' ? 'Show the part see-through, so a hollow and its walls show' : 'Show the part see-through, so the issues painted inside it show'}"><input id="vc-see" type="checkbox" ${viewer.seeThrough ? 'checked' : ''}> See-through</label>${viewer.seeThrough ? `<label title="How opaque the part is when see-through"><input id="vc-seeop" type="range" min="10" max="90" step="5" value="${Math.round(viewer.seeOpacity * 100)}" style="width:80px"> <span id="vc-seeopv">${Math.round(viewer.seeOpacity * 100)}%</span></label>` : ''}` : ''}
    ${r && !r.metrics.offBed && (isWarpMode(viewer.mode) || ['bed', 'strain'].includes(viewer.mode)) ? `<label>Exaggerate <input id="vc-ex" type="range" min="1" max="50" step="1" value="${viewer.exaggeration}"> <span id="vc-exv">×${viewer.exaggeration}</span></label>` : ''}
    ${r && isWarpMode(viewer.mode) ? `<label title="Colour scale, ± mm. Empty fits it to the largest deviation.">Scale ± <input id="vc-range" type="number" min="0.001" step="0.05" placeholder="auto" style="width:64px" value="${viewer.devRange ?? ''}"> mm</label>
    <label title="Colours in steps, like a contour map"><input id="vc-steps" type="checkbox" ${viewer.devStepped ? 'checked' : ''}> Stepped</label>` : ''}
    ${r && viewer.mode === 'temp' && snaps.length ? `<label>Print progress <input id="vc-t" type="range" min="0" max="${snaps.length - 1}" step="1" value="${viewer.snapshot}" style="width:180px"> <span id="vc-tv">${fmtTime(snaps[viewer.snapshot]?.t ?? 0)}</span></label>` : ''}
    ${r && viewer.mode !== 'model' && !isLayerView() ? `<label><input id="vc-ghost" type="checkbox" ${viewer.showModel ? 'checked' : ''}> Original shape</label>` : ''}
    ${st.objects.length ? `<label>Plate <select id="vc-plate">${Array.from({ length: st.plates }, (_, i) => `<option value="${i}" ${i === st.plateSel ? 'selected' : ''}>${i + 1}${plateCount(i) ? ` · ${plateCount(i)} part${plateCount(i) === 1 ? '' : 's'}` : ' · empty'}</option>`).join('')}</select></label>
    <button id="vc-addplate" title="Add an empty build plate">Add plate</button>` : ''}
    <button id="vc-below" title="Look at the underside through the plate">View from below</button>`;
  $('vc-below').onclick = () => viewer.viewFromBelow();
  const ps = document.getElementById('vc-plate') as HTMLSelectElement | null;
  if (ps) ps.onchange = () => { if (st.busy) { ps.value = String(st.plateSel); return; } st.plateSel = +ps.value; selectOnPlate(); updateBed(); sceneChanged(true); };
  const ap = document.getElementById('vc-addplate');
  if (ap) ap.onclick = () => {
    if (st.busy) return;
    const before = layout();
    st.plates++;
    relayout(st.objects, before, layout()); // a new column can move the plates
    st.plateSel = st.plates - 1;
    updateBed(); sceneChanged(); viewer.frameSelected();
  };
  $('vc-mode').onchange = (e) => { viewer.mode = (e.target as HTMLSelectElement).value as ViewMode; if (st.mode === 'resin') showResinLayer(); else { viewer.refresh(); if (viewer.mode === 'bed') viewer.viewFromBelow(); } renderViewControls(); };
  const see = document.getElementById('vc-see') as HTMLInputElement | null;
  if (see) see.onchange = () => { viewer.seeThrough = see.checked; if (viewer.mode === 'model') viewer.refresh(); else showResinLayer(); renderViewControls(); };
  const seeOp = document.getElementById('vc-seeop') as HTMLInputElement | null;
  if (seeOp) seeOp.oninput = () => {
    viewer.seeOpacity = +seeOp.value / 100;
    $('vc-seeopv').textContent = `${seeOp.value}%`;
    try { localStorage.setItem(SEE_KEY, seeOp.value); } catch { /* private mode */ }
    viewer.refresh();
  };
  const ly = document.getElementById('vc-layer') as HTMLInputElement | null;
  if (ly) ly.oninput = () => { st.resinLayer = +ly.value - 1; $('vc-layerv').textContent = resinLayerLabel(); showResinLayerSoon(); };
  const ex = document.getElementById('vc-ex') as HTMLInputElement | null;
  if (ex) ex.oninput = () => { viewer.exaggeration = +ex.value; $('vc-exv').textContent = `×${ex.value}`; viewer.refresh(); };
  const tt = document.getElementById('vc-t') as HTMLInputElement | null;
  if (tt) tt.oninput = () => { viewer.snapshot = +tt.value; $('vc-tv').textContent = fmtTime(snaps[viewer.snapshot].t); viewer.refresh(); };
  const rg = document.getElementById('vc-range') as HTMLInputElement | null;
  if (rg) rg.onchange = () => { const v = parseFloat(rg.value); viewer.devRange = v > 0 ? v : null; if (!(v > 0)) rg.value = ''; viewer.refresh(); };
  const stp = document.getElementById('vc-steps') as HTMLInputElement | null;
  if (stp) stp.onchange = () => { viewer.devStepped = stp.checked; viewer.refresh(); };
  const gh = document.getElementById('vc-ghost') as HTMLInputElement | null;
  if (gh) gh.onchange = () => { viewer.showModel = gh.checked; viewer.refresh(); };
  if (focusedId) document.getElementById(focusedId)?.focus({ preventScroll: true });
}
wireOverlays(['legend', 'view-controls']);
renderViewControls();

// ------------------------------------------------------------------ worker

let worker: Worker;
let reqId = 0;
const pending = new Map<number, { resolve: (m: WorkerResponse) => void; reject: (e: Error) => void }>();
function startWorker() {
  worker = new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' });
  worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
    const m = ev.data;
    if (m.type === 'progress') { showProgress(m.stage, m.fraction); return; }
    const p = pending.get(m.id);
    if (!p) return;
    pending.delete(m.id);
    if (m.type === 'error') p.reject(new Error(m.message)); else p.resolve(m);
  };
  worker.onerror = (e) => { for (const p of pending.values()) p.reject(new Error(e.message || 'Worker crashed')); pending.clear(); };
}
startWorker();
function call(req: DistOmit<WorkerRequest, 'id'>): Promise<WorkerResponse> {
  const id = ++reqId;
  return new Promise((resolve, reject) => {
    pending.set(id, { resolve, reject });
    worker.postMessage({ ...req, id });
  });
}
function cancel() {
  worker.terminate();
  for (const p of pending.values()) p.reject(new Error('Cancelled'));
  pending.clear();
  startWorker();
  poolStop();
}

// The optimizer's and the sensitivity sweep's runs go to a pool of workers (src/sim/pool.ts). One per
// core, not per thread: on an 8-core, 16-thread CPU, 8 at once ran 25 simulations a minute and 12 only
// 26, while leaving the computer slow to use.
const POOL_SIZE = Math.max(1, Math.min(8, Math.floor((navigator.hardwareConcurrency || 4) / 2)));
const pool = createPool(POOL_SIZE, () => new Worker(new URL('./sim/worker.ts', import.meta.url), { type: 'module' }) as unknown as WorkerLike, () => ++reqId);
// Development only: `?perf` in the address records every pool job's queue and worker times
// (window.__warpsimPerf; see scripts/perf/README.md).
if (import.meta.env.DEV || new URLSearchParams(location.search).has('perf')) {
  pool.trace = [];
  (window as unknown as { __warpsimPerf: unknown }).__warpsimPerf = {
    trace: () => pool.trace,
    clear: () => { pool.trace = []; },
    settings: () => activeSettings(),
    optSettings: () => optSettings(activeSettings()),
    params: () => activeParams(),
    mesh: () => st.mesh,
    /** the switch back for A/B timings: false drops the early removal sweep on any change, as before */
    earlySweep,
    /**
     * Optimize on the loaded plate as the button runs it (the page's pool), for given settings and
     * ticked keys, timing what the user waits for: seconds to the first round, the best settings, the
     * ranked changes and the finished advice.
     */
    async optimize(settings: SimSettings, keys: ParamKey[], byMechanics = true, only?: string) {
      // `only`: just the object of that name on the selected plate, as if it stood there alone
      const mesh = only ? plateMesh(st.objects.filter((o) => o.name === only), st.plateSel, layout()) : st.mesh;
      if (!mesh || st.busy) throw new Error('load a part first, and wait for the page to be idle');
      earlySweep.byMechanics = byMechanics;
      const t0 = performance.now(), at = () => +((performance.now() - t0) / 1000).toFixed(2);
      const marks: Record<string, number> = {};
      const mark = (k: string) => { marks[k] ??= at(); };
      const params = defaultParams(settings).filter((p) => keys.includes(p.key));
      try {
        const r = await optimize(optContext(mesh, settings.calib.creepSubsteps), optSettings(settings), params, OPT_MAX_EVALS, (_f, status) => {
          if (/simulations done · search round [2-9]/.test(status)) mark('round1');
          if (status.startsWith('Ranking')) mark('bestFound');
          if (status.startsWith('Last step')) { mark('bestFound'); mark('ranked'); }
        });
        mark('done');
        return { marks, triangles: mesh.indices.length / 3, values: r.values, best: r.best, baseline: r.baseline, impact: r.impact, removal: r.removal };
      } finally { poolStop(); earlySweep.byMechanics = true; }
    },
  };
}
const poolCall = pool.call;
const poolStop = pool.stop;
const optContext = (mesh: MeshData, creepSubsteps: number): OptContext => poolOptContext(pool, mesh, creepSubsteps);
/**
 * The optimizer and the sensitivity sweep run at the fast resolution, with creep cut into at most 4
 * slices per build step: on a helmet shell and the open tray, ten setting changes each ranked the same
 * as at 16 slices, scores within 1.5%, in 40% of the time. (Their removal sweep keeps the full count.)
 */
const OPT_CREEP_SUBSTEPS = 4;
/** The most simulations one optimisation runs (most stop sooner, when no step helps any more). */
const OPT_MAX_EVALS = 90;
const optSettings = (s: SimSettings): SimSettings => ({ ...s, resolution: 'fast', calib: { ...s.calib, creepSubsteps: Math.min(s.calib.creepSubsteps || 1, OPT_CREEP_SUBSTEPS) } });
/** The busy overlay in the middle of the viewport: a ring filling up, the percentage and the stage. */
let shownFraction = 0;
/**
 * For the long jobs (Optimize, Sensitivity), `long` adds a line saying what is running, with the time
 * so far, and a note under it saying how long the whole thing takes.
 */
function showProgress(stage: string, f: number | null, cancellable = true, long?: { detail: string; note: string }) {
  const el = $('progress');
  if (el.hidden) { shownFraction = 0; progressStart = performance.now(); }
  if (f !== null) f = shownFraction = Math.max(shownFraction, f); // one overall figure, only ever forward
  el.hidden = false;
  el.classList.toggle('indeterminate', f === null);
  $('progress-label').textContent = stage;
  $('progress-pct').textContent = f === null ? '' : `${Math.round(f * 100)}%`;
  $('progress-arc').style.strokeDashoffset = f === null ? '' : String(326.73 * (1 - Math.max(0, Math.min(1, f))));
  $('btn-cancel').hidden = !cancellable;
  progressDetail = long?.detail ?? '';
  renderProgressDetail();
  $('progress-note').hidden = !long;
  $('progress-note').textContent = long?.note ?? '';
  if (long && !progressTimer) progressTimer = window.setInterval(renderProgressDetail, 1000);
}
let progressStart = 0, progressDetail = '', progressTimer = 0;
function renderProgressDetail() {
  const d = $('progress-detail');
  d.hidden = !progressDetail;
  if (!progressDetail) return;
  const sec = Math.floor((performance.now() - progressStart) / 1000);
  d.textContent = `${progressDetail} · ${Math.floor(sec / 60)}:${String(sec % 60).padStart(2, '0')}`;
}
function hideProgress() {
  $('progress').hidden = true;
  if (progressTimer) { clearInterval(progressTimer); progressTimer = 0; }
}
// ------------------------------------------------------------------ run buttons

const meshId = () => {
  if (!st.mesh) return 0;
  let i = meshIds.get(st.mesh);
  if (!i) meshIds.set(st.mesh, (i = ++meshSeq));
  return i;
};
const activeSettings = () => plateSettings(st.settings, st.objects, st.plateSel, layout());
const simKey = () => `${meshId()}|${JSON.stringify(activeSettings())}`;
const resinKey = () => `${meshId()}|${JSON.stringify({ ...st.resin, printer: st.resin.printer.id, material: st.resin.material.id, layerExposures: st.resin.layerExposures?.length ?? 0 })}`;
/** Sensitivity and Optimize run at their own resolution, over the ticked settings. */
const searchKey = () => `${meshId()}|${JSON.stringify(optSettings(activeSettings()))}|${[...st.paramsOn].sort().join()}`;
const canRetry = (key: string) => !st.busy && !!st.mesh && st.optState !== 'applied' && lastRun.opt === key;

/** The next-step button's face in each mode: Optimize (FDM) or Auto-fix (resin). */
const NEXT_STEP = {
  fdm: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1.5l1.6 4.9 4.9 1.6-4.9 1.6L8 14.5l-1.6-4.9L1.5 8l4.9-1.6z"/></svg>Optimize',
  resin: '<svg class="ico" viewBox="0 0 16 16" aria-hidden="true"><path d="M10.5 1.5a4 4 0 0 0-3.8 5.2L1.8 11.6a1.4 1.4 0 0 0 2 2l4.9-4.9a4 4 0 0 0 5.2-3.8l-2.3 2.3-2-.6-.6-2z"/></svg>Auto-fix',
};
/**
 * Simulate is the filled button until its result is up to date; then the next step is: Optimize in FDM, Auto-fix
 * in resin (one button, as each works in its own mode only). A button whose last run still holds is disabled and
 * says so.
 */
function updateRunButtons() {
  if (!runButtonsReady) return;
  const sim = $('btn-sim') as HTMLButtonElement, sens = $('btn-sens') as HTMLButtonElement, opt = $('btn-opt') as HTMLButtonElement;
  if (opt.dataset.mode !== st.mode) { opt.innerHTML = NEXT_STEP[st.mode]; opt.dataset.mode = st.mode; }
  const sk = searchKey();
  // Both tabs share the ticks. Keep the banner and the retry control in
  // sync even when only a checkbox or a sidebar field was updated.
  document.querySelectorAll<HTMLElement>('[data-opt-extra]').forEach(el => {
    el.hidden = !canRetry(sk);
  });
  const simDone = !!st.result && lastRun.sim === simKey();
  const sensDone = !!st.sens && lastRun.sens === sk;
  const optApplied = lastRun.applied === sk;
  const optDone = (!!st.opt && lastRun.opt === sk) || optApplied;
  const off = st.busy || !st.mesh;
  if (st.mode === 'resin') {
    const done = !!st.resinRun && lastRun.resin === resinKey();
    sim.disabled = off || done;
    sim.classList.toggle('primary', !done); sim.classList.toggle('done', done);
    sim.title = !st.mesh ? 'Load a model or pick a sample part first' : done ? 'Up to date: nothing has changed since the last simulation' : 'Slice the print into layers and check each one';
    sens.disabled = true; sens.classList.remove('done', 'primary'); sens.title = 'Not in resin mode yet';
    const n = done && st.resinRun ? fixableCount(st.resinRun) : 0;
    opt.disabled = off || !done || !n || !!st.fix;
    opt.classList.toggle('primary', done && n > 0 && !st.fix); opt.classList.toggle('done', !!st.fix);
    opt.title = !done ? 'Simulate first: auto-fix works on what the check finds' : st.fix ? 'Done: the Fixes tab has what was added and cut, and how each issue fared'
      : n ? `Add supports under the islands and overhangs and drill vents into the cups and traps (${n} issue${n === 1 ? '' : 's'}), then check the print again` : 'Nothing to fix';
    return;
  }
  sim.disabled = off || simDone;
  sens.disabled = off || sensDone;
  opt.disabled = off || optDone;
  sim.classList.toggle('primary', !simDone);
  opt.classList.toggle('primary', simDone && !optDone);
  sim.classList.toggle('done', simDone);
  sens.classList.toggle('done', sensDone);
  opt.classList.toggle('done', optDone);
  const noModel = 'Load a model or pick a sample part first';
  sim.title = !st.mesh ? noModel : simDone ? 'Up to date: nothing has changed since the last simulation' : 'Simulate the print with these settings: where it lifts on the bed, and how it distorts after removal';
  sens.title = !st.mesh ? noModel : sensDone ? 'Up to date: the Sensitivity tab has the sweep for these settings' : 'Try each ticked setting at both ends of its range, to see which ones change warping the most for this part';
  opt.title = !st.mesh ? noModel : optApplied ? 'These are the optimizer’s suggested settings' : optDone ? 'Up to date: the Optimizer tab has the search for these settings' : 'Search the ticked settings for the least warping';
}

function setBusy(b: boolean) {
  st.busy = b;
  updateRunButtons();
  viewer.setBusy(b);
  if (!b) hideProgress();
}
/** Lets the browser paint (the overlay) before a long synchronous step. */
const nextFrame = () => new Promise<void>((r) => requestAnimationFrame(() => setTimeout(r, 0)));
let resinAbort: AbortController | null = null;
$('btn-cancel').onclick = () => { if (resinAbort) { resinAbort.abort(); resinAbort = null; } else cancel(); setBusy(false); };

async function simulate() {
  if (st.mode === 'resin') return simulateResin();
  if (!st.mesh || st.busy) return;
  setBusy(true);
  showProgress('Starting', 0);
  st.simRemoval = null;
  const key = simKey();
  // When to take it off: a second run beside the main one, in the pool, trying each bed temperature
  // at removal. The main result keeps the calibration's removal temperature.
  const settings = activeSettings(), temps = removalTemps(settings);
  let sweepF = 0, mainDone = false;
  const sweepStage = 'Working out when to take it off';
  const sweep = temps.length < 2 ? Promise.resolve(null)
    : poolCall({ type: 'sweep', mesh: st.mesh, settings, temps }, (f) => { sweepF = f; if (mainDone) showProgress(sweepStage, f); })
      .then((m) => (m.type === 'sweep' && m.points?.length ? removalAdvice(m.points, settings) : null))
      .catch(() => null); // a failed or cancelled sweep leaves the result without the advice
  try {
    const m = await call({ type: 'simulate', mesh: st.mesh, settings });
    if (m.type !== 'simulate') return;
    st.result = m.result;
    st.stale = false;
    lastRun.sim = key;
    viewer.setResult(m.result, st.mesh);
    if (viewer.mode === 'model') viewer.mode = 'onbed';
    if (m.result.metrics.offBed && isWarpMode(viewer.mode)) viewer.mode = 'bed';
    if (viewer.mode === 'bed') viewer.viewFromBelow();
    viewer.refresh();
    renderViewControls();
    renderMetrics();
    renderTabs();
    mainDone = true;
    showProgress(sweepStage, sweepF);
    const advice = await sweep;
    if (st.result === m.result) { st.simRemoval = advice; renderTabs(); }
  } catch (e) {
    if ((e as Error).message !== 'Cancelled') alert(`Simulation failed: ${(e as Error).message}`);
  } finally { poolStop(); setBusy(false); }
}

/** The plate mesh as slicer input, with per-triangle z ranges, kept per mesh for the Issues view. */
const resinTris = new WeakMap<MeshData, { t: Tris; zr: ReturnType<typeof zRanges> }>();
function trisOf(m: MeshData) {
  let v = resinTris.get(m);
  if (!v) { const t: Tris = { P: m.positions, I: m.indices }; resinTris.set(m, (v = { t, zr: zRanges(t) })); }
  return v;
}

/** Resin: slices every layer at the analysis pixel on the worker pool and checks it, then shows the worst issue. */
async function simulateResin() {
  if (!st.mesh || st.busy) return;
  const s = st.resin, mesh = st.mesh, key = resinKey();
  stopCurl();
  viewer.setResult(null);
  const sl = slicedOnPlate();
  // the printer's pixel, but no finer than 50 µm unless asked: finer finds nothing new for supports and costs time
  const px = sl ? (sl.model.file.px + sl.model.file.py) / 2 : (s.printer.pixelUm[0] + s.printer.pixelUm[1]) / 2000;
  const pitch = s.pitch > 0 ? s.pitch : Math.max(0.05, px), reach = overhangReach(s);
  // a sliced file: its own layers, decoded onto a grid in the file's coordinates, shown where its part now is
  const gFile = sl ? fileGrid(sl.model, pitch) : null;
  const g: Grid = gFile && sl ? { ...gFile, origin: [gFile.origin[0] + sl.off[0], gFile.origin[1] + sl.off[1]], z0: gFile.z0 + sl.off[2] } : gridFor(trisOf(mesh).t, pitch, s.layerHeight);
  setBusy(true);
  showProgress('Checking each layer', 0);
  resinAbort = new AbortController();
  try {
    const gaps = gapLayers(s, g.nLayers), prog = (f: number) => showProgress('Checking each layer', f);
    // the drain holes placed by hand are part of the print from the start
    const user = userGeom(), ug = user.cut.length ? user : null;
    const facts = gFile && sl
      ? await scanWith({ file: sl.model.file }, gFile, reach / pitch, gaps, ug && moveGeom(ug, -sl.off[0], -sl.off[1], -sl.off[2]), prog, resinAbort.signal)
      : await scanWith({ mesh }, g, reach / pitch, gaps, ug, prog, resinAbort.signal);
    if (mesh !== st.mesh) return;
    st.resinFile = gFile && sl ? { grid: gFile, src: allLayers(sl.model.file), cache: new Map() } : null;
    st.resinRun = resinRun(facts, g, s, reach, gaps);
    st.resinFacts = facts;
    st.resinOff = sl ? sl.off : [0, 0, 0];
    dropFix();
    // the whole print, its issues seen through it
    st.resinLayer = g.nLayers - 1;
    lastRun.resin = key;
    st.stale = false;
    // the issues painted on the part, as a slicer shades overhangs, seen through it
    viewer.mode = 'layer';
    viewer.seeThrough = true;
    showResinLayer();
    if (s.curl) startCurl(mesh, s);
    await waitPaint(resinAbort.signal);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') alert(`Resin simulation failed: ${(e as Error).message}`);
  } finally {
    resinAbort = null;
    setBusy(false);
    renderViewControls(); renderMetrics(); renderTabs();
  }
}
const SEE_NOTE = 'Seen through the part: the issues inside it show';
/** Issues drawn on the part, painted or as solids of their shape; the others (jumps) are marked with dots. */
const PAINTED = new Set(['island', 'overhang', 'cup', 'trap', 'gap', 'weak']);

/**
 * The painted part of each run, per mesh and per "minor issues too": worked out once (it slices the issue layers
 * again), then kept.
 */
const paintOf = new WeakMap<ResinRun, Map<string, Painted>>();
let painting: { key: string; run: ResinRun; sig: { cancelled: boolean }; done: Promise<void> } | null = null;
/** while Simulate or auto-fix waits for the painting: its progress bar */
let paintHook: ((f: number) => void) | null = null;
const paintIds = new WeakMap<MeshData, number>();
let paintSeq = 0;
/**
 * Run r's issues painted on the part, drawn in the view: at once when worked out already, else once they are
 * (`progress` gets the fraction done meanwhile). Returns whether it was ready.
 */
function drawPaint(r: ResinRun, progress: (f: number) => void) {
  const mesh = st.mesh!;
  const k = `${paintIds.get(mesh) ?? (paintIds.set(mesh, ++paintSeq), paintSeq)}|${+st.allIssues}`;
  const have = paintOf.get(r)?.get(k);
  if (have) { viewer.setPaint(mesh, have.tri, PAINT_COLORS, have.voids); return true; }
  viewer.setPaint(null, null);
  if (painting?.key === k && painting.run === r) return false;
  if (painting) painting.sig.cancelled = true;
  const sig = { cancelled: false };
  progress(0);
  const done: Promise<void> = paintMesh(mesh, r, layerSource(r), st.allIssues, (f) => { progress(f); paintHook?.(f); }, sig)
    .then((cls) => {
      if (sig.cancelled) return;
      painting = null;
      let m = paintOf.get(r);
      if (!m) paintOf.set(r, (m = new Map()));
      m.set(k, cls);
      if (viewer.mode === 'layer' && shownRun() === r && st.mesh === mesh) showResinLayer();
    })
    .catch((e) => { painting = null; console.error(e); });
  painting = { key: k, run: r, sig, done };
  return false;
}
/**
 * Waits for the painting under way (if any), its progress on the progress bar, so the results show once their
 * issues are drawn. Cancel stops it (the view is then drawn unpainted, and paints when next shown).
 */
async function waitPaint(signal: AbortSignal) {
  const p = painting;
  if (!p) return;
  const stop = () => { p.sig.cancelled = true; if (painting === p) painting = null; };
  signal.addEventListener('abort', stop);
  hideProgress(); // a fresh bar: the last step's ended full
  showProgress('Drawing the issues on the part', 0);
  paintHook = (f) => showProgress('Drawing the issues on the part', f);
  try { await p.done; } finally { paintHook = null; signal.removeEventListener('abort', stop); }
}
/** The Issues view's legend: the painted classes, the cut face's colours while the part is cut, and auto-fix's. */
function issuesLegend(cut: boolean) {
  const L = LAYER_LEGEND.items, P = PAINT_LEGEND.items;
  return {
    title: 'Issues', kind: 'status' as const,
    items: [
      ...(cut ? [{ color: L[0].color, label: 'Cut face: cured, held from below' }] : []),
      L[2], L[1], L[3], L[4],
      { color: P[4].color, label: 'Gap fills in: the short gap under a face, which cures shut' },
      ...(cut ? [{ color: L[5].color, label: 'Gap fills in, on the cut face' }] : []),
      { color: ISSUE_COLORS.weak, label: 'Weak spot: a support tip or neck the peel may break, round its narrowest section' },
      ...(fixShown() ? FIX_LAYER_LEGEND.items.slice(-2) : userGeom().cut.length ? [HOLES_LEGEND_ITEM] : []),
    ],
  };
}

/**
 * Issues: the part with its issues painted on it, cut away above the layer chosen with the cut face coloured by
 * issue (the top layer: the whole part, uncut). Peel load: each layer coloured by its peel load.
 */
function showResinLayer() {
  const r = shownRun();
  showFixShapes();
  if (!r || !st.mesh || !isLayerView()) { viewer.setPaint(null, null); viewer.setLayerOverlay(null); viewer.setMarkers([]); viewer.refresh(); return; }
  const peel = viewer.mode === 'peel';
  const g = r.grid, k = Math.max(0, Math.min(g.nLayers - 1, st.resinLayer)), cut = peel || k < g.nLayers - 1;
  let paintNote = '';
  if (peel) viewer.setPaint(null, null);
  else if (!drawPaint(r, (f) => { if (viewer.mode === 'layer') renderLegend({ ...issuesLegend(cut), note: `Painting the issues on the part… ${Math.round(100 * f)}%` }); })) paintNote = 'Painting the issues on the part…';
  if (cut) {
    let fixPx: { add: Runs | null; cut: Runs | null } | null = null;
    if (fixShown()) {
      const fl = fixLayer(geomOf(st.fix!.r.fixes), g, k), base = baseSource(g)(k);
      fixPx = { add: fl.add, cut: fl.cut ? runsOp(fl.cut, base, 'and') : null };
    }
    const img = layerImage(layerSource(r), r, k, peel ? 'peel' : 'issues', fixPx, st.allIssues);
    viewer.setLayerOverlay({ rgba: img.rgba, w: img.w, h: img.h, origin: g.origin, size: img.size, z: g.z0 + (k + 1) * g.layerHeight });
  } else { viewer.setLayerOverlay(null); viewer.setClipZ(null); }
  // Peel load: the narrowest sections of the weak spots on this layer; Issues: the jumps on it (the other issues are
  // drawn as their shapes)
  const marks = peel
    ? r.loads.weak.filter((w) => issueSpans(w, k)).map((w) => ({ at: w.neckAt, color: ISSUE_COLORS.weak }))
    : issueList(r, st.allIssues).flatMap((i) => (i.kind !== 'bond' && !PAINTED.has(i.kind) && issueSpans(i, k) ? [{ at: i.at, color: ISSUE_COLORS[i.kind] }] : []));
  viewer.setMarkers(marks, Math.max(0.4, Math.max(g.nx, g.ny) * g.pitch / 120));
  viewer.refresh();
  if (peel) { renderLegend(PEEL_LEGEND); return; }
  const lg = issuesLegend(cut), note = [viewer.seeThrough ? SEE_NOTE : '', paintNote].filter(Boolean).join(' · ');
  renderLegend(note ? { ...lg, note } : lg);
}
/** The fix shapes in the view while the fixed print is shown. */
function showFixShapes() {
  if (!fixShown() || st.mode !== 'resin') { viewer.setFixes(null, null); return; }
  const g = geomOf(st.fix!.r.fixes);
  viewer.setFixes(shapesTris(g.add, 16), shapesTris(g.cut, 24));
}
/** The drain holes placed by hand on the parts of the plate shown, as cuts in its coordinates. */
function userGeom(): FixGeom {
  if (st.mode !== 'resin') return noGeom();
  const L = layout(), [ox, oy] = plateOrigin(st.plateSel, L);
  return { add: [], cut: st.objects.filter((o) => placement(o, L).plate === st.plateSel).flatMap((o) => holeRods(o, o.x - ox, o.y - oy, o.lift ?? 0)) };
}
/** The fixes with the drain holes placed by hand added. */
function withUser(f: FixGeom | null): FixGeom | null {
  const u = userGeom();
  return u.cut.length ? { add: f?.add ?? [], cut: [...(f?.cut ?? []), ...u.cut] } : f;
}
/** The part's layers on plate grid g as checked: its own, with the drain holes placed by hand cut out. */
function baseSource(g: Grid): (k: number) => Runs {
  return fixedSource(ownSource(g), userGeom(), g);
}
/** The part's own layers on plate grid g: the sliced file's own image (a few kept), or the mesh sliced again. */
function ownSource(g: Grid): (k: number) => Runs {
  const fs = st.resinFile;
  if (fs) {
    // the file's layers are decoded in its own mm: g moved back by the offset (the fixed print's grid can be larger)
    const o = st.resinOff, gf: Grid = { ...g, origin: [g.origin[0] - o[0], g.origin[1] - o[1]], z0: g.z0 - o[2] };
    const gk = `${gf.origin.join(',')}|${gf.nx}|${gf.ny}`;
    return (k) => {
      const key = `${gk}|${k}`;
      let R = fs.cache.get(key);
      if (!R) {
        R = toGrid(decodeLayer(fs.src, k), fs.src.map, gf);
        fs.cache.set(key, R);
        if (fs.cache.size > 64) fs.cache.delete(fs.cache.keys().next().value!);
      }
      return R;
    };
  }
  const { t, zr } = trisOf(st.mesh!);
  return (k) => sliceOne(t, zr, g, k);
}
/** Where the Issues view gets a layer of run r: the part's own, with the fixes drawn in for the fixed print. */
function layerSource(r: ResinRun): (k: number) => Runs {
  const base = baseSource(r.grid);
  return st.fix && r === st.fix.r.after ? fixedSource(base, geomOf(st.fix.r.fixes), r.grid) : base;
}
/** The sliced file's part and how far it now sits from where the file put it, when its own layers apply. */
function slicedOnPlate() {
  const sl = st.sliced;
  if (!sl || st.mode !== 'resin') return null;
  const L = layout(), on = st.objects.filter((o) => placement(o, L).plate === st.plateSel);
  const o = on.find((q) => q.id === sl.objId);
  if (!o || on.length !== 1 || !isIdentity(o.rot)) return null;
  const [ox, oy] = plateOrigin(st.plateSel, L);
  return { model: sl.model, off: [o.x - ox - sl.centre[0], o.y - oy - sl.centre[1], -sl.minZ] as [number, number, number] };
}
/** Forgets the auto-fix (the model or settings changed, or the user discarded it). */
function dropFix() {
  if (!st.fix) return;
  st.fix = null; st.fixDirty = false;
  if (st.resinTab === 'fixes') st.resinTab = 'summary';
  viewer.setFixes(null, null);
}
/** Auto-fix's layers: the pool, on the mesh or the sliced file (its layers are in the file's mm: grids and fixes move by the offset). */
function fixEnv(input: LayerInput): FixEnv {
  const s = st.resin, reach = overhangReach(s), o = st.resinOff, file = 'file' in input;
  const g2 = (g: Grid): Grid => (file ? { ...g, origin: [g.origin[0] - o[0], g.origin[1] - o[1]], z0: g.z0 - o[2] } : g);
  const f2 = (f: ReturnType<typeof geomOf>) => { const h = withUser(f)!; return file ? moveGeom(h, -o[0], -o[1], -o[2]) : h; };
  // the faces marked to face the plate, where supports are welcome (a sliced file has no marks)
  const L = layout(), marks = !file && st.mesh ? plateMarks(st.objects, st.plateSel, L, st.mesh.parts, (q) => q.toPlate) : [];
  const prefer = marks.length && st.mesh ? markedSpots(st.mesh, marks) ?? undefined : undefined;
  return {
    s, reach, prefer,
    scan: (g, fix, gaps, prog, only) => scanWith(input, g2(g), reach / g.pitch, gaps, f2(fix), prog, resinAbort?.signal, only),
    layers: (g, fix, ks) => layersWith(input, g2(g), ks, f2(fix), resinAbort?.signal),
    columns: (g, fix, q) => {
      if (file) { q = q.slice(); for (let i = 0; i < q.length; i += QSTRIDE) { q[i] -= o[0]; q[i + 1] -= o[1]; } }
      return columnsWith(input, g2(g), q, f2(fix), resinAbort?.signal);
    },
  };
}
/** Runs auto-fix on the last resin run and shows the fixed print. */
async function runAutoFix() {
  const run = st.resinRun, facts = st.resinFacts;
  if (!run || !facts || st.busy || st.fix || !st.mesh) return;
  const sl = slicedOnPlate();
  const input: LayerInput = st.resinFile && sl ? { file: sl.model.file } : { mesh: st.mesh };
  setBusy(true);
  showProgress('Auto-fix', 0);
  resinAbort = new AbortController();
  try {
    const r = await autoFix(fixEnv(input), run.grid, run, facts, (t, f) => showProgress(`Auto-fix · ${t}`, f));
    if (run !== st.resinRun) return;
    st.fix = { r, input, g0: run.grid }; st.fixShow = 'after'; st.fixDirty = false; st.resinTab = 'fixes'; st.fixView = newFixView();
    // the fixed print, with what is left painted on it
    viewer.mode = 'layer'; st.resinLayer = r.after.grid.nLayers - 1;
    showResinLayer();
    await waitPaint(resinAbort.signal);
  } catch (e) {
    if ((e as Error).name !== 'AbortError') alert(`Auto-fix failed: ${(e as Error).message}`);
  } finally {
    resinAbort = null;
    setBusy(false);
    renderViewControls(); renderMetrics(); renderTabs();
  }
}
/** Checks the print again with only the fixes switched on. */
async function recheckFixes() {
  const fx = st.fix;
  if (!fx || st.busy) return;
  setBusy(true);
  showProgress('Checking the fixed print', 0);
  resinAbort = new AbortController();
  try {
    const r = await recheck(fixEnv(fx.input), fx.g0, fx.r, (f) => showProgress('Checking the fixed print', f));
    if (st.fix !== fx) return;
    fx.r = r; st.fixDirty = false; st.fixShow = 'after';
    showResinLayer();
  } catch (e) {
    if ((e as Error).name !== 'AbortError') alert(`Check failed: ${(e as Error).message}`);
  } finally {
    resinAbort = null;
    setBusy(false);
    renderViewControls(); renderMetrics(); renderTabs();
  }
}
// ------------------------------------------------------------------ Export

/** The Export box: shown, the file type, and the changes switched off (all are on unless unticked). */
let expOpen = false;
let expFmt: 'stl' | '3mf' = 'stl';
const expOff = new Set<string>();
interface ExpItem { key: string; label: string; hint?: string; off?: string }
type FixWhat = 'support' | 'raft' | 'holes' | 'fill';
const fixGroup = (w: string): FixWhat => (w === 'support' ? 'support' : w === 'raft' ? 'raft' : w === 'fill' ? 'fill' : 'holes');

/** What the plate shown has that the loaded file did not, each a change that can be left out of the export. */
function exportItems(): ExpItem[] {
  const L = layout(), on = st.objects.filter((o) => placement(o, L).plate === st.plateSel), sliced = slicedSave();
  const items: ExpItem[] = [];
  if (on.length > 1) for (const o of on) items.push({ key: `part:${o.id}`, label: esc(o.name) });
  if (!sliced && on.some((o) => !isIdentity(o.rot))) items.push({ key: 'turn', label: on.length > 1 ? 'Parts turned from the file' : 'Turned from the file', hint: 'Untick to save as the file had it, sitting on the plate where it is now.' });
  const lift = st.mode === 'resin' && !sliced ? Math.max(0, ...on.map((o) => o.lift ?? 0)) : 0;
  if (lift > 0) items.push({ key: 'lift', label: `Raised ${+lift.toFixed(2)} mm off the plate` });
  if (st.mode === 'resin') {
    const hol = on.filter((o) => o.hollow?.inner), nh = on.reduce((n, o) => n + (o.holes?.length ?? 0), 0);
    if (hol.length && !sliced) { const w = [...new Set(hol.map((o) => o.hollow!.wall))]; items.push({ key: 'hollow', label: `Hollowed (walls ${w.join(', ')} mm)` }); }
    if (nh) items.push({ key: 'myholes', label: `Drain holes you placed (${nh})` });
  }
  const fx = st.fix;
  if (fx) {
    // the fixes were made for the part as turned and raised: without those they would be in the wrong place
    const moved = items.some((x) => (x.key === 'turn' || x.key === 'lift') && expOff.has(x.key));
    const n = { support: 0, raft: 0, holes: 0, fill: 0 }, offInTab = fx.r.fixes.filter((f) => !f.on).length;
    for (const f of fx.r.fixes) if (f.on) n[fixGroup(f.what)]++;
    const why = moved ? 'made for the part as turned and raised' : undefined;
    if (n.support) items.push({ key: 'support', label: `Supports from Auto-fix (${n.support.toLocaleString()})`, off: why });
    if (n.raft) items.push({ key: 'raft', label: 'Raft from Auto-fix', off: why });
    if (n.holes) items.push({ key: 'holes', label: `Vent and drain holes (${n.holes})`, off: why });
    if (n.fill) items.push({ key: 'fill', label: `Suction cups filled in (${n.fill})`, off: why });
    if (offInTab) items.push({ key: '', label: '', hint: `${offInTab} fix${offInTab === 1 ? ' is' : 'es are'} switched off in the Fixes tab and stay out.` });
  }
  return items;
}
const expOn = (it: ExpItem) => !it.off && !expOff.has(it.key);

/** Whether the plate is saved as the sliced file with changes drawn into its layers. */
function slicedSave() {
  return !!slicedOnPlate() && (st.fix ? 'file' in st.fix.input : userGeom().cut.length > 0);
}
function exportHtml() {
  const items = exportItems(), sliced = slicedSave() ? st.sliced!.model.file : null;
  const rows = items.map((it) => it.key
    ? `<label class="exp-row${it.off ? ' muted' : ''}" ${it.hint ? `title="${it.hint}"` : ''}><input type="checkbox" data-exp="${it.key}" ${expOn(it) ? 'checked' : ''} ${it.off ? 'disabled' : ''}> ${it.label}${it.off ? ` <span class="muted">(${it.off})</span>` : ''}</label>`
    : `<div class="note">${it.hint}</div>`).join('');
  return `<div class="orient">
    <div class="orient-title"><b>Export</b> <span class="muted">${st.plates > 1 ? `plate ${st.plateSel + 1}, ` : ''}as it is now</span></div>
    ${items.some((it) => it.key) ? `<div class="note">Everything below goes in; untick what to leave out.</div>${rows}` : `<div class="note">Nothing changed from the file: the part${st.objects.length > 1 ? 's' : ''} as loaded, placed on the plate.</div>${rows}`}
    ${sliced ? `<div class="note">Saved as .${slicedExportExtension(sliced.codec, st.modelName || 'part')}, the sliced file's own format, with the fixes drawn into its layers.</div>`
      : `<div class="orient-row tight"><label class="exp-row"><input type="radio" name="exp-fmt" value="stl" ${expFmt === 'stl' ? 'checked' : ''}> STL</label><label class="exp-row"><input type="radio" name="exp-fmt" value="3mf" ${expFmt === '3mf' ? 'checked' : ''}> 3MF</label></div>
    <div class="note">${expFmt === 'stl' ? `One STL with every part${st.fix ? ' and support' : ''} in it.` : `A 3MF with each part${st.fix ? ", and each part's supports," : ''} as its own object, where it sits on the plate.`}</div>`}
    <div class="file-row"><button id="exp-save" class="primary">Save…</button><button id="exp-close" class="link">Close</button></div>
  </div>`;
}
function wireExport(host: HTMLElement) {
  host.querySelectorAll<HTMLInputElement>('input[data-exp]').forEach((cb) => {
    cb.onchange = () => { if (cb.checked) expOff.delete(cb.dataset.exp!); else expOff.add(cb.dataset.exp!); renderSidebar(); };
  });
  host.querySelectorAll<HTMLInputElement>('input[name="exp-fmt"]').forEach((r) => { r.onchange = () => { expFmt = r.value as 'stl' | '3mf'; renderSidebar(); }; });
  const sv = host.querySelector<HTMLButtonElement>('#exp-save');
  if (sv) sv.onclick = () => void exportPlate();
  const cl = host.querySelector<HTMLButtonElement>('#exp-close');
  if (cl) cl.onclick = () => { expOpen = false; renderSidebar(); };
}
/** Opens the Export box and brings it into view. */
function openExport() {
  expOpen = true;
  renderSidebar();
  document.getElementById('exp-save')?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
}

/** Saves the plate shown, with the changes that are ticked: STL or 3MF, or a sliced file in its own format. */
async function exportPlate() {
  if (st.busy || !st.objects.length) return;
  const items = exportItems(), isOn = (k: string) => { const it = items.find((x) => x.key === k); return !it || expOn(it); };
  const L = layout(), [ox, oy] = plateOrigin(st.plateSel, L), fx = st.fix;
  const on = st.objects.filter((o) => placement(o, L).plate === st.plateSel);
  const fixes = fx ? fx.r.fixes.filter((f) => f.on && isOn(fixGroup(f.what))) : [];
  const name = (st.modelName || 'part').replace(/\.[^.]+$/, '') || 'part', tag = fixes.length ? 'fixed' : 'warpsim';
  setBusy(true);
  showProgress('Saving', null, false);
  try {
    await nextFrame();
    let out: { blob: Blob; name: string; note?: string };
    const sl = slicedOnPlate();
    if (sl && slicedSave()) {
      const o = sl.off, g = geomOf(fixes), mine = isOn('myholes') ? userGeom().cut : [];
      out = await saveFixed(fx && 'file' in fx.input ? fx.input : { file: sl.model.file }, moveGeom({ add: g.add, cut: [...g.cut, ...mine] }, -o[0], -o[1], -o[2]), st.modelName || 'part', (f) => showProgress('Saving', f, false));
    } else {
      const resin = st.mode === 'resin';
      const cut: Shape[] = [];
      const parts = on.filter((o) => isOn(`part:${o.id}`)).map((o) => {
        // the part as saved: turned or as in the file (at its scale either way); its hollow and holes go with it
        const v: SceneObject = isOn('turn') ? o : { ...o, rot: IDENTITY, mesh: toObject(scaledBase(o), o.id, o.name).mesh };
        const dx = o.x - ox, dy = o.y - oy, dz = resin && isOn('lift') ? (o.lift ?? 0) : 0;
        const cav = resin && isOn('hollow') ? cavityMesh(v) : null;
        if (resin && isOn('myholes')) cut.push(...holeRods(v, dx, dy, dz));
        // the cavity's surface facing out of it: the solid cut away
        return { o, name: o.name, tris: meshSoup(v.mesh, dx, dy, dz), add: [] as Shape[], cavity: cav ? meshSoup({ positions: cav.positions, indices: flipTris(cav.indices) }, dx, dy, dz) : undefined };
      });
      // each added fix goes with the part it was made for: the one nearest the issue it answers
      for (const f of fixes) {
        if (f.op === 'cut') { cut.push(...f.shapes); continue; }
        const [x, y] = f.for.at, d = (o: SceneObject) => Math.hypot(Math.max(0, Math.abs(x - (o.x - ox)) - o.half[0]), Math.max(0, Math.abs(y - (o.y - oy)) - o.half[1]));
        const own = on.reduce((b, o) => (d(o) < d(b) ? o : b), on[0]);
        parts.find((p) => p.o === own)?.add.push(...f.shapes);
      }
      if (!parts.length) { alert('Nothing to save: every part is unticked.'); return; }
      const r = fixes.length || cut.length || parts.some((p) => p.cavity) ? await fixedPieces(parts, cut) : { pieces: parts.map((p): Piece => ({ name: p.name, tris: p.tris })) };
      const bytes = expFmt === '3mf' ? threeMfBytes(r.pieces) : piecesStl(r.pieces);
      out = { blob: new Blob([bytes as BlobPart], { type: expFmt === '3mf' ? 'model/3mf' : 'model/stl' }), name: `${name}-${tag}.${expFmt}`, note: r.note };
    }
    const a = document.createElement('a');
    a.href = URL.createObjectURL(out.blob);
    a.download = out.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
    if (out.note) alert(out.note);
  } catch (e) {
    alert(`Could not save: ${(e as Error).message}`);
  } finally { setBusy(false); }
}
/** Triangle indices facing the other way. */
function flipTris(I: Uint32Array) {
  const J = I.slice();
  for (let t = 0; t < J.length; t += 3) { J[t + 1] = I[t + 2]; J[t + 2] = I[t + 1]; }
  return J;
}
/** Jumps the Issues view to height z. */
function goToZ(z: number) {
  const r = shownRun();
  if (!r) return;
  st.resinLayer = Math.max(0, Math.min(r.grid.nLayers - 1, Math.round((z - r.grid.z0) / r.grid.layerHeight - 0.5)));
  if (!isLayerView()) viewer.mode = 'layer';
  showResinLayer(); renderViewControls();
}
let layerFrame = 0;
/** showResinLayer at most once a frame, for the slider. */
function showResinLayerSoon() {
  if (layerFrame) return;
  layerFrame = requestAnimationFrame(() => { layerFrame = 0; showResinLayer(); });
}

function activeParams(): ParamSpec[] {
  return defaultParams(activeSettings()).filter((p) => st.paramsOn.has(p.key));
}

async function runSensitivity() {
  if (!st.mesh || st.busy) return;
  setBusy(true);
  const params = activeParams(), key = searchKey();
  const sensNote = `Tries each setting at both ends of its range, ${POOL_SIZE > 1 ? `${POOL_SIZE} simulations at a time` : 'one simulation at a time'}: up to a minute or two for a large part.`;
  showProgress('Sensitivity sweep', 0, true, { detail: 'Starting', note: sensNote });
  try {
    const m = await sensitivity(optContext(st.mesh, st.settings.calib.creepSubsteps), optSettings(activeSettings()), params, (f, detail) => showProgress('Sensitivity sweep', f, true, { detail, note: sensNote }));
    st.sens = { baseline: m.baseline, entries: m.entries };
    lastRun.sens = key;
    pickers.sens.open = false;
    showTab('sens');
  } catch (e) {
    if ((e as Error).message !== 'Cancelled') alert(`Sensitivity sweep failed: ${(e as Error).message}`);
  } finally { poolStop(); setBusy(false); }
}

async function runOptimize() {
  if (!st.mesh || st.busy) return;
  setBusy(true);
  const key = searchKey();
  const optNote = 'This takes a few minutes. Large or tall parts take longest; you can keep using your computer meanwhile.';
  showProgress('Optimising', 0, true, { detail: 'Starting', note: optNote });
  try {
    st.opt = await optimize(optContext(st.mesh, st.settings.calib.creepSubsteps), optSettings(activeSettings()), activeParams(), OPT_MAX_EVALS, (f, detail) => showProgress('Optimising', f, true, { detail, note: optNote }));
    st.optState = 'new';
    lastRun.opt = key;
    pickers.opt.open = false;
    showTab('opt');
    renderOptBanner();
  } catch (e) {
    if ((e as Error).message !== 'Cancelled') alert(`Optimisation failed: ${(e as Error).message}`);
  } finally { poolStop(); setBusy(false); }
}
/** Switches between FDM and resin: the sidebar, results and views change; the loaded parts stay. */
function setMode(m: State['mode']) {
  if (st.busy || m === st.mode) return;
  endPickModes(false);
  st.mode = m;
  try { localStorage.setItem(MODE_KEY, m); } catch { /* private mode */ }
  showMode();
  updateBed();
  sceneChanged();
}
function showMode() {
  for (const id of ['fdm', 'resin'] as const) {
    const b = $(`mode-${id}`);
    b.classList.toggle('active', st.mode === id);
    b.setAttribute('aria-pressed', String(st.mode === id));
  }
  const resin = st.mode === 'resin';
  ($('report-print') as HTMLAnchorElement).href = issueUrl(resin ? 'resin-print-result.yml' : 'print-result.yml');
  $('drop-hint').textContent = resin ? 'Drop an STL, 3MF, OBJ or PLY with its supports, or a .goo / .sl1 slice, here' : 'Drop an STL, 3MF, OBJ or PLY here';
}
{
  const v = $('app-version') as HTMLAnchorElement;
  v.textContent = VERSION_LABEL;
  v.href = RELEASE_URL;
  v.title = `Release notes · ${VERSION_REPORT}`;
}
$('mode-fdm').onclick = () => setMode('fdm');
$('mode-resin').onclick = () => setMode('resin');
showMode();
$('btn-sim').onclick = simulate;
$('btn-sens').onclick = runSensitivity;
$('btn-opt').onclick = () => { if (st.mode === 'resin') void runAutoFix(); else void runOptimize(); };
runButtonsReady = true;
// Start over as if just opened: forget the saved printer / filament / process / plate and preset
// source, then reload. (The copy of the slicer's presets stays cached; it is data, not a setting.)
$('btn-reset').onclick = () => ($('reset-dialog') as HTMLDialogElement).showModal();
$('confirm-reset').onclick = () => {
  try { localStorage.removeItem(SEL_KEY); localStorage.removeItem(SLICER_KEY); localStorage.removeItem(LAYOUT_KEY); localStorage.removeItem(MODE_KEY); localStorage.removeItem(OVERLAY_KEY); localStorage.removeItem(SEE_KEY); } catch { /* private mode */ }
  location.reload();
};
setBusy(false);

// ------------------------------------------------------------------ model loading

async function loadFile(file: File) {
  if (st.busy) return;
  if (isSlicedName(file.name)) { void loadSlicedFile(file); return; }
  const why = unreadableReason(file.name);
  if (why) { alert(`Could not open ${file.name}: ${why}`); return; }
  showProgress(`Loading ${file.name}`, null, false);
  viewer.setBusy(true);
  try {
    await nextFrame();
    const lm = await loadModelFile(file);
    forgetSliced();
    st.notes = [...lm.notes];
    if (lm.bambuConfig) applyBambuConfig(lm.bambuConfig, false, lm.configFrom);
    setScene(lm);
  } catch (e) {
    alert(`Could not load ${file.name}: ${(e as Error).message}`);
  } finally { viewer.setBusy(false); if (!st.busy) hideProgress(); }
}
/**
 * Opens a sliced resin file: reads its header and every layer once on the worker pool, rebuilds the print as a
 * mesh to show (and for curl), and takes the printer and exposure settings from the file. Switches to resin mode.
 */
async function loadSlicedFile(file: File) {
  if (st.busy) return;
  const label = `Reading ${file.name}`;
  showProgress(label, null, false);
  viewer.setBusy(true);
  st.busy = true;
  try {
    // let the progress show (but go on in a background tab, where frames do not come)
    await Promise.race([nextFrame(), new Promise((r) => setTimeout(r, 100))]);
    const f = parseSliced(await file.arrayBuffer(), file.name);
    const model = await openSliced(f, (x) => showProgress(label, x, false));
    if (st.mode !== 'resin') { st.mode = 'resin'; try { localStorage.setItem(MODE_KEY, 'resin'); } catch { /* private mode */ } showMode(); }
    applySlicedSettings(f);
    // the preview mesh's centre and bottom in the file's coordinates: toObject moves the part from there
    const p = model.mesh.positions, mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < p.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], p[i + c]); mx[c] = Math.max(mx[c], p[i + c]); }
    st.sliced = { model, objId: nextObjectId, centre: [(mn[0] + mx[0]) / 2, (mn[1] + mx[1]) / 2], minZ: mn[2] };
    const cell = Math.max(model.cell[0], model.cell[1]);
    st.notes = [
      `${esc(f.format)}${f.software ? ` from ${esc(f.software)}` : ''}${f.printer ? ` for ${esc(f.printer)}` : ''}: ${f.nLayers.toLocaleString()} layers of ${f.layerHeight} mm on ${(f.px * 1000).toFixed(1)} × ${(f.py * 1000).toFixed(1)} µm pixels${f.resinProfile ? `, resin profile "${esc(f.resinProfile)}"` : ''}. Each layer is checked from the file's own image; the part shown is rebuilt from the layers at ${cell.toFixed(2)} mm.`,
      ...f.notes.map(esc),
      'The file does not say how strong the light is or which resin is in the vat: check Resin and Light at the vat.',
    ];
    st.busy = false;
    setScene({ name: file.name, parts: [{ name: file.name, mesh: model.mesh }], plates: 1 });
  } catch (e) {
    alert(`Could not open ${file.name}: ${(e as Error).message}`);
  } finally { st.busy = false; viewer.setBusy(false); hideProgress(); }
}
/** Another model replaces a sliced file: its notes and its per-layer exposures go with it (its printer stays). */
function forgetSliced() {
  if (!st.sliced) return;
  st.sliced = null;
  st.notes = [];
  st.resin.layerExposures = null;
}
/** The printer and settings the sliced file was made with. */
function applySlicedSettings(f: SlicedFile) {
  const s = st.resin;
  const norm = (x: string) => x.toLowerCase().replace(/[^a-z0-9]/g, '');
  const W = f.nx * f.px, n = norm(f.printer);
  const known = n ? RESIN_PRINTERS.find((p) => (norm(p.name).includes(n) || n.includes(norm(p.name))) && Math.abs(p.build[0] - W) < 2) : undefined;
  s.printer = known ?? {
    id: 'file', name: `${f.printer || 'Printer'} (from the file)`, build: f.build, pixelUm: [f.px * 1000, f.py * 1000],
    release: f.settings.release ?? s.release, liftDistance: f.settings.liftDistance ?? s.liftDistance, liftSpeed: f.settings.liftSpeed ?? s.liftSpeed,
    source: 'Screen size and pixels from the sliced file. The file does not say how the vat lets go of a layer, so check Release',
  };
  s.release = s.printer.release;
  Object.assign(s, f.settings);
  s.layerExposures = f.exposures;
}
/** A sample part: most are built on the spot, a real model (3DBenchy) is fetched first. */
function loadSample(smp: (typeof SAMPLES)[number]) {
  const m = smp.make();
  if (!(m instanceof Promise)) { setMesh(m, smp.label); return; }
  if (st.busy) return;
  showProgress(`Loading ${smp.label}`, null, false);
  viewer.setBusy(true);
  m.then((mesh) => setMesh(mesh, smp.label))
    .catch((e) => alert(`Could not load ${smp.label}: ${(e as Error).message}`))
    .finally(() => { viewer.setBusy(false); if (!st.busy) hideProgress(); });
}
let nextObjectId = 1;
/** One part, centred on the first plate (samples). */
function setMesh(m: MeshData, name: string) {
  forgetSliced();
  setScene({ name, parts: [{ name, mesh: m }], plates: 1 });
}
/** Replaces everything on the plates with a loaded file's parts. */
function setScene(lm: Pick<LoadedModel, 'name' | 'parts' | 'plates' | 'layoutBed'>) {
  st.modelName = lm.name;
  st.plates = Math.max(1, lm.plates);
  const L = layout();
  const objs = lm.parts.map((p) => toObject(p.mesh, nextObjectId++, p.name, p.process));
  if (lm.layoutBed) {
    // a Bambu Studio project: parts are where the project put them, on its plates
    const b = lm.layoutBed;
    for (const o of objs) { o.x -= b.x0; o.y -= b.y0; }
    relayout(objs, { n: st.plates, w: b.w, d: b.d }, L);
    // parts the project assigns to a plate but that are not over it (unknown bed): centre them there
    lm.parts.forEach((p, i) => {
      if (p.plate !== undefined && p.plate < st.plates && placement(objs[i], L).plate !== p.plate) centreOnPlate([objs[i]], p.plate, L);
    });
  } else centreOnPlate(objs, 0, L);
  st.objects = objs;
  st.plateSel = Math.max(0, lm.parts.length ? Math.min(...objs.map((o) => placement(o, L).plate).filter((x) => x >= 0), st.plates - 1) : 0);
  if (!Number.isFinite(st.plateSel)) st.plateSel = 0;
  st.selId = null; st.orientMsg = '';
  setFaceMode(false);
  selectOnPlate();
  $('drop-hint').hidden = true;
  updateBed();
  sceneChanged(true);
}
/** After parts moved or another plate was selected: rebuild what gets simulated; old results no longer apply. */
let curlWorker: Worker | null = null;
/** Stops a curl run and forgets its result. */
function stopCurl() {
  curlWorker?.terminate();
  curlWorker = null;
  st.resinCurl = null; st.resinCurlF = null;
}
/** Works out curl in its own worker after the layer checks; the card and views fill in when it is done. */
function startCurl(mesh: MeshData, s: ResinSettings) {
  stopCurl();
  const w = new Worker(new URL('./resin/curlworker.ts', import.meta.url), { type: 'module' });
  curlWorker = w;
  st.resinCurlF = 0;
  let shown = 0;
  const done = () => { if (curlWorker === w) { w.terminate(); curlWorker = null; st.resinCurlF = null; } renderMetrics(); renderViewControls(); };
  w.onmessage = (ev: MessageEvent<CurlReply>) => {
    if (curlWorker !== w || mesh !== st.mesh) return;
    const m = ev.data;
    if (m.type === 'progress') { st.resinCurlF = m.f; if (m.f - shown >= 0.05) { shown = m.f; renderMetrics(); } return; }
    if (m.type === 'done' && m.result) {
      st.resinCurl = { result: m.result, sim: curlSimResult(m.result) };
      viewer.setResult(st.resinCurl.sim, mesh);
      showResinLayer();
    } else if (m.type === 'error') console.warn('Curl failed:', m.message);
    done();
  };
  w.onerror = (e) => { console.warn('Curl failed:', e.message); done(); };
  const positions = mesh.positions.slice(), indices = mesh.indices.slice();
  w.postMessage({ positions, indices, settings: s } satisfies CurlRequest, [positions.buffer, indices.buffer]);
}

function sceneChanged(reframe = false) {
  stopCurl();
  if (!st.objects.some((o) => o.id === st.selId)) { st.selId = null; selectOnPlate(); }
  viewer.select(st.selId);
  st.mesh = plateMesh(st.objects, st.plateSel, layout(), st.mode === 'resin', st.mode === 'resin' ? cavityMesh : undefined);
  // the resin workers keep the last mesh's triangles: a new mesh starts them afresh
  releaseResinWorkers();
  st.result = null; st.simRemoval = null; st.sens = null; st.opt = null; st.stale = false;
  pickers.sens.open = pickers.opt.open = true;
  st.resinRun = null; st.resinFile = null; st.resinFacts = null;
  dropFix();
  viewer.setLayerOverlay(null);
  viewer.setPaint(null, null);
  if (painting) { painting.sig.cancelled = true; painting = null; }
  viewer.setMarkers([]);
  updateRunButtons();
  renderOptBanner();
  viewer.mode = 'model';
  viewer.setResult(null);
  viewer.setObjects(st.objects, st.mode === 'resin');
  if (reframe) viewer.frameSelected();
  renderSidebar();
  renderViewControls();
  renderMetrics();
  renderTabs();
  setBusy(false);
}

// ------------------------------------------------------------------ orientation

/** When the selected part is not on the selected plate, selects the first part that is. */
function selectOnPlate() {
  const L = layout();
  const sel = st.objects.find((o) => o.id === st.selId);
  if (sel && placement(sel, L).plate === st.plateSel) return;
  const on = st.objects.find((o) => placement(o, L).plate === st.plateSel);
  if (on || !sel) { st.selId = (on ?? st.objects[0])?.id ?? null; st.orientMsg = ''; }
}
const selectedPart = () => st.objects.find((o) => o.id === st.selId) ?? null;
function setFaceMode(on: boolean) {
  if (st.faceMode === on) return;
  st.faceMode = on;
  if (on) { st.orientMsg = ''; endPickModes(false, 'face'); }
  viewer.setFaceMode(on);
  if (on && viewer.mode !== 'model') { viewer.mode = 'model'; viewer.refresh(); renderViewControls(); }
  renderSidebar();
}
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && st.faceMode) setFaceMode(false);
  else if (e.key === 'Escape' && cleanOn) setClean(false);
  else if (e.key === 'Escape' && plateOn) setPlate(false);
  else if (e.key === 'Escape' && holesOn) setHoles(false);
  else if (e.key === 'Escape' && rotateOn) setRotate(false);
  // R toggles the rotate rings, as in slicers (not while typing)
  const typing = e.target instanceof HTMLElement && (e.target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName));
  if ((e.key === 'r' || e.key === 'R') && !typing && !e.ctrlKey && !e.metaKey && !e.altKey && selectedPart()) setRotate(!rotateOn);
});
/** Turns a part by R (about the bed axes, from how it stands now); it drops onto the bed and stays on its plate. Old results no longer apply. */
function turnPart(o: SceneObject, R: Mat3, msg = '') {
  if (st.sliced?.objId === o.id) return;
  orientObject(o, mul3(R, o.rot), layout());
  st.orientMsg = msg;
  sceneChanged();
}
function resetOrientation(o: SceneObject) {
  orientObject(o, IDENTITY, layout());
  st.orientMsg = 'Back as in the file.';
  sceneChanged();
}
const mm2 = (a: number) => (a < 10 ? a.toFixed(1) : Math.round(a).toLocaleString());
function describeOrient(r: OrientResult, turned: boolean, toPlate = false) {
  const b = r.best;
  const face = toPlate ? (b.face < 1 ? ', the faces you marked face the bed' : `, ${mm2(b.face)} mm² of the faces you marked still face away from the bed`) : '';
  const how = `rests on ${mm2(b.contact)} mm², ${b.overhang < 1 ? 'next to no overhang to support' : `${mm2(b.overhang)} mm² of overhang to support`}${face}, ${b.height.toFixed(1)} mm tall`;
  return `${turned ? 'Auto-oriented' : 'Already in the best orientation found'}: ${how}.${b.stable ? '' : ' No steady way to stand it was found.'}`;
}
const deg = (x: number) => `${Math.round(x)}°`;
function describeResinOrient(r: ResinOrientResult, turned: boolean, lift: number, marked = false, toPlate = false) {
  const b = r.best, c = r.current, bits: string[] = [];
  bits.push(b.flatDown < 1 ? 'no face lies flat against the film' : `${mm2(b.flatDown)} mm² still lies flat against the film`);
  bits.push(b.support < 1 ? 'no face flatter than the resin builds on its own' : `${mm2(b.support)} mm² of downward face to support`);
  if (b.peak !== undefined) bits.push(`largest layer ${mm2(b.peak)} mm²${turned && c.peak !== undefined ? ` (was ${mm2(c.peak)})` : ''}`);
  if (b.cup) bits.push(`a ${mm2(b.cup)} mm² suction cup ${toPlate ? 'with the faces you marked toward the plate' : 'no turn avoids'} (Auto-fix vents it)`);
  if (marked) bits.push(b.clean < 1 ? 'the side you marked faces away from the plate' : `${mm2(b.clean)} mm² of the side you marked still faces the plate`);
  else if (b.detail >= 1 && b.detail < c.detail) bits.push(`less fine detail facing the plate (${mm2(b.detail)} mm², was ${mm2(c.detail)})`);
  if (toPlate) bits.push(b.face < 1 ? 'the faces you marked face the plate, on the supports' : `${mm2(b.face)} mm² of the faces you marked could not be turned toward the plate`);
  const raised = lift > 0 ? ` Raised ${lift} mm off the plate: press Simulate, then Auto-fix to add the supports.` : '';
  return `${turned ? `Turned ${deg(b.tilt)} for resin` : 'Already in the best resin orientation found'}: ${bits.join(', ')}; ${b.height.toFixed(1)} mm tall.${raised}`;
}
/** Resin auto-orient: candidates and their mesh scores, then the best few sliced and checked, over the worker pool. */
async function resinOrientParts(objs: SceneObject[]) {
  setFaceMode(false);
  st.busy = true;
  showProgress('Auto-orienting for resin', 0, false);
  const lift = liftDefault, build = st.resin.printer.build;
  try {
    let turnedN = 0, last: { r: ResinOrientResult; turned: boolean } | null = null;
    for (let n = 0; n < objs.length; n++) {
      const o = objs[n], mesh = o.mesh, prog = (f: number) => showProgress('Auto-orienting for resin', (n + f) / objs.length, false);
      const c = await poolCall({ type: 'resin-orient', mesh, step: 'candidates', toPlate: o.toPlate });
      if (c.type !== 'resin-orient') continue;
      const downs = c.downs!, per = Math.ceil(downs.length / POOL_SIZE);
      prog(0.15);
      const parts = await Promise.all(Array.from({ length: Math.ceil(downs.length / per) }, (_, q) =>
        poolCall({ type: 'resin-orient', mesh, step: 'mesh', downs: downs.slice(q * per, (q + 1) * per), plate: [build[0], build[1]], clean: o.clean, toPlate: o.toPlate })));
      const ms: MeshScore[] = parts.flatMap((p) => (p.type === 'resin-orient' ? p.mesh! : []));
      prog(0.4);
      const scale = { ...c.scale!, build, lift };
      const list = shortlist(scale, ms);
      let done = 0;
      const sl = await Promise.all(list.map((i) => poolCall({ type: 'resin-orient', mesh, step: 'slice', downs: [ms[i].down] })
        .then((m) => { prog(0.4 + (0.6 * ++done) / list.length); return m; })));
      const sliced = new Map<number, SliceScore>();
      list.forEach((i, q) => { const m = sl[q]; if (m.type === 'resin-orient') sliced.set(i, m.slice![0]); });
      const r = pickResinOrient(scale, ms, sliced, 0);
      const turned = !isIdentity(r.rot);
      if (turned) { orientObject(o, mul3(r.rot, o.rot), layout()); turnedN++; }
      o.lift = lift;
      last = { r, turned };
    }
    st.orientMsg = objs.length === 1 && last ? describeResinOrient(last.r, last.turned, lift, !!objs[0].clean?.length, !!objs[0].toPlate?.length) : `Auto-oriented the plate for resin: ${turnedN} of ${objs.length} parts turned, all raised ${lift} mm. Press Simulate, then Auto-fix to add the supports.`;
  } catch (e) {
    if ((e as Error).message !== 'Cancelled') alert(`Auto-orient failed: ${(e as Error).message}`);
  } finally {
    poolStop();
    st.busy = false;
    sceneChanged();
  }
}
/** Auto-orient, in the worker (a big mesh takes a second or so). */
async function autoOrientParts(objs: SceneObject[]) {
  objs = objs.filter((o) => o.id !== st.sliced?.objId);
  if (st.busy || !objs.length) return;
  if (st.mode === 'resin') return resinOrientParts(objs);
  setFaceMode(false);
  st.busy = true;
  showProgress('Auto-orienting', objs.length > 1 ? 0 : null, false);
  try {
    let turnedN = 0, last: { r: OrientResult; turned: boolean } | null = null;
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      const m = await call({ type: 'orient', mesh: o.mesh, toPlate: o.toPlate });
      if (m.type !== 'orient') continue;
      const turned = !isIdentity(m.result.rot);
      if (turned) { orientObject(o, mul3(m.result.rot, o.rot), layout()); turnedN++; }
      last = { r: m.result, turned };
      if (objs.length > 1) showProgress('Auto-orienting', (i + 1) / objs.length, false);
    }
    st.orientMsg = objs.length === 1 && last ? describeOrient(last.r, last.turned, !!objs[0].toPlate?.length) : `Auto-oriented the plate: ${turnedN} of ${objs.length} parts turned.`;
  } catch (e) {
    if ((e as Error).message !== 'Cancelled') alert(`Auto-orient failed: ${(e as Error).message}`);
  } finally {
    st.busy = false;
    sceneChanged();
  }
}
/** the rotate rings are shown round the selected part */
let rotateOn = false;
/** resin: a click on a part marks the side to keep clean */
let cleanOn = false;
function setClean(on: boolean) {
  if (on) endPickModes(false, 'clean');
  cleanOn = on;
  if (on && viewer.mode !== 'model') { viewer.mode = 'model'; viewer.refresh(); renderViewControls(); }
  viewer.setCleanMode(on);
  renderSidebar();
}
/** The modes where a click on the part picks something: Lay on face, Keep clean, Face the plate, Drain holes. */
type PickMode = 'face' | 'clean' | 'plate' | 'holes';
const pickModeOn = (): PickMode | null => (st.faceMode ? 'face' : cleanOn ? 'clean' : plateOn ? 'plate' : holesOn ? 'holes' : null);
function pickAttributes(mode: PickMode) {
  const pressed = pickModeOn() === mode;
  const description = pressed ? ` aria-describedby="pick-${mode}-help"` : '';
  return `data-pick="${mode}" aria-pressed="${pressed}" class="${pressed ? 'active' : ''}"${description}`;
}
/** Ends every pick mode but `keep`: one ends another. With render false the sidebar is left as it is. */
function endPickModes(render = true, keep?: PickMode) {
  if (keep !== 'face' && st.faceMode) { st.faceMode = false; viewer.setFaceMode(false); }
  if (keep !== 'clean' && cleanOn) { cleanOn = false; viewer.setCleanMode(false); }
  if (keep !== 'plate' && plateOn) { plateOn = false; viewer.setPlateMode(false); }
  if (keep !== 'holes' && holesOn) { holesOn = false; viewer.setHoleMode(false); }
  if (render) renderSidebar();
}
// A click anywhere but on the part (in the 3D view) or the mode's own controls ends a pick mode. The sidebar is only
// tidied once the click is over: redrawing it under the pointer would swallow the click, or the focus of a field.
document.addEventListener('pointerdown', (e) => {
  const m = pickModeOn(), t = e.target instanceof Element ? e.target : null;
  if (!m || !t) return;
  if (t instanceof HTMLCanvasElement && $('viewport').contains(t)) return;
  if (t.closest(`[data-pick="${m}"]`)) return;
  // looking from below or through the part only helps reach the face to click
  if (t.closest('#vc-below') || t.closest('label')?.querySelector('#vc-see') || t.id === 'vc-see') return;
  endPickModes(false);
  let done = false;
  const tidy = () => {
    if (done) return;
    done = true;
    for (const b of document.querySelectorAll<HTMLElement>('button[data-pick]')) {
      if (b.dataset.pick === pickModeOn()) continue;
      b.classList.remove('active');
      b.setAttribute('aria-pressed', 'false');
      b.removeAttribute('aria-describedby');
    }
    for (const n of document.querySelectorAll<HTMLElement>('[data-pick-note]')) if (n.dataset.pickNote !== pickModeOn()) n.remove();
  };
  window.addEventListener('click', () => setTimeout(tidy, 0), { once: true });
  setTimeout(tidy, 600); // a drag makes no click
}, true);
/** a click on a part marks a face to face the plate (where supports are welcome) */
let plateOn = false;
function setPlate(on: boolean) {
  if (on) endPickModes(false, 'plate');
  plateOn = on;
  if (on && viewer.mode !== 'model') { viewer.mode = 'model'; viewer.refresh(); renderViewControls(); }
  viewer.setPlateMode(on);
  renderSidebar();
}
/** The Face the plate row: the toggle, how many faces are marked, and the note while marking. */
function plateHtml(o: SceneObject) {
  const n = o.toPlate?.length ? regionCount(o.mesh, o.toPlate) : 0;
  const what = st.mode === 'resin' ? 'Auto-orient turns them down toward the plate, where they take the supports, and Auto-fix puts tips there first when it has a choice' : 'Auto-orient turns them down: on the bed, or on the side that gets supports';
  return `<div class="mark-row" data-pick="plate"><button id="or-plate" ${pickAttributes('plate')} title="Click the part on faces that should face the plate and may take supports (the back, an inside); click a marked face to unmark it. ${what}.">Face the plate</button>${n ? `<span class="muted"><span class="swatch" style="background:#${TO_PLATE_COLOR.toString(16)}"></span>${n} face${n > 1 ? 's' : ''} marked</span><button id="or-plate-clear" data-focus-after="or-plate" class="link">Clear</button>` : '<span class="muted">nothing marked</span>'}</div>
    ${plateOn ? `<div class="note" id="pick-plate-help" data-pick-note="plate">Click the part on faces that should face the plate and may take supports: a back, an underside, an inside (marked in violet). Click a marked face to unmark it. Esc when done. ${what}.</div>` : ''}`;
}
/** resin: a click on a part places a drain hole */
let holesOn = false;
let holeSize = HOLE_DEFAULT;
let wallDefault = WALL_DEFAULT;
function setHoles(on: boolean) {
  if (on) endPickModes(false, 'holes');
  holesOn = on;
  if (on && viewer.mode !== 'model') { viewer.mode = 'model'; viewer.refresh(); renderViewControls(); }
  viewer.setHoleMode(on);
  renderSidebar();
}
/** Hollows a part to walls `wall` mm thick on the worker pool; the old results no longer apply. */
async function hollowPart(o: SceneObject, wall: number) {
  if (st.busy) return;
  o.hollow = { wall };
  st.orientMsg = '';
  setBusy(true);
  showProgress('Hollowing', null, false);
  try {
    // hollowed at the part's scale, so the walls are `wall` mm thick as printed; the cavity is kept in the base frame
    const s = o.scale ?? 1;
    const r = await poolCall({ type: 'resin-hollow', mesh: scaledBase(o), wall });
    if (r.type === 'resin-hollow') {
      if ('why' in r.result) o.hollow = { wall, why: r.result.why };
      else {
        const inner = r.result.inner;
        if (inner && s !== 1) inner.positions = inner.positions.map((v) => v / s);
        o.hollow = { wall, ...r.result, inner };
      }
    }
    refitHoles(o);
  } catch (e) {
    o.hollow = { wall, why: `Hollowing failed: ${(e as Error).message}` };
  } finally { setBusy(false); }
  sceneChanged();
  // a solid-looking part shows nothing of its hollow: see-through, the cavity and the walls round it show
  if (o.hollow?.inner) {
    viewer.seeThrough = true;
    if (viewer.mode !== 'model' && viewer.mode !== 'layer') viewer.mode = 'model';
    viewer.refresh();
    renderViewControls();
  }
}
function hollowNote(o: SceneObject) {
  const h = o.hollow!;
  if (h.why) return h.why;
  if (!h.inner) return 'Hollowing…';
  const ml = h.volume! / 1000, sealed = !o.holes?.length;
  return `${ml < 10 ? ml.toFixed(1) : Math.round(ml)} ml of resin saved${h.cavities! > 1 ? ` in ${h.cavities} hollows` : ''} (worked on ${h.voxel!.toFixed(2)} mm voxels). See-through, the darker surface inside is the hollow. ${sealed ? 'Sealed, it traps uncured resin, which can crack the part later: add drain holes.' : ''}`;
}
/** Area of a part's triangles, mm². */
function trisArea(o: SceneObject, tris: number[]) {
  const P = o.mesh.positions, I = o.mesh.indices;
  let a = 0;
  for (const t of tris) {
    const i = 3 * I[3 * t], j = 3 * I[3 * t + 1], k = 3 * I[3 * t + 2];
    const u = [P[j] - P[i], P[j + 1] - P[i + 1], P[j + 2] - P[i + 2]], v = [P[k] - P[i], P[k + 1] - P[i + 1], P[k + 2] - P[i + 2]];
    a += Math.hypot(u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]) / 2;
  }
  return a;
}
function setRotate(on: boolean) {
  rotateOn = on;
  if (on && st.faceMode) setFaceMode(false);
  if (on && viewer.mode !== 'model') { viewer.mode = 'model'; viewer.refresh(); renderViewControls(); }
  viewer.setRotateMode(on);
  renderSidebar();
}
/** resin mode: how far auto-orient raises parts off the plate, mm */
let liftDefault = DEFAULT_LIFT;
function orientHtml() {
  const o = selectedPart();
  if (!o) return '';
  if (st.sliced?.objId === o.id) return '<div class="orient"><div class="orient-title"><b>Orient</b> <span class="muted">as sliced</span></div><div class="note">A sliced file is checked layer by layer exactly as it will print, so it cannot be turned here: turn it in your slicer and slice again, or open the supported model instead.</div></div>';
  const turned = !isIdentity(o.rot);
  const L = layout();
  const onPlate = st.objects.filter((q) => placement(q, L).plate === st.plateSel);
  return `<div class="orient part-properties">
    <div class="orient-title"><b>Orientation</b> <span class="muted">${st.objects.length > 1 ? esc(o.name) : ''}${st.objects.length > 1 ? ' · ' : ''}${turned ? 'Adjusted' : 'As in file'}</span></div>
    <div class="file-row turn-actions">
      <button id="or-rotate" aria-pressed="${rotateOn}" class="${rotateOn ? 'active' : ''}" title="Show rings round the part: drag one to turn the part about X (red), Y (green) or Z (blue). Shift snaps to 15°. Key R">Rotate</button>
      <button id="or-face" ${pickAttributes('face')} title="Click a face of the part in the view to put it down on the bed">Lay on face</button>
      <button id="or-auto" title="${st.mode === 'resin' ? `Turn the part for resin printing, raised ${liftDefault} mm off the plate on supports: no large face flat against the film, few faces and points to support, small layers that grow gradually, no suction cups or traps. Not for a model that already has its supports.` : 'Pick the orientation that prints best: a large flat bottom, little overhang to support, low and steady'}">Auto-orient</button>
      ${onPlate.length > 1 ? '<button id="or-auto-all" title="Auto-orient every part on this plate">Whole plate</button>' : ''}
      <button id="or-reset" class="link" ${turned ? '' : 'disabled'} title="Back to the file's orientation (the scale stays)">Reset</button>
    </div>
    ${rotateOn ? '<div class="note">Drag a ring to turn the part about X (red), Y (green) or Z (blue), in 1° steps; hold Shift for 15°. R or Esc hides the rings.</div>' : ''}
    <div class="property-group">
      ${scaleHtml(o)}
    </div>
    <div class="property-group">
      ${st.mode === 'resin' ? `
      <div class="mark-row" data-pick="clean"><button id="or-clean" ${pickAttributes('clean')} title="Click the part where it must stay free of support marks (a face, a detailed side); click a marked side to unmark it. Auto-orient turns it away from the plate.">Keep clean</button>${o.clean?.length ? `<span class="muted"><span class="swatch" style="background:#${CLEAN_COLOR.toString(16)}"></span>${mm2(trisArea(o, o.clean))} mm² marked</span><button id="or-clean-clear" data-focus-after="or-clean" class="link">Clear</button>` : '<span class="muted">nothing marked</span>'}</div>
      ${cleanOn ? '<div class="note" id="pick-clean-help" data-pick-note="clean">Click the part where it must stay free of support marks: a face, or a side of a detailed area (marked in teal). Click a marked side to unmark it. Esc when done. Auto-orient keeps it away from the plate, so the supports go elsewhere; fine detail is kept away on its own.</div>' : ''}
      ` : ''}
      ${plateHtml(o)}
    </div>
    ${st.mode === 'resin' ? `<div class="property-group">
      <div class="property tools"><label class="exp-row" title="Hollow the part, leaving walls this thick: less resin and less pull on each layer. A hollow needs drain holes."><input type="checkbox" id="or-hollow" ${o.hollow ? 'checked' : ''}> Hollow</label>
        <label for="or-wall">Wall</label>
        <span class="measurement"><input id="or-wall" type="number" min="${WALL_MIN}" max="${WALL_MAX}" step="0.1" value="${o.hollow?.wall ?? wallDefault}" aria-describedby="wall-unit"><span id="wall-unit">mm</span></span>
      </div>
      ${o.hollow ? `<div class="note">${hollowNote(o)}</div>` : ''}
      <div class="property tools" data-pick="holes">
        <button id="or-holes" ${pickAttributes('holes')} title="Click to drill through a wall or thin section. Click a hole to remove it.">Drain holes</button>
        <label for="or-hole-d">Diameter</label>
        <select id="or-hole-d" title="Size of the next hole">${HOLE_SIZES.map((d) => `<option value="${d}" ${d === holeSize ? 'selected' : ''}>${d} mm</option>`).join('')}</select>
      </div>
      ${o.holes?.length ? `<div class="orient-row tight" data-pick="holes"><span class="muted">${o.holes.length} placed</span><button id="or-holes-clear" data-focus-after="or-holes" class="link">Clear</button></div>` : ''}
      ${o.holes?.length ? `<div class="hole-list" data-pick="holes">
        ${o.holes.map((h, i) => `<div class="orient-row tight">
          <label for="hole-${i}">Hole ${i + 1}</label>
          <select id="hole-${i}" data-hole="${i}" aria-describedby="cut-${i} cut-help">${HOLE_SIZES.concat(HOLE_SIZES.includes(h.d) ? [] : [h.d]).map((d) => `<option value="${d}" ${d === h.d ? 'selected' : ''}>${d} mm</option>`).join('')}</select>
          <span class="muted" id="cut-${i}">Cutter ${h.len.toFixed(1)} mm</span>
          <button id="remove-hole-${i}" class="link" data-hole-del="${i}" aria-label="Remove hole ${i + 1}" title="Remove this hole">✕</button>
        </div>`).join('')}
        <div class="note" id="cut-help">Cutter depth includes ${HOLE_OVER} mm beyond the far surface.</div>
      </div>` : ''}
      ${holesOn ? `<div class="note" id="pick-holes-help" data-pick-note="holes">Click to drill into a cavity or through a thin section. The drill path can cross up to ${MAX_DRILL} mm of material. Click a hole to remove it. Esc when done. For a hollow part, place one hole low near the plate and another high to let air in. A single hole toward the film can leave a suction cup.</div>` : ''}
      <div class="note lift-help" id="lift-help">Resin parts usually print raised on supports, ${DEFAULT_LIFT} mm or so: the first layers are over-exposed to grip the plate, so they spread and are hard to get off. 0 puts the part on the plate.${(o.lift ?? 0) > 0 ? ' A raised part needs supports: after Simulate, Auto-fix adds them.' : ''}</div>
    </div>` : ''}
    ${st.faceMode ? '<div class="note" id="pick-face-help" data-pick-note="face">Click a flat face of a part in the view to put it face down on the bed. Esc cancels.</div>' : ''}
    ${st.orientMsg ? `<div class="note">${st.orientMsg}</div>` : ''}
  </div>`;
}
/** The printer's build volume, mm: the FDM bed and print height, or the resin build area and height. */
function buildVolume(): [number, number, number] {
  if (st.mode === 'resin') return st.resin.printer.build;
  const p = st.settings.printer;
  return [p.bed[0], p.bed[1], p.height];
}
const mm1 = (v: number) => v.toFixed(1);
/** The part's scale row: the scale in %, its size at that scale, and a warning when it no longer fits the printer. */
function scaleHtml(o: SceneObject) {
  const pct = Math.round((o.scale ?? 1) * 1000) / 10;
  const [w, d, h] = buildVolume(), f = buildFit(o, w, d, h, st.mode === 'resin');
  const size = `${mm1(f.size[0])} × ${mm1(f.size[1])} × ${mm1(f.size[2])} mm`;
  return `<div class="property">
      <label for="or-scale">Scale</label>
      <span class="measurement"><input id="or-scale" type="number" min="${SCALE_MIN * 100}" max="${SCALE_MAX * 100}" step="5" value="${pct}" aria-describedby="scale-unit" title="Scale the part evenly, from its size in the file (100%)"><span id="scale-unit">%</span></span>
    </div>
    ${st.mode === 'resin' ? `<div class="property">
      <label for="or-lift">Raise off the plate</label>
      <span class="measurement"><input id="or-lift" type="number" min="0" max="50" step="0.5" value="${o.lift ?? 0}" aria-describedby="lift-unit lift-help"><span id="lift-unit">mm</span></span>
    </div>` : ''}
    <div class="dimensions">
      <span>Size</span><output id="or-size" for="or-scale">${size}</output>
      ${pct !== 100 ? '<button id="or-scale-reset" data-focus-after="or-scale" class="link" title="Back to the size in the file">100%</button>' : ''}
    </div>
    ${f.fits ? '' : `<div class="note warn">⚠ At ${pct}% the part is ${size}${st.mode === 'resin' && (o.lift ?? 0) > 0 ? ' on its supports' : ''}: bigger than the printer's build volume (${mm1(w)} × ${mm1(d)} × ${mm1(h)} mm), so it will not fit. Scale it down or turn it.</div>`}`;
}
/** Scales a part to s (1 = the file's size): the old results, Auto-fix's included, no longer apply; a hollow is made again at the new size. */
function setPartScale(o: SceneObject, s: number) {
  scaleObject(o, s, layout());
  st.orientMsg = '';
  // the holes keep their spots; how deep each reaches is measured again (and again once re-hollowed)
  refitHoles(o);
  if (o.hollow) { void hollowPart(o, o.hollow.wall); return; }
  sceneChanged();
}
function wireOrient(host: HTMLElement) {
  const o = selectedPart();
  if (!o || st.sliced?.objId === o.id) return;
  host.querySelector<HTMLButtonElement>('#or-face')!.onclick = () => { if (!st.busy) setFaceMode(!st.faceMode); };
  host.querySelector<HTMLButtonElement>('#or-rotate')!.onclick = () => setRotate(!rotateOn);
  const cb = host.querySelector<HTMLButtonElement>('#or-clean');
  if (cb) cb.onclick = () => { if (!st.busy) setClean(!cleanOn); };
  const cc = host.querySelector<HTMLButtonElement>('#or-clean-clear');
  if (cc) cc.onclick = () => { if (st.busy) return; o.clean = []; st.orientMsg = ''; viewer.setObjects(st.objects, true); renderSidebar(); };
  const pb = host.querySelector<HTMLButtonElement>('#or-plate');
  if (pb) pb.onclick = () => { if (!st.busy) setPlate(!plateOn); };
  const pc = host.querySelector<HTMLButtonElement>('#or-plate-clear');
  if (pc) pc.onclick = () => { if (st.busy) return; o.toPlate = []; st.orientMsg = ''; viewer.setObjects(st.objects, st.mode === 'resin'); renderSidebar(); };
  const hol = host.querySelector<HTMLInputElement>('#or-hollow'), wall = host.querySelector<HTMLInputElement>('#or-wall');
  const wallVal = () => { const v = parseFloat(wall!.value); return Number.isFinite(v) && v >= WALL_MIN && v <= WALL_MAX ? v : null; };
  if (hol) hol.onchange = () => {
    if (st.busy) { hol.checked = !!o.hollow; return; }
    if (!hol.checked) { o.hollow = undefined; st.orientMsg = ''; sceneChanged(); return; }
    void hollowPart(o, wallVal() ?? wallDefault);
  };
  if (wall) wall.onchange = () => {
    const v = wallVal();
    if (st.busy || v === null) { wall.value = String(o.hollow?.wall ?? wallDefault); return; }
    wallDefault = v;
    if (o.hollow) void hollowPart(o, v);
  };
  const hb = host.querySelector<HTMLButtonElement>('#or-holes');
  if (hb) hb.onclick = () => { if (!st.busy) setHoles(!holesOn); };
  const hd = host.querySelector<HTMLSelectElement>('#or-hole-d');
  if (hd) hd.onchange = () => { holeSize = parseFloat(hd.value); };
  const hc = host.querySelector<HTMLButtonElement>('#or-holes-clear');
  if (hc) hc.onclick = () => { if (st.busy) return; o.holes = []; st.orientMsg = ''; sceneChanged(); };
  host.querySelectorAll<HTMLSelectElement>('select[data-hole]').forEach((s) => {
    s.onchange = () => { const h = o.holes?.[+s.dataset.hole!]; if (!h || st.busy) return; h.d = parseFloat(s.value); sceneChanged(); };
  });
  host.querySelectorAll<HTMLButtonElement>('button[data-hole-del]').forEach((b) => {
    b.onclick = () => {
      if (st.busy || !o.holes) return;
      const index = Number(b.dataset.holeDel);
      o.holes.splice(index, 1);
      // Prefer the next diameter, or the preceding one when deleting the last row.
      // Never leave Enter poised over another destructive action.
      b.dataset.focusAfter = o.holes.length ? `hole-${Math.min(index, o.holes.length - 1)}` : 'or-holes';
      sceneChanged();
    };
  });
  const lift = host.querySelector<HTMLInputElement>('#or-lift');
  if (lift) lift.onchange = () => {
    const v = parseFloat(lift.value);
    if (st.busy || !Number.isFinite(v) || v < 0 || v > 50) { lift.value = String(o.lift ?? 0); return; }
    o.lift = v;
    if (v > 0) liftDefault = v;
    st.orientMsg = '';
    sceneChanged();
  };
  const scale = host.querySelector<HTMLInputElement>('#or-scale');
  if (scale) scale.onchange = () => {
    const v = parseFloat(scale.value) / 100;
    if (st.busy || !Number.isFinite(v) || v < SCALE_MIN || v > SCALE_MAX) { scale.value = String(Math.round((o.scale ?? 1) * 1000) / 10); return; }
    if (Math.abs(v - (o.scale ?? 1)) < 1e-9) return;
    setPartScale(o, v);
  };
  const sr = host.querySelector<HTMLButtonElement>('#or-scale-reset');
  if (sr) sr.onclick = () => { if (!st.busy) setPartScale(o, 1); };
  host.querySelector<HTMLButtonElement>('#or-auto')!.onclick = () => autoOrientParts([o]);
  const all = host.querySelector<HTMLButtonElement>('#or-auto-all');
  if (all) all.onclick = () => { const L = layout(); autoOrientParts(st.objects.filter((q) => placement(q, L).plate === st.plateSel)); };
  host.querySelector<HTMLButtonElement>('#or-reset')!.onclick = () => { if (!st.busy) resetOrientation(o); };
}

function applyBambuConfig(cfg: Record<string, unknown>, announce = true, from = 'Bambu Studio') {
  const imp = parseBambuConfig(cfg);
  if (imp.printerId) st.printerId = imp.printerId;
  // the base preset may belong to another printer: use the same-named preset for this printer
  const stem = (n: string) => n.replace(/ @.*$/, '');
  const fils = filamentsFor(st.printerId);
  if (imp.filamentName) {
    const base = findFilament(imp.filamentName);
    const match = fils.find((f) => f.name === imp.filamentName) ?? fils.find((f) => stem(f.name) === stem(imp.filamentName!)) ?? fils.find((f) => f.type === base?.type);
    if (match) st.filamentName = match.name;
  } else {
    // unknown/custom preset: pick a system preset of the same filament type for the dropdown
    const type = String((Array.isArray(cfg.filament_type) ? cfg.filament_type[0] : cfg.filament_type) ?? '');
    const sameType = fils.filter((f) => f.type === type);
    const pick = sameType.find((f) => /^Bambu /.test(f.name)) ?? sameType.find((f) => /^Generic /.test(f.name)) ?? sameType[0];
    if (pick) st.filamentName = pick.name;
  }
  if (imp.processName) {
    const procs = processesFor(st.printerId);
    const match = procs.find((p) => p.name === imp.processName) ?? procs.find((p) => stem(p.name) === stem(imp.processName!));
    if (match) st.processName = match.name;
  }
  validateSelection();
  if (imp.plate) st.plate = imp.plate;
  rebuildSettings();
  imp.apply(st.settings, findProcess(st.processName));
  st.paramsOn = defaultOn(st.settings);
  if (announce && !st.notes.includes(`${from} settings applied.`)) st.notes.push(`${from} settings applied.`);
  updateBed();
  if (announce) { renderSidebar(); markStale(); }
}

// ------------------------------------------------------------------ presets from the user's slicer

let pendingSel: Selection | null = savedSel;
const currentSel = (): Selection => ({ printerId: st.printerId, filamentName: st.filamentName, processName: st.processName, plate: st.plate });
const SLICER_KEY = 'warpsim.slicer';
let builtinPrusa = false;
const bundledFor = (id: SlicerId | '') => id === 'prusa' ? PRUSA_PRESETS : PRESETS;
const slicerName = () => (st.slicer ? slicerInfo(st.slicer).name : 'Built-in');
const readingLabel = () => `Reading ${slicerName()} presets`;
const serverHas = (id: SlicerId | '') => !!id && !!st.server?.find((x) => x.id === id && x.found);

/** Swaps in a library read from the slicer and keeps (or restores) the selection. */
async function useLocalPresets(lib: LocalLibrary, meta: Pick<ScanResult, 'folderName' | 'version'>, live: boolean, via: 'server' | 'folder', handle: FileSystemDirectoryHandle | null, save: boolean) {
  const slicer = st.slicer;
  if (!slicer) return;
  const empty = !lib.systemFromInstall && !lib.counts.filaments && !lib.counts.processes && !lib.counts.printers;
  if (empty) {
    st.localMsg = `No ${slicerName()} presets found in “${meta.folderName}”. Choose the ${slicerInfo(slicer).folder} folder itself (${folderHint(slicerInfo(slicer))}) or one of its user folders.`;
    renderSidebar();
    return;
  }
  if ((slicer === 'prusa' || slicer === 'prusa3') && !lib.set.printers.some((printer) =>
    lib.set.filaments.some((f) => !f.printers.length || f.printers.includes(printer.model))
    && lib.set.processes.some((p) => !p.printers.length || p.printers.includes(printer.model)))) {
    st.localMsg = `No compatible printer, filament and print preset combination found in “${meta.folderName}”. Include the slicer's system presets.`;
    renderSidebar();
    return;
  }
  st.local = { lib, folderName: meta.folderName, version: meta.version, when: Date.now(), live, via };
  if (handle || live) st.localHandle = handle; // a live read without a handle (folder input, server) replaces an old one
  st.localMsg = '';
  setLibrary(lib.set);
  if (save) await remember(slicer, lib, meta, via, handle ?? undefined).catch(() => { /* storage full / private mode */ });
  if (st.slicer !== slicer) return;
  const prevPrinter = st.printerId;
  restoreSelection(pendingSel ?? currentSel());
  pendingSel = null;
  validateSelection();
  applyPresetChange(prevPrinter !== st.printerId);
}
function applyPresetChange(printerChanged: boolean) {
  rebuildSettings();
  if (printerChanged) updateBed();
  renderSidebar();
}
async function withProgress(fn: (p: (f: number) => void) => Promise<void>) {
  const label = readingLabel();
  if (st.busy) return;
  showProgress(label, 0, false);
  try { await fn((f) => showProgress(label, f, false)); }
  catch (e) { st.localMsg = (e as Error).message; renderSidebar(); }
  finally { if (!st.busy) hideProgress(); }
}
/** Auto-find: the local server reads the slicer folder. */
async function loadFromServer() {
  const id = st.slicer;
  if (!id) return;
  await withProgress(async (p) => {
    p(0.2);
    const scan = await serverScan(id);
    p(0.7);
    if (st.slicer !== id) return;
    await useLocalPresets(buildLibrary(scan, bundledFor(id)), scan, true, 'server', null, true);
  });
}
async function scanFolder(h: FileSystemDirectoryHandle) {
  const id = st.slicer;
  if (!id) return;
  await withProgress(async (p) => {
    const scan = await scanHandle(id, h, p);
    if (st.slicer !== id) return;
    await useLocalPresets(buildLibrary(scan, bundledFor(id)), scan, true, 'folder', h, true);
  });
}
/**
 * The folder picker: a folder <input>, not showDirectoryPicker, which Chromium refuses for app data
 * folders (see localProfiles.ts). Its "Upload N files to this site?" prompt reads as if the files
 * were leaving the computer, so the first click explains that and offers dragging the folder instead.
 */
function connectFolder() {
  if (!st.slicer) return;
  if (!st.pickExplain) { st.pickExplain = true; renderSidebar(); return; }
  openFolderPicker();
}
function openFolderPicker() {
  const dir = $('dir-slicer') as HTMLInputElement;
  dir.value = ''; // so picking the same folder again still fires change
  dir.click();
}
/** A folder dragged onto the page: no browser prompt, and only its preset files are opened. */
async function dropFolder(dt: DataTransfer | null) {
  const id = st.slicer;
  if (!id) return;
  const entry = dt?.items?.[0]?.webkitGetAsEntry?.();
  if (!entry?.isDirectory) {
    st.localMsg = `Drop the ${slicerInfo(id).folder} folder itself, not files from it.`;
    renderSidebar();
    return;
  }
  st.pickExplain = false;
  await withProgress(async (p) => {
    const scan = await scanEntry(id, entry as FileSystemDirectoryEntry, p);
    if (st.slicer !== id) return;
    await useLocalPresets(buildLibrary(scan, bundledFor(id)), scan, true, 'folder', null, true);
  });
}
async function rescan() {
  if (serverHas(st.slicer)) return loadFromServer();
  const h = st.localHandle;
  if (!h) return connectFolder();
  if ((await permission(h, true)) !== 'granted') { st.localMsg = 'The browser did not allow reading the folder again; use Change folder.'; renderSidebar(); return; }
  await scanFolder(h);
}
async function disconnect() {
  if (st.slicer) await forget(st.slicer).catch(() => {});
  await setSlicer('');
}
/** Switches where presets come from: '' = the presets built into WarpSim. */
async function setSlicer(source: SlicerId | '' | 'builtin-prusa') {
  builtinPrusa = source === 'builtin-prusa';
  const id = source === 'builtin-prusa' ? '' : source;
  st.slicer = id;
  try { localStorage.setItem(SLICER_KEY, source || 'builtin'); } catch { /* private mode */ }
  st.local = null; st.localHandle = null; st.localMsg = '';
  if (!id) {
    setLibrary(builtinPrusa ? PRUSA_PRESETS : null);
    const prev = st.printerId;
    if (pendingSel) restoreSelection(pendingSel);
    pendingSel = null;
    validateSelection();
    applyPresetChange(prev !== st.printerId);
    return;
  }
  // the saved copy at once, then a live read when possible
  const { cache, handle } = await recall(id);
  if (st.slicer !== id) return;
  const oldPrusaCache = id === 'prusa' && cache && !cache.lib.systemFromInstall
    && !cache.lib.set.printers.some((p) => p.source === 'bundled' && PRUSA_PRESETS.printers.some((q) => q.id === p.id));
  if (cache && !oldPrusaCache) await useLocalPresets(cache.lib, cache, false, cache.via, handle ?? null, false);
  else {
    setLibrary(bundledFor(id));
    const prev = st.printerId;
    if (oldPrusaCache) st.localMsg = 'Reconnect your PrusaSlicer folder to update the saved profiles using the built-in PrusaSlicer 2.9.8 presets.';
    if (pendingSel) restoreSelection(pendingSel);
    validateSelection();
    applyPresetChange(prev !== st.printerId);
  }
  if (handle) st.localHandle = handle;
  if (serverHas(id)) await loadFromServer();
  else if (handle && (await permission(handle)) === 'granted') await scanFolder(handle);
  else renderSidebar();
}
async function bootSlicerPresets() {
  st.server = await serverSlicers();
  renderSidebar();
  const saved = (() => { try { return localStorage.getItem(SLICER_KEY); } catch { return null; } })();
  if (saved === 'builtin-prusa') { await setSlicer(saved); return; }
  let id: SlicerId | '' = isSlicerId(saved) ? saved : '';
  // first visit through the local server: use the slicer it found
  if (saved === null && st.server) id = SLICERS.map((x) => x.id).find((x) => serverHas(x)) ?? '';
  if (id) await setSlicer(id);
}

function localPresetsHtml() {
  const L = st.local;
  const n = L?.lib.counts;
  const info = st.slicer ? slicerInfo(st.slicer) : null;
  const srv = st.server?.find((x) => x.id === st.slicer);
  const options = [
    `<option value="" ${!st.slicer && !builtinPrusa ? 'selected' : ''}>Built-in Bambu Lab presets</option>`,
    `<option value="builtin-prusa" ${builtinPrusa ? 'selected' : ''}>Built-in PrusaSlicer 2 presets (2.9.8)</option>`,
    ...SLICERS.map((x) => {
      const found = st.server?.find((y) => y.id === x.id);
      return `<option value="${x.id}" ${st.slicer === x.id ? 'selected' : ''}>${x.name}${found ? (found.found ? ' (found)' : ' (not installed)') : ''}</option>`;
    }),
  ].join('');
  const select = `<div class="field choice">${helpLabel('Presets from', 'Choose built-in profiles or load your own printer, filament and process presets from Bambu Studio, OrcaSlicer or PrusaSlicer (2.x, or the 3.0 preview).', 'sel-slicer')}<select id="sel-slicer">${options}</select></div>`;
  if (!info) {
    return `<div class="local-presets">${select}${builtinPrusa ? `<div class="note">Prusa Research FFF, 0.4 mm nozzles · ${PRUSA_PRESETS.printers.length} printers · ${PRUSA_PRESETS.filaments.length} filament profiles. <a href="./presets/prusa-2.9.8/LICENSE" target="_blank" rel="noopener">License</a></div>` : ''}</div>`;
  }
  const w = L?.lib.warnings.length ?? 0;
  const status = L
    ? `<div class="note">${L.via === 'server' ? `Read automatically from <code>${esc(srv?.dir ?? L.folderName)}</code>` : `From the folder “${esc(L.folderName)}”`}: ${n!.printers} printer, ${n!.filaments} filament and ${n!.processes} process user presets. ${L.lib.systemFromInstall ? `System presets from your install${L.version ? ` (v${esc(L.version)})` : ''}.` : `System presets: the built-in ${st.slicer === 'prusa' ? 'PrusaSlicer 2.9.8' : 'Bambu Lab'} copy.`}${L.live ? '' : ' <span class="muted">(saved copy)</span>'}</div>`
      + (w ? `<div class="note" title="${esc(L.lib.warnings.join('\n'))}">${w} preset${w > 1 ? 's' : ''} inherit from a preset not found here; ${w > 1 ? 'they use' : 'it uses'} only ${w > 1 ? 'their' : 'its'} own values.${L.lib.systemFromInstall ? '' : ' Including the system folder usually fixes this.'}</div>` : '')
    : '';
  const auto = serverHas(st.slicer);
  const buttons = auto
    ? `<button id="btn-slicer-rescan">Reload</button>${L ? '<button id="btn-slicer-forget" class="link">Stop using</button>' : ''}`
    : L
      ? `${st.localHandle ? '<button id="btn-slicer-rescan">Rescan</button>' : ''}<button id="btn-slicer-connect">Change folder…</button><button id="btn-slicer-forget" class="link">Stop using</button>`
      : `<button id="btn-slicer-connect">Or choose the folder…</button>`;
  // dragging the folder in asks nothing of the browser, so it comes first; the picker is the fallback
  const drop = auto ? '' : `<div class="preset-drop" id="preset-drop"><div>Drag your <b>${info.folder}</b> folder here${L ? ' to read it again' : ''}</div>`
    + `<span class="muted">Open <code>${esc(folderHint(info))}</code> in your file manager <button id="btn-copy-path" class="link">Copy path</button> and drag the folder itself onto this box. Only its preset files are read, in this page.</span></div>`;
  const how = L ? '' : `<div class="note">Using built-in ${st.slicer === 'prusa' ? 'PrusaSlicer 2.9.8' : 'Bambu Lab'} presets until a local library is loaded.${auto ? '' : ' Preset files are read locally and saved in this browser.'}</div>`;
  const explain = auto || !st.pickExplain ? '' : `<div class="note pick-explain"><b>Your browser will ask “Upload … files to this site?”</b> That is its standard wording for letting a page read a folder, and it counts every file in it. Nothing is uploaded: WarpSim runs entirely in your browser and has no server to send files to. It reads only the printer, filament and process presets (${presetFileKind(st.slicer || 'bambu')}) and keeps them in this browser. To skip the prompt, drag the folder onto the box above instead.`
    + `<div class="file-row" style="margin-top:6px"><button id="btn-pick-go">Open the folder picker</button><button id="btn-pick-cancel" class="link">Cancel</button></div></div>`;
  const manage = `${status}${drop}<div class="file-row">${buttons}</div>${explain}${how}`;
  const summary = L ? `<details class="compact" id="preset-management" ${st.pickExplain ? 'open' : ''}>
    <summary>Manage presets <span class="muted">${L.live ? 'Connected' : 'Saved copy'}${w ? ` · ⚠ ${w}` : ''}</span></summary>
    <div class="compact-body">${manage}</div></details>` : manage;
  return `<div class="local-presets">${select}${summary}${st.localMsg ? `<div class="note warn">${esc(st.localMsg)}</div>` : ''}<input id="dir-slicer" type="file" webkitdirectory hidden></div>`;
}
function wireLocalPresets() {
  const on = (id: string, fn: () => void) => { const b = document.getElementById(id); if (b) b.onclick = fn; };
  ($('sel-slicer') as HTMLSelectElement).onchange = (e) => { setSlicer((e.target as HTMLSelectElement).value as SlicerId | '' | 'builtin-prusa'); };
  on('btn-slicer-connect', connectFolder);
  on('btn-slicer-rescan', rescan);
  on('btn-slicer-forget', disconnect);
  on('btn-copy-path', () => { if (st.slicer) navigator.clipboard?.writeText(folderHint(slicerInfo(st.slicer))); $('btn-copy-path').textContent = 'Copied'; });
  on('btn-pick-go', () => { st.pickExplain = false; renderSidebar(); openFolderPicker(); });
  on('btn-pick-cancel', () => { st.pickExplain = false; renderSidebar(); });
  const drop = document.getElementById('preset-drop');
  if (drop) {
    drop.ondragover = (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.add('dragover'); };
    drop.ondragleave = () => drop.classList.remove('dragover');
    drop.ondrop = (e) => { e.preventDefault(); e.stopPropagation(); drop.classList.remove('dragover'); void dropFolder(e.dataTransfer); };
  }
  const dir = document.getElementById('dir-slicer') as HTMLInputElement | null;
  if (dir) dir.onchange = async () => {
    const list = dir.files;
    const id = st.slicer;
    if (!list?.length || !id) return;
    await withProgress(async (p) => {
      const scan = await scanFileList(id, list, p);
      if (st.slicer !== id) return;
      await useLocalPresets(buildLibrary(scan, bundledFor(id)), scan, true, 'folder', null, true);
    });
  };
}

const sysGroup = () => (st.local?.lib.systemFromInstall ? 'System presets' : 'Built-in system presets');
function printerOptions() {
  const hasUser = LIB.printers.some((p) => p.source === 'user');
  return LIB.printers.map((p) => ({ value: p.id, label: p.name, group: hasUser ? (p.source === 'user' ? 'User presets' : sysGroup()) : undefined }))
    .sort((a, b) => (a.group === 'User presets' ? 0 : 1) - (b.group === 'User presets' ? 0 : 1));
}
/** Like Bambu Studio: user presets first (full name), then system presets by type (short name). */
function filamentOptions(fils: ReturnType<typeof filamentsFor>) {
  const short = (n: string) => n.replace(/ @(BBL|Bambu Lab|System).*$/, '');
  const sys = fils.filter((f) => f.source !== 'user');
  const counts = new Map<string, number>();
  for (const f of sys) counts.set(short(f.name), (counts.get(short(f.name)) ?? 0) + 1);
  const user = fils.filter((f) => f.source === 'user').map((f) => ({ value: f.name, label: `${f.name} (${f.type})`, group: 'User presets' }));
  const system = sys.map((f) => ({ value: f.name, label: counts.get(short(f.name))! > 1 ? f.name : short(f.name), group: f.type }))
    .sort((a, b) => a.group.localeCompare(b.group) || a.label.localeCompare(b.label));
  return [...user, ...system];
}
function processOptions(procs: ReturnType<typeof processesFor>) {
  const user = procs.filter((p) => p.source === 'user');
  const group = (p: (typeof procs)[number]) => (user.length ? (p.source === 'user' ? 'User presets' : sysGroup()) : undefined);
  return [...user, ...procs.filter((p) => p.source !== 'user')].map((p) => ({ value: p.name, label: p.source === 'user' ? p.name : p.name.replace(/ @BBL.*$/, ''), group: group(p) }));
}
function presetHint(p: { source?: string; inherits?: string } | undefined) {
  if (p?.source === 'user') return `Your preset${p.inherits ? `, based on “${esc(p.inherits)}”` : ''}.`;
  if (p?.source === 'system') return `System preset from your ${slicerName()} install.`;
  return undefined;
}

initSplitters($('layout'), $('edge-sidebar'), $('viewport').parentElement!, $('edge-results'));

const vp = $('viewport');
vp.addEventListener('dragover', (e) => { e.preventDefault(); vp.classList.add('dragover'); });
vp.addEventListener('dragleave', () => vp.classList.remove('dragover'));
vp.addEventListener('drop', (e) => {
  e.preventDefault();
  vp.classList.remove('dragover');
  // a folder dropped on the view: the slicer folder, when one is chosen (models are single files)
  if (e.dataTransfer?.items?.[0]?.webkitGetAsEntry?.()?.isDirectory) { if (st.slicer) void dropFolder(e.dataTransfer); return; }
  const f = e.dataTransfer?.files[0];
  if (!f) return;
  if (f.name.toLowerCase().endsWith('.json')) importConfigFile(f); else loadFile(f);
});
async function importConfigFile(f: File) {
  try {
    const text = await f.text();
    // a PrusaSlicer preset or exported config (.ini); else a Bambu Studio / OrcaSlicer JSON
    if (/\.ini$/i.test(f.name)) {
      const cfg = prusaIniConfig(text);
      if (!cfg) throw new Error('no settings in it');
      applyBambuConfig(cfg, true, 'PrusaSlicer');
    } else applyBambuConfig(JSON.parse(text));
  } catch (e) { alert(`Could not read ${f.name}: ${(e as Error).message}`); }
}

// ------------------------------------------------------------------ sidebar

initFieldTips($('sidebar'));
/** A sidebar section; any change marks the results stale, and a `rebuild` field re-renders the sidebar. */
function section(title: string, fields: Field[], open = true, extra = '') {
  return formSection(title, fields, open, extra, (f) => { markStale(); if (f.rebuild) renderSidebar(); });
}

/** The brim each part on the selected plate gets from the current settings (auto: per part, as the slicer decides). */
function platePartBrims() {
  const s = st.settings, L = layout();
  return st.objects.filter((o) => placement(o, L).plate === st.plateSel).map((o) => {
    const local = { ...s, process: { ...s.process, ...o.process } };
    return {
      name: o.name,
      width: brimWidthFor(local.process.brimType === 'auto' ? firstLayer(o.mesh, local.process.firstLayerHeight, 0, 600) : null, local),
    };
  });
}
/** Under the Brim choice in auto mode: what auto gives each part, so it's clear why there is (or isn't) one. */
function autoBrimNote() {
  const parts = platePartBrims();
  const rule = "Bambu's auto brim goes on tall, narrow parts and leaves low or wide ones without.";
  if (!parts.length) return rule;
  const fmt = (w: number) => (w > 0 ? `${w.toFixed(1)} mm` : 'none');
  if (parts.length === 1) return `${parts[0].width > 0 ? `${fmt(parts[0].width)} for this part.` : 'No brim for this part.'} ${rule}`;
  const shown = parts.slice(0, 6).map((x) => `${esc(x.name)}: ${fmt(x.width)}`).join(' · ');
  return `${shown}${parts.length > 6 ? ' · …' : ''}. ${rule}`;
}

/** The selected filament preset with the values it takes for the selected process. */
const currentFilament = () => filamentForProcess(findFilament(st.filamentName), st.processName);

/** Under the bed field: says so when the filament asks for more than this printer's bed can give. */
function bedLimitNote() {
  const s = st.settings, max = s.printer.bedMax;
  if (max === undefined) return '';
  const f = currentFilament();
  const want = f ? plateTemp(f, st.plate) : undefined;
  const note = printerLimits(findPrinter(st.printerId)?.model).note;
  if (want !== undefined && want > max) return ` The filament profile asks for ${want} °C on this plate; this printer's bed tops out at ${max} °C${note ? ` (${note})` : ''}.`;
  if (s.bed.maxTemp && s.temps.bed > s.bed.maxTemp) return ` That's above the plate's maximum (${s.bed.maxTemp} °C).`;
  if (s.temps.bed >= max) return ` That's this printer's maximum${note ? ` (${note})` : ''}.`;
  return '';
}

function helpLabel(text: string, help: string, control?: string) {
  const label = control ? `<label for="${control}">${esc(text)}</label>` : `<span class="truncate">${esc(text)}</span>`;
  return `<span class="help-label" data-help="${esc(help)}">${label}<button type="button" aria-label="Help for ${esc(text)}" aria-description="${esc(help)}">?</button></span>`;
}

// Tab commits a number before the browser focuses the next element. Keep the
// current controls alive through that handoff, even if the change rebuilds them.
let tabbing = false, pendingSidebar = false;
$('sidebar').addEventListener('keydown', e => {
  if (e.key !== 'Tab' || !(e.target instanceof HTMLInputElement) || e.target.type !== 'number') return;
  tabbing = true;
  window.setTimeout(() => {
    tabbing = false;
    if (pendingSidebar) renderSidebar();
  }, 0);
});

function renderSidebar() {
  if (tabbing) { pendingSidebar = true; return; }
  pendingSidebar = false;
  const s = st.settings;
  const sb = $('sidebar');
  const focused = sb.querySelector<HTMLElement>(':focus');
  const setting = focused?.dataset.setting;
  const previous = new Map(Array.from(sb.querySelectorAll<HTMLDetailsElement>('details.section, details.compact'),
    d => [d.id || d.firstElementChild!.textContent, { open: d.open, focused: d.firstElementChild === focused }]));
  const restoreSections = () => {
    let heading: HTMLElement | undefined;
    for (const d of Array.from(sb.querySelectorAll<HTMLDetailsElement>('details.section, details.compact'))) {
      const summary = d.querySelector<HTMLElement>(':scope > summary')!;
      const prior = previous.get(d.id || summary.textContent);
      if (prior?.focused) heading = summary;
      if (prior && !(d.id === 'orientation' && (rotateOn || st.faceMode || plateOn)) &&
          !(d.id === 'preset-management' && st.pickExplain)) d.open = prior.open;
    }
    sb.scrollTop = scroll;
    // Shared form fields receive fresh IDs with each render.
    if (heading) {
      heading.focus({ preventScroll: true });
    } else if (setting) {
      sb.querySelector<HTMLElement>(`[data-setting="${CSS.escape(setting)}"]`)?.focus({ preventScroll: true });
    } else if (focused?.id) {
      // Keep the current control on worker completion. A deleted hole's index
      // may already belong to a different row, even when its ID still exists.
      const same = document.getElementById(focused.id);
      const next = focused.dataset.focusAfter;
      if (next && (!same || focused.hasAttribute('data-hole-del'))) document.getElementById(next)?.focus();
      else same?.focus({ preventScroll: true });
    }
  };
  const scroll = sb.scrollTop;
  hideFieldTip();
  sb.innerHTML = '';

  // Model
  const model = section('Model', [
    { label: 'Sample part', kind: 'select', options: [{ value: '', label: 'Choose…' }, ...SAMPLES.filter((x) => !x.resin || st.mode === 'resin').map((x) => ({ value: x.id, label: x.label }))], get: () => '', set: (v: string) => { const smp = SAMPLES.find((x) => x.id === v); if (smp) loadSample(smp); } },
  ], true, `
    <div class="file-row">
      <button id="btn-open">${st.mode === 'resin' ? 'Open model or slice…' : 'Open model…'}</button>
      <button id="btn-export" ${st.objects.length ? '' : 'disabled'} title="Save the plate as it is now: turned, raised, with Auto-fix's supports and holes. Each change can be left out.">Export…</button>
      <button id="btn-import"${st.mode === 'resin' ? ' hidden' : ''} title="Import Bambu Studio, OrcaSlicer or PrusaSlicer settings from a preset (JSON, INI) or a project 3MF">Import settings…</button>
      <input id="file-model" type="file" accept="${st.mode === 'resin' ? '.stl,.3mf,.obj,.ply,.goo,.sl1,.sl1s' : '.stl,.3mf,.obj,.ply'}" hidden>
      <input id="file-cfg" type="file" accept=".json,.3mf,.config,.ini" hidden>
    </div>
    ${st.modelName ? helpLabel(st.modelName, st.modelName + modelSize()) : '<div class="note">Drop a model here or choose a sample.</div>'}
    ${plateNotes()}
    ${st.notes.map((n) => `<div class="note${n.startsWith('⚠') ? ' warn' : ''}">${n}</div>`).join('')}
    ${st.mode === 'fdm' && selectedPart() ? `<details class="compact" id="orientation" ${rotateOn || st.faceMode || plateOn ? 'open' : ''}><summary>Orient &amp; scale <span class="truncate muted">${esc(selectedPart()!.name)}</span></summary>${orientHtml()}</details>` : orientHtml()}
    ${expOpen && st.objects.length ? exportHtml() : ''}`);
  sb.appendChild(model);
  wireOrient(model);
  wireExport(model);
  ($('btn-export') as HTMLButtonElement).onclick = () => { if (expOpen) { expOpen = false; renderSidebar(); } else openExport(); };
  ($('btn-open') as HTMLButtonElement).onclick = () => $('file-model').click();
  ($('btn-import') as HTMLButtonElement).onclick = () => $('file-cfg').click();
  ($('file-model') as HTMLInputElement).onchange = (e) => { const f = (e.target as HTMLInputElement).files?.[0]; if (f) loadFile(f); };
  ($('file-cfg') as HTMLInputElement).onchange = async (e) => {
    const f = (e.target as HTMLInputElement).files?.[0];
    if (!f) return;
    if (f.name.toLowerCase().endsWith('.3mf')) {
      const lm = await loadModelFile(f).catch((err) => { alert(err.message); return null; });
      if (lm?.bambuConfig) applyBambuConfig(lm.bambuConfig, true, lm.configFrom); else alert('No Bambu Studio or PrusaSlicer settings found in that 3MF.');
    } else importConfigFile(f);
  };
  if (st.mode === 'resin') {
    for (const el of resinSections(st.resin, (rebuild) => { markStale(); if (rebuild) { updateBed(); renderSidebar(); } })) sb.appendChild(el);
    restoreSections();
    return;
  }

  // Printer & materials
  const fils = filamentsFor(st.printerId, st.processName);
  const procs = processesFor(st.printerId);
  sb.appendChild(section('Printer & profile', [
    {
      label: 'Printer', kind: 'select', options: printerOptions(), get: () => st.printerId, rebuild: true,
      set: (v: string) => {
        st.printerId = v;
        const p = findPrinter(v)!;
        const fv = filamentsFor(v);
        if (!fv.some((f) => f.name === st.filamentName)) {
          const stem = st.filamentName.replace(/ @.*$/, '');
          st.filamentName = (fv.find((f) => f.name.replace(/ @.*$/, '') === stem) ?? fv.find((f) => f.type === s.filamentType && f.name.startsWith('Bambu')) ?? fv.find((f) => f.name === p.defaultFilament) ?? fv[0]).name;
        }
        validateSelection();
        rebuildSettings(); updateBed();
      },
    },
    {
      label: 'Filament', kind: 'select', rebuild: true,
      options: filamentOptions(fils), hint: [presetHint(findFilament(st.filamentName)), esc(materialNote(s.material))].filter(Boolean).join(' '),
      get: () => st.filamentName, set: (v: string) => { st.filamentName = v; rebuildSettings(); },
    },
    { label: 'Process', kind: 'select', rebuild: true, options: processOptions(procs), get: () => st.processName, set: (v: string) => { st.processName = v; validateSelection(); rebuildSettings(); }, hint: presetHint(LIB.processes.find((p) => p.name === st.processName)) },
    {
      label: 'Build plate', kind: 'select', rebuild: true, options: PLATES.map((p) => ({ value: p.id, label: p.label })), get: () => st.plate,
      set: (v: PlateType) => { st.plate = v; s.bed.plate = v; const f = currentFilament(); if (f) followPrinterFan(() => { s.temps.bed = Math.min(plateTemp(f, v), s.printer.bedMax ?? Infinity); }); saveSelection(); },
      hint: plateHint(), warn: true,
    },
    {
      label: 'Glue stick', kind: 'check', rebuild: true, get: () => s.bed.glue, set: (v: boolean) => { s.bed.glue = v; },
      hint: glueNotForPlate(s.bed.plate) ? 'Bambu Lab doesn’t recommend glue stick on the Cool Plate SuperTack, so Optimize never suggests it there.' : undefined, warn: s.bed.glue,
    },
    {
      label: 'Plate max (°C, 0 = no limit)', kind: 'number', min: 0, max: s.printer.bedMax ?? 130, step: 5, rebuild: true,
      get: () => st.plateMax, set: (v) => { st.plateMax = Math.max(0, v); s.bed.maxTemp = st.plateMax; saveSelection(); },
      hint: 'The hottest bed your plate takes, when that is below the filament’s range. Optimize never goes past it.',
    },
  ], true, localPresetsHtml()));
  wireLocalPresets();

  // Temperatures
  sb.appendChild(section('Temperatures', [
    { label: 'Nozzle (°C)', kind: 'number', min: 150, max: s.printer.nozzleMax ?? 350, step: 5, get: () => s.temps.nozzle, set: (v) => { s.temps.nozzle = v; } },
    { label: 'Bed (°C)', kind: 'number', min: 0, max: s.printer.bedMax ?? 130, step: 5, rebuild: true, get: () => s.temps.bed, set: (v) => followPrinterFan(() => { s.temps.bed = v; }), hint: `Plate surface about ${bedSurfaceTemp(s).toFixed(0)} °C: the sheet runs cooler than the heater, more so on an open frame.${bedLimitNote()}`, warn: bedLimitNote() !== '' },
    { label: 'Chamber heater (°C, 0 = off)', kind: 'number', min: 0, max: s.printer.chamberHeaterMax, step: 5, rebuild: true, get: () => s.temps.chamberTarget, set: (v) => followPrinterFan(() => { s.temps.chamberTarget = v; if (v > 0) { s.printer.enclosed = true; s.cooling.doorOpen = false; chamberBeforeOpen = null; } }), show: s.printer.chamberHeaterMax > 0 },
    { label: 'Room (°C)', kind: 'number', min: 5, max: 45, step: 1, rebuild: true, get: () => s.temps.room, set: (v) => { s.temps.room = v; } },
  ]));

  // Cooling
  sb.appendChild(section('Cooling', [
    { label: 'Part fan min (%)', kind: 'number', min: 0, max: 100, step: 5, get: () => s.cooling.fanMin, set: (v) => { s.cooling.fanMin = v; } },
    { label: 'Part fan max (%)', kind: 'number', min: 0, max: 100, step: 5, get: () => s.cooling.fanMax, set: (v) => { s.cooling.fanMax = v; } },
    { label: 'Fan min above layer time (s)', kind: 'number', min: 1, max: 300, step: 1, get: () => s.cooling.fanCoolingLayerTime, set: (v) => { s.cooling.fanCoolingLayerTime = v; } },
    { label: 'Slow down / max fan below (s)', kind: 'number', min: 0, max: 60, step: 1, get: () => s.cooling.slowDownLayerTime, set: (v) => { s.cooling.slowDownLayerTime = v; } },
    { label: 'No fan for first layers', kind: 'number', min: 0, max: 20, step: 1, get: () => s.cooling.closeFanFirstLayers, set: (v) => { s.cooling.closeFanFirstLayers = Math.round(v); } },
    { label: 'Aux (side) fan (%)', kind: 'number', min: 0, max: 100, step: 5, get: () => s.cooling.auxFan, set: (v) => { s.cooling.auxFan = v; }, show: s.printer.auxFan },
    { label: 'Enclosed printer', kind: 'check', rebuild: true, get: () => s.printer.enclosed, set: (v: boolean) => followPrinterFan(() => setEnclosed(v)), hint: /^Bambu Lab /.test(s.printer.name) ? undefined : 'Slicer profiles do not say whether a printer is enclosed; check this matches yours.', warn: true },
    {
      label: 'Chamber / exhaust fan', kind: 'select', rebuild: true, show: s.printer.enclosed,
      options: [{ value: 'off', label: 'Off' }, { value: 'auto', label: 'Auto-cooling (vent open, fan 30–50%)' }, { value: 'fixed', label: 'Fixed speed' }],
      get: () => s.cooling.chamberFan,
      set: (v: ChamberFanMode) => { s.cooling.chamberFan = v; if (v === 'fixed' && !(s.cooling.exhaustFan > 0)) s.cooling.exhaustFan = 70; },
      hint: chamberFanHint(),
    },
    { label: 'Auto-cooling holds chamber at (°C)', kind: 'number', min: 25, max: 65, step: 5, get: () => s.cooling.chamberAutoTemp, set: (v) => { s.cooling.chamberAutoTemp = v; }, show: s.printer.enclosed && s.cooling.chamberFan === 'auto' },
    { label: 'Chamber fan speed (%)', kind: 'number', min: 0, max: 100, step: 5, get: () => s.cooling.exhaustFan, set: (v) => { s.cooling.exhaustFan = v; }, show: s.printer.enclosed && s.cooling.chamberFan === 'fixed' },
    { label: 'Door / lid open', kind: 'check', rebuild: true, get: () => s.cooling.doorOpen, set: (v: boolean) => followPrinterFan(() => setDoorOpen(v)), show: s.printer.enclosed },
  ]));

  // Process
  const onPlate = st.objects.filter(o => placement(o, layout()).plate === st.plateSel);
  const objectMode = /\.3mf$/i.test(st.modelName) || st.objects.some(o => o.importedProcess || o.process);
  const part = onPlate.find(o => o.id === st.selId) ?? onPlate[0];
  const processFields = (o?: SceneObject): Field[] => {
    const proc = { ...s.process, ...o?.process };
    const edit = () => o ? (o.process ??= {}) : s.process;
    return [
      {
        label: 'Brim', kind: 'select', rebuild: true,
        options: [{ value: 'auto', label: 'Auto' }, { value: 'outer', label: 'Outer brim' }, { value: 'inner', label: 'Inner brim' }, { value: 'both', label: 'Outer + inner' }, { value: 'none', label: 'None' }],
        get: () => proc.brimType, set: (v: string) => { edit().brimType = v as BrimType; },
        hint: proc.brimType === 'auto' ? autoBrimNote() : 'Choose None to simulate without a brim. Auto lets the slicer decide based on the shape.',
      },
      { label: 'Brim width (mm)', kind: 'number', min: 1, max: 30, step: 1, get: () => proc.brimWidth, set: (v) => { edit().brimWidth = v; }, show: proc.brimType !== 'none' && proc.brimType !== 'auto' },
      { label: 'Sparse infill (%)', kind: 'number', min: 0, max: 100, step: 5, get: () => Math.round(proc.infill * 100), set: (v) => { edit().infill = v / 100; } },
      { label: 'Wall loops', kind: 'number', min: 1, max: 10, step: 1, get: () => proc.wallLoops, set: (v) => { edit().wallLoops = Math.round(v); } },
      { label: 'Top / bottom shell layers', kind: 'text', get: () => `${proc.topLayers} / ${proc.bottomLayers}`, set: (v: string) => { const [a, b] = v.split('/').map((x) => parseInt(x, 10)); if (a >= 0) edit().topLayers = a; if (b >= 0) edit().bottomLayers = b; } },
    ];
  };
  if (objectMode && part) {
    const fromFile = part.importedProcess;
    const original = JSON.stringify(part.process) === JSON.stringify(fromFile);
    const scope = onPlate.length > 1
      ? `<select id="object-select" aria-label="Object on this plate">${onPlate.map(o => `<option value="${o.id}" ${o === part ? 'selected' : ''}>${esc(o.name)}</option>`).join('')}</select>`
      : `<b class="truncate">${esc(part.name)}</b>`;
    const status = part.process ? original ? '3MF' : 'Edited' : 'Defaults';
    const object = formSection('Selected object settings', processFields(part), true, `
      <div class="object-scope">${scope}
        ${helpLabel(status, 'Edits apply only to this object for this session. Use defaults removes its overrides. Restore 3MF brings back the original values. Choose None under Brim to force it off.')}
      </div>`, field => {
        markStale();
        if (field.rebuild || original || status === 'Defaults' || JSON.stringify(part.process) === JSON.stringify(fromFile)) renderSidebar();
      });
    const body = object.querySelector('.fields')!;
    const more = document.createElement('details');
    more.className = 'compact';
    more.id = 'object-shells';
    more.innerHTML = '<summary>Walls &amp; shells</summary>';
    more.append(...Array.from(body.querySelectorAll('.field')).slice(-2));
    body.appendChild(more);
    body.insertAdjacentHTML('beforeend', `<div class="file-row object-actions">
      <button class="link" id="object-defaults" ${part.process ? '' : 'disabled'}>Use defaults</button>
      ${fromFile ? `<button class="link" id="object-restore" ${original ? 'disabled' : ''}>Restore 3MF</button>` : ''}
    </div>`);
    model.after(object);
    const picker = object.querySelector<HTMLSelectElement>('#object-select');
    if (picker) picker.onchange = () => {
      st.selId = Number(picker.value);
      viewer.select(st.selId);
      st.orientMsg = '';
      renderSidebar();
    };
    const reset = (source: 'defaults' | 'file') => {
      resetObjectProcess(part, source);
      markStale();
      renderSidebar();
    };
    $('object-defaults').onclick = () => reset('defaults');
    if (fromFile) $('object-restore').onclick = () => reset('file');
  }
  sb.appendChild(section(objectMode ? 'Process defaults' : 'Part & process', [
    { label: 'Layer height (mm)', kind: 'number', min: 0.04, max: 0.6, step: 0.02, get: () => s.process.layerHeight, set: (v) => { s.process.layerHeight = v; } },
    ...processFields().map(f => ({ ...f, rebuild: objectMode || f.rebuild })),
  ], false));

  // Advanced
  const m = s.material, c = s.calib;
  sb.appendChild(section('Material model & calibration', [
    { label: 'Physical model', kind: 'select', options: MATERIAL_FAMILIES.map((x) => ({ value: x, label: x })), get: () => m.name.split(' ')[0], set: (v: string) => { s.material = materialForType(v); }, rebuild: true, hint: `From filament type “${s.filamentType}”.` },
    { label: 'Shrinkage coeff. (µm/m·K)', kind: 'number', min: 10, max: 250, step: 1, get: () => Math.round(m.cte * 1e6), set: (v) => { m.cte = v * 1e-6; } },
    { label: 'Stress-free temp. (°C)', kind: 'number', min: 20, max: 250, step: 1, get: () => m.tSolid, set: (v) => { m.tSolid = v; }, hint: 'Glass transition (amorphous) or effective set point (semi-crystalline).' },
    { label: 'Young’s modulus (MPa)', kind: 'number', min: 10, max: 20000, step: 50, get: () => m.E, set: (v) => { m.E = v; } },
    { label: 'Bed adhesion (MPa)', kind: 'number', min: 0.01, max: 5, step: 0.05, get: () => m.adhesion, set: (v) => { m.adhesion = v; } },
    { label: 'Adhesion scale', kind: 'number', min: 0.1, max: 10, step: 0.1, get: () => c.adhesionScale, set: (v) => { c.adhesionScale = v; } },
    { label: 'Sideways nozzle force (N)', kind: 'number', min: 0, max: 20, step: 0.1, get: () => c.nozzleForce, set: (v) => { c.nozzleForce = v; }, hint: 'A test push at the top of the part. 1 N is about the pull of a hanging 100 g weight redirected sideways. The default is uncalibrated. Double the force to double the load percentage, or use 0 to disable the check.' },
    { label: 'Shrinkage scale', kind: 'number', min: 0.1, max: 5, step: 0.1, get: () => c.shrinkScale, set: (v) => { c.shrinkScale = v; } },
    { label: 'Relaxation scale', kind: 'number', min: 0.01, max: 100, step: 0.1, get: () => c.relaxScale, set: (v) => { c.relaxScale = v; }, hint: 'Multiplies the time fresh material takes to relax its shrinkage near the stress-free temperature: higher = less relief.' },
    { label: 'Creep scale', kind: 'number', min: 0, max: 1000, step: 0.1, get: () => c.creepScale, set: (v) => { c.creepScale = v; }, hint: 'Multiplies the time warm material takes to give way under the stress the rest of the part puts on it, over the print: higher = less creep, 0 = none.' },
    { label: 'Creep slow-down (K per decade)', kind: 'number', min: 1, max: 100, step: 1, get: () => c.creepDecadeK, set: (v) => { c.creepDecadeK = v; }, hint: 'How many degrees below the stress-free temperature creep takes to get ten times slower.' },
    { label: 'Bed grip in shear', kind: 'number', min: 0, max: 1, step: 0.000001, get: () => c.bondShear, set: (v) => { c.bondShear = v; }, hint: 'How hard the bed resists the part sliding while it prints, against how hard it holds it down. The warm first layer gives way, so near 0; the peel check at the end uses the full grip.' },
    { label: 'Part fan h at 100% (W/m²K)', kind: 'number', min: 0, max: 500, step: 5, get: () => c.hFanMax, set: (v) => { c.hFanMax = v; } },
    { label: 'Aux fan h at 100% (W/m²K)', kind: 'number', min: 0, max: 300, step: 5, get: () => c.hAuxMax, set: (v) => { c.hAuxMax = v; } },
    { label: 'Chamber fan draught h at 100% (W/m²K)', kind: 'number', min: 0, max: 200, step: 5, get: () => c.hVent, set: (v) => { c.hVent = v; }, hint: 'Extra cooling on the whole part from the air the chamber / exhaust fan draws through the case (Bambu auto-cooling runs it at 30–50% for PLA and PETG). Fitted to the scanned PLA and PETG pieces.' },
    { label: 'Plate resistance (m²K/W)', kind: 'number', min: 0, max: 0.05, step: 0.001, get: () => c.plateResistance, set: (v) => { c.plateResistance = v; }, hint: 'Heater to plate surface (sheet, magnet, coating). Higher = the surface runs cooler than the set bed temperature.' },
    { label: 'Build step (mm)', kind: 'number', min: 2, max: 100, step: 0.5, get: () => c.buildStep, set: (v) => { c.buildStep = v; }, hint: 'How often the part is solved on the bed while it grows. Each step is laid onto the cooled, shrunk part below, so smaller steps lock in more layer-on-layer mismatch: more curl after removal and more pull on the bed.' },
    { label: 'Enclosure heat gain', kind: 'number', min: 0, max: 1, step: 0.05, get: () => c.passiveChamberGain, set: (v) => { c.passiveChamberGain = v; }, hint: 'Fraction of (bed − room) the closed chamber reaches passively.' },
    { label: 'Take the part off when the bed is at (°C)', kind: 'number', min: 0, max: 120, step: 0.5, get: () => c.removeBedC, set: (v) => { c.removeBedC = v; }, hint: 'The part sits on the plate after the print until the bed has cooled to this, then comes off (0 = after a fixed 30 min). The scanned test pieces were taken off at a 35-40 °C bed, so 37.5 is what the calibration is fitted to.' },
    { label: 'Chamber cool-down to the room (min)', kind: 'number', min: 1, max: 600, step: 5, get: () => c.chamberCoolMin, set: (v) => { c.chamberCoolMin = v; }, hint: 'Time constant of the enclosure air falling to the room after the print. A closed H2D measured about 135 min.' },
    { label: 'Bed cool-down after the print (min)', kind: 'number', min: 1, max: 120, step: 1, get: () => c.bedCoolMin, set: (v) => { c.bedCoolMin = v; }, hint: 'Time constant of the bed falling toward the chamber once the heater is off at the end of the print. A bed that stays hot longer lets the finished part creep more while it is still held down: thin, long parts come off more arched. An H2D cooling from a 60 °C bed into a 36 °C chamber measured 18-20 min.' },
    { label: 'Compute', kind: 'select', options: [{ value: 'auto', label: 'Auto (WebGPU or CPU)' }, { value: 'cpu', label: 'CPU only' }], hint: 'Auto tries WebGPU at 6,000 voxels or more. Failed runs retry on CPU. Small numerical differences are possible.', get: () => s.compute ?? 'auto', set: (v) => { s.compute = v === 'cpu' ? 'cpu' : 'auto'; } },
    { label: 'Resolution', kind: 'select', options: [{ value: 'fast', label: 'Fast (~4k voxels)' }, { value: 'normal', label: 'Normal (~12k voxels, ~3× slower)' }, { value: 'fine', label: 'Fine (~32k voxels, slowest)' }], hint: `Voxels are never wider than ${MAX_DX.toFixed(1)} mm, so the pull at a part’s edge is not smeared out: a large part gets more voxels than this, and takes longer.`, get: () => s.resolution, set: (v) => { s.resolution = v; } },
    { label: 'Creep accuracy', kind: 'select', options: [{ value: '8', label: 'Quick (8 slices per step)' }, { value: '16', label: 'Standard (16 slices per step)' }, { value: '32', label: 'Accurate (32 slices per step, slower)' }], get: () => String(c.creepSubsteps), set: (v: string) => { c.creepSubsteps = Number(v); }, hint: 'How finely the time a part spends warm, on the bed during the print and the cool-down after it, is cut up to work out how it creeps. The calibration was fitted at Standard. With its steep creep slow-down, Accurate (32) leaves the ASA test bars up to 0.1 mm less arched (rms against the scans 0.117 mm, against 0.106 at Standard) in about 1.6 times as long; Quick takes about 40% of the time and is coarser still.' },

  ], false, `<div class="file-row"><button id="btn-cal-reset" class="link">Reset calibration</button></div>`));
  ($('btn-cal-reset') as HTMLButtonElement).onclick = () => { s.calib = { ...DEFAULT_CALIBRATION }; s.material = materialForType(s.filamentType); renderSidebar(); markStale(); };
  restoreSections();
}

/**
 * No enclosure, no chamber heating: switching the enclosure off turns the chamber heater to 0, and
 * switching it back on restores the heater setting it had (or the filament profile's), unless the
 * door is still open.
 */
function setEnclosed(v: boolean) {
  const s = st.settings;
  if (v === s.printer.enclosed) return;
  s.printer.enclosed = v;
  if (!v) {
    heaterOff();
    s.cooling.doorOpen = false;
  } else heaterBack();
}

/** An open door or lid lets the heat out, so the chamber heater goes to 0; closing it brings the setting back. */
function setDoorOpen(v: boolean) {
  const s = st.settings;
  if (v === s.cooling.doorOpen) return;
  s.cooling.doorOpen = v;
  if (v) heaterOff();
  else heaterBack();
}
function heaterOff() {
  const s = st.settings;
  // the door may already have switched it off: keep the setting from before that
  if (s.temps.chamberTarget > 0 || chamberBeforeOpen === null) chamberBeforeOpen = s.temps.chamberTarget;
  s.temps.chamberTarget = 0;
}
function heaterBack() {
  const s = st.settings;
  if (s.printer.chamberHeaterMax <= 0 || !s.printer.enclosed || s.cooling.doorOpen) return;
  s.temps.chamberTarget = chamberBeforeOpen ?? buildSettings(st.printerId, st.filamentName, st.processName, st.plate).temps.chamberTarget;
  chamberBeforeOpen = null;
}

/** What the printer itself does with the chamber fan for the current printer, filament and temperatures. */
function printerFan() {
  const s = st.settings;
  const p = findPrinter(st.printerId);
  const f = currentFilament() ?? { type: s.filamentType, vendor: undefined, airFiltration: 0, exhaustFan: 0, vitrification: undefined };
  return chamberFanFor({ model: p?.model ?? '', enclosed: s.printer.enclosed, airFiltration: p?.airFiltration }, f, s.temps.chamberTarget, s.temps.bed);
}
const sameFan = (a: Pick<SimSettings['cooling'], 'chamberFan' | 'chamberAutoTemp' | 'exhaustFan'>, b: typeof a) =>
  a.chamberFan === b.chamberFan && (a.chamberFan !== 'auto' || a.chamberAutoTemp === b.chamberAutoTemp) && (a.chamberFan !== 'fixed' || a.exhaustFan === b.exhaustFan);
/** Applies a change; if the chamber fan was on the printer's own behaviour, it follows the printer's new behaviour. */
function followPrinterFan(change: () => void) {
  const c = st.settings.cooling;
  const was = sameFan(c, printerFan());
  change();
  if (was) { const d = printerFan(); c.chamberFan = d.chamberFan; c.chamberAutoTemp = d.chamberAutoTemp; c.exhaustFan = d.exhaustFan; }
}
function chamberFanHint() {
  const d = printerFan();
  if (sameFan(st.settings.cooling, d)) return d.why;
  const what = d.chamberFan === 'off' ? 'off' : d.chamberFan === 'auto' ? `auto-cooling at ${d.chamberAutoTemp} °C` : `${d.exhaustFan}%`;
  return `Changed from what the printer does (${what}): ${d.why}`;
}

function plateHint() {
  const f = currentFilament();
  const key = PLATES.find((p) => p.id === st.plate)!.key;
  if (f && !((f[key] as number) > 0)) return 'This filament profile does not support this plate (bed temperature 0); using the textured PEI temperature.';
  return undefined;
}
/** Which parts get simulated, and any that stick out past a plate or sit off the plates. */
function plateNotes() {
  if (!st.objects.length) return '';
  const L = layout();
  const sliced = st.sliced && st.mode === 'resin' ? st.objects.find((o) => o.id === st.sliced!.objId) : undefined;
  const slicedNote = sliced && placement(sliced, L).plate === st.plateSel && !slicedOnPlate()
    ? '<div class="note">The sliced file shares this plate with other parts, so the plate is sliced from their meshes and the file\'s part from its rebuilt shape. Put it on a plate of its own to check its own layers.</div>' : '';
  const pl = st.objects.map((o) => ({ o, ...placement(o, L) }));
  const here = pl.filter((p) => p.plate === st.plateSel);
  const out: string[] = [];
  const parts = (n: number) => `${n} part${n === 1 ? '' : 's'}`;
  out.push(helpLabel(`Plate ${st.plateSel + 1} of ${st.plates} · ${parts(here.length)}`, 'Only the active plate is simulated. Click a plate to select it. Drag a part to move it, or press R to rotate it.'));
  if (!here.length) out.push('<div class="note warn">This plate is empty: drag parts onto it, or click another plate.</div>');
  const edge = here.filter((p) => !p.inside);
  if (edge.length) out.push(`<div class="note warn">⚠ ${edge.map((p) => esc(p.o.name)).slice(0, 3).join(', ')}${edge.length > 3 ? '…' : ''} ${edge.length === 1 ? 'sticks' : 'stick'} out past the plate edge (shown in amber). ${st.mode === 'resin' ? 'It will not fit on the build plate.' : 'Bambu Studio would not slice this plate.'}</div>`);
  const [, , bh] = buildVolume();
  const tall = here.filter((p) => p.inside && !buildFit(p.o, Infinity, Infinity, bh, st.mode === 'resin').fits);
  if (tall.length) out.push(`<div class="note warn">⚠ ${tall.map((p) => esc(p.o.name)).slice(0, 3).join(', ')}${tall.length > 3 ? '…' : ''} ${tall.length === 1 ? 'is' : 'are'} taller than the printer can build (${bh.toFixed(0)} mm): scale ${tall.length === 1 ? 'it' : 'them'} down or turn ${tall.length === 1 ? 'it' : 'them'}.</div>`);
  const off = pl.filter((p) => p.plate < 0).length;
  if (off) out.push(`<div class="note warn">⚠ ${parts(off)} off plate · excluded</div>`);
  if (slicedNote) out.push(slicedNote);

  return out.join('');
}
function modelSize() {
  if (!st.mesh) return '';
  const p = st.mesh.positions;
  const mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < p.length; i += 3) for (let c = 0; c < 3; c++) { mn[c] = Math.min(mn[c], p[i + c]); mx[c] = Math.max(mx[c], p[i + c]); }
  const size = ` · ${(mx[0] - mn[0]).toFixed(1)} × ${(mx[1] - mn[1]).toFixed(1)} × ${(mx[2] - mn[2]).toFixed(1)} mm`;
  if (st.sliced && st.objects.some((o) => o.id === st.sliced!.objId)) return `${size} · sliced`;
  // the parts' own triangles: a hollow's cavity surface is WarpSim's, not the file's
  const L = layout(), own = st.objects.filter((o) => placement(o, L).plate === st.plateSel).reduce((n, o) => n + o.mesh.indices.length / 3, 0);
  return `${size} · ${own.toLocaleString()} triangles`;
}

// ------------------------------------------------------------------ results

/** Each part on the simulated plate with its own verdict, worst first. Pieces are matched to the plate's parts by where they stand. */
function partVerdicts(m: Metrics) {
  const ps = m.pieces ?? [];
  if (ps.length < 2) return [];
  const L = layout();
  const [ox, oy] = plateOrigin(st.plateSel, L);
  const on = st.objects.filter((o) => placement(o, L).plate === st.plateSel);
  const byObj = new Map<string, { name: string; kind: LiftKind; peelRisk: number; toppleRisk: number }>();
  const rank: Record<LiftKind, number> = { holds: 0, eases: 1, marginal: 2, slight: 3, lifts: 4, off: 5 };
  ps.forEach((p, i) => {
    let o: SceneObject | null = null, best = Infinity;
    for (const c of on) {
      const dx = Math.max(0, Math.abs(p.at[0] - (c.x - ox)) - c.half[0]), dy = Math.max(0, Math.abs(p.at[1] - (c.y - oy)) - c.half[1]);
      const d = Math.hypot(dx, dy) + 1e-3 * Math.hypot(p.at[0] - (c.x - ox), p.at[1] - (c.y - oy));
      if (d < best) { best = d; o = c; }
    }
    const key = o ? `o${o.id}` : `p${i}`;
    const k = pieceKind(p, m), prev = byObj.get(key);
    const toppleRisk = Math.max(prev?.toppleRisk ?? 0, p.toppleRisk);
    if (!prev || rank[k] > rank[prev.kind] || (rank[k] === rank[prev.kind] && p.peelRisk > prev.peelRisk)) {
      byObj.set(key, { name: o?.name ?? `Piece ${i + 1}`, kind: k, peelRisk: p.peelRisk, toppleRisk });
    } else prev.toppleRisk = toppleRisk;
  });
  return [...byObj.values()].sort((a, b) => rank[b.kind] - rank[a.kind] || b.peelRisk - a.peelRisk);
}

function renderMetrics() {
  const host = $('metrics');
  if (st.mode === 'resin') {
    const rr = shownRun();
    host.innerHTML = rr ? (st.fix ? fixTileHtml(st.fix.r, fixShown(), st.fixDirty) : '') + resinMetricsHtml(rr, st.resin, st.stale, fmtTime, st.resinCurl?.result ?? st.resinCurlF)
      : st.mesh ? '<p class="muted">Ready. Press <b>Simulate</b> to check each layer for islands, overhangs, suction cups and resin traps.</p>'
        : '<p class="muted">Load a model (with its supports, if it has them), choose the printer and resin, then press <b>Simulate</b>.</p>';
    host.querySelectorAll<HTMLButtonElement>('[data-fixshow]').forEach((b) => {
      b.onclick = () => { st.fixShow = b.dataset.fixshow as 'after' | 'before'; showResinLayer(); renderViewControls(); renderMetrics(); renderTabs(); };
    });
    return;
  }
  const r = st.result;
  if (!r) {
    host.innerHTML = st.mesh
      ? `<p class="muted">Ready. Press <b>Simulate</b> to check warping and knock-over risk. <b>Sensitivity</b> shows which settings matter. <b>Optimize</b> searches for settings that reduce both risks.</p>`
      : `<p class="muted">Load a model (or pick a sample part on the left), choose your printer and filament, then press <b>Simulate</b>.</p>`;
    return;
  }
  const m = r.metrics;
  const sRisk = statusOf(liftKind(m).kind);
  const curl = m.rockAfter >= 0 ? 'edges curl up' : 'edges curl down';
  const byPart = partVerdicts(m);
  const high = m.toppleRisk >= 1, caution = m.toppleRisk >= TOPPLE_CAUTION;
  const post = m.pieces.find(p => p.toppleRisk === m.toppleRisk);
  const unstable = m.offBed || m.runaway;
  const limit = m.toppleRisk > 0 ? m.nozzleForce / m.toppleRisk : 0;
  host.innerHTML = `
    <div class="tile"><div class="k">Peel risk while printing${byPart.length > 1 ? ' (worst part)' : ''}</div><div class="v">${formatMetric(m.peelRisk, true)}</div>
      <div class="s"><span class="status-dot" style="background:${sRisk.color}"></span>${sRisk.icon} ${sRisk.label}</div></div>
    ${m.nozzleForce && post ? `<div class="tile knock-load"><div class="k">Knock-over load${byPart.length > 1 ? ' (worst part)' : ''}</div>
      <div class="v">${unstable ? '–' : formatMetric(m.toppleRisk, true)}</div>
      <div class="s" style="color:var(--${unstable || high ? 'critical' : caution ? 'warning' : 'good'})">${m.offBed ? 'Base detached' : m.runaway ? 'Base still peeling' : high ? 'High knock-over risk' : caution ? 'Limited margin' : 'Below caution level'}</div>
      <div class="s muted" title="${unstable ? 'No stable footprint for a force estimate.' : `Estimated limit ${+limit.toPrecision(2)} N. At 100% a push in the weakest direction could start more peeling. This is not a failure probability.`}">Assumed ${m.nozzleForce} N at ${post.height.toFixed(1)} mm</div></div>` : ''}
    ${partMetricsHtml(byPart, !!m.nozzleForce)}
    ${m.offBed
      ? `<div class="tile"><div class="k">Corner lift on bed</div><div class="v">Comes off</div>
      <div class="s muted">${(m.detachedFraction * 100).toFixed(0)}% of first layer let go</div></div>
    <div class="tile"><div class="k">Distortion after removal</div><div class="v">–</div>
      <div class="s muted">the print fails before it ends</div></div>`
      : `<div class="tile"><div class="k">Corner lift on bed</div><div class="v">${m.maxLiftOnBed.toFixed(2)} mm</div>
      <div class="s muted">${(m.detachedFraction * 100).toFixed(0)}% of first layer let go${m.runaway ? ' · still peeling' : ''}</div></div>
    <div class="tile"><div class="k">Distortion after removal</div><div class="v">${m.flatnessAfter.toFixed(2)} mm</div>
      <div class="s muted">bottom flatness · ${curl}${st.settings.calib.removeBedC > 0 ? ` · off at ${+st.settings.calib.removeBedC.toFixed(1)} °C bed` : ''}</div></div>`}
    <div class="tile"><div class="k">Warp score</div><div class="v">${formatMetric(m.score)}</div><div class="s muted">lower is better</div></div>
    <div class="tile"><div class="k">Chamber air</div><div class="v">${m.chamberTemp.toFixed(0)} °C</div><div class="s muted">${st.settings.printer.enclosed ? (st.settings.cooling.doorOpen ? 'door open' : 'enclosed') : 'open frame'}</div></div>
    <div class="tile"><div class="k">Print time (est.)</div><div class="v">${fmtTime(m.printTime)}</div><div class="s muted">${r.voxels.length.toLocaleString()} voxels · ${r.grid.dx.toFixed(1)}×${r.grid.dz.toFixed(1)} mm</div></div>
    ${st.stale ? '<div class="tile" style="align-self:center;border-style:dashed"><div class="k">Settings changed</div><div class="s">Press Simulate to update</div></div>' : ''}`;
}

function renderTabs() {
  if (st.mode === 'resin') {
    const rt: { id: State['resinTab']; label: string }[] = [{ id: 'summary', label: 'Summary' }, { id: 'issues', label: 'Issues' }, ...(st.fix ? [{ id: 'fixes' as const, label: 'Fixes' }] : [])];
    if (st.resinTab === 'fixes' && !st.fix) st.resinTab = 'summary';
    const th = $('tabs');
    th.innerHTML = rt.map((t) => `<button data-tab="${t.id}" class="${st.resinTab === t.id ? 'active' : ''}">${t.label}</button>`).join('');
    th.querySelectorAll('button').forEach((b) => { (b as HTMLButtonElement).onclick = () => { st.resinTab = b.dataset.tab as State['resinTab']; renderTabs(); }; });
    const body = $('tab-body'), rr = shownRun();
    if (!rr) {
      body.innerHTML = `<p class="muted">WarpSim's resin mode checks a bottom-up resin print layer by layer, from the plate up as it grows: islands with nothing under them, overhangs reaching too far past the layer below, suction cups (cavities closed toward the plate and open to the film) and resin traps. Load the model with its supports to check them too.</p>`;
      return;
    }
    if (st.resinTab === 'summary') { body.innerHTML = resinSummaryHtml(rr); return; }
    if (st.resinTab === 'fixes' && st.fix) {
      const fx = st.fix;
      body.innerHTML = fixTabHtml(fx.r, st.fixDirty, st.fixView);
      const v = st.fixView;
      body.querySelectorAll<HTMLButtonElement>('[data-fixfilter]').forEach((b) => { b.onclick = () => { v.show = b.dataset.fixfilter as FixFilter; renderTabs(); }; });
      const ks = body.querySelector<HTMLSelectElement>('select[data-fixkind]');
      if (ks) ks.onchange = () => { v.kind = ks.value as FixView['kind']; renderTabs(); };
      body.querySelectorAll<HTMLElement>('th[data-sort]').forEach((h) => { h.onclick = () => { const col = h.dataset.sort as FixView['sort']['col']; v.sort = { col, dir: v.sort.col === col ? (-v.sort.dir as 1 | -1) : col === 'size' ? -1 : 1 }; renderTabs(); }; });
      body.querySelectorAll<HTMLElement>('th[data-fsort]').forEach((h) => { h.onclick = () => { const col = h.dataset.fsort as FixView['fsort']['col']; v.fsort = { col, dir: v.fsort.col === col ? (-v.fsort.dir as 1 | -1) : col === 'what' ? -1 : 1 }; renderTabs(); }; });
      body.querySelectorAll<HTMLInputElement>('input[data-fixon]').forEach((cb) => {
        if (cb.dataset.mixed) cb.indeterminate = true;
        cb.onclick = (e) => {
          e.stopPropagation();
          const ids = new Set(cb.dataset.fixon!.split(',').map(Number));
          for (const f of fx.r.fixes) if (ids.has(f.id)) f.on = cb.checked;
          st.fixDirty = true; st.fixShow = 'after';
          showResinLayer(); renderMetrics(); renderTabs();
        };
      });
      body.querySelectorAll<HTMLElement>('tr[data-fixgroup]').forEach((tr) => {
        tr.onclick = () => { const f = fx.r.fixes.find((q) => q.id === +tr.dataset.fixgroup!.split(',')[0]); if (f) goToZ(f.for.at[2]); };
      });
      body.querySelectorAll<HTMLElement>('tr[data-outcome]').forEach((tr) => { tr.onclick = () => goToZ(fx.r.outcomes[+tr.dataset.outcome!].at[2]); });
      const rc = document.getElementById('fix-recheck');
      if (rc) rc.onclick = () => void recheckFixes();
      $('fix-save2').onclick = () => openExport();
      $('fix-drop').onclick = () => { dropFix(); showResinLayer(); renderViewControls(); renderMetrics(); renderTabs(); updateRunButtons(); };
      return;
    }
    const rows = issueRows(issueList(rr, st.allIssues)), hidden = issueList(rr, true).length - issueList(rr).length;
    body.innerHTML = resinIssuesHtml(rr, rows, st.allIssues, hidden);
    const all = document.getElementById('issues-all') as HTMLInputElement | null;
    if (all) all.onchange = () => { st.allIssues = all.checked; showResinLayer(); renderTabs(); };
    body.querySelectorAll<HTMLElement>('tr[data-issue]').forEach((tr) => {
      tr.onclick = () => {
        const i = rows[+tr.dataset.issue!].issue;
        st.resinLayer = issueLayer(i);
        viewer.mode = i.kind === 'weak' ? 'peel' : 'layer';
        showResinLayer(); renderViewControls();
      };
    });
    return;
  }
  const tabs: { id: State['tab']; label: string }[] = [
    { id: 'summary', label: 'Summary' },
    { id: 'layers', label: 'Cooling per layer' },
    { id: 'sens', label: 'Sensitivity' },
    { id: 'opt', label: 'Optimizer' },
  ];
  const th = $('tabs');
  th.innerHTML = tabs.map((t) => `<button data-tab="${t.id}" class="${st.tab === t.id ? 'active' : ''}">${t.label}</button>`).join('');
  th.querySelectorAll('button').forEach((b) => { (b as HTMLButtonElement).onclick = () => { st.tab = b.dataset.tab as State['tab']; renderTabs(); }; });
  const body = $('tab-body');
  body.innerHTML = '';
  const r = st.result;
  if (st.tab === 'summary') {
    if (!r) { body.innerHTML = `<p class="muted">${aboutText()}</p>`; return; }
    const tips = advice(r);
    body.innerHTML = `
      ${r.warnings.length ? `<h4>Warnings</h4><ul class="warnings">${r.warnings.map((w) => `<li>${w}</li>`).join('')}</ul>` : ''}
      <h4>What the simulation says</h4><ul class="warnings">${tips.map((t) => `<li>${t}</li>`).join('')}</ul>
      ${st.simRemoval && !r.metrics.offBed ? removalHtml(st.simRemoval, false) : ''}
      <p class="note">Model: layer-by-layer heat flow with Bambu’s fan logic → temperature-dependent stress relaxation → voxel FEM with the first layer bonded to the plate (bonds let go above the plate’s peel strength). Numbers are only as good as the calibration: compare against a real print and adjust <i>Material model & calibration</i>. Mechanical solver: ${r.backend ?? 'CPU'}. Solve times: ${Object.entries(r.timings).map(([k, v]) => `${k} ${v} ms`).join(', ')}.</p>`;
  } else if (st.tab === 'layers') {
    if (!r) { body.innerHTML = '<p class="muted">Run a simulation to see the per-layer fan speeds and layer times.</p>'; return; }
    renderLayerCharts(body, r.layers);
  } else if (st.tab === 'sens') {
    body.appendChild(paramPicker('sens'));
    const host = document.createElement('div');
    body.appendChild(host);
    if (!st.sens) { host.innerHTML = '<p class="muted">Press <b>Sensitivity</b> to see which settings change warping the most for this part.</p>'; return; }
    renderTornado(host, st.sens.baseline.score, st.sens.entries, UNITS);
  } else {
    const picker = paramPicker('opt');
    const host = document.createElement('div');
    body.append(picker, host);
    if (!st.opt) { host.innerHTML = '<p class="muted">Press <b>Optimize</b> to search for settings that minimise the warp score (pattern search, ~45 fast simulations).</p>'; return; }
    renderOpt(host, st.opt);
    body.prepend(host.querySelector('.opt-head')!); // the outcome and its Apply button come first
  }
}

const UNITS: Record<string, string> = { bedTemp: ' °C', chamberTarget: ' °C', fanMin: '%', fanMax: '%', auxFan: '%', exhaustFan: '%', chamberAutoTemp: ' °C', closeFanFirstLayers: '', brimWidth: ' mm', infill: '%', wallLoops: ' loops', bottomLayers: ' layers', topLayers: ' layers', doorOpen: 'bool', glue: 'bool' };

const STRENGTH_TIP = 'Off by default because fewer walls, fewer shell layers or less infill can weaken the part.';
const PART_FAN_TIP = 'Off unless you tick it: less part fan can leave overhangs, bridges and small features drooping or rough. Tick it for a part without them.';
function paramPicker(tab: keyof typeof pickers) {
  const d = pickers[tab];
  const title = tab === 'sens' ? 'Settings to sweep' : 'Settings the optimizer may change';
  const hint = tab === 'sens' ? 'Each setting runs at its lowest and highest values at fast resolution.' : 'Untick to lock one.';
  const groups = paramGroups(defaultParams(activeSettings()));
  const rows = Array.from(groups.values()).flat();
  const updateCount = () => {
    const count = d.querySelector('[data-count]')!;
    count.textContent = `${title} · ${d.querySelectorAll('input:checked').length} of ${rows.length} ticked`;
  };
  // A sidebar edit can commit between mouse down and mouse up on the picker.
  const inputs = d.querySelectorAll('input');
  if (d.hasChildNodes() && inputs.length === rows.length && rows.every((p, i) => inputs[i].dataset.k === p.key)) {
    rows.forEach((p, i) => { inputs[i].checked = st.paramsOn.has(p.key); });
    updateCount();
    return d;
  }
  d.className = 'compact param-picker';
  const option = (p: ParamSpec) => {
    const tip = p.key === 'fanMin' || p.key === 'fanMax' ? PART_FAN_TIP : STRENGTH_TIP;
    return `<label${p.offByDefault ? ` title="${tip}"` : ''}><input type="checkbox" data-k="${p.key}" ${st.paramsOn.has(p.key) ? 'checked' : ''}>
      <span>${p.label}</span></label>`;
  };
  d.innerHTML = `<summary><span data-count></span><span class="note">${hint}</span></summary>
    <div class="param-groups">${Array.from(groups, ([name, params]) =>
      `<fieldset><legend>${name}</legend>${params.map(option).join('')}</fieldset>`).join('')}</div>`;
  updateCount();
  d.querySelectorAll('input').forEach(i => {
    i.onchange = () => {
      const k = i.dataset.k as ParamKey;
      if (i.checked) st.paramsOn.add(k); else st.paramsOn.delete(k);
      updateCount();
      updateRunButtons();
    };
  });
  return d;
}

/** How an optimizer run came out: did it beat the current settings, by how much, how many settings changed. */
function optSummary(o: OptimizeResult) {
  const changed = (Object.keys(o.values) as ParamKey[]).filter((k) => o.values[k] !== o.baseValues[k]).length;
  const better = changed > 0 && o.best.score < o.baseline.score - 1e-3;
  const pct = o.baseline.score > 0 ? Math.round((1 - o.best.score / o.baseline.score) * 100) : 0;
  const headline = better
    ? `Warp score ${formatMetric(o.baseline.score)} → ${formatMetric(o.best.score)}`
    : 'Nothing better found';
  const detail = better
    ? `${pct}% lower · ${changed} setting${changed === 1 ? '' : 's'} changed`
    : `than your current settings (warp score ${formatMetric(o.baseline.score)})`;
  return { better, headline, detail };
}

function applyOpt(o: OptimizeResult) {
  const onPlate = st.objects.filter(obj => placement(obj, layout()).plate === st.plateSel);
  applySuggestion(st.settings, onPlate, o);
  st.optState = 'applied';
  lastRun.applied = searchKey();
  renderOptBanner();
  renderSidebar();
  markStale();
  simulate();
}

function showTab(tab: State['tab']) {
  st.tab = tab;
  renderTabs();
  $('tab-body').scrollTop = 0;
}

/** The card over the 3D view when the optimizer finishes, so its result (and Apply) can't be missed. */
function renderOptBanner() {
  const el = $('opt-banner');
  const o = st.opt;
  if (!o || st.optState !== 'new') { el.hidden = true; el.innerHTML = ''; return; }
  const sum = optSummary(o);
  el.hidden = false;
  el.classList.toggle('better', sum.better);
  el.innerHTML = `
    <div class="opt-banner-text"><div class="k">Optimizer</div><b>${sum.headline}</b> <span class="muted">${sum.detail}</span>${o.removal ? `<div class="muted">${removalShort(o.removal)}</div>` : ''}
      ${o.suggestions.length ? '<div data-opt-extra>See Optimize for more options that may weaken the part.</div>' : ''}
    </div>
    <div class="opt-banner-actions">
      ${sum.better ? '<button class="primary" data-act="apply">Apply and simulate</button>' : ''}
      <button data-act="details">${sum.better ? 'See changes' : 'Details'}</button>
      <button class="link" data-act="close" aria-label="Dismiss" title="Dismiss">✕</button>
    </div>`;
  el.querySelectorAll<HTMLButtonElement>('button').forEach((b) => {
    b.onclick = () => {
      if (b.dataset.act === 'apply') applyOpt(o);
      else if (b.dataset.act === 'details') { showTab('opt'); ($('btn-apply') ?? $('btn-retry'))?.focus(); }
      else { st.optState = 'dismissed'; renderOptBanner(); }
    };
  });
}

function renderOpt(host: HTMLElement, o: OptimizeResult) {
  const specs = defaultParams(activeSettings());
  const sum = optSummary(o);
  const fmt = (k: ParamKey, v: number | undefined) => (v === undefined ? '–' : UNITS[k] === 'bool' ? (v ? 'on' : 'off') : `${+v.toFixed(2)}${UNITS[k] ?? ''}`);
  // only the settings it changes, biggest effect first (effect = how much the score rises if that change is left out)
  const all = Object.keys(o.values) as ParamKey[];
  const changedKeys = all.filter((k) => o.values[k] !== o.baseValues[k])
    .sort((a, b) => (o.impact?.[b] ?? 0) - (o.impact?.[a] ?? 0));
  const effect = (k: ParamKey) => {
    const d = o.impact?.[k];
    if (d === undefined) return '–';
    return Math.abs(d) < 0.005 ? 'small' : formatMetric(-d, false, true);
  };
  const rows = changedKeys.map((key) => {
    const label = specs.find((p) => p.key === key)?.label ?? key;
    return `<tr><td>${label}</td><td>${fmt(key, o.baseValues[key])}</td><td class="changed">${fmt(key, o.values[key])}</td><td>${effect(key)}</td></tr>`;
  }).join('');
  const kept = all.length - changedKeys.length;
  const mrow = (label: string, a: number, b: number, unit: string, pct = false) =>
    `<tr><td>${label}</td><td>${formatMetric(a, pct) + unit}</td><td class="${Math.abs(a - b) > 1e-3 ? 'changed' : ''}">${formatMetric(b, pct) + unit}</td></tr>`;
  const was = st.optState === 'applied' ? 'Before' : 'Current';
  const options = o.suggestions.map(({ key, current, tested, gain }) =>
    `<li>${specs.find(p => p.key === key)?.label}: ${current} → ${tested} (warp score −${gain.toFixed(3)})</li>`).join('');
  host.innerHTML = `
    <div class="opt-head${sum.better ? ' better' : ''}">
      <div><b>${sum.headline}</b> <span class="muted">${sum.detail}${st.optState === 'applied' ? ' · applied' : ''}</span></div>
      ${sum.better ? `<button id="btn-apply" class="${st.optState === 'applied' ? '' : 'primary'}">${st.optState === 'applied' ? 'Apply again and simulate' : 'Apply suggested settings and simulate'}</button>` : ''}
    </div>
    ${options ? `<div data-opt-extra ${canRetry(searchKey()) ? '' : 'hidden'}>
      <b>Other settings worth trying</b>
      <p class="note">Each change was simulated separately from the final search settings. On mixed plates the current value is the largest, and the tested value applies to every object on this plate.</p>
      <ul>${options}</ul>
      <p><b>These changes may weaken the part.</b> WarpSim does not measure strength.</p>
      <button id="btn-retry">Tick these settings and optimize again</button>
    </div>` : ''}
    <div class="chart-row">
      <div>
        ${changedKeys.length ? `<table class="data opt-table"><tr><th>Change</th><th>${was}</th><th>Suggested</th><th title="How much this one change lowers the warp score, judged by leaving it out of the suggestion">Score effect</th></tr>${rows}</table>` : '<p class="muted">No setting changes suggested.</p>'}
        ${kept ? `<p class="note">${kept} other setting${kept === 1 ? '' : 's'} the optimizer could change stay${kept === 1 ? 's' : ''} as ${kept === 1 ? 'it is' : 'they are'}.</p>` : ''}
      </div>
      <table class="data opt-table"><tr><th>Result (fast resolution)</th><th>${was}</th><th>Suggested</th></tr>
        ${mrow('Peel risk', o.baseline.peelRisk, o.best.peelRisk, '', true)}
        ${o.best.nozzleForce ? mrow(`Knock-over before peeling (${o.best.nozzleForce} N)`, o.baseline.toppleRisk, o.best.toppleRisk, '', true) : ''}
        ${mrow('Distortion after removal', o.baseline.flatnessAfter, o.best.flatnessAfter, ' mm')}
        ${mrow('Chamber air', o.baseline.chamberTemp, o.best.chamberTemp, ' °C')}
        ${mrow('Warp score', o.baseline.score, o.best.score, '')}
      </table>
    </div>
    ${o.best.toppleRisk >= TOPPLE_CAUTION ? '<p class="note"><b>Knock-over risk remains.</b> Try a lower orientation or brace the part with supports. Check the sliced first layer before printing.</p>' : ''}
    ${o.removal ? removalHtml(o.removal, sum.better) : ''}
    <p class="note">${o.evaluations} simulations${o.suggestionRuns ? `, including ${o.suggestionRuns} to check unticked settings` : ''}. Score effect is how much worse the suggestion gets without that one change; changes help each other, so the effects don't add up to the total. Suggested settings respect the material’s chamber limit; part-fan max is kept at ≥30% for overhangs and bridges; still check quality if fan speeds dropped a lot.</p>`;
  const apply = host.querySelector<HTMLButtonElement>('#btn-apply');
  if (apply) apply.onclick = () => applyOpt(o);
  const retry = host.querySelector<HTMLButtonElement>('#btn-retry');
  if (retry) retry.onclick = () => {
    if (st.opt !== o || !canRetry(searchKey())) return;
    for (const { key } of o.suggestions) st.paramsOn.add(key);
    renderTabs();
    void runOptimize();
  };
}

const degC = (t: number) => `${+t.toFixed(1)} °C`;
/** When the part comes off: as the print ends, or so long after it. */
function removalWhen(a: RemovalAdvice, i: number) {
  const p = a.points[i];
  return p.coolTime <= 0 ? `as the print ends (bed set to ${degC(a.printBedC)})` : `about ${Math.max(1, Math.round(p.coolTime / 60))} min after the print ends`;
}
/** The point the advice names: the warmest good one when waiting helps, else the last good one before it cools too far. */
function removalPick(a: RemovalAdvice) {
  return a.kind === 'early' ? a.to : a.kind === 'any' ? 0 : a.from;
}

/** One line for the optimizer banner. */
function removalShort(a: RemovalAdvice) {
  const P = a.points;
  switch (a.kind) {
    case 'wait': return `Take it off once the bed is at ${degC(P[a.from].bedC)} or lower`;
    case 'early': return a.to === 0 ? 'Take it off as soon as the print ends' : `Take it off before the bed cools below ${degC(P[a.to].bedC)}`;
    case 'window': return `Take it off when the bed is between ${degC(P[a.to].bedC)} and ${degC(P[a.from].bedC)}`;
    default: return 'Take it off whenever suits: the bed temperature hardly matters';
  }
}

/** The optimizer's advice on when to take the part off the plate, with the sweep behind it. */
function removalHtml(a: RemovalAdvice, suggested: boolean) {
  const P = a.points, last = P.length - 1, pick = removalPick(a);
  const mm = (i: number) => `${P[i].flatnessAfter.toFixed(2)} mm`;
  const tol = `${a.tolerance.toFixed(2)} mm`;
  const lines: string[] = [];
  let head: string;
  if (a.kind === 'wait') {
    head = `Wait until the bed is at ${degC(P[a.from].bedC)} or lower before taking the part off (${removalWhen(a, a.from)}) for the best results.`;
    if (a.from < last) lines.push(`Waiting on to ${degC(P[last].bedC)} (${removalWhen(a, last)}) gains under ${tol}: not worth the wait.`);
    else lines.push(`The part keeps flattening as the bed cools, so this is the coldest the bed gets within 2 h: ${mm(a.from)} here, against ${mm(0)} if taken off as the print ends.`);
    if (a.nowToo) lines.push(`Taking it off straight away, as the print ends, comes out about as flat (${mm(0)}); it is the time in between that is worse.`);
  } else if (a.kind === 'early') {
    head = a.to === 0
      ? `Take the part off as soon as the print ends, while the bed is still hot, for the best results.`
      : `Take the part off before the bed cools below ${degC(P[a.to].bedC)} (${removalWhen(a, a.to)}) for the best results: the sooner the better.`;
    lines.push(`The model has this part warping more the longer it cools on the plate (${mm(a.best)} at best, ${mm(last)} by ${degC(P[last].bedC)}). That runs against the usual advice to let parts cool on the plate, so treat it with care.`);
  } else if (a.kind === 'window') {
    head = a.from === a.to
      ? `Take the part off when the bed is at about ${degC(P[a.from].bedC)} (about ${Math.round(P[a.from].coolTime / 60)} min after the print ends) for the best results.`
      : `Take the part off when the bed is between ${degC(P[a.to].bedC)} and ${degC(P[a.from].bedC)} (about ${Math.round(P[a.from].coolTime / 60)}–${Math.round(P[a.to].coolTime / 60)} min after the print ends) for the best results.`;
  } else {
    head = `The bed temperature at removal hardly matters for this part (all within ${tol} of each other): take it off whenever suits.`;
  }
  const rows = P.map((p, i) => {
    const good = i >= a.from && i <= a.to;
    const cls = i === pick ? ' class="changed"' : '';
    const label = i === 0 ? `${degC(a.printBedC)} (as it ends)` : degC(p.bedC);
    return `<tr><td${cls}>${label}${i === pick ? ' ←' : ''}</td><td${cls}>${p.coolTime <= 0 ? '0' : Math.round(p.coolTime / 60)} min</td><td${cls}>${p.flatnessAfter.toFixed(2)} mm${good ? ' ✓' : ''}</td></tr>`;
  }).join('');
  return `
    <h4 style="margin:14px 0 4px">When to take it off</h4>
    <p><b>${head}</b></p>
    ${lines.map((l) => `<p class="muted" style="margin:2px 0">${l}</p>`).join('')}
    <table class="data opt-table" style="margin-top:6px"><tr><th>Bed at removal</th><th>After the print</th><th title="Bottom flatness once off the plate and cooled, with the ${suggested ? 'suggested' : 'current'} settings">Distortion after removal</th></tr>${rows}</table>
    <p class="note">✓ = good enough: within ${tol} (0.03 mm or 15%, whichever is more) of the least distortion found while the bed cools for up to 2 h. With the ${suggested ? 'suggested' : 'current'} settings. This is the model only: all the scanned calibration pieces came off at a 35–40 °C bed, so how the distortion changes with the removal temperature hasn't been checked against real prints yet.</p>`;
}

function advice(r: SimResult): string[] {
  const m = r.metrics, s = st.settings;
  const out: string[] = [];
  const { kind, worst: w } = liftKind(m);
  const parts = partVerdicts(m);
  if (m.nozzleForce && (m.offBed || m.runaway)) {
    out.push('The base has no stable grip estimate. Try a brim and run Simulate again to check the knock-over load.');
  } else if (m.toppleRisk >= TOPPLE_CAUTION) {
    const name = parts.find(p => p.toppleRisk === m.toppleRisk)?.name;
    const limit = +(m.nozzleForce / m.toppleRisk).toPrecision(2);
    out.push(`<b>${name ? esc(name) + ' · ' : ''}Knock-over risk.</b> After thermal stress, a sideways push of about ${limit} N near the top could start further peeling in the weakest direction. The test assumes ${m.nozzleForce} N. Try <b>Optimize</b> with brim width and bed temperature enabled, then simulate the suggested settings.`);
  }
  const which = parts.length > 1 ? (() => { const p = parts.find((x) => x.kind === kind && x.peelRisk === w.peelRisk) ?? parts[0]; return `${esc(p.name)}: `; })() : '';
  const peel = `peel load ${formatMetric(w.peelRisk, true)} of bond strength`;
  const letGo = `${(w.detachedFraction * 100).toFixed(w.detachedFraction < 0.1 ? 1 : 0)}% of the first layer`;
  if (kind === 'eases') out.push(`${which}A few sharp corners pull slightly harder than the plate holds (${peel}), so they come loose by a hair and stop there: ${letGo}, lifting ${w.maxLiftOnBed.toFixed(2)} mm. Too little to see; the first layer holds.`);
  else if (kind === 'slight') out.push(`${which}The corners pull harder than the plate holds (${peel}) and come loose over ${letGo}, then stop: they lift about ${w.maxLiftOnBed.toFixed(2)} mm, which you may just see on the first layer.`);
  else if (m.offBed) out.push(`The first layer lets go almost everywhere (${(m.detachedFraction * 100).toFixed(0)}% of it; peel load ${formatMetric(m.peelRisk, true)} of bond strength): expect the part to come off the bed partway through the print. Bed bond colours show the last simulated contacts on the original shape. Lift and distortion are unavailable.`);
  else if (w.peelRisk > 1) out.push(`${which}The first layer is overloaded at the edges (${peel}): corners will lift${w.runaway ? ' and the peel keeps spreading' : ''}.`);
  else if (w.peelRisk >= HOLDS_BELOW) out.push(`${which}Edges are close to letting go (${peel}). Parts at this load have both held and lifted in test prints: small changes in bed cleanliness or drafts may tip it over, so treat it as likely to lift.`);
  else out.push(`The first layer should resist thermal peel (${peel}${parts.length > 1 ? ', worst part' : ''}).`);
  if (!m.offBed) out.push(`After removal and cool-down the bottom deviates ${m.flatnessAfter.toFixed(2)} mm from flat (${m.rockAfter >= 0 ? 'edges curling up' : 'edges curling down'}).`);
  if (w.peelRisk >= HOLDS_BELOW && kind !== 'eases') {
    const ideas: string[] = [];
    if (s.printer.chamberHeaterMax > 0 && s.temps.chamberTarget < Math.min(s.printer.chamberHeaterMax, s.material.maxChamber)) ideas.push('raise the chamber heater');
    if (s.printer.enclosed && s.cooling.doorOpen) ideas.push('close the door');
    if (s.cooling.auxFan > 0) ideas.push('turn the aux fan down');
    if (s.printer.enclosed && s.cooling.chamberFan === 'fixed' && s.cooling.exhaustFan > 30) ideas.push('turn the chamber fan down');
    if (s.printer.enclosed && s.cooling.chamberFan === 'auto' && s.temps.chamberTarget === 0) ideas.push('raise the auto-cooling temperature');
    if (Math.max(0, ...platePartBrims().map((x) => x.width)) < 5) ideas.push('add a brim');
    if (!s.bed.glue && !glueNotForPlate(s.bed.plate)) ideas.push('use glue stick');
    if (ideas.length) out.push(`Things that usually help here: ${ideas.join(', ')}. Run <b>Sensitivity</b> to see which matters most for this part.`);
  }
  return out;
}

function aboutText() {
  return 'WarpSim estimates where an FDM part will warp: it replays the print layer by layer (bed, nozzle, part fan, aux fan, exhaust, enclosure / chamber heater), tracks how much thermal shrinkage creep relaxes away, then solves the part on the build plate and after removal. Start from Bambu Studio system profiles, or import your own presets / project 3MF.';
}

// ------------------------------------------------------------------ boot
renderSidebar();
renderMetrics();
renderTabs();
renderLegend(null);

// start with a sample so there is something to look at: the ribbed bar, a classic warp test
const first = SAMPLES.find((x) => x.id === 'bar') ?? SAMPLES[0];
loadSample(first);

// presets from the user's slicer: found by the local server, or the folder connected before
bootSlicerPresets();
