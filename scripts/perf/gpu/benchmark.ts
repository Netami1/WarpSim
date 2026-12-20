import { build } from 'esbuild';
import fs from 'node:fs';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { spawn } from 'node:child_process';
import { caseById } from '../cases';

const cases = (process.env.GPU_CASES || 'post-8x8x120,plate-150x150x3,mixed-2-parts').split(',').map((id) => {
  const { mesh, settings, params, note } = caseById(id);
  if (process.env.GPU_NORMAL !== '0') settings.resolution = 'normal';
  return {
    id,
    note,
    settings,
    params,
    positions: [...mesh.positions],
    indices: [...mesh.indices],
    parts: mesh.parts && [...mesh.parts],
  };
});
const data = JSON.stringify({ cases, autoOnly: process.env.GPU_AUTO_ONLY === '1', optimize: process.env.GPU_OPTIMIZE === '1' });
const main = await build({
  entryPoints: ['scripts/perf/gpu/compare-worker.js'],
  bundle: true,
  format: 'esm',
  write: false,
});
// Exercise a real lost-device recovery without changing the app worker.
const banner = process.env.GPU_LOSS === '1' ? { js: `
  const request = GPUAdapter.prototype.requestDevice;
  GPUAdapter.prototype.requestDevice = async function(...args) {
    const device = await request.apply(this,args);
    const submit = device.queue.submit.bind(device.queue);
    device.queue.submit = cmds => { submit(cmds); device.destroy(); };
    return device;
  };
` } : undefined;
const bundle = await build({ banner, entryPoints: ['src/sim/worker.ts'], bundle: true, format: 'esm', write: false });
const root = '/' + randomUUID() + '/';
const server = http.createServer((req, res) => {
  if (!req.url?.startsWith(root)) {
    res.writeHead(404).end();
    return;
  }
  const key = req.url.slice(root.length);
  if (key === 'log') {
    let msg = '';
    req.on('data', (x) => (msg += x));
    req.on('end', () => {
      console.log(msg);
      res.end('ok');
      if (msg === 'done' || msg.startsWith('ERROR')) {
        chrome.kill();
        server.close();
        process.exitCode = msg === 'done' ? 0 : 1;
      }
    });
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  if (key === 'case') {
    res.end(data);
    return;
  }
  if (!key) {
    res.setHeader('Content-Type', 'text/html');
    res.end('<script type="module" src="gpu.js"></script>');
    return;
  }
  res.setHeader('Content-Type', 'text/javascript');
  res.end(key.split('?')[0] === 'worker.js' ? bundle.outputFiles[0].contents : main.outputFiles[0].contents);
});
let chrome: ReturnType<typeof spawn>;
server.listen(0, '127.0.0.1', () => {
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('Missing local port');
  const url = 'http://127.0.0.1:' + address.port + root;
  const profile = fs.mkdtempSync(join(tmpdir(), 'warp-gpu-'));
  chrome = spawn(
    process.env.CHROME || 'C:/Program Files/Google/Chrome/Application/chrome.exe',
    ['--headless=new', '--no-first-run', '--disable-background-timer-throttling', '--user-data-dir=' + profile, url],
    { windowsHide: true, stdio: 'ignore' },
  );
  chrome.on('error', (e) => {
    console.error(e);
    process.exitCode = 1;
  });
  chrome.on('close', () => {
    server.close();
    fs.rm(profile, { recursive: true, maxRetries: 5 }, (e) => {
      if (e) console.warn(e.message);
    });
  });
});
