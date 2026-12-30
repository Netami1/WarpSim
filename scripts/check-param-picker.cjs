// Like check-metrics.cjs, requires playwright-core and optionally CHROME_PATH.
// Run with node scripts/check-param-picker.cjs.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({
    configFile: false,
    define: { __APP_VERSION__: '"test"', __APP_COMMIT__: '"local"', __APP_DEV__: true },
    server: { host: '127.0.0.1' },
  });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage();
    await page.goto(server.resolvedUrls.local[0]);
    await page.waitForFunction(() => window.__warpsimPerf?.mesh());
    // Committing Bed on mouse down must leave the checkbox in place for mouse up.
    await page.click('[data-tab="sens"]');
    const bed = page.locator('[data-setting="Temperatures/Bed (°C)"]');
    await bed.evaluate(i => { i.closest('details').open = true; });
    const box = page.locator('#tab-body input[data-k="brimWidth"]');
    const checked = await box.isChecked();
    await bed.selectText();
    await page.keyboard.type('85');
    await box.scrollIntoViewIfNeeded();
    const { x, y, width, height } = await box.boundingBox();
    await page.mouse.move(x + width / 2, y + height / 2);
    await page.mouse.down();
    await page.mouse.up();
    assert.equal(await page.evaluate(() => window.__warpsimPerf.settings().temps.bed), 85);
    assert.equal(await box.isChecked(), !checked, 'first click after editing Bed');

    const mismatches = await page.evaluate(async () => {
      const { defaultParams } = await import('/src/sim/optimize.ts');
      const app = window.__warpsimPerf;
      const errors = [];
      for (const tab of ['sens', 'opt']) {
        document.querySelector(`[data-tab="${tab}"]`).click();
        const change = (name, label) => {
          const select = document.querySelector(`[data-setting$="/${name}"]`);
          const option = [...select.options].find(o => label ? o.label === label : o.value !== select.value);
          select.value = option.value;
          select.dispatchEvent(new Event('change', { bubbles: true }));
          const enabled = new Set(app.params().map(p => p.key));
          const expected = defaultParams(app.settings()).map(p => [p.key, enabled.has(p.key)]);
          const shown = [...document.querySelectorAll('#tab-body input[data-k]')].map(i => [i.dataset.k, i.checked]);
          // The picker groups rows differently from the search parameter order.
          if (JSON.stringify(shown.sort()) !== JSON.stringify(expected.sort())) errors.push([tab, option.label, shown, expected]);
          const count = document.querySelector('#tab-body [data-count]').textContent;
          const suffix = ` ${enabled.size} of ${expected.length} ticked`;
          if (!count.endsWith(suffix)) errors.push([tab, option.label, count, suffix]);
        };
        for (const printer of ['H2D', 'A1 mini', 'P1P', 'X1 Carbon']) change('Printer', 'Bambu Lab ' + printer);
        document.querySelector('#tab-body [data-k="bedTemp"]').click();
        change('Filament');
        change('Build plate', 'Cool Plate SuperTack');
      }
      return errors;
    });
    assert.deepEqual(mismatches, []);
    console.log('Sensitivity and Optimizer pickers match the available and active parameters');
  } finally {
    await browser?.close();
    await server.close();
  }
})();
