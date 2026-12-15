import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { defineConfig, type Plugin } from 'vite';
import { slicersMiddleware } from './server/slicers';

/** Lets the app find the local Bambu Studio / OrcaSlicer presets when served by `npm run dev` / `preview`. */
const slicers = (): Plugin => ({
  name: 'warpsim-slicers',
  configureServer(server) { server.middlewares.use(slicersMiddleware()); },
  configurePreviewServer(server) { server.middlewares.use(slicersMiddleware()); },
});

/** The version shown in the header and sent with issue reports: package.json's, and the commit built. */
const version: string = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version;
function commit(): string {
  try { return execSync('git rev-parse --short HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim(); } catch { return 'unknown'; }
}

export default defineConfig(({ command }) => ({
  base: './',
  plugins: [slicers()],
  define: {
    __APP_VERSION__: JSON.stringify(version),
    __APP_COMMIT__: JSON.stringify(commit()),
    __APP_DEV__: JSON.stringify(command === 'serve'),
  },
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', testTimeout: 120000, setupFiles: ['test/setup.ts'] },
}) as any);
