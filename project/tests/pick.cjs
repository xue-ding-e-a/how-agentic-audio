const assert = require('node:assert/strict');

// Use the same controls as a reader, including inside the playback sheet.
module.exports = async function pick(page, id, value) {
  const trigger = page.locator('#' + id);
  // A panel in its entrance animation is already on screen, but does not
  // become :modal until it settles. Do not tap the covered opener twice.
  const openDrawer = await trigger.evaluate(el => el.closest('#playbackDrawer')?.hasAttribute('data-parked'));
  if (openDrawer) await page.click('#openPlayback');
  if (openDrawer !== undefined) await page.waitForSelector('#playbackDrawer:modal');
  await trigger.click();
  await page.locator(`#picker [role=option][data-value="${value}"]`).click();
  assert.equal(await trigger.getAttribute('value'), value);
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  if (openDrawer) {
    await page.click('#closePlayback');
    // A closing dialog is still modal until its slide has finished.
    await require('./parked.cjs')(page.locator('#playbackDrawer'));
  }
};
