import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { flatRegion } from '../io/orient';
import { placement, plateOrigin, type PlateLayout, type SceneObject } from '../io/plates';
import type { MeshData, SimResult, SimSettings } from '../sim/types';
import { brimMesh } from './brim';
import { buildWarpMesh, warpAt, type WarpMesh } from './meshwarp';

export type ViewMode = 'model' | 'onbed' | 'after' | 'temp' | 'strain' | 'bed' | 'fill';

// Sequential single-hue ramps (light -> dark). Blue for warp magnitude, orange for temperature.
const BLUE = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
const ORANGE = ['#fde5d6', '#fbc4a3', '#f8a271', '#f47230', '#d45a1c', '#a84410', '#7a300a'];
export const STATUS = { good: '#0aac23', warning: '#fbb315', critical: '#dc3c3d' };
const NEUTRAL = '#b8bcc2';
const PART = 0xa9b0ba, PART_OTHER = 0x7d838c, BRIM = 0x8c939c;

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

// face corner offsets (outward winding) for -x,+x,-y,+y,-z,+z
const FACES = [
  [[0, 0, 0], [0, 0, 1], [0, 1, 1], [0, 1, 0]],
  [[1, 0, 0], [1, 1, 0], [1, 1, 1], [1, 0, 1]],
  [[0, 0, 0], [1, 0, 0], [1, 0, 1], [0, 0, 1]],
  [[0, 1, 0], [0, 1, 1], [1, 1, 1], [1, 1, 0]],
  [[0, 0, 0], [0, 1, 0], [1, 1, 0], [1, 0, 0]],
  [[0, 0, 1], [1, 0, 1], [1, 1, 1], [0, 1, 1]],
];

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
  private faceHi: { id: number; tris: Set<number>; mesh: THREE.Mesh } | null = null;
  private surface: THREE.Mesh | null = null;
  private surfaceInfo: { triVoxel: Int32Array; vertVal: Float32Array; triVal: Float32Array; label: string; unit: string; digits: number } | null = null;
  private result: SimResult | null = null;
  private voxMap: Int32Array | null = null;
  private nodeMap: Int32Array | null = null;
  /** the simulated mesh, and (built on first use) its refined copy that carries the warp */
  private simMesh: MeshData | null = null;
  private warpMesh: WarpMesh | null = null;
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
    this.renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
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
    cv.addEventListener('pointermove', (e) => { if (this.drag) this.dragMove(e); else this.hover(e); });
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
    m.position.set(p.x + d.off.x, p.y + d.off.y, 0);
    d.moved = true;
    const o = this.objects.find((x) => x.id === d.id);
    if (o) { o.x = m.position.x; o.y = m.position.y; this.tintObjects(); }
  }
  private pointerUp(e: PointerEvent) {
    const d = this.drag;
    const click = this.down && Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < 5;
    this.down = null;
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
  }

  /** The parts, each its own mesh so it can be dragged. */
  setObjects(objs: SceneObject[]) {
    this.objects = objs;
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
      m.position.set(o.x, o.y, 0);
    }
    this.tintObjects();
    this.refresh();
  }

  /** Draws each part's brim from the settings: auto (per part, as Bambu Studio decides), a set width, or none. */
  setBrim(s: SimSettings) {
    const p = s.process;
    const key = `${p.brimType}|${p.brimWidth}|${p.maxSpeed}|${p.firstLayerHeight}|${p.lineWidth}|${s.filamentType}`;
    this.brimSettings = s;
    if (key === this.brimKey) return;
    this.brimKey = key;
    for (const m of this.objMeshes.values()) this.attachBrim(m);
  }

  private attachBrim(m: THREE.Mesh) {
    this.disposeBrim(m);
    if (!this.brimSettings) return;
    const b = brimMesh(m.userData.mesh as MeshData, this.brimSettings, BRIM);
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
  setResult(r: SimResult | null, mesh: MeshData | null = null) {
    this.result = r;
    this.simMesh = r ? mesh : null;
    this.warpMesh = null;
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
    if (this.surface) { this.resultGroup.remove(this.surface); this.surface.geometry.dispose(); this.surface = null; this.surfaceInfo = null; }
    const r = this.result;
    const ghost = !!r && this.mode !== 'model';
    this.objGroup.visible = !this.busy && (this.mode === 'model' || (this.showModel && ghost));
    for (const mesh of this.objMeshes.values()) {
      const m = mesh.material as THREE.MeshStandardMaterial;
      m.opacity = ghost ? 0.18 : 1;
      m.depthWrite = !ghost;
      m.needsUpdate = true;
    }
    if (!r || this.mode === 'model') { this.onLegend(null); return; }
    if ((this.mode === 'onbed' || this.mode === 'after') && this.simMesh) this.buildWarpSurface(r);
    else this.buildSurface(r);
  }

  private buildSurface(r: SimResult) {
    const { nx, ny, nz, dx, dz, origin } = r.grid;
    const NX = nx + 1, NY = ny + 1;
    const vmap = this.voxMap!, nmap = this.nodeMap!;
    const mode = this.mode;
    const snap = mode === 'temp' && r.snapshots.length ? r.snapshots[Math.max(0, Math.min(this.snapshot, r.snapshots.length - 1))] : null;
    const active = (v: number) => (snap ? !Number.isNaN(snap.temp[v]) : true);

    // displacement field to draw
    let disp: Float32Array | null = null;
    if (mode === 'onbed' || mode === 'bed' || mode === 'strain') disp = r.dispOnBed;
    if (mode === 'after' || mode === 'fill') disp = removeRigid(r, r.dispAfter);

    // value per node (vertex) or per voxel (face)
    let nodeVal: Float32Array | null = null;
    let voxVal: Float32Array | null = null;
    let legend: LegendSpec;
    let label = '', unit = '', digits = 2;
    const deviation = mode === 'onbed' || mode === 'after';
    if (deviation) {
      // signed distance of the warped surface from the original, along each face's outward normal,
      // worked out per face below; the colours go on once the range is known
      label = mode === 'onbed' ? 'Warp on the bed' : 'Distortion after removal'; unit = 'mm'; digits = 2;
      legend = {
        title: `${label} (mm)`, kind: 'deviation', unit: 'mm', stepped: this.devStepped,
        note: (mode === 'onbed' ? `Against the part as placed · shape ×${this.exaggeration}` : `Against the original, best-fit aligned · shape ×${this.exaggeration}`) + offBedNote(r),
      };
    } else if (mode === 'temp') {
      voxVal = snap ? snap.temp : r.tempEnd;
      let mn = Infinity, mx = -Infinity;
      for (const s of r.snapshots) for (const t of s.temp) if (!Number.isNaN(t)) { if (t < mn) mn = t; if (t > mx) mx = t; }
      if (!Number.isFinite(mn)) { mn = 0; mx = 1; }
      label = 'Temperature'; unit = '°C'; digits = 0;
      legend = { title: `Temperature (°C)${snap ? ` at ${fmtTime(snap.t)}` : ''}`, kind: 'ramp', stops: ORANGE, min: mn, max: mx, unit: '°C' };
    } else if (mode === 'strain') {
      voxVal = new Float32Array(r.strainOnBed.length);
      for (let v = 0; v < voxVal.length; v++) voxVal[v] = -100 * r.strainOnBed[v];
      label = 'Locked-in shrinkage'; unit = '%'; digits = 3;
      legend = { title: 'Locked-in shrinkage while on the bed (%)', kind: 'ramp', stops: BLUE, min: 0, max: maxOf(voxVal), unit: '%', note: 'Thermal shrinkage not yet relaxed by creep: this pulls on the bed bond' };
    } else if (mode === 'fill') {
      voxVal = Float32Array.from(r.fill, (f) => 100 * f);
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
    const vmin = legend.kind === 'ramp' ? legend.min! : 0;
    const vmax = legend.kind === 'ramp' ? Math.max(legend.max!, vmin + 1e-9) : 1;

    const pos: number[] = [], col: number[] = [], triVox: number[] = [], vertVal: number[] = [], triVal: number[] = [];
    const c = new THREE.Color();
    const statusCols = { good: new THREE.Color(STATUS.good), warning: new THREE.Color(STATUS.warning), critical: new THREE.Color(STATUS.critical), neutral: new THREE.Color(NEUTRAL) };
    const ex = this.exaggeration;
    for (let v = 0; v < r.voxels.length; v++) {
      if (!active(v)) continue;
      const g = r.voxels[v];
      const i = g % nx, j = Math.floor(g / nx) % ny, k = Math.floor(g / (nx * ny));
      for (let d = 0; d < 6; d++) {
        const ni = i + (d === 0 ? -1 : d === 1 ? 1 : 0), nj = j + (d === 2 ? -1 : d === 3 ? 1 : 0), nk = k + (d === 4 ? -1 : d === 5 ? 1 : 0);
        if (ni >= 0 && nj >= 0 && nk >= 0 && ni < nx && nj < ny && nk < nz) {
          const q = vmap[ni + nx * (nj + ny * nk)];
          if (q >= 0 && active(q)) continue;
        }
        const quad = FACES[d].map(([a, b, cc]) => {
          const gn = i + a + NX * (j + b + NY * (k + cc));
          const node = nmap[gn];
          const px = origin[0] + (i + a) * dx, py = origin[1] + (j + b) * dx, pz = origin[2] + (k + cc) * dz;
          const u = disp && node >= 0 ? [disp[3 * node] * ex, disp[3 * node + 1] * ex, disp[3 * node + 2] * ex] : [0, 0, 0];
          let val: number;
          // outward normal of face d is ±x, ±y, ±z: the deviation is that displacement component
          if (deviation) val = node >= 0 ? (d % 2 ? 1 : -1) * disp![3 * node + (d >> 1)] : 0;
          else if (nodeVal) val = node >= 0 ? nodeVal[node] : 0;
          else if (voxVal) val = voxVal[v];
          else {
            // bed status, bottom faces only
            val = -1;
            if (d === 4 && k === 0 && node >= 0) val = r.bedState[node] === 2 ? 2 : r.adhesionUse[node];
          }
          return { p: [px + u[0], py + u[1], pz + u[2]], val };
        });
        for (const t of [[0, 1, 2], [0, 2, 3]]) {
          let tv = 0;
          for (const q of t) {
            const { p, val } = quad[q];
            pos.push(p[0], p[1], p[2]);
            if (deviation) c.setRGB(0, 0, 0);
            else if (legend.kind === 'ramp') (mode === 'temp' ? orangeAt : blueAt)((val - vmin) / (vmax - vmin), c);
            else c.copy(val < 0 ? statusCols.neutral : val === 2 ? statusCols.critical : val >= 0.7 ? statusCols.warning : statusCols.good);
            col.push(c.r, c.g, c.b);
            vertVal.push(val);
            tv += val / 3;
          }
          triVox.push(v);
          triVal.push(tv);
        }
      }
    }
    // a deformed shape rests on the bed: shift it so its lowest point is at z = 0, whatever the exaggeration
    if (disp) {
      let minZ = Infinity;
      for (let i = 2; i < pos.length; i += 3) if (pos[i] < minZ) minZ = pos[i];
      if (Number.isFinite(minZ) && minZ !== 0) for (let i = 2; i < pos.length; i += 3) pos[i] -= minZ;
    }
    if (deviation) {
      let lo = 0, hi = 0;
      for (const v of vertVal) { if (v < lo) lo = v; if (v > hi) hi = v; }
      const range = this.devRange ?? niceCeil(Math.max(-lo, hi, MIN_DEV_RANGE));
      for (let i = 0; i < vertVal.length; i++) { devColor(vertVal[i], range, this.devStepped, c); col[3 * i] = c.r; col[3 * i + 1] = c.g; col[3 * i + 2] = c.b; }
      legend.range = range; legend.peak = [lo, hi];
      digits = range < 0.1 ? 3 : range < 10 ? 2 : 1;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    this.surface = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: 1 }));
    this.resultGroup.add(this.surface);
    this.surfaceInfo = { triVoxel: Int32Array.from(triVox), vertVal: Float32Array.from(vertVal), triVal: Float32Array.from(triVal), label, unit, digits };
    this.onLegend(legend);
  }

  /**
   * The warp views on the part's own mesh: every vertex moves by the displacement interpolated from
   * the FE nodes around it, coloured by its signed deviation along the original outward normal.
   */
  private buildWarpSurface(r: SimResult) {
    const m = (this.warpMesh ??= buildWarpMesh(this.simMesh!, r, this.nodeMap!, this.voxMap!));
    const onBed = this.mode === 'onbed';
    const disp = onBed ? r.dispOnBed : removeRigid(r, r.dispAfter);
    const label = onBed ? 'Warp on the bed' : 'Distortion after removal';
    const legend: LegendSpec = {
      title: `${label} (mm)`, kind: 'deviation', unit: 'mm', stepped: this.devStepped,
      note: (onBed ? `Against the part as placed · shape ×${this.exaggeration}` : `Against the original, best-fit aligned · shape ×${this.exaggeration}`) + offBedNote(r),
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
    this.surfaceInfo = { triVoxel: m.triVoxel, vertVal: val, triVal: new Float32Array(0), label, unit: 'mm', digits };
    this.onLegend(legend);
  }

  private hover(e: PointerEvent) {
    if (this.faceMode) { if (!this.busy && this.mode === 'model' && e.buttons === 0) this.showFaceHi(e); return; }
    if (this.mode === 'model' && !this.busy) this.renderer.domElement.style.cursor = this.pickObject(e) !== null ? 'grab' : '';
    if (!this.surface || !this.surfaceInfo || !this.result || this.busy) { this.onHover(null); return; }
    const hit = this.ray(e).intersectObject(this.surface, false)[0];
    if (!hit || hit.faceIndex == null) { this.onHover(null); return; }
    const info = this.surfaceInfo;
    const tri = hit.faceIndex;
    const v = info.triVoxel[tri];
    const r = this.result;
    // value at the closest vertex of the triangle
    const a = hit.face!;
    const pts = [a.a, a.b, a.c];
    const P = this.surface.geometry.getAttribute('position');
    let best = pts[0], bd = Infinity;
    const local = this.surface.worldToLocal(hit.point.clone());
    for (const q of pts) { const d2 = local.distanceToSquared(new THREE.Vector3(P.getX(q), P.getY(q), P.getZ(q))); if (d2 < bd) { bd = d2; best = q; } }
    const val = info.vertVal[best];
    const lines: string[] = [];
    if (this.mode === 'bed') {
      lines.push(val < 0 ? 'Not on the bed' : val === 2 ? '<b>Lifted off the bed</b>' : `<b>Bond load ${(val * 100).toFixed(0)}%</b> of strength`);
    } else if (this.mode === 'onbed' || this.mode === 'after') {
      const where = Math.abs(val) < 0.5 * 10 ** -info.digits ? 'on the original surface' : val > 0 ? 'proud of the original surface' : 'sunk into the original surface';
      lines.push(`<b>${info.label}: ${val > 0 ? '+' : val < 0 ? '−' : ''}${Math.abs(val).toFixed(info.digits)} ${info.unit}</b> ${where}`);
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
