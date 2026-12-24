// Like check-viewport.cjs, requires playwright-core and optionally CHROME_PATH.
// Run with node scripts/check-metrics.cjs. Use Vite to render synthetic verdicts without a solver run.
const assert = require('node:assert/strict');
const { chromium } = require('playwright-core');

(async () => {
  const { createServer } = await import('vite');
  const server = await createServer({ configFile: false, server: { host: '127.0.0.1' } });
  let browser;
  try {
    await server.listen();
    browser = await chromium.launch({ executablePath: process.env.CHROME_PATH });
    const page = await browser.newPage();
    await page.route('**/src/main.ts*', route => route.fulfill({ contentType: 'text/javascript', body: '' }));
    await page.goto(server.resolvedUrls.local[0]);
    await page.evaluate(() => import('/src/ui/style.css'));
    for (const [width, count] of [[1470, 2], [1470, 4], [1690, 4], [390, 25], [320, 25]]) {
      await page.setViewportSize({ width, height: 830 });
      const result = await page.evaluate(async count => {
        const { partMetricsHtml } = await import('/src/ui/metrics.ts');
        const parts = Array.from({ length: count }, (_, i) => ({
          name: (count > 4 ? 'x'.repeat(200) : 'Lower assembly ') + i,
          kind: 'slight', peelRisk: 2.54, toppleRisk: 0.09,
        }));
        const metrics = document.querySelector('#metrics');
        const tabs = document.querySelector('#tabs');
        tabs.innerHTML = '<button>Summary</button><button>Sensitivity</button>';
        const tile = '<div class="tile"><div class="k">Corner lift on bed</div><div class="v">0.04 mm</div></div>';
        metrics.innerHTML = tile + '<div class="tile knock-load">Knock-over load (worst part)</div>'
          + partMetricsHtml(parts, true) + tile.repeat(5);
        const dots = [...metrics.querySelectorAll('.status-dot')];
        const circles = dots.filter(dot => dot.offsetWidth === 8 && dot.offsetHeight === 8);
        metrics.scrollTop = metrics.scrollHeight;
        const bottom = tabs.getBoundingClientRect().top;
        return {
          horizontal: metrics.scrollWidth > metrics.clientWidth,
          vertical: metrics.scrollHeight > metrics.clientHeight,
          circles: circles.length,
          reachable: metrics.lastElementChild.getBoundingClientRect().bottom <= bottom
            && tabs.offsetHeight > 0 && tabs.nextElementSibling.offsetHeight > 0,
        };
      }, count);
      assert.deepEqual(result, { horizontal: false, vertical: count > 4, circles: count, reachable: true }, String(width));
    }
    console.log('Multipart summary checks passed');
  } finally {
    await browser?.close();
    await server.close();
  }
})();
