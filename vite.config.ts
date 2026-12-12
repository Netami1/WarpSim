import { defineConfig, type Plugin } from 'vite';
import { slicersMiddleware } from './server/slicers';

/** Lets the app find the local Bambu Studio / OrcaSlicer presets when served by `npm run dev` / `preview`. */
const slicers = (): Plugin => ({
  name: 'warpsim-slicers',
  configureServer(server) { server.middlewares.use(slicersMiddleware()); },
  configurePreviewServer(server) { server.middlewares.use(slicersMiddleware()); },
});

export default defineConfig({
  base: './',
  plugins: [slicers()],
  worker: { format: 'es' },
  build: { target: 'es2022', chunkSizeWarningLimit: 1500 },
  test: { environment: 'node', testTimeout: 120000, setupFiles: ['test/setup.ts'] },
} as any);
