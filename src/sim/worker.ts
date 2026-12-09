/// <reference lib="webworker" />
import { autoOrient } from '../io/orient';
import type { MeshData, WorkerRequest, WorkerResponse } from './types';
import { WarpSession } from './warp';

let session: WarpSession | null = null;
let sessionMesh: MeshData | null = null;

const post = (m: WorkerResponse, transfer: Transferable[] = []) => (self as unknown as Worker).postMessage(m, transfer);

function sessionFor(mesh: MeshData) {
  if (!session || sessionMesh !== mesh) {
    // meshes arrive as structured clones, so compare contents cheaply
    if (!session || !sessionMesh || sessionMesh.positions.length !== mesh.positions.length || sessionMesh.positions[0] !== mesh.positions[0] || sessionMesh.positions[mesh.positions.length - 1] !== mesh.positions[mesh.positions.length - 1]) {
      session = new WarpSession(mesh);
    }
    sessionMesh = mesh;
  }
  return session;
}

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const req = ev.data;
  const progress = (stage: string, fraction: number) => post({ id: req.id, type: 'progress', stage, fraction });
  try {
    if (req.type === 'orient') { post({ id: req.id, type: 'orient', result: autoOrient(req.mesh) }); return; }
    const s = sessionFor(req.mesh);
    if (req.type === 'simulate') {
      const result = s.run(req.settings, progress, true);
      post({ id: req.id, type: 'simulate', result });
    } else if (req.type === 'evaluate') {
      // the optimizer's runs: one of a pool of workers, each with the part loaded (src/main.ts)
      const r = s.run(req.settings, undefined, false);
      post({ id: req.id, type: 'evaluate', metrics: r.metrics, quickBed: r.quickBed });
    } else if (req.type === 'rescore') {
      post({ id: req.id, type: 'evaluate', metrics: s.rescore(req.settings, req.from) });
    } else if (req.type === 'sweep') {
      post({ id: req.id, type: 'sweep', points: s.run(req.settings, progress, false, req.temps).removal });
    }
  } catch (e) {
    post({ id: req.id, type: 'error', message: e instanceof Error ? e.message : String(e) });
  }
};
