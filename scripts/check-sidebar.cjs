// Run as part of check-viewport.cjs against the same production build.
const assert = require('node:assert/strict');

module.exports = async function checkSidebar(page, wedge) {
  const control = id => page.locator('#or-' + id);
  const active = id => page.locator('#or-' + id + ':focus').waitFor({ timeout: 2000 });
  const type = async (input, value) => {
    await input.focus();
    await input.selectText();
    await page.keyboard.type(value);
    assert.equal(await input.inputValue(), value);
    await page.keyboard.press('Enter');
  };
  const fits = async () => {
    assert(await page.locator('#sidebar').evaluate(el => el.scrollWidth <= el.clientWidth));
    const bounds = await page.locator('.part-properties input[type=number], #or-hole-d')
      .evaluateAll(els => els.map(el => (el.closest('.measurement') || el).getBoundingClientRect().right));
    assert(bounds.length && Math.max(...bounds) - Math.min(...bounds) < 1, 'aligned property editors');
  };
  await page.setViewportSize({ width: 1440, height: 1000 });
  await page.click('#mode-resin');
  await page.setInputFiles('#file-model', { name: 'wedge.obj', mimeType: 'text/plain', buffer: Buffer.from(wedge) });
  await page.locator('#sidebar').getByText('wedge.obj', { exact: false }).first().waitFor();
  assert.equal(await control('size').textContent(), '30.0 × 20.0 × 12.0 mm');
  for (const id of ['scale', 'lift', 'wall', 'hollow', 'hole-d']) {
    assert(await control(id).evaluate(el => el.labels[0].innerText.trim()), id);
  }
  await fits();
  const scale = control('scale');
  const editor = page.locator('.measurement:has(#or-scale)');
  const border = () => editor.evaluate(el => getComputedStyle(el).borderColor);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  assert.equal(await editor.evaluate(el => getComputedStyle(el).transitionDuration), '0s');
  const normal = await border();
  await scale.hover();
  assert.notEqual(await border(), normal);
  await scale.fill('105');
  await page.keyboard.press('Tab');
  await control('scale-reset').waitFor();
  await active('lift');
  await type(scale, '112.5');
  await active('scale');
  assert.equal(await border(), 'rgb(72, 223, 164)');
  assert.equal(await control('size').textContent(), '33.8 × 22.5 × 13.5 mm');
  await page.keyboard.press('Tab');
  await active('lift');
  await type(control('lift'), '2.5');
  await page.keyboard.press('ArrowUp');
  await active('lift');
  assert.equal(await control('lift').inputValue(), '3');
  await control('scale-reset').click();
  await active('scale');
  assert.equal(await scale.inputValue(), '100');
  await type(control('wall'), '1.5');
  await control('hollow').press('Space');
  await page.getByText(/Sealed, it traps uncured resin/).waitFor();
  assert.equal(await control('wall').inputValue(), '1.5');
  await control('hollow').press('Space');
  assert.equal(await control('hollow').isChecked(), false);
  await control('holes').click();
  assert.equal(await control('holes').getAttribute('aria-pressed'), 'true');
  await control('hole-d').press('End');
  assert.equal(await control('holes').getAttribute('aria-pressed'), 'true');
  await control('holes').click();
  const height = page.getByLabel('Layer height (mm)', { exact: true });
  await type(height, '0.075');
  assert.equal(await height.inputValue(), '0.075');
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.locator('#edge-sidebar').press('ArrowLeft');
  await page.mouse.move((await page.locator('#edge-sidebar').boundingBox()).x, 400);
  await page.mouse.down();
  await page.mouse.move(260, 400);
  await page.mouse.up();
  assert.equal(await page.locator('#sidebar').evaluate(el => el.clientWidth), 260);
  await fits();
  const printer = page.getByRole('combobox', { name: 'Printer', exact: true });
  await printer.press('End');
  assert(await printer.evaluate(el => el === document.activeElement && el.title === el.selectedOptions[0].textContent), 'preset focus and title');
  await fits();
  const expandSections = () => page.locator('#sidebar details.section').evaluateAll(items => {
    for (const item of items) item.open = true;
  });
  await expandSections();
  await fits();
  await page.click('#mode-fdm');
  await page.locator('#orientation:not([open]) summary').click();
  await expandSections();
  await fits();
  assert.equal(await control('lift').count(), 0);
  const bed = page.getByRole('spinbutton', { name: 'Bed (°C)', exact: true });
  await bed.press('ArrowDown', { timeout: 3000 });
  assert(await bed.evaluate(el => el === document.activeElement), 'FDM number focus');
  await page.click('#btn-reset');
  await Promise.all([page.waitForEvent('load'), page.click('#confirm-reset')]);
  await page.waitForSelector('#mode-fdm[aria-pressed=true]');
  assert(!(await page.textContent('#sidebar')).includes('wedge.obj'));
};
