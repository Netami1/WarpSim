// Run from check-viewport.cjs with the same 30 x 20 x 12 mm wedge.
const assert = require('node:assert/strict');

module.exports = async function checkPicking(page, wedge) {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.click('#mode-resin');
  await page.setInputFiles('#file-model', { name: 'wedge.obj', mimeType: 'text/plain', buffer: Buffer.from(wedge) });
  await page.locator('#sidebar').getByText('wedge.obj', { exact: false }).first().waitFor();
  const b = await page.locator('#viewport').boundingBox();
  const pick = (dx = 0) => page.mouse.click(b.x + b.width / 2 + dx, b.y + b.height / 2);
  const key = name => page.keyboard.press(name);
  const names = { clean: 'Keep clean', plate: 'Face the plate', holes: 'Drain holes', face: 'Lay on face' };
  const button = (id, pressed) => page.getByRole('button', { name: names[id], exact: true, pressed });
  const focused = async selector => {
    const el = page.locator(selector);
    assert(await el.evaluate(node => node.matches(':focus-visible')), selector);
    assert(await el.evaluate(node => {
      const r = node.getBoundingClientRect();
      return node.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
    }), 'focus in view: ' + selector);
  };
  const start = async id => {
    await button(id, false).press('Enter');
    assert.equal(await button(id, true).count(), 1, names[id]);
    await focused('#or-' + id);
    const help = page.locator('#' + await button(id, true).getAttribute('aria-describedby'));
    assert(await help.isVisible());
    assert.match(await help.innerText(), /Click.*Esc/);
    if (id === 'holes') assert.match(await help.innerText(), /cavity or through a thin section/);
  };
  const stop = async id => {
    await key('Escape');
    assert.equal(await button(id, false).count(), 1);
    assert.equal(await button(id, false).getAttribute('aria-describedby'), null);
  };
  const clear = async (id, next) => {
    await page.locator('#or-' + id + '-clear').press('Enter');
    await focused('#or-' + id);
    await key('Tab');
    await focused(next);
  };
  const mark = async (id, next) => {
    await start(id);
    await pick();
    await stop(id);
    await clear(id, next);
  };
  for (const id of Object.keys(names)) {
    await start(id);
    await stop(id);
    await focused('#or-' + id);
  }
  await start('clean');
  await page.click('#or-scale');
  await button('clean', false).waitFor();
  assert.equal(await button('clean', false).getAttribute('aria-describedby'), null);
  await mark('clean', '#or-plate');
  await mark('plate', '#or-hollow');

  // Pick the thinner side. Thick solid sections exceed the drilling limit.
  const drill = async count => {
    await start('holes');
    for (let i = 0; i < count; i++) await pick(-60 * i);
    await stop('holes');
    assert.equal(await page.locator('[data-hole-del]').count(), count);
  };
  const remove = async (index, remaining, target) => {
    await page.locator('#hole-' + index).focus();
    await key('Tab');
    await focused('#remove-hole-' + index);
    assert.equal(await page.getByRole('button', { name: 'Remove hole ' + (index + 1), exact: true }).count(), 1);
    await key('Enter');
    assert.equal(await page.locator('[data-hole-del]').count(), remaining);
    await focused(target === null ? '#or-holes' : '#hole-' + target);
    await key('Tab');
    await focused(target === null ? '#or-hole-d' : '#remove-hole-' + target);
  };
  await drill(1);
  await remove(0, 0, null);
  await drill(3);
  await remove(1, 2, 1);
  await remove(1, 1, 0);
  await remove(0, 0, null);
  await drill(3);
  await remove(0, 2, 0);
  await clear('holes', '#or-hole-d');

  const hollow = page.locator('#or-hollow');
  await hollow.press('Space');
  await page.getByText(/Sealed, it traps uncured resin/).waitFor();
  await focused('#or-hollow');
  await start('holes');
  await stop('holes');
  await hollow.press('Space');
  // Move focus in the same turn, before the worker can finish.
  await hollow.evaluate(el => {
    el.click();
    document.getElementById('or-wall').focus();
  });
  await page.getByText(/Sealed, it traps uncured resin/).waitFor();
  await focused('#or-wall');
  await hollow.press('Space');
  await page.click('#mode-fdm');
  await page.click('#orientation summary');
  await mark('plate', '#sidebar select[data-setting="Model/Sample part"]');
};
