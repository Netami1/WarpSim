// src/sim/worker.ts on a Node worker thread: the same message handler, with `self` standing in for
// the Web Worker global. Bundled by scripts/perf/run.ts.
import { parentPort } from 'node:worker_threads';

const shim = { onmessage: null as null | ((ev: { data: unknown }) => void), postMessage: (m: unknown, t?: Transferable[]) => parentPort!.postMessage(m, t as any) };
(globalThis as any).self = shim;
parentPort!.on('message', (data) => shim.onmessage?.({ data }));
await import('../../src/sim/worker');
