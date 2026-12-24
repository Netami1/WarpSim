// After npm run build, install playwright-core and run node scripts/check-viewport.cjs.
// Set CHROME_PATH for a local Chromium executable, SCREENSHOT_DIR to save evidence.
const assert = require('node:assert/strict');
const { join } = require('node:path');
const { chromium } = require('playwright-core');

const wedge = `# WarpSim baseline wedge, dimensions 30 x 20 x 12 mm
v 0 0 0
v 30 0 0
v 30 20 0
v 0 20 0
v 0 0 4
v 30 0 12
v 30 20 12
v 0 20 4
f 1 4 3 2
f 5 6 7 8
f 1 2 6 5
f 2 3 7 6
f 3 4 8 7
f 4 1 5 8
`;

async function check(page) {
  const checkScroll = async (width, height, ...panes) => {
    await page.setViewportSize({ width, height });
    const overflow = await page.evaluate(() => document.scrollingElement.scrollHeight - innerHeight);
    assert.equal(overflow, 0, `document overflow at ${width}x${height}`);
    for (const selector of panes) {
      assert(await page.locator(selector).evaluate(pane => {
        pane.scrollTop = pane.scrollHeight;
        const moved = pane.scrollTop > 0;
        pane.scrollTop = 0;
        return moved;
      }), `${selector} must scroll at ${width}x${height}`);
    }
  };
  await page.waitForSelector('#sidebar .field');
  await checkScroll(820, 550, '#sidebar');
  const size = width => page.setViewportSize({ width, height: 550 });
  const shot = async name => {
    if (process.env.SCREENSHOT_DIR) await page.screenshot({ path: join(process.env.SCREENSHOT_DIR, name + '.png') });
  };
  const focused = async selector => assert(await page.locator(selector).evaluate(el => el === document.activeElement), selector);
  const hit = async selector => {
    const misses = await page.locator(selector).evaluateAll(nodes => nodes.filter(el => {
      const b = el.getBoundingClientRect();
      return [0.15, 0.5, 0.85].some(x => [0.15, 0.5, 0.85].some(y =>
        !el.contains(document.elementFromPoint(b.x + x * b.width, b.y + y * b.height))));
    }).map(el => el.id || el.className));
    assert.deepEqual(misses, [], selector);
  };
  const legend = '#legend .ov-min';
  for (const mode of ['fdm', 'resin']) {
    await page.click('#mode-' + mode);
    for (const width of [561, 640, 760, 761, 820, 900, 980]) {
      await size(width);
      await page.focus('#mode-' + mode);
      await focused('#mode-' + mode);
      await page.focus('.source');
      await focused('.source');
      await hit('.topbar button, .topbar a');
      const bounds = await page.evaluate(() => {
        const rect = s => document.querySelector(s).getBoundingClientRect();
        return [rect('.utilities').bottom, rect('.mode-toggle').top, rect('.topbar').bottom, rect('.layout').top];
      });
      console.log(mode, width, bounds);
      assert(bounds[0] <= bounds[1] && bounds[2] === bounds[3] && (width <= 760 || bounds[2] === 86));
    }
    await size(820);
    await page.setInputFiles('#file-model', { name: 'wedge.obj', mimeType: 'text/plain', buffer: Buffer.from(wedge) });
    await page.locator('#sidebar').getByText('wedge.obj', { exact: false }).first().waitFor();
    await page.click('#btn-sim');
    await page.waitForSelector('#btn-sim.done');
    for (const width of [820, 390]) {
      await size(width);
      if (mode === 'resin') {
        const before = await page.isChecked('#vc-see');
        await page.locator('#vc-see').press('Space');
        assert.equal(await page.isChecked('#vc-see'), !before);
        await focused('#vc-see');
        await page.locator('#vc-mode').press('ArrowDown');
        await focused('#vc-mode');
        assert.equal(await page.inputValue('#vc-mode'), 'peel');
        await page.keyboard.press('ArrowUp');
        await page.keyboard.press('Tab');
        await focused('#vc-layer');
        await page.locator('#vc-layer').fill('119');
        const scroll = await page.locator('#view-controls').evaluate(el => el.scrollLeft);
        await page.keyboard.press('ArrowRight');
        assert.match(await page.textContent('#vc-layerv'), /120 \/ 240 .*6\.00 mm .*mm²/);
        assert.equal(await page.locator('#view-controls').evaluate(el => el.scrollLeft), scroll);
        await hit('#vc-layer, #vc-layerv');
        assert(await page.locator('#vc-layerv').evaluate(el => {
          const strip = el.closest('.view-controls').getBoundingClientRect();
          const rect = el.getBoundingClientRect();
          return rect.left >= strip.left && rect.right <= strip.right;
        }), 'full layer measurement');
      }
      assert(await page.locator('#legend').evaluate(el => {
        el.scrollTop = el.scrollHeight;
        return el.scrollTop > 0;
      }), 'legend must overflow for this test');
      await shot(mode + '-' + width);
      await hit(legend);
      await hit('#view-controls .ov-min');
      assert(await page.locator('#viewport').evaluate(el => {
        const b = el.getBoundingClientRect();
        return document.elementFromPoint(b.x + b.width / 2, b.y + b.height / 2).tagName === 'CANVAS';
      }), 'camera center');
      await page.click(legend);
      assert.equal(await page.getAttribute(legend, 'aria-expanded'), 'false');
      await page.click(legend);
      const toggle = '#view-controls .ov-min';
      await page.click(toggle);
      assert.equal(await page.getAttribute(toggle, 'aria-expanded'), 'false');
      await page.click(toggle);
      assert.equal(await page.getAttribute(toggle, 'aria-expanded'), 'true');

      const canvas = page.locator('#viewport canvas');
      const b = await canvas.boundingBox();
      const x = b.x + b.width / 2, y = b.y + b.height / 2;
      const clip = { x: x - 40, y: y - 20, width: 80, height: 24 };
      const before = await page.screenshot({ clip });
      await page.mouse.move(x, y);
      await page.mouse.down();
      await page.mouse.move(x + 60, y - 15, { steps: 6 });
      await page.mouse.up();
      assert(!before.equals(await page.screenshot({ clip })), 'camera drag');
    }
    if (mode === 'fdm') {
      await page.click('#btn-opt');
      await page.waitForSelector('#btn-opt.done', { timeout: 120000 });
      await checkScroll(1440, 900);
      await checkScroll(820, 550, '#sidebar', '#tab-body');
      await size(390);
      await page.locator('#sidebar').scrollIntoViewIfNeeded();
      assert(await page.evaluate(() => scrollY > 0), 'stacked sidebar must remain reachable');
    }
    await page.click('#vc-addplate');
    assert.equal(await page.inputValue('#vc-plate'), '1');
    await page.locator('#vc-plate').press('Home');
    assert.equal(await page.inputValue('#vc-plate'), '0');
    await focused('#vc-plate');
    await hit('#vc-plate');
  }

  for (const key of ['Escape', 'Enter']) {
    await page.locator('#btn-reset').press('Enter');
    await focused('#reset-dialog [autofocus]');
    await page.keyboard.press(key);
    await focused('#btn-reset');
    assert.equal(await page.getAttribute('#mode-resin', 'aria-pressed'), 'true');
  }
  await page.keyboard.press('Enter');
  await page.keyboard.press('Tab');
  await focused('#confirm-reset');
  await Promise.all([page.waitForEvent('load'), page.keyboard.press('Enter')]);
  await page.waitForSelector('#mode-fdm[aria-pressed=true]');
  assert(!(await page.textContent('#sidebar')).includes('wedge.obj'));
}

(async () => {
  const { preview } = await import('vite');
  const server = await preview({ configFile: false, preview: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH, args: ['--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    page.setDefaultTimeout(30000);
    await page.goto(server.resolvedUrls.local[0]);
    await check(page);
    await require('./check-sidebar.cjs')(page, wedge);
    await require('./check-picking.cjs')(page, wedge);
    console.log('Viewport, sidebar and picking checks passed');
  } finally {
    await browser?.close();
    server.httpServer.close();
  }
})();
