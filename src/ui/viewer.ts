import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { flatRegion } from '../io/orient';
import { placement, plateOrigin, type PlateLayout, type SceneObject } from '../io/plates';
import type { MeshData, SimResult, SimSettings } from '../sim/types';
import { shapesTris } from '../resin/fix/shapes';
import { cavityMesh, holeRods } from '../resin/partcut';
import { LAYER_COLORS } from '../resin/result';

/** holes cut through a part (resin), as in the layer legend */
const HOLE_COLOR = (LAYER_COLORS.cut[0] << 16) | (LAYER_COLORS.cut[1] << 8) | LAYER_COLORS.cut[2];
import { brimMesh } from './brim';
import { buildWarpMesh, denseNodalField, fieldAt, gridPlaces, nodalFromVoxels, sampleDense, warpAt, type GridPlace, type WarpMesh } from './meshwarp';

export type ViewMode = 'model' | 'onbed' | 'after' | 'cured' | 'temp' | 'strain' | 'bed' | 'fill' | 'layer' | 'peel';
/** the views drawn as the part's warped shape */
export const isWarpMode = (m: ViewMode) => m === 'onbed' || m === 'after' || m === 'cured';

/** An image lying flat at height `z` over the selected plate (e.g. a slice), the parts cut away above it. */
export interface LayerOverlay {
  rgba: Uint8Array;
  w: number;
  h: number;
  /** plate mm of the image's lowest-x, lowest-y corner, and its size */
  origin: [number, number];
  size: [number, number];
  z: number;
}

// Sequential single-hue ramps (light -> dark). Blue for warp magnitude, orange for temperature.
const BLUE = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
const ORANGE = ['#fde5d6', '#fbc4a3', '#f8a271', '#f47230', '#d45a1c', '#a84410', '#7a300a'];
export const STATUS = { good: '#0aac23', warning: '#fbb315', critical: '#dc3c3d' };
const NEUTRAL = '#b8bcc2';
const PART = 0xa9b0ba, PART_OTHER = 0x7d838c, BRIM = 0x8c939c;
/** a hollow's inside surface: darker than the part, so the walls between read through it */
const CAVITY = 0x3e4754;
/** the side marked to keep clean (teal), and the faces marked to face the plate (violet) */
export const CLEAN_COLOR = 0x2ec4b6, TO_PLATE_COLOR = 0xb57bff;

/** A plate number lying on the plate's front-left corner, like Bambu Studio's. */
function plateLabel(n: number, selected: boolean, ox: number, oy: number, size: number) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d')!;
  g.fillStyle = selected ? '#6aabf1' : 'rgba(200,205,212,0.85)';
  g.beginPath(); g.roundRect(8, 8, 112, 112, 22); g.fill();
  g.fillStyle = selected ? '#0e1116' : '#23262b';
  g.font = 'bold 72px system-ui, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(String(n), 64, 70);
  const s = Math.max(14, size * 0.07);
  const m = new THREE.Mesh(new THREE.PlaneGeometry(s, s), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(c), transparent: true, depthWrite: false }));
  m.position.set(ox - s * 0.7, oy + s * 0.6, 0.1);
  return m;
}

/** A short label that always faces the camera, about 5 mm tall. */
function textSprite(text: string) {
  const c = document.createElement('canvas');
  const g = c.getContext('2d')!;
  const font = '600 44px system-ui, sans-serif';
  g.font = font;
  c.width = Math.ceil(g.measureText(text).width) + 28; c.height = 64;
  g.font = font;
  g.fillStyle = 'rgba(30,32,36,0.78)';
  g.beginPath(); g.roundRect(0, 0, c.width, c.height, 14); g.fill();
  g.fillStyle = '#e6e8eb'; g.textBaseline = 'middle';
  g.fillText(text, 14, 34);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthWrite: false, depthTest: false }));
  sp.renderOrder = 10; // over the see-through plate
  const h = 9;
  sp.scale.set((h * c.width) / c.height, h, 1);
  return sp;
}

function ramp(stops: string[]) {
  const cols = stops.map((s) => new THREE.Color(s));
  return (t: number, out: THREE.Color) => {
    if (!Number.isFinite(t)) t = 0;
    t = Math.min(1, Math.max(0, t)) * (cols.length - 1);
    const i = Math.min(cols.length - 2, Math.floor(t));
    out.copy(cols[i]).lerp(cols[i + 1], t - i);
    return out;
  };
}
const blueAt = ramp(BLUE), orangeAt = ramp(ORANGE);

/**
 * Deviation colours, read the way scan-inspection software reads them: blue (sunk into the
 * original surface) through cyan, a saturated green at zero, yellow, to red (standing proud of it).
 * Values past the ± range take a darker cap, so an off-scale reading never passes for the end colour.
 */
export const DEVIATION = {
  stops: ['#0000ff', '#00ffff', '#00c800', '#ffff00', '#ff0000'],
  under: '#00006e',
  over: '#820000',
  /** odd, so zero sits in the middle of the green band */
  bands: 11,
};
const devRamp = ramp(DEVIATION.stops), devUnder = new THREE.Color(DEVIATION.under), devOver = new THREE.Color(DEVIATION.over);
/** Ramp position (0…1) of a deviation on a ± range, snapped to band centres when stepped. */
export function devPosition(v: number, range: number, stepped: boolean) {
  const t = Math.min(1, Math.max(0, (v / range + 1) / 2));
  if (!stepped) return t;
  const n = DEVIATION.bands;
  return (Math.min(n - 1, Math.floor(t * n)) + 0.5) / n;
}
function devColor(v: number, range: number, stepped: boolean, out: THREE.Color) {
  if (v > range) return out.copy(devOver);
  if (v < -range) return out.copy(devUnder);
  return devRamp(devPosition(v, range, stepped), out);
}
/** CSS gradient of the deviation ramp, low end at the bottom, matching the viewport (stepped or not). */
export function deviationGradient(stepped: boolean) {
  const c = new THREE.Color(), parts: string[] = [];
  if (stepped) {
    const n = DEVIATION.bands;
    for (let i = 0; i < n; i++) parts.push(`#${devRamp((i + 0.5) / n, c).getHexString()} ${(i / n * 100).toFixed(2)}% ${((i + 1) / n * 100).toFixed(2)}%`);
  } else for (let i = 0; i <= 32; i++) parts.push(`#${devRamp(i / 32, c).getHexString()} ${(i / 32 * 100).toFixed(2)}%`);
  return `linear-gradient(to top, ${parts.join(', ')})`;
}
/**
 * The smallest automatic deviation scale (mm): below about a twentieth of a millimetre a print or a
 * scan cannot tell, so tinier deviations stay green instead of being stretched over the whole ramp.
 */
export const MIN_DEV_RANGE = 0.05;
/** A round number at or above x, close enough that the scale hugs the data. */
export function niceCeil(x: number) {
  if (!(x > 0)) return 0.01;
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  for (const m of [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 7.5, 10]) if (m * p >= x * (1 - 1e-9)) return +(m * p).toPrecision(3);
  return 10 * p;
}

export interface LegendSpec {
  title: string;
  kind: 'ramp' | 'status' | 'deviation';
  stops?: string[];
  min?: number; max?: number; unit?: string;
  /** deviation: the ± range the ramp spans, whether it is stepped, and the largest value found */
  range?: number; stepped?: boolean; peak?: [number, number];
  items?: { color: string; label: string }[];
  note?: string;
}

export interface HoverInfo { x: number; y: number; lines: string[] }

export class Viewer {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  camera: THREE.PerspectiveCamera;
  controls: OrbitControls;
  private bedGroup = new THREE.Group();
  private auxGroup = new THREE.Group();
  private aux: { side: 'left' | 'right' | 'both' | 'none'; speed: number } = { side: 'none', speed: 0 };
  private plateMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.9, metalness: 0.1, transparent: true, opacity: 0.92 });
  private plateSelMat = new THREE.MeshStandardMaterial({ color: 0x4a4f57, roughness: 0.9, metalness: 0.1, transparent: true, opacity: 0.92 });
  private plateMeshes: THREE.Mesh[] = [];
  private layout: PlateLayout = { n: 1, w: 256, d: 256 };
  /** the selected plate: the one simulated, where results are drawn */
  selectedPlate = 0;
  private objGroup = new THREE.Group();
  private objMeshes = new Map<number, THREE.Mesh>();
  private objects: SceneObject[] = [];
  /** the settings the brims were drawn for (each part gets the brim the slicer would give it) */
  private brimSettings: SimSettings | null = null;
  private brimKey = '';
  /** results are in the selected plate's coordinates */
  private resultGroup = new THREE.Group();
  private drag: { id: number; off: THREE.Vector2; moved: boolean } | null = null;
  private down: { x: number; y: number } | null = null;
  private busy = false;
  onPlateSelect: (i: number) => void = () => {};
  onObjectMoved: (id: number, x: number, y: number) => void = () => {};
  /** a part was clicked or grabbed */
  onObjectSelect: (id: number) => void = () => {};
  /** lay-on-face mode: the flat face clicked, as its outward normal in the part's coordinates */
  onFacePicked: (id: number, normal: [number, number, number]) => void = () => {};
  /** the part the Orient controls act on: drawn highlighted */
  selectedId: number | null = null;
  /** lay on face: the next click on a part picks the face to put down */
  private faceMode = false;
  /** rotate mode: rings round the selected part, dragged to turn it about the plate's X, Y or Z */
  private rotOn = false;
  private gizmo: { id: number; group: THREE.Group; rings: THREE.Mesh[]; c: THREE.Vector3; Rs: number[]; key: string } | null = null;
  private rotDrag: { axis: 0 | 1 | 2; id: number; a0: number; last: number; turned: number; deg: number; base: THREE.Vector3; c: THREE.Vector3; flat: boolean; y0: number } | null = null;
  private rotLabel: HTMLDivElement;
  /** keep-clean mode: a click on a part marks (or unmarks) the side round the triangle clicked */
  private cleanMode = false;
  onCleanPicked: (id: number, tri: number) => void = () => {};
  /** face-the-plate mode: the same, for the faces to turn toward the plate */
  private plateMode = false;
  onPlatePicked: (id: number, tri: number) => void = () => {};
  /** drain-hole mode: a click on a part places (or removes) a hole there */
  private holeMode = false;
  /** the point clicked and the face's outward normal, in the part's mesh coordinates */
  onHolePicked: (id: number, p: [number, number, number], n: [number, number, number]) => void = () => {};
  /** a part was turned by dragging a ring: `deg` about the plate's axis, right-handed */
  onObjectRotated: (id: number, axis: 'x' | 'y' | 'z', deg: number) => void = () => {};
  private faceHi: { id: number; tris: Set<number>; mesh: THREE.Mesh } | null = null;
  private surface: THREE.Mesh | null = null;
  private surfaceInfo: { triVoxel: Int32Array; vertVal: Float32Array; label: string; unit: string; digits: number } | null = null;
  /** the field views' shape, kept while only the colours change */
  private fieldGeo: { key: string; geo: THREE.BufferGeometry } | null = null;
  /** temperature part-way through the print: the cut (keeps z <= constant), its cap and the simulated mesh the stencil counts */
  private clipPlane = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  private capGroup = new THREE.Group();
  private overlay: THREE.Mesh | null = null;
  private overlayClip = new THREE.Plane(new THREE.Vector3(0, 0, -1), 0);
  private overlayOn = false;
  private markerGroup = new THREE.Group();
  /** auto-fix: what is added (green) and the holes cut (blue, see-through) */
  private fixGroup = new THREE.Group();
  private markerGeo = new THREE.SphereGeometry(1, 16, 12);
  /** resin Issues view: the part's triangles near an issue, coloured by its class, laid just over the part */
  private paintMesh: THREE.Mesh | null = null;
  private paintSrc: { mesh: MeshData; cls: Uint8Array } | null = null;
  /** resin Issues view: the issues' shapes as solids (a cup's empty space, a weak spot's tip, …) */
  private voidGroup = new THREE.Group();
  /** In the Layers view, the part is drawn see-through so the issues painted inside it show. */
  seeThrough = false;
  /** how opaque the part is when see-through (0–1); auto-fix's supports and the cut face a little more */
  seeOpacity = 0.4;
  private stencilGeo: THREE.BufferGeometry | null = null;
  private cap: { h: number; layer: number; vals: Float32Array } | null = null;
  /** the simulated mesh, for telling whether a point of the cut is inside the part */
  private insideProbe: THREE.Mesh | null = null;
  private result: SimResult | null = null;
  private voxMap: Int32Array | null = null;
  private nodeMap: Int32Array | null = null;
  /** the simulated mesh, and (built on first use) its refined copy that carries the warp */
  private simMesh: MeshData | null = null;
  private warpMesh: WarpMesh | null = null;
  /** where each of its vertices lies in the node grid, for the field views */
  private gridPlace: GridPlace | null = null;
  mode: ViewMode = 'model';
  /** how much the drawn shape is scaled up from the computed warp: true size unless the user turns it up */
  exaggeration = 1;
  /** ± mm the deviation colours span; null fits it to the largest deviation */
  devRange: number | null = null;
  devStepped = false;
  snapshot = -1;
  showModel = true;
  onLegend: (l: LegendSpec | null) => void = () => {};
  onHover: (h: HoverInfo | null) => void = () => {};
  private raycaster = new THREE.Raycaster();

  constructor(private el: HTMLElement) {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, stencil: true });
    this.renderer.localClippingEnabled = true;
    this.renderer.setPixelRatio(window.devicePixelRatio);
    el.prepend(this.renderer.domElement);
    this.camera = new THREE.PerspectiveCamera(40, 1, 1, 5000);
    this.camera.up.set(0, 0, 1);
    this.camera.position.set(-180, -260, 220);
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.scene.add(new THREE.HemisphereLight(0xffffff, 0x8890a0, 1.6));
    const dir = new THREE.DirectionalLight(0xffffff, 1.6);
    dir.position.set(-0.6, -0.8, 1.4);
    this.scene.add(dir);
    const dir2 = new THREE.DirectionalLight(0xffffff, 0.5);
    dir2.position.set(1, 0.6, 0.3);
    this.scene.add(dir2);
    this.scene.add(this.bedGroup, this.auxGroup, this.objGroup, this.resultGroup);
    this.resultGroup.add(this.capGroup);
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    const loop = () => {
      this.controls.update();
      this.updatePlateOpacity();
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(loop);
    };
    loop();
    const cv = this.renderer.domElement;
    // capture phase: runs before OrbitControls, so grabbing a part does not also orbit
    cv.addEventListener('pointerdown', (e) => this.pointerDown(e), { capture: true });
    cv.addEventListener('pointermove', (e) => { if (this.rotDrag) this.rotMove(e); else if (this.drag) this.dragMove(e); else this.hover(e); });
    this.rotLabel = document.createElement('div');
    this.rotLabel.className = 'rot-label';
    this.rotLabel.hidden = true;
    el.append(this.rotLabel);
    cv.addEventListener('pointerup', (e) => this.pointerUp(e));
    cv.addEventListener('pointerleave', () => { this.onHover(null); if (this.faceMode) this.clearFaceHi(); });
  }

  private ray(e: PointerEvent) {
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.raycaster.setFromCamera(new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1), this.camera);
    return this.raycaster;
  }
  private bedPoint(e: PointerEvent) {
    return this.ray(e).ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), 0), new THREE.Vector3());
  }
  private pickHit(e: PointerEvent) {
    if (this.mode !== 'model' || this.busy) return null;
    return this.ray(e).intersectObjects([...this.objMeshes.values()], false)[0] ?? null;
  }
  private pickObject(e: PointerEvent): number | null {
    const hit = this.pickHit(e);
    return hit ? (hit.object.userData.id as number) : null;
  }
  /** Lay on face: highlights the flat face under the pointer; a click puts it down. Esc or calling it with false ends it. */
  setFaceMode(on: boolean) {
    this.faceMode = on;
    this.renderer.domElement.style.cursor = on ? 'crosshair' : '';
    if (!on) this.clearFaceHi();
  }
  setCleanMode(on: boolean) {
    this.cleanMode = on;
    if (on) this.plateMode = false;
    this.renderer.domElement.style.cursor = on ? 'crosshair' : '';
  }
  setPlateMode(on: boolean) {
    this.plateMode = on;
    if (on) this.cleanMode = false;
    this.renderer.domElement.style.cursor = on ? 'crosshair' : '';
  }
  setHoleMode(on: boolean) {
    this.holeMode = on;
    this.renderer.domElement.style.cursor = on ? 'crosshair' : '';
  }
  /**
   * A hollowed part's cavity, drawn inside it (rebuilt when it changes): hidden while the part is opaque, seen through
   * it when see-through, so the walls' thickness shows.
   */
  private showCavity(m: THREE.Mesh, o: SceneObject) {
    const cav = this.lifted ? cavityMesh(o) : null;
    const old = m.getObjectByName('cavity') as THREE.Mesh | undefined;
    if (old && old.userData.src === cav) return;
    if (old) { m.remove(old); old.geometry.dispose(); (old.material as THREE.Material).dispose(); }
    if (!cav) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(cav.positions, 3));
    g.setIndex(new THREE.BufferAttribute(cav.indices, 1));
    g.computeVertexNormals();
    const c = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: CAVITY, roughness: 0.7, metalness: 0.05, side: THREE.DoubleSide }));
    c.name = 'cavity';
    c.userData.src = cav;
    c.renderOrder = 3.4; // before the faded part (3.5), which writes no depth
    c.raycast = () => {}; // clicks land on the part's own surface
    m.add(c);
  }
  /** A part's drain holes, drawn as see-through rods (rebuilt when they change). */
  private showHoles(m: THREE.Mesh, o: SceneObject) {
    const key = this.lifted && o.holes?.length ? o.holes.map((h) => `${h.p.join(',')}|${h.d}|${h.len}`).join(';') + `|${o.rot.join(',')}|${o.scale ?? 1}` : '';
    const old = m.getObjectByName('holes') as THREE.Mesh | undefined;
    if (old && old.userData.key === key) return;
    if (old) { m.remove(old); old.geometry.dispose(); (old.material as THREE.Material).dispose(); }
    if (!key) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(shapesTris(holeRods(o), 24), 3));
    const hi = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: HOLE_COLOR, transparent: true, opacity: 0.6, depthTest: false, side: THREE.DoubleSide }));
    hi.name = 'holes';
    hi.renderOrder = 5;
    hi.userData.key = key;
    hi.raycast = () => {}; // clicks go through to the part
    m.add(hi);
  }
  /**
   * Marked triangles drawn over the part (rebuilt when the marks or the mesh change): the side to keep clean in teal,
   * the faces to face the plate in violet.
   */
  private showMarks(m: THREE.Mesh, o: SceneObject, name: string, tris: number[] | undefined, color: number) {
    const key = tris?.length ? `${tris.length}|${tris[0]}|${tris[tris.length - 1]}` : '';
    const old = m.getObjectByName(name) as THREE.Mesh | undefined;
    if (old && old.userData.key === key) return;
    if (old) { m.remove(old); old.geometry.dispose(); (old.material as THREE.Material).dispose(); }
    if (!key) return;
    const P = o.mesh.positions, I = o.mesh.indices, pos = new Float32Array(9 * tris!.length);
    let k = 0;
    for (const t of tris!) {
      const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
      const n = new THREE.Vector3(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]).cross(new THREE.Vector3(P[c] - P[a], P[c + 1] - P[a + 1], P[c + 2] - P[a + 2])).normalize().multiplyScalar(0.04);
      for (const v of [a, b, c]) { pos[k++] = P[v] + n.x; pos[k++] = P[v + 1] + n.y; pos[k++] = P[v + 2] + n.z; }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const hi = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    hi.name = name;
    hi.userData.key = key;
    hi.raycast = () => {}; // clicks go through to the part
    m.add(hi);
  }
  private clearFaceHi() {
    const h = this.faceHi;
    if (!h) return;
    h.mesh.parent?.remove(h.mesh);
    h.mesh.geometry.dispose();
    (h.mesh.material as THREE.Material).dispose();
    this.faceHi = null;
  }
  /** The flat face under the pointer, if any. */
  private faceAt(e: PointerEvent) {
    const hit = this.pickHit(e);
    if (!hit || hit.faceIndex == null) return null;
    const id = hit.object.userData.id as number;
    if (this.faceHi?.id === id && this.faceHi.tris.has(hit.faceIndex)) return { id, region: null };
    return { id, region: flatRegion(hit.object.userData.mesh as MeshData, hit.faceIndex) };
  }
  private showFaceHi(e: PointerEvent) {
    const f = this.faceAt(e);
    if (!f) { this.clearFaceHi(); return; }
    if (!f.region) return; // still over the face shown
    this.clearFaceHi();
    const m = this.objMeshes.get(f.id)!, src = (m.userData.mesh as MeshData);
    const P = src.positions, I = src.indices, n = f.region.normal;
    const pos = new Float32Array(9 * f.region.tris.length);
    let k = 0;
    for (const t of f.region.tris) for (let c = 0; c < 3; c++) { const v = 3 * I[3 * t + c]; for (let a = 0; a < 3; a++) pos[k++] = P[v + a] + n[a] * 0.05; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const hi = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: 0x6aabf1, transparent: true, opacity: 0.7, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    hi.name = 'face';
    m.add(hi);
    this.faceHi = { id: f.id, tris: new Set(f.region.tris), mesh: hi };
  }
  private pointerDown(e: PointerEvent) {
    if (e.button !== 0) return;
    this.down = { x: e.clientX, y: e.clientY };
    if (this.faceMode) return; // a click picks a face; a drag still turns the view
    if (this.rotStart(e)) return;
    if (this.cleanMode || this.plateMode || this.holeMode) return; // a click marks a side or places a hole; a drag still turns the view
    const id = this.pickObject(e);
    const p = id !== null ? this.bedPoint(e) : null;
    if (id === null || !p) return;
    if (id !== this.selectedId) { this.selectedId = id; this.tintObjects(); this.onObjectSelect(id); }
    const m = this.objMeshes.get(id)!;
    this.drag = { id, off: new THREE.Vector2(m.position.x - p.x, m.position.y - p.y), moved: false };
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = 'grabbing';
    e.stopImmediatePropagation();
  }
  private dragMove(e: PointerEvent) {
    const d = this.drag!, p = this.bedPoint(e);
    if (!p) return;
    const m = this.objMeshes.get(d.id)!;
    m.position.set(p.x + d.off.x, p.y + d.off.y, m.position.z);
    d.moved = true;
    if (this.gizmo?.id === d.id) this.clearGizmo();
    const o = this.objects.find((x) => x.id === d.id);
    if (o) { o.x = m.position.x; o.y = m.position.y; this.tintObjects(); }
  }
  private pointerUp(e: PointerEvent) {
    if (this.rotDrag) { this.rotEnd(); this.down = null; return; }
    const d = this.drag;
    const click = this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 5;
    this.down = null;
    if ((this.cleanMode || this.plateMode) && !d) {
      if (!click || this.busy) return;
      const hit = this.pickHit(e);
      if (hit && hit.faceIndex != null) { this.selectedId = hit.object.userData.id as number; (this.cleanMode ? this.onCleanPicked : this.onPlatePicked)(this.selectedId, hit.faceIndex); }
      return;
    }
    if (this.holeMode && !d) {
      if (!click || this.busy) return;
      const hit = this.pickHit(e);
      if (!hit || !hit.face) return;
      const p = hit.object.worldToLocal(hit.point.clone()), n = hit.face.normal;
      this.selectedId = hit.object.userData.id as number;
      this.onHolePicked(this.selectedId, [p.x, p.y, p.z], [n.x, n.y, n.z]);
      return;
    }
    if (this.faceMode) {
      if (!click || this.busy) return;
      const hit = this.pickHit(e);
      if (!hit || hit.faceIndex == null) return;
      const id = hit.object.userData.id as number;
      const r = flatRegion(hit.object.userData.mesh as MeshData, hit.faceIndex);
      this.selectedId = id;
      this.onFacePicked(id, r.normal);
      return;
    }
    if (d) {
      this.drag = null;
      this.controls.enabled = true;
      this.renderer.domElement.style.cursor = '';
      const m = this.objMeshes.get(d.id)!;
      if (d.moved) this.onObjectMoved(d.id, m.position.x, m.position.y);
      else if (click) { const pl = placement(this.objects.find((x) => x.id === d.id)!, this.layout).plate; if (pl >= 0 && pl !== this.selectedPlate) this.onPlateSelect(pl); }
      return;
    }
    if (!click || this.busy) return;
    const hit = this.ray(e).intersectObjects(this.plateMeshes, false)[0];
    if (hit && hit.object.userData.plate !== this.selectedPlate) this.onPlateSelect(hit.object.userData.plate as number);
  }

  private resize() {
    const w = this.el.clientWidth, h = this.el.clientHeight;
    if (!w || !h) return;
    this.renderer.setSize(w, h);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  /**
   * Like Bambu Studio, the plate turns see-through when the camera looks at it from below, so the
   * underside of the part (and the bed-bond map) stays visible. It fades over a few degrees.
   */
  private updatePlateOpacity() {
    const t = this.controls.target;
    const v = this.camera.position.clone().sub(t).normalize();
    const elev = Math.asin(Math.max(-1, Math.min(1, v.z))); // radians above the bed plane
    const f = Math.min(1, Math.max(0, (elev + 0.05) / 0.12)); // 0 below, 1 above
    const op = 0.12 + (0.92 - 0.12) * f;
    for (const m of [this.plateMat, this.plateSelMat]) {
      if (Math.abs(m.opacity - op) > 1e-3) { m.opacity = op; m.depthWrite = op > 0.9; }
    }
  }

  /** Look straight up at the underside of the part. */
  viewFromBelow() {
    const t = this.controls.target;
    const dist = Math.max(150, this.camera.position.distanceTo(t));
    this.camera.position.set(t.x, t.y - dist * 0.08, t.z - dist);
    this.controls.update();
  }

  /** Draws the build plates (Bambu Studio layout) with the selected one highlighted. */
  setPlates(L: PlateLayout, selected: number) {
    this.layout = { ...L };
    this.selectedPlate = selected;
    this.bedGroup.clear();
    this.plateMeshes = [];
    const { w, d } = L;
    for (let i = 0; i < L.n; i++) {
      const [ox, oy] = plateOrigin(i, L);
      const sel = i === selected;
      const plate = new THREE.Mesh(new THREE.BoxGeometry(w, d, 2), sel ? this.plateSelMat : this.plateMat);
      plate.position.set(ox + w / 2, oy + d / 2, -1.05);
      plate.renderOrder = 2; // after the (opaque) part, so the part shows through it
      plate.userData.plate = i;
      this.bedGroup.add(plate);
      this.plateMeshes.push(plate);
      const grid = new THREE.GridHelper(Math.max(w, d), Math.round(Math.max(w, d) / 10), 0x6a6f78, 0x50545b);
      grid.rotation.x = Math.PI / 2;
      grid.position.set(ox + w / 2, oy + d / 2, 0.02);
      grid.scale.set(w / Math.max(w, d), 1, d / Math.max(w, d));
      (grid.material as THREE.Material).transparent = true;
      (grid.material as THREE.Material).opacity = sel ? 0.55 : 0.3;
      grid.renderOrder = 3;
      this.bedGroup.add(grid);
      if (sel && L.n > 1) {
        const edge = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.PlaneGeometry(w, d)), new THREE.LineBasicMaterial({ color: 0x6aabf1 }));
        edge.position.set(ox + w / 2, oy + d / 2, 0.05);
        this.bedGroup.add(edge);
      }
      if (L.n > 1) this.bedGroup.add(plateLabel(i + 1, sel, ox, oy, Math.min(w, d)));
    }
    const [sx, sy] = plateOrigin(selected, L);
    this.resultGroup.position.set(sx, sy, 0);
    this.drawAux();
    this.tintObjects();
  }

  /** Which side the aux (side) fan blows from, and how hard: an arrow at the selected plate, hidden at 0%. */
  setAuxFan(side: 'left' | 'right' | 'both' | 'none', speed: number) {
    if (side === this.aux.side && speed === this.aux.speed) return;
    this.aux = { side, speed };
    this.drawAux();
  }

  private drawAux() {
    for (const o of this.auxGroup.children) o.traverse((m) => { if (m instanceof THREE.Sprite) { m.material.map?.dispose(); m.material.dispose(); } });
    this.auxGroup.clear();
    const { side, speed } = this.aux;
    if (side === 'none' || !(speed > 0) || !this.layout) return;
    const L = this.layout;
    const [sx, sy] = plateOrigin(this.selectedPlate, L);
    const mk = (x: number, dirX: number) => {
      const y = sy + L.d / 2, z = 40;
      this.auxGroup.add(new THREE.ArrowHelper(new THREE.Vector3(dirX, 0, 0), new THREE.Vector3(x, y, z), 40, 0x8a8f98, 10, 8));
      const label = textSprite(`Aux fan ${Math.round(speed)}%`);
      label.position.set(x + dirX * 40, y, z + 11); // over the arrowhead, where the plate keeps it in view
      this.auxGroup.add(label);
    };
    if (side === 'left' || side === 'both') mk(sx - 50, 1);
    if (side === 'right' || side === 'both') mk(sx + L.w + 50, -1);
  }

  /** Highlights the part the Orient controls act on. */
  select(id: number | null) {
    this.selectedId = id;
    this.tintObjects();
    this.updateGizmo();
  }

  // ------------------------------------------------------------------ rotate rings

  /** Shows or hides the rotate rings round the selected part. */
  setRotateMode(on: boolean) {
    this.rotOn = on;
    this.updateGizmo();
  }
  private clearGizmo() {
    if (!this.gizmo) return;
    this.scene.remove(this.gizmo.group);
    this.gizmo.group.traverse((o) => { if (o instanceof THREE.Mesh) { o.geometry.dispose(); (o.material as THREE.Material).dispose(); } });
    this.gizmo = null;
  }
  /** (Re)draws the rings round the selected part, sized to it, when rotate mode is on and the model is shown. */
  private updateGizmo() {
    if (this.rotDrag) return;
    const id = this.selectedId ?? (this.objects.length === 1 ? this.objects[0].id : null);
    const m = id !== null ? this.objMeshes.get(id) : undefined;
    if (!this.rotOn || !m || this.busy || this.mode !== 'model') { this.clearGizmo(); return; }
    m.geometry.computeBoundingBox();
    const b = m.geometry.boundingBox!.clone().translate(m.position), c = b.getCenter(new THREE.Vector3()), S = b.getSize(new THREE.Vector3());
    // each ring just clears the part's box in its own plane
    const Rs = [0, 1, 2].map((a) => 0.5 * Math.hypot(S.getComponent((a + 1) % 3), S.getComponent((a + 2) % 3)) + Math.max(2, 0.06 * S.length()));
    // none so small next to the others that it is hard to grab (a long thin part)
    const Rmax = Math.max(...Rs);
    for (let a = 0; a < 3; a++) Rs[a] = Math.max(Rs[a], 0.4 * Rmax);
    const key = `${id}|${c.toArray().map((v) => v.toFixed(3)).join(',')}|${Rs.map((r) => r.toFixed(3)).join(',')}`;
    if (this.gizmo?.key === key) return;
    this.clearGizmo();
    const group = new THREE.Group(), rings: THREE.Mesh[] = [];
    const colors = [0xe5484d, 0x46a758, 0x3e8ed0];
    for (let a = 0; a < 3; a++) {
      const R = Rs[a];
      const ring = new THREE.Mesh(new THREE.TorusGeometry(R, Math.max(0.25, R * 0.008), 8, 128),
        new THREE.MeshBasicMaterial({ color: colors[a], transparent: true, opacity: 0.75, depthTest: false, depthWrite: false }));
      // a torus lies in its XY plane (axis Z): X's ring stands in YZ, Y's in XZ
      if (a === 0) ring.rotation.y = Math.PI / 2;
      if (a === 1) ring.rotation.x = Math.PI / 2;
      ring.renderOrder = 10;
      group.add(ring);
      rings.push(ring);
    }
    group.position.copy(c);
    this.scene.add(group);
    this.gizmo = { id: id!, group, rings, c, Rs, key };
  }
  /** The ring within a few screen pixels of the pointer (the nearest), picked on screen so any zoom grabs as easily. */
  private ringAt(e: PointerEvent): 0 | 1 | 2 | null {
    const G = this.gizmo;
    if (!G || this.busy || this.mode !== 'model') return null;
    const rect = this.renderer.domElement.getBoundingClientRect(), px = e.clientX - rect.left, py = e.clientY - rect.top;
    const scr = (p: THREE.Vector3) => { p.project(this.camera); return [(p.x + 1) * 0.5 * rect.width, (1 - p.y) * 0.5 * rect.height, p.z] as const; };
    let best: 0 | 1 | 2 | null = null, bd = 9;
    for (let a = 0; a < 3; a++) {
      const u = (a + 1) % 3, v = (a + 2) % 3, N = 96;
      let prev: readonly [number, number, number] | null = null;
      for (let i = 0; i <= N; i++) {
        const t = (2 * Math.PI * i) / N, p = G.c.clone();
        p.setComponent(u, p.getComponent(u) + G.Rs[a] * Math.cos(t));
        p.setComponent(v, p.getComponent(v) + G.Rs[a] * Math.sin(t));
        const q = scr(p);
        if (prev && q[2] < 1 && prev[2] < 1) {
          // distance from the pointer to the segment prev–q
          const dx = q[0] - prev[0], dy = q[1] - prev[1], L2 = dx * dx + dy * dy;
          const f = L2 ? Math.max(0, Math.min(1, ((px - prev[0]) * dx + (py - prev[1]) * dy) / L2)) : 0;
          const d = Math.hypot(px - (prev[0] + f * dx), py - (prev[1] + f * dy));
          if (d < bd) { bd = d; best = a as 0 | 1 | 2; }
        }
        prev = q;
      }
    }
    return best;
  }
  private showRing(axis: number | null) {
    this.gizmo?.rings.forEach((r, a) => { (r.material as THREE.MeshBasicMaterial).opacity = axis === null ? 0.75 : a === axis ? 1 : 0.3; r.scale.setScalar(1); });
  }
  /** The pointer's angle round the ring of `axis` (radians), or null when the ring is seen edge-on. */
  private ringAngle(e: PointerEvent, axis: number, c: THREE.Vector3): number | null {
    const n = new THREE.Vector3().setComponent(axis, 1), r = this.ray(e).ray;
    if (Math.abs(r.direction.dot(n)) < 0.12) return null;
    const p = r.intersectPlane(new THREE.Plane().setFromNormalAndCoplanarPoint(n, c), new THREE.Vector3());
    if (!p) return null;
    p.sub(c);
    // (u, v) with u × v = the axis, so the angle grows the right-handed way
    const u = (axis + 1) % 3, v = (axis + 2) % 3;
    return Math.atan2(p.getComponent(v), p.getComponent(u));
  }
  private rotStart(e: PointerEvent): boolean {
    const axis = this.ringAt(e);
    if (axis === null || !this.gizmo) return false;
    const m = this.objMeshes.get(this.gizmo.id);
    if (!m) return false;
    const a0 = this.ringAngle(e, axis, this.gizmo.c);
    this.rotDrag = { axis, id: this.gizmo.id, a0: a0 ?? 0, last: a0 ?? 0, turned: 0, deg: 0, base: m.position.clone(), c: this.gizmo.c.clone(), flat: a0 === null, y0: e.clientY };
    this.showRing(axis);
    this.controls.enabled = false;
    this.renderer.domElement.setPointerCapture(e.pointerId);
    this.renderer.domElement.style.cursor = 'grabbing';
    e.stopImmediatePropagation();
    return true;
  }
  private rotMove(e: PointerEvent) {
    const d = this.rotDrag!, m = this.objMeshes.get(d.id);
    if (!m) return;
    if (d.flat) d.turned = ((d.y0 - e.clientY) * 0.5 * Math.PI) / 180;
    else {
      const a = this.ringAngle(e, d.axis, d.c);
      if (a === null) return;
      let da = a - d.last;
      if (da > Math.PI) da -= 2 * Math.PI; else if (da < -Math.PI) da += 2 * Math.PI;
      d.turned += da; d.last = a;
    }
    // whole degrees; Shift snaps to 15°
    const step = e.shiftKey ? 15 : 1;
    d.deg = Math.round((d.turned * 180) / Math.PI / step) * step;
    const n = new THREE.Vector3().setComponent(d.axis, 1), q = new THREE.Quaternion().setFromAxisAngle(n, (d.deg * Math.PI) / 180);
    // turned about the ring's centre: position = c + q (base − c)
    m.quaternion.copy(q);
    m.position.copy(d.base).sub(d.c).applyQuaternion(q).add(d.c);
    const rect = this.renderer.domElement.getBoundingClientRect();
    this.rotLabel.hidden = false;
    this.rotLabel.textContent = `${'XYZ'[d.axis]} ${d.deg > 0 ? '+' : ''}${d.deg}°`;
    this.rotLabel.style.left = `${e.clientX - rect.left + 16}px`;
    this.rotLabel.style.top = `${e.clientY - rect.top + 12}px`;
  }
  private rotEnd() {
    const d = this.rotDrag!;
    this.rotDrag = null;
    this.rotLabel.hidden = true;
    this.controls.enabled = true;
    this.renderer.domElement.style.cursor = '';
    this.showRing(null);
    const m = this.objMeshes.get(d.id);
    if (m) { m.quaternion.identity(); m.position.copy(d.base); }
    const deg = ((d.deg % 360) + 360) % 360;
    if (deg) this.onObjectRotated(d.id, 'xyz'[d.axis] as 'x', d.deg);
    else this.updateGizmo();
  }

  /** The parts, each its own mesh so it can be dragged. */
  /** resin mode: parts drawn raised by their lift */
  lifted = false;
  setObjects(objs: SceneObject[], lifted = false) {
    this.objects = objs;
    this.lifted = lifted;
    const keep = new Set(objs.map((o) => o.id));
    for (const [id, m] of this.objMeshes) if (!keep.has(id)) { this.objGroup.remove(m); this.disposeObj(m); this.objMeshes.delete(id); }
    for (const o of objs) {
      let m = this.objMeshes.get(o.id);
      if (!m || m.userData.mesh !== o.mesh) {
        if (m) { if (this.faceHi?.id === o.id) this.clearFaceHi(); this.objGroup.remove(m); this.disposeObj(m); }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(o.mesh.positions, 3));
        g.setIndex(new THREE.BufferAttribute(o.mesh.indices, 1));
        g.computeVertexNormals();
        m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: PART, roughness: 0.65, metalness: 0.05, transparent: true, opacity: 1, side: THREE.DoubleSide }));
        m.userData = { id: o.id, mesh: o.mesh };
        this.attachBrim(m);
        this.objGroup.add(m);
        this.objMeshes.set(o.id, m);
      }
      m.position.set(o.x, o.y, this.lifted ? (o.lift ?? 0) : 0);
      this.showMarks(m, o, 'clean', o.clean, CLEAN_COLOR);
      this.showMarks(m, o, 'to-plate', o.toPlate, TO_PLATE_COLOR);
      this.showCavity(m, o);
      this.showHoles(m, o);
    }
    this.tintObjects();
    this.refresh();
  }

  /** Draws each part's brim from the settings: auto (per part, as Bambu Studio decides), a set width, or none. */
  setBrim(s: SimSettings) {
    const p = s.process;
    const overrides = this.objects.map(o => [o.id, o.process?.brimType, o.process?.brimWidth]);
    const key = `${p.brimType}|${p.brimWidth}|${p.maxSpeed}|${p.firstLayerHeight}|${p.lineWidth}|${s.filamentType}|${this.lifted}|${JSON.stringify(overrides)}`;
    this.brimSettings = s;
    if (key === this.brimKey) return;
    this.brimKey = key;
    for (const m of this.objMeshes.values()) this.attachBrim(m);
  }

  private attachBrim(m: THREE.Mesh) {
    this.disposeBrim(m);
    if (!this.brimSettings || this.lifted) return;
    const s = this.brimSettings;
    const local = this.objects.find(o => o.id === m.userData.id)?.process;
    const b = brimMesh(m.userData.mesh as MeshData, local ? { ...s, process: { ...s.process, ...local } } : s, BRIM);
    if (b) m.add(b);
  }
  private disposeBrim(m: THREE.Mesh) {
    const b = m.getObjectByName('brim') as THREE.Mesh | undefined;
    if (!b) return;
    m.remove(b);
    b.geometry.dispose();
    const mat = b.material as THREE.MeshStandardMaterial;
    mat.map?.dispose();
    mat.dispose();
  }
  private disposeObj(m: THREE.Mesh) {
    this.disposeBrim(m);
    m.geometry.dispose();
  }

  /** Parts across a plate edge or off every plate show in the warning colour. */
  private tintObjects() {
    for (const o of this.objects) {
      const m = this.objMeshes.get(o.id);
      if (!m) continue;
      const p = placement(o, this.layout);
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.color.set(!p.inside ? STATUS.warning : p.plate === this.selectedPlate ? PART : PART_OTHER);
      // the selected part glows a little blue, as in a slicer (only worth showing among several)
      mat.emissive.set(o.id === this.selectedId && this.objects.length > 1 ? 0x1d4f8a : 0x000000);
    }
  }

  /** Frames the selected plate's parts, or the plate when it is empty. */
  frameSelected() {
    const [ox, oy] = plateOrigin(this.selectedPlate, this.layout);
    const box = new THREE.Box3();
    for (const o of this.objects) {
      if (placement(o, this.layout).plate !== this.selectedPlate) continue;
      box.expandByPoint(new THREE.Vector3(o.x - o.half[0], o.y - o.half[1], 0)).expandByPoint(new THREE.Vector3(o.x + o.half[0], o.y + o.half[1], o.height));
    }
    if (box.isEmpty()) box.set(new THREE.Vector3(ox, oy, 0), new THREE.Vector3(ox + this.layout.w, oy + this.layout.d, 20));
    this.frame(box);
  }

  /** While a simulation runs the parts and results are hidden (the page shows progress instead). */
  setBusy(b: boolean) {
    this.busy = b;
    this.objGroup.visible = !b;
    this.resultGroup.visible = !b;
    if (b) this.onHover(null);
    this.updateGizmo();
  }

  frame(box: THREE.Box3) {
    const c = box.getCenter(new THREE.Vector3());
    const r = box.getSize(new THREE.Vector3()).length() / 2;
    this.controls.target.copy(c);
    const dist = Math.max(60, r * 2.6);
    this.camera.position.set(c.x - dist * 0.55, c.y - dist * 0.8, c.z + dist * 0.6);
    this.camera.near = Math.max(0.1, dist / 200);
    this.camera.far = dist * 20;
    this.camera.updateProjectionMatrix();
  }

  /** `mesh` is the mesh that was simulated (the plate's parts, in the grid's coordinates). */
/** Shows (or, with null, removes) a layer image lying at its height; the parts are cut away above it. */
  setLayerOverlay(o: LayerOverlay | null) {
    if (this.overlay) {
      this.resultGroup.remove(this.overlay);
      this.overlay.geometry.dispose();
      const m = this.overlay.material as THREE.MeshBasicMaterial;
      m.map?.dispose(); m.dispose();
      this.overlay = null;
    }
    this.overlayOn = !!o;
    if (o) {
      this.overlayClip.constant = o.z;
      const tex = new THREE.DataTexture(o.rgba, o.w, o.h, THREE.RGBAFormat);
      tex.magFilter = THREE.NearestFilter;
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.needsUpdate = true;
      const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, side: THREE.DoubleSide, depthWrite: false });
      const quad = new THREE.Mesh(new THREE.PlaneGeometry(o.size[0], o.size[1]), mat);
      quad.position.set(o.origin[0] + o.size[0] / 2, o.origin[1] + o.size[1] / 2, o.z + 0.01);
      quad.renderOrder = 4;
      this.overlay = quad;
      this.resultGroup.add(quad);
    }
    this.applyOverlayClip();
  }
  private applyOverlayClip() {
    for (const mesh of [...this.objMeshes.values(), ...(this.fixGroup.children as THREE.Mesh[]), ...(this.paintMesh ? [this.paintMesh] : []), ...(this.voidGroup.children as THREE.Mesh[])]) {
      const m = mesh.material as THREE.MeshStandardMaterial;
      m.clippingPlanes = this.overlayOn ? [this.overlayClip] : null;
      m.needsUpdate = true;
    }
  }

/**
 * Auto-fix shapes as plain xyz triangles: additions drawn solid green, cuts see-through red (drawn through the
 * part, so a hole inside a wall shows). Both are cut at the layer shown, like the part. Null removes them.
 */
  setFixes(add: Float32Array | null, cut: Float32Array | null) {
    for (const m of this.fixGroup.children) { const mesh = m as THREE.Mesh; mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
    this.fixGroup.clear();
    if (!this.fixGroup.parent) this.resultGroup.add(this.fixGroup);
    const make = (P: Float32Array, mat: THREE.Material, order: number) => {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(P, 3));
      geo.computeVertexNormals();
      const mesh = new THREE.Mesh(geo, mat);
      mesh.renderOrder = order;
      this.fixGroup.add(mesh);
    };
    if (add?.length) make(add, new THREE.MeshStandardMaterial({ color: 0x2fbf71, roughness: 0.6, metalness: 0.05, transparent: true, opacity: 1 }), 2);
    if (cut?.length) make(cut, new THREE.MeshBasicMaterial({ color: HOLE_COLOR, transparent: true, opacity: 0.55, depthTest: false, side: THREE.DoubleSide }), 5);
    this.applyOverlayClip();
  }


/**
 * Paints the part (plate mm, as the results) in the Issues ('layer') view: each triangle whose class `cls[t]` is non-zero is
 * drawn just over the part in `colors[cls]` (RGB 0–255), the way a slicer shades overhangs. Null removes it.
 */
  setPaint(mesh: MeshData | null, cls: Uint8Array | null, colors: Record<number, readonly number[]> = {}, solids: { mesh: MeshData; cls: number }[] = []) {
    if (mesh && cls && this.paintSrc?.mesh === mesh && this.paintSrc.cls === cls) { this.refresh(); return; } // drawn already
    this.paintSrc = mesh && cls ? { mesh, cls } : null;
    for (const m of this.voidGroup.children as THREE.Mesh[]) { m.geometry.dispose(); (m.material as THREE.Material).dispose(); }
    this.voidGroup.clear();
    if (!this.voidGroup.parent) this.resultGroup.add(this.voidGroup);
    if (mesh && cls)
      for (const s of solids) {
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(s.mesh.positions, 3));
        g.setIndex(new THREE.BufferAttribute(s.mesh.indices, 1));
        g.computeVertexNormals();
        const c = colors[s.cls] ?? [255, 0, 255], col = new THREE.Color(c[0] / 255, c[1] / 255, c[2] / 255);
        const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: col, emissive: col, emissiveIntensity: 0.25, roughness: 0.6, metalness: 0, side: THREE.DoubleSide,
          // over the part where they share its surface (a weak tip, a cup's walls); under the painted triangles
          polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 }));
        m.raycast = () => {};
        this.voidGroup.add(m);
      }
    if (this.paintMesh) {
      this.resultGroup.remove(this.paintMesh);
      this.paintMesh.geometry.dispose();
      (this.paintMesh.material as THREE.Material).dispose();
      this.paintMesh = null;
    }
    if (mesh && cls) {
      const P = mesh.positions, I = mesh.indices;
      let n = 0;
      for (let t = 0; t < cls.length; t++) if (cls[t]) n++;
      if (n) {
        const pos = new Float32Array(9 * n), nrm = new Float32Array(9 * n), col = new Uint8Array(9 * n);
        let o = 0;
        for (let t = 0; t < cls.length; t++) {
          if (!cls[t]) continue;
          const a = 3 * I[3 * t], b = 3 * I[3 * t + 1], c = 3 * I[3 * t + 2];
          const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2], vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
          let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
          const l = Math.hypot(nx, ny, nz) || 1;
          nx /= l; ny /= l; nz /= l;
          const rgb = colors[cls[t]] ?? [255, 0, 255];
          for (const v of [a, b, c]) {
            pos[o] = P[v] + 0.02 * nx; pos[o + 1] = P[v + 1] + 0.02 * ny; pos[o + 2] = P[v + 2] + 0.02 * nz;
            nrm[o] = nx; nrm[o + 1] = ny; nrm[o + 2] = nz;
            col[o] = rgb[0]; col[o + 1] = rgb[1]; col[o + 2] = rgb[2];
            o += 3;
          }
        }
        const g = new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
        g.setAttribute('normal', new THREE.BufferAttribute(nrm, 3));
        g.setAttribute('color', new THREE.BufferAttribute(col, 3, true));
        const m = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.65, metalness: 0.05, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
        m.raycast = () => {};
        m.renderOrder = 2;
        this.paintMesh = m;
        this.resultGroup.add(m);
      }
    }
    this.applyOverlayClip();
    this.refresh();
  }
  /** Cuts the part (and the paint and fixes) away above height z, without a layer image; null: whole. */
  setClipZ(z: number | null) {
    if (this.overlay) return; // the layer image sets its own cut
    this.overlayOn = z !== null;
    if (z !== null) this.overlayClip.constant = z;
    this.applyOverlayClip();
  }

/** Small dots at plate positions (e.g. resin issues), drawn through the part; an empty list removes them. */
  setMarkers(list: { at: [number, number, number]; color: string }[], radius = 0.8) {
    for (const m of this.markerGroup.children) ((m as THREE.Mesh).material as THREE.Material).dispose();
    this.markerGroup.clear();
    if (!this.markerGroup.parent) this.resultGroup.add(this.markerGroup);
    for (const { at, color } of list) {
      const dot = new THREE.Mesh(this.markerGeo, new THREE.MeshBasicMaterial({ color, depthTest: false, transparent: true, opacity: 0.95 }));
      dot.position.set(at[0], at[1], at[2]);
      dot.scale.setScalar(radius);
      dot.renderOrder = 6;
      this.markerGroup.add(dot);
    }
  }

  setResult(r: SimResult | null, mesh: MeshData | null = null) {
    this.result = r;
    this.clearCap();
    this.disposeFieldGeo();
    this.stencilGeo?.dispose();
    this.stencilGeo = null;
    (this.insideProbe?.material as THREE.Material | undefined)?.dispose();
    this.insideProbe = null;
    this.simMesh = r ? mesh : null;
    this.warpMesh = null;
    this.gridPlace = null;
    if (r) {
      const { nx, ny, nz } = r.grid;
      this.voxMap = new Int32Array(nx * ny * nz).fill(-1);
      r.voxels.forEach((g, v) => { this.voxMap![g] = v; });
      this.nodeMap = new Int32Array((nx + 1) * (ny + 1) * (nz + 1)).fill(-1);
      r.nodes.forEach((g, i) => { this.nodeMap![g] = i; });
      this.snapshot = r.snapshots.length - 1;
    }
    this.refresh();
  }

  refresh() {
    this.onHover(null); // what was under the pointer is redrawn
    this.updateGizmo();
    if (this.surface) {
      this.resultGroup.remove(this.surface);
      if (this.surface.geometry !== this.fieldGeo?.geo) this.surface.geometry.dispose();
      (this.surface.material as THREE.Material).dispose();
      this.surface = null; this.surfaceInfo = null;
    }
    this.clearCap();
    const r = this.result;
    const overlay = this.mode === 'layer' || this.mode === 'peel';
    const ghost = !!r && this.mode !== 'model' && !overlay;
    this.objGroup.visible = !this.busy && (this.mode === 'model' || overlay || (this.showModel && ghost));
    // not hidden while busy itself: it sits in resultGroup, which setBusy hides (and shows again without a refresh)
    this.fixGroup.visible = this.mode === 'model' || overlay;
    if (this.paintMesh) this.paintMesh.visible = this.mode === 'layer';
    this.voidGroup.visible = this.mode === 'layer';
    this.applyOverlayClip();
    // the Layers view, see-through: the part (and auto-fix's supports, and the layer's image) faded, so the issues
    // painted inside show; in resin the Model view too (a hollow's walls show)
    const see = this.seeThrough && (this.mode === 'layer' || (this.mode === 'model' && this.lifted));
    for (const mesh of this.objMeshes.values()) {
      const m = mesh.material as THREE.MeshStandardMaterial;
      m.opacity = ghost ? 0.18 : see ? this.seeOpacity : 1;
      // faded, drawn after the see-through plate (2) and its grid (3): it writes no depth, so they would cover it
      mesh.renderOrder = ghost || see ? 3.5 : 0;
      m.depthWrite = !ghost && !see;
      m.needsUpdate = true;
    }
    for (const mesh of this.fixGroup.children as THREE.Mesh[]) {
      const m = mesh.material as THREE.MeshStandardMaterial;
      if (m.depthTest === false) continue; // the cuts are see-through already
      m.opacity = see ? Math.min(1, this.seeOpacity + 0.15) : 1;
      mesh.renderOrder = see ? 3.6 : 2;
      m.depthWrite = !see;
    }
    if (this.overlay) (this.overlay.material as THREE.MeshBasicMaterial).opacity = see ? Math.min(1, this.seeOpacity + 0.3) : 1;
    if (!r || this.mode === 'model' || overlay || !this.simMesh) { if (!overlay) this.onLegend(null); return; }
    if (isWarpMode(this.mode)) this.buildWarpSurface(r);
    else this.buildFieldSurface(r);
  }

  /**
   * The part's refined mesh in the shape a field view draws it: as printed (temperature), as it sits
   * warped on the bed (bed bond, locked-in shrinkage) or as it comes off (walls / infill), resting on
   * the bed. Kept between redraws, so moving the print-progress slider only recolours it.
   */
  private shapeGeometry(r: SimResult, m: WarpMesh, shape: 'plain' | 'onbed' | 'after') {
    const key = shape === 'plain' ? shape : `${shape}|${this.exaggeration}`;
    if (this.fieldGeo?.key === key) return this.fieldGeo.geo;
    this.disposeFieldGeo();
    const geo = new THREE.BufferGeometry();
    geo.setIndex(new THREE.BufferAttribute(m.index, 1));
    if (shape === 'plain') {
      geo.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
      geo.setAttribute('normal', new THREE.BufferAttribute(m.nrm, 3));
    } else {
      const disp = shape === 'onbed' ? r.dispOnBed : removeRigid(r, r.dispAfter);
      const nv = m.pos.length / 3, ex = this.exaggeration, u = [0, 0, 0];
      const pos = new Float32Array(3 * nv);
      let minZ = Infinity;
      for (let v = 0; v < nv; v++) {
        warpAt(m, disp, v, u);
        for (let c = 0; c < 3; c++) pos[3 * v + c] = m.pos[3 * v + c] + ex * u[c];
        if (pos[3 * v + 2] < minZ) minZ = pos[3 * v + 2];
      }
      if (Number.isFinite(minZ) && minZ !== 0) for (let v = 0; v < nv; v++) pos[3 * v + 2] -= minZ;
      geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
      geo.computeVertexNormals();
    }
    this.fieldGeo = { key, geo };
    return geo;
  }
  private disposeFieldGeo() {
    if (!this.fieldGeo) return;
    if (this.surface?.geometry === this.fieldGeo.geo) { this.resultGroup.remove(this.surface); this.surface = null; this.surfaceInfo = null; }
    this.fieldGeo.geo.dispose();
    this.fieldGeo = null;
  }

  /**
   * The views of a per-voxel or per-node field (temperature, locked-in shrinkage, walls / infill, bed
   * bond) as colour on the part's own mesh: the field is carried to the FE nodes and interpolated at
   * each vertex with the same weights the warp views move it by.
   */
  private buildFieldSurface(r: SimResult) {
    const m = (this.warpMesh ??= buildWarpMesh(this.simMesh!, r, this.nodeMap!, this.voxMap!));
    const mode = this.mode;
    const nmap = this.nodeMap!;
    const nv = m.pos.length / 3;
    const snapIdx = Math.max(0, Math.min(this.snapshot, r.snapshots.length - 1));
    const snap = mode === 'temp' && r.snapshots.length ? r.snapshots[snapIdx] : null;
    let legend: LegendSpec;
    let label = '', unit = '', digits = 2;
    let nodeVal: Float32Array | null = null;
    if (mode === 'temp') {
      nodeVal = nodalFromVoxels(r, nmap, snap ? snap.temp : r.tempEnd);
      let mn = Infinity, mx = -Infinity;
      for (const s of r.snapshots) for (const t of s.temp) if (!Number.isNaN(t)) { if (t < mn) mn = t; if (t > mx) mx = t; }
      if (!Number.isFinite(mn)) { mn = 0; mx = 1; }
      label = 'Temperature'; unit = '°C'; digits = 0;
      legend = { title: `Temperature (°C)${snap ? ` at ${fmtTime(snap.t)}` : ''}`, kind: 'ramp', stops: ORANGE, min: mn, max: mx, unit: '°C' };
    } else if (mode === 'strain') {
      const vox = new Float32Array(r.strainOnBed.length);
      for (let v = 0; v < vox.length; v++) vox[v] = -100 * r.strainOnBed[v];
      nodeVal = nodalFromVoxels(r, nmap, vox);
      label = 'Locked-in shrinkage'; unit = '%'; digits = 3;
      legend = { title: 'Locked-in shrinkage while on the bed (%)', kind: 'ramp', stops: BLUE, min: 0, max: maxOf(vox), unit: '%', note: 'Thermal shrinkage not yet relaxed by creep: this pulls on the bed bond' };
    } else if (mode === 'fill') {
      nodeVal = nodalFromVoxels(r, nmap, Float32Array.from(r.fill, (f) => 100 * f));
      label = 'Solid fraction'; unit = '%'; digits = 0;
      legend = { title: 'Solid fraction (walls, shells, infill) (%)', kind: 'ramp', stops: BLUE, min: 0, max: 100, unit: '%' };
    } else {
      label = 'Bed bond'; unit = ''; digits = 2;
      legend = {
        title: 'First layer at the end of the print', kind: 'status',
        items: [
          { color: STATUS.good, label: 'Holding (peel < 70% of bond strength)' },
          { color: STATUS.warning, label: 'At risk (70–100%)' },
          { color: STATUS.critical, label: 'Let go: lifted off the bed' },
          { color: NEUTRAL, label: 'Not in contact with the bed' },
        ],
      };
    }

    const val = new Float32Array(nv);
    let dense: Float32Array | null = null;
    if (nodeVal) {
      // sampled layer by layer (see denseNodalField); a vertex with nothing in reach falls back to its nodes
      dense = denseNodalField(r, nmap, nodeVal);
      const gp = (this.gridPlace ??= gridPlaces(m, r)), NX = r.grid.nx + 1, NY = r.grid.ny + 1;
      for (let v = 0; v < nv; v++) {
        const x = sampleDense(gp, dense, NX, NY, v);
        val[v] = Number.isNaN(x) ? fieldAt(m, nodeVal, v) : x;
      }
    } else {
      // bed bond: only the downward faces on the bed carry it, from the bottom nodes under them;
      // 2 = let go (where most of the nodes around have), else the bond load of those still holding
      const z0 = r.grid.origin[2], tol = 0.25 * r.grid.dz;
      for (let v = 0; v < nv; v++) {
        val[v] = -1;
        if (m.nrm[3 * v + 2] > -0.5 || m.pos[3 * v + 2] - z0 > tol) continue;
        let wHold = 0, wGone = 0, use = 0;
        for (let c = 0; c < 8; c++) {
          const node = m.nodes[8 * v + c];
          if (node < 0) continue;
          const st = r.bedState[node], w = m.weights[8 * v + c];
          if (st === 2) wGone += w;
          else if (st === 1) { wHold += w; use += w * r.adhesionUse[node]; }
        }
        if (wGone + wHold <= 0) continue;
        val[v] = wGone > wHold ? 2 : use / wHold;
      }
    }

    // colours
    const col = new Float32Array(3 * nv);
    const c = new THREE.Color();
    if (legend.kind === 'ramp') {
      const vmin = legend.min!, vmax = Math.max(legend.max!, vmin + 1e-9);
      const at = mode === 'temp' ? orangeAt : blueAt;
      const none = new THREE.Color(NEUTRAL);
      for (let v = 0; v < nv; v++) {
        if (Number.isNaN(val[v])) c.copy(none); else at((val[v] - vmin) / (vmax - vmin), c);
        col[3 * v] = c.r; col[3 * v + 1] = c.g; col[3 * v + 2] = c.b;
      }
    } else {
      const sc = { good: new THREE.Color(STATUS.good), warning: new THREE.Color(STATUS.warning), critical: new THREE.Color(STATUS.critical), neutral: new THREE.Color(NEUTRAL) };
      for (let v = 0; v < nv; v++) {
        const x = val[v];
        c.copy(x < 0 ? sc.neutral : x === 2 ? sc.critical : x >= 0.7 ? sc.warning : sc.good);
        col[3 * v] = c.r; col[3 * v + 1] = c.g; col[3 * v + 2] = c.b;
      }
    }

    // Once the part comes off, the last solve can move it far outside the scene.
    const geo = this.shapeGeometry(r, m, mode === 'temp' || r.metrics.offBed ? 'plain' : mode === 'fill' ? 'after' : 'onbed');
    const ca = geo.getAttribute('color') as THREE.BufferAttribute | undefined;
    if (ca && ca.count === nv) { (ca.array as Float32Array).set(col); ca.needsUpdate = true; }
    else geo.setAttribute('color', new THREE.BufferAttribute(col, 3));

    // temperature part-way through the print: the part as printed so far, cut at the top of the
    // slab just laid down, with the cut capped in that slab's temperatures
    const cut = snap && snap.slab < r.grid.nz - 1 ? r.grid.origin[2] + (snap.slab + 1) * r.grid.dz : null;
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: 1 });
    if (cut !== null) {
      this.clipPlane.constant = cut;
      mat.clippingPlanes = [this.clipPlane];
    }
    this.surface = new THREE.Mesh(geo, mat);
    this.resultGroup.add(this.surface);
    this.surfaceInfo = { triVoxel: m.triVoxel, vertVal: val, label, unit, digits };
    if (cut !== null && dense) this.buildCap(r, dense, snap!.slab + 1, cut, legend.min!, Math.max(legend.max!, legend.min! + 1e-9));
    this.onLegend(legend);
  }

  /**
   * The cap over a cut: a plane at the cut height, coloured from the nodal field on that node layer,
   * drawn only where the part's closed mesh encloses it (stencil: back faces count up, front faces
   * down, both clipped by the same plane, so inside the part the count is left non-zero).
   */
  private buildCap(r: SimResult, dense: Float32Array, layer: number, h: number, vmin: number, vmax: number) {
    const { nx, ny, dx, origin } = r.grid;
    const NX = nx + 1, NY = ny + 1;
    const vals = dense.slice(NX * NY * layer, NX * NY * (layer + 1));
    const px = new Uint8Array(4 * NX * NY), c = new THREE.Color(), rgb = { r: 0, g: 0, b: 0 };
    for (let q = 0; q < NX * NY; q++) {
      if (Number.isNaN(vals[q])) c.set(NEUTRAL); else orangeAt((vals[q] - vmin) / (vmax - vmin), c);
      c.getRGB(rgb, THREE.SRGBColorSpace);
      px[4 * q] = Math.round(rgb.r * 255); px[4 * q + 1] = Math.round(rgb.g * 255); px[4 * q + 2] = Math.round(rgb.b * 255); px[4 * q + 3] = 255;
    }
    const tex = new THREE.DataTexture(px, NX, NY, THREE.RGBAFormat);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = tex.minFilter = THREE.LinearFilter;
    tex.needsUpdate = true;

    const g = this.capGroup;
    this.stencilGeo ??= (() => {
      const sg = new THREE.BufferGeometry();
      sg.setAttribute('position', new THREE.BufferAttribute(this.simMesh!.positions, 3));
      sg.setIndex(new THREE.BufferAttribute(this.simMesh!.indices, 1));
      return sg;
    })();
    const base = { depthWrite: false, depthTest: false, colorWrite: false, stencilWrite: true, stencilFunc: THREE.AlwaysStencilFunc, clippingPlanes: [this.clipPlane] };
    const back = new THREE.Mesh(this.stencilGeo, new THREE.MeshBasicMaterial({ ...base, side: THREE.BackSide, stencilFail: THREE.IncrementWrapStencilOp, stencilZFail: THREE.IncrementWrapStencilOp, stencilZPass: THREE.IncrementWrapStencilOp }));
    const front = new THREE.Mesh(this.stencilGeo, new THREE.MeshBasicMaterial({ ...base, side: THREE.FrontSide, stencilFail: THREE.DecrementWrapStencilOp, stencilZFail: THREE.DecrementWrapStencilOp, stencilZPass: THREE.DecrementWrapStencilOp }));
    back.renderOrder = front.renderOrder = 1;
    const capMat = new THREE.MeshStandardMaterial({
      map: tex, roughness: 0.7, metalness: 0.0,
      stencilWrite: true, stencilRef: 0, stencilFunc: THREE.NotEqualStencilFunc,
      stencilFail: THREE.ReplaceStencilOp, stencilZFail: THREE.ReplaceStencilOp, stencilZPass: THREE.ReplaceStencilOp,
    });
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(NX * dx, NY * dx), capMat);
    plane.position.set(origin[0] - dx / 2 + (NX * dx) / 2, origin[1] - dx / 2 + (NY * dx) / 2, h);
    plane.renderOrder = 1.1;
    plane.onAfterRender = (renderer) => renderer.clearStencil();
    g.add(back, front, plane);
    this.cap = { h, layer, vals };
  }
  private clearCap() {
    for (const o of this.capGroup.children) {
      const m = o as THREE.Mesh;
      if (m.geometry !== this.stencilGeo) m.geometry.dispose();
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.map?.dispose();
      mat.dispose();
    }
    this.capGroup.clear();
    this.cap = null;
  }
  /** The capped field at a point of the cut (local xy), or NaN off the part's section. */
  private capValueAt(x: number, y: number) {
    const cap = this.cap!, { nx, ny, dx, origin } = this.result!.grid;
    // inside the part: a ray straight up from the point crosses its closed surface an odd number of times
    this.insideProbe ??= new THREE.Mesh(this.stencilGeo!, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const rc = new THREE.Raycaster(new THREE.Vector3(x, y, cap.h), new THREE.Vector3(0, 0, 1));
    if (rc.intersectObject(this.insideProbe, false).length % 2 === 0) return NaN;
    const NX = nx + 1, NY = ny + 1;
    const gx = (x - origin[0]) / dx, gy = (y - origin[1]) / dx;
    const i = Math.min(NX - 2, Math.max(0, Math.floor(gx))), j = Math.min(NY - 2, Math.max(0, Math.floor(gy)));
    const fx = Math.min(1, Math.max(0, gx - i)), fy = Math.min(1, Math.max(0, gy - j));
    let s = 0, w = 0;
    for (let c = 0; c < 4; c++) {
      const v = cap.vals[i + (c & 1) + NX * (j + (c >> 1))];
      if (Number.isNaN(v)) continue;
      const wt = ((c & 1) ? fx : 1 - fx) * ((c >> 1) ? fy : 1 - fy) + 1e-6;
      s += wt * v; w += wt;
    }
    return w > 0 ? s / w : NaN;
  }

  /**
   * The warp views on the part's own mesh: every vertex moves by the displacement interpolated from
   * the FE nodes around it, coloured by its signed deviation along the original outward normal.
   */
  private buildWarpSurface(r: SimResult) {
    const m = (this.warpMesh ??= buildWarpMesh(this.simMesh!, r, this.nodeMap!, this.voxMap!));
    const onBed = this.mode === 'onbed', cured = this.mode === 'cured' && !!r.dispPost;
    const disp = onBed ? r.dispOnBed : removeRigid(r, cured ? r.dispPost! : r.dispAfter);
    const label = onBed ? (r.resin ? 'Curl on the plate' : 'Warp on the bed') : cured ? 'Distortion after post-cure' : 'Distortion after removal';
    const legend: LegendSpec = {
      title: `${label} (mm)`, kind: 'deviation', unit: 'mm', stepped: this.devStepped,
      note: (onBed && !r.resin ? `Against the part as placed · shape ×${this.exaggeration}` : `Against the original, best-fit aligned${r.resin && onBed ? ', overall shrink fitted out' : ''} · shape ×${this.exaggeration}`) + (r.resin ? ' · an estimate until calibrated' : offBedNote(r)),
    };
    const nv = m.pos.length / 3, ex = this.exaggeration;
    const pos = new Float32Array(3 * nv), val = new Float32Array(nv), col = new Float32Array(3 * nv);
    const u = [0, 0, 0];
    let minZ = Infinity, lo = 0, hi = 0;
    for (let v = 0; v < nv; v++) {
      warpAt(m, disp, v, u);
      for (let c = 0; c < 3; c++) pos[3 * v + c] = m.pos[3 * v + c] + ex * u[c];
      if (pos[3 * v + 2] < minZ) minZ = pos[3 * v + 2];
      const d = u[0] * m.nrm[3 * v] + u[1] * m.nrm[3 * v + 1] + u[2] * m.nrm[3 * v + 2];
      val[v] = d;
      if (d < lo) lo = d;
      if (d > hi) hi = d;
    }
    // rest on the bed: lowest point at z = 0, whatever the exaggeration
    if (Number.isFinite(minZ) && minZ !== 0) for (let v = 0; v < nv; v++) pos[3 * v + 2] -= minZ;
    const range = this.devRange ?? niceCeil(Math.max(-lo, hi, MIN_DEV_RANGE));
    const c = new THREE.Color();
    for (let v = 0; v < nv; v++) { devColor(val[v], range, this.devStepped, c); col[3 * v] = c.r; col[3 * v + 1] = c.g; col[3 * v + 2] = c.b; }
    legend.range = range; legend.peak = [lo, hi];
    const digits = range < 0.1 ? 3 : range < 10 ? 2 : 1;

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
    geo.setIndex(new THREE.BufferAttribute(m.index, 1));
    geo.computeVertexNormals();
    this.surface = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: 1 }));
    this.resultGroup.add(this.surface);
    this.surfaceInfo = { triVoxel: m.triVoxel, vertVal: val, label, unit: 'mm', digits };
    this.onLegend(legend);
  }

  private hover(e: PointerEvent) {
    if (this.faceMode) { if (!this.busy && this.mode === 'model' && e.buttons === 0) this.showFaceHi(e); return; }
    if (this.gizmo && e.buttons === 0) {
      const ring = this.ringAt(e);
      this.showRing(ring);
      if (ring !== null) { this.renderer.domElement.style.cursor = 'grab'; this.onHover(null); return; }
    }
    if (this.mode === 'model' && !this.busy) this.renderer.domElement.style.cursor = this.cleanMode || this.plateMode || this.holeMode ? 'crosshair' : this.pickObject(e) !== null ? 'grab' : '';
    if (!this.surface || !this.surfaceInfo || !this.result || this.busy) { this.onHover(null); return; }
    const ray = this.ray(e);
    const r = this.result, info = this.surfaceInfo;
    // above a cut nothing is printed yet: skip what the clipping hides, and read the cap where it is nearer
    const cut = this.cap;
    const hit = ray.intersectObject(this.surface, false).find((h) => !cut || h.point.z <= cut.h + 1e-4) ?? null;
    let val: number, v: number;
    const capPt = cut ? ray.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 0, 1), -cut.h), new THREE.Vector3()) : null;
    const capLocal = capPt ? this.resultGroup.worldToLocal(capPt.clone()) : null;
    const capVal = capLocal ? this.capValueAt(capLocal.x, capLocal.y) : NaN;
    if (capPt && capLocal && cut && !Number.isNaN(capVal) && (!hit || ray.ray.origin.distanceTo(capPt) < hit.distance)) {
      val = capVal;
      const { nx, ny, dx, origin } = r.grid, k = cut.layer - 1;
      const i = Math.floor((capLocal.x - origin[0]) / dx), j = Math.floor((capLocal.y - origin[1]) / dx);
      // the voxel of the top slab under the pointer, or the nearest one of that slab
      v = -1;
      for (let rad = 0; rad <= 2 && v < 0; rad++) {
        for (let b = j - rad; b <= j + rad && v < 0; b++) for (let a = i - rad; a <= i + rad; a++) {
          if (a < 0 || b < 0 || a >= nx || b >= ny) continue;
          const q = this.voxMap![a + nx * (b + ny * k)];
          if (q >= 0) { v = q; break; }
        }
      }
    } else {
      if (!hit || hit.faceIndex == null) { this.onHover(null); return; }
      v = info.triVoxel[hit.faceIndex];
      // value at the closest vertex of the triangle
      const a = hit.face!;
      const P = this.surface.geometry.getAttribute('position');
      let best = a.a, bd = Infinity;
      const local = this.surface.worldToLocal(hit.point.clone());
      for (const q of [a.a, a.b, a.c]) { const d2 = local.distanceToSquared(new THREE.Vector3(P.getX(q), P.getY(q), P.getZ(q))); if (d2 < bd) { bd = d2; best = q; } }
      val = info.vertVal[best];
    }
    const lines: string[] = [];
    if (this.mode === 'bed') {
      lines.push(val < 0 ? 'Not on the bed' : val === 2 ? '<b>Lifted off the bed</b>' : `<b>Bond load ${(val * 100).toFixed(0)}%</b> of strength`);
    } else if (isWarpMode(this.mode)) {
      const where = Math.abs(val) < 0.5 * 10 ** -info.digits ? 'on the original surface' : val > 0 ? 'proud of the original surface' : 'sunk into the original surface';
      lines.push(`<b>${info.label}: ${val > 0 ? '+' : val < 0 ? '−' : ''}${Math.abs(val).toFixed(info.digits)} ${info.unit}</b> ${where}`);
    } else if (Number.isNaN(val)) {
      lines.push(`${info.label}: not simulated here`);
    } else {
      lines.push(`<b>${info.label}: ${val.toFixed(info.digits)} ${info.unit}</b>`);
    }
    if (v >= 0) {
      lines.push(`T at end ${r.tempEnd[v].toFixed(0)} °C · solid ${(r.fill[v] * 100).toFixed(0)}%`);
      lines.push(`z ${((Math.floor(r.voxels[v] / (r.grid.nx * r.grid.ny)) + 0.5) * r.grid.dz).toFixed(1)} mm · printed at ${fmtTime(r.depositTime[v])}`);
    }
    this.onHover({ x: e.clientX - this.el.getBoundingClientRect().left, y: e.clientY - this.el.getBoundingClientRect().top, lines });
  }
}

/** Subtract the best-fit rigid motion (translation + small rotation) from a displacement field. */
/** The warp views of a part that comes off the bed show where the solve stopped, not an outcome: say so under the legend. */
function offBedNote(r: SimResult) {
  return r.metrics.offBed ? ' · comes off the bed: not a real shape' : '';
}

function removeRigid(r: SimResult, u: Float32Array): Float32Array {
  const { nx, ny, dx, dz } = r.grid;
  const NX = nx + 1, NY = ny + 1;
  const n = r.nodes.length;
  const X = new Float64Array(3 * n);
  const cx = [0, 0, 0], cu = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const g = r.nodes[i];
    X[3 * i] = (g % NX) * dx; X[3 * i + 1] = (Math.floor(g / NX) % NY) * dx; X[3 * i + 2] = Math.floor(g / (NX * NY)) * dz;
    for (let c = 0; c < 3; c++) { cx[c] += X[3 * i + c] / n; cu[c] += u[3 * i + c] / n; }
  }
  // (Σ |x|²I − x xᵀ) ω = Σ x × u, with centred x and u
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], b = [0, 0, 0];
  for (let i = 0; i < n; i++) {
    const x = [X[3 * i] - cx[0], X[3 * i + 1] - cx[1], X[3 * i + 2] - cx[2]];
    const v = [u[3 * i] - cu[0], u[3 * i + 1] - cu[1], u[3 * i + 2] - cu[2]];
    const xx = x[0] * x[0] + x[1] * x[1] + x[2] * x[2];
    for (let a = 0; a < 3; a++) for (let c = 0; c < 3; c++) M[a][c] += (a === c ? xx : 0) - x[a] * x[c];
    b[0] += x[1] * v[2] - x[2] * v[1]; b[1] += x[2] * v[0] - x[0] * v[2]; b[2] += x[0] * v[1] - x[1] * v[0];
  }
  const w = solve3(M, b);
  const out = new Float32Array(3 * n);
  for (let i = 0; i < n; i++) {
    const x = [X[3 * i] - cx[0], X[3 * i + 1] - cx[1], X[3 * i + 2] - cx[2]];
    const rot = [w[1] * x[2] - w[2] * x[1], w[2] * x[0] - w[0] * x[2], w[0] * x[1] - w[1] * x[0]];
    for (let c = 0; c < 3; c++) out[3 * i + c] = u[3 * i + c] - cu[c] - rot[c];
  }
  return out;
}

function solve3(M: number[][], b: number[]) {
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const D = det(M);
  if (Math.abs(D) < 1e-12) return [0, 0, 0];
  return [0, 1, 2].map((c) => det(M.map((row, i) => row.map((v, j) => (j === c ? b[i] : v)))) / D);
}

function maxOf(a: ArrayLike<number>) { let m = 0; for (let i = 0; i < a.length; i++) if (a[i] > m) m = a[i]; return m || 1e-6; }

export function fmtTime(s: number) {
  const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

export const RAMPS = { BLUE, ORANGE };
