import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { MeshData, SimResult } from '../sim/types';

export type ViewMode = 'model' | 'onbed' | 'after' | 'temp' | 'strain' | 'bed' | 'fill';

// Sequential single-hue ramps (light -> dark). Blue for warp magnitude, orange for temperature.
const BLUE = ['#cce3fd', '#9dc8f7', '#6aabf1', '#338ced', '#2370cd', '#1757ac', '#0e3d7e'];
const ORANGE = ['#fde5d6', '#fbc4a3', '#f8a271', '#f47230', '#d45a1c', '#a84410', '#7a300a'];
export const STATUS = { good: '#0aac23', warning: '#fbb315', critical: '#dc3c3d' };
const NEUTRAL = '#b8bcc2';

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

export interface LegendSpec {
  title: string;
  kind: 'ramp' | 'status';
  stops?: string[];
  min?: number; max?: number; unit?: string;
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
  private plateMat = new THREE.MeshStandardMaterial({ color: 0x3a3d42, roughness: 0.9, metalness: 0.1, transparent: true, opacity: 0.92 });
  private modelMesh: THREE.Mesh | null = null;
  private surface: THREE.Mesh | null = null;
  private surfaceInfo: { triVoxel: Int32Array; vertVal: Float32Array; triVal: Float32Array; label: string; unit: string; digits: number } | null = null;
  private result: SimResult | null = null;
  private voxMap: Int32Array | null = null;
  private nodeMap: Int32Array | null = null;
  mode: ViewMode = 'model';
  exaggeration = 10;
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
    this.scene.add(this.bedGroup);
    new ResizeObserver(() => this.resize()).observe(el);
    this.resize();
    const loop = () => {
      this.controls.update();
      this.updatePlateOpacity();
      this.renderer.render(this.scene, this.camera);
      requestAnimationFrame(loop);
    };
    loop();
    this.renderer.domElement.addEventListener('pointermove', (e) => this.hover(e));
    this.renderer.domElement.addEventListener('pointerleave', () => this.onHover(null));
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
    if (Math.abs(this.plateMat.opacity - op) > 1e-3) {
      this.plateMat.opacity = op;
      this.plateMat.depthWrite = op > 0.9;
    }
  }

  /** Look straight up at the underside of the part. */
  viewFromBelow() {
    const t = this.controls.target;
    const dist = Math.max(150, this.camera.position.distanceTo(t));
    this.camera.position.set(t.x, t.y - dist * 0.08, t.z - dist);
    this.controls.update();
  }

  setBed(w: number, d: number, auxSide: 'left' | 'right' | 'both' | 'none') {
    this.bedGroup.clear();
    const plate = new THREE.Mesh(new THREE.BoxGeometry(w, d, 2), this.plateMat);
    plate.position.set(w / 2, d / 2, -1.05);
    plate.renderOrder = 2; // after the (opaque) part, so the part shows through it
    this.bedGroup.add(plate);
    const grid = new THREE.GridHelper(Math.max(w, d), Math.round(Math.max(w, d) / 10), 0x6a6f78, 0x50545b);
    grid.rotation.x = Math.PI / 2;
    grid.position.set(w / 2, d / 2, 0.02);
    (grid.material as THREE.Material).transparent = true;
    (grid.material as THREE.Material).opacity = 0.5;
    grid.renderOrder = 3;
    this.bedGroup.add(grid);
    // aux fan position marker
    const mk = (x: number, dirX: number) => {
      const arrow = new THREE.ArrowHelper(new THREE.Vector3(dirX, 0, 0), new THREE.Vector3(x, d / 2, 40), 40, 0x8a8f98, 10, 8);
      this.bedGroup.add(arrow);
    };
    if (auxSide === 'left' || auxSide === 'both') mk(-50, 1);
    if (auxSide === 'right' || auxSide === 'both') mk(w + 50, -1);
  }

  setModel(mesh: MeshData | null) {
    if (this.modelMesh) { this.scene.remove(this.modelMesh); this.modelMesh.geometry.dispose(); this.modelMesh = null; }
    if (!mesh) return;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
    g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
    g.computeVertexNormals();
    this.modelMesh = new THREE.Mesh(g, new THREE.MeshStandardMaterial({ color: 0xa9b0ba, roughness: 0.65, metalness: 0.05, transparent: true, opacity: 1, side: THREE.DoubleSide }));
    this.scene.add(this.modelMesh);
    g.computeBoundingBox();
    this.frame(g.boundingBox!);
    this.refresh();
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

  setResult(r: SimResult | null) {
    this.result = r;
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
    if (this.surface) { this.scene.remove(this.surface); this.surface.geometry.dispose(); this.surface = null; this.surfaceInfo = null; }
    const r = this.result;
    if (this.modelMesh) {
      const m = this.modelMesh.material as THREE.MeshStandardMaterial;
      const ghost = !!r && this.mode !== 'model';
      this.modelMesh.visible = this.mode === 'model' || (this.showModel && ghost);
      m.opacity = ghost ? 0.18 : 1;
      m.depthWrite = !ghost;
      m.needsUpdate = true;
    }
    if (!r || this.mode === 'model') { this.onLegend(null); return; }
    this.buildSurface(r);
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
    if (mode === 'onbed' || mode === 'after') {
      const d = disp!;
      nodeVal = new Float32Array(d.length / 3);
      for (let i = 0; i < nodeVal.length; i++) nodeVal[i] = Math.hypot(d[3 * i], d[3 * i + 1], d[3 * i + 2]);
      const max = maxOf(nodeVal);
      label = mode === 'onbed' ? 'Warp on the bed' : 'Distortion after removal'; unit = 'mm'; digits = 2;
      legend = { title: `${label} (mm)`, kind: 'ramp', stops: BLUE, min: 0, max, unit: 'mm', note: `Shape exaggerated ×${this.exaggeration}` };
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
          if (nodeVal) val = node >= 0 ? nodeVal[node] : 0;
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
            if (legend.kind === 'ramp') (mode === 'temp' ? orangeAt : blueAt)((val - vmin) / (vmax - vmin), c);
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
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
    geo.computeVertexNormals();
    this.surface = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.7, metalness: 0.0, polygonOffset: true, polygonOffsetFactor: 1 }));
    this.scene.add(this.surface);
    this.surfaceInfo = { triVoxel: Int32Array.from(triVox), vertVal: Float32Array.from(vertVal), triVal: Float32Array.from(triVal), label, unit, digits };
    this.onLegend(legend);
  }

  private hover(e: PointerEvent) {
    if (!this.surface || !this.surfaceInfo || !this.result) { this.onHover(null); return; }
    const rect = this.renderer.domElement.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    this.raycaster.setFromCamera(ndc, this.camera);
    const hit = this.raycaster.intersectObject(this.surface, false)[0];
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
    for (const q of pts) { const d2 = hit.point.distanceToSquared(new THREE.Vector3(P.getX(q), P.getY(q), P.getZ(q))); if (d2 < bd) { bd = d2; best = q; } }
    const val = info.vertVal[best];
    const lines: string[] = [];
    if (this.mode === 'bed') {
      lines.push(val < 0 ? 'Not on the bed' : val === 2 ? '<b>Lifted off the bed</b>' : `<b>Bond load ${(val * 100).toFixed(0)}%</b> of strength`);
    } else {
      lines.push(`<b>${info.label}: ${val.toFixed(info.digits)} ${info.unit}</b>`);
    }
    lines.push(`T at end ${r.tempEnd[v].toFixed(0)} °C · solid ${(r.fill[v] * 100).toFixed(0)}%`);
    lines.push(`z ${((Math.floor(r.voxels[v] / (r.grid.nx * r.grid.ny)) + 0.5) * r.grid.dz).toFixed(1)} mm · printed at ${fmtTime(r.depositTime[v])}`);
    this.onHover({ x: e.clientX - this.el.getBoundingClientRect().left, y: e.clientY - this.el.getBoundingClientRect().top, lines });
  }
}

/** Subtract the best-fit rigid motion (translation + small rotation) from a displacement field. */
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
