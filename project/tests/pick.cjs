const assert = require('node:assert/strict');

// Use the same controls as a reader, including inside the playback sheet.
module.exports = async function pick(page, id, value) {
  const trigger = page.locator('#' + id);
  const openDrawer = await trigger.evaluate(el => el.closest('dialog')?.open === false);
  if (openDrawer) await page.click('#openPlayback');
  await trigger.click();
  await page.locator(`#picker [role=option][data-value="${value}"]`).click();
  assert.equal(await trigger.getAttribute('value'), value);
  assert.equal(await trigger.getAttribute('aria-expanded'), 'false');
  if (openDrawer) {
    await page.click('#closePlayback');
    // A closing dialog is still modal until its slide has finished.
    await page.locator('#playbackDrawer').waitFor({state:'hidden'});
  }
};
