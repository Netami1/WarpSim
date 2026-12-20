import { openGPU, withTimeout } from './gpu';
import { count } from './perf';
import type { WarpSession } from './warp';

// A worker owns at most one device. A bad adapter or lost device stays
// disabled until the worker is replaced. Retry from the start of the job.
export function createCompute(open = openGPU) {
  let gpu: Awaited<ReturnType<typeof openGPU>> | undefined;
  return async (session: WarpSession, ...args: Parameters<WarpSession['run']>) => {
    const [settings, progress] = args;
    // Small solves spend more time dispatching and reading back than they save.
    const eligible = settings.compute !== 'cpu' && gpu !== null && session.voxels(settings).voxels.length >= 6000;
    if (!eligible && gpu) {
      // Drop the previous model's GPU buffers if this worker switches to CPU.
      gpu.close();
      gpu = undefined;
    }
    if (eligible) {
      try {
        if (gpu === undefined) gpu = await withTimeout(open());
        if (gpu) {
          progress?.('WebGPU mechanics', 0);
          const result = await session.runAccelerated(gpu.accelerate, ...args);
          result.backend = 'WebGPU';
          return result;
        }
      } catch (error) {
        gpu?.close();
        gpu = null;
        count('gpu.fallback');
        console.warn('WebGPU unavailable, retrying on CPU', error);
        progress?.('Retrying on CPU', 0);
      }
    }
    count('cpu.runs');
    const result = session.run(...args);
    result.backend = 'CPU';
    return result;
  };
}

export const compute = createCompute();
