// Development-only counters for the performance work (scripts/perf). Off unless
// `perf.on` is set (scripts/perf, or a worker request with `perf: true`); when off each call is one
// branch. Never called inside voxel loops: once per solve, build or stage.

export const perf = { on: false, c: {} as Record<string, number> };

export function perfReset() { perf.c = {}; }

export function count(key: string, v = 1) {
  if (perf.on) perf.c[key] = (perf.c[key] ?? 0) + v;
}

export function maxOf(key: string, v: number) {
  if (perf.on) perf.c[key] = Math.max(perf.c[key] ?? -Infinity, v);
}

/** milliseconds since `t0` added to `key` (and `t0` for the next lap) */
export function lap(key: string, t0: number) {
  const t = performance.now();
  if (perf.on) perf.c[key] = (perf.c[key] ?? 0) + (t - t0);
  return t;
}

export const now = () => (perf.on ? performance.now() : 0);
