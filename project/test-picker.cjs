// Exercise the in-page controls without contacting the reader or a TTS service.
const assert = require('node:assert/strict');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');

async function check(browser, width, height, file = 'desktop-version.html') {
  const mobile = width < 1000;
  const page = await browser.newPage({viewport:{width,height}, isMobile:mobile, hasTouch:mobile});
  page.setDefaultTimeout(5000);
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    if (route.request().isNavigationRequest()) return route.fulfill({
      path:path.join(__dirname, file), contentType:'text/html; charset=utf-8'
    });
    if (route.request().url().includes('/progress/')) return route.fulfill({json:{ready:[]}});
    errors.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(() => localStorage.setItem('readerAutoCache','off'));
  await page.goto('http://127.0.0.1:17629/');
  const tap = selector => mobile ? page.tap(selector) : page.click(selector);
  const list = page.locator('#picker');
  const showSettings = async () => {
    await page.waitForSelector('#pages .on');
    await tap('#openPlayback');
  };
  async function open(id, count) {
    await tap('#' + id);
    assert.equal(await page.getAttribute('#' + id, 'aria-expanded'), 'true');
    assert.equal(await list.getByRole('option').count(), count);
    assert.equal(await list.locator('[aria-selected=true]').getAttribute('data-value'), await page.getAttribute('#' + id,'value'));
    const fits = await list.evaluate((menu, id) => {
      const anchor = document.getElementById(id).getBoundingClientRect();
      const box = menu.getBoundingClientRect();
      const bounds = menu.closest('dialog').getBoundingClientRect();
      const selected = menu.querySelector('[aria-selected=true]').getBoundingClientRect();
      return box.left >= bounds.left && box.top >= bounds.top && box.right <= bounds.right && box.bottom <= bounds.bottom &&
        box.right > anchor.left && box.left < anchor.right && (box.top >= anchor.bottom || box.bottom <= anchor.top) &&
        selected.top >= box.top - 1 && selected.bottom <= box.bottom + 1 && menu.scrollWidth <= menu.clientWidth;
    }, id);
    assert.ok(fits, `${width}×${height}: ${id} option list misplaced or clipped`);
  }
  await showSettings();
  assert.equal(await page.locator('select').count(), 0);
  await open('model',3);
  await tap('#model');
  assert.ok(await list.isHidden());
  await open('model',3);
  await open('voice',4);
  assert.equal(await page.getAttribute('#model','aria-expanded'), 'false');
  await tap('#picker [data-value="audiobook_female_1"]');
  assert.equal(await page.textContent('#voice'), '有声女声');
  await open('model',3);
  await tap('#picker [data-value="1"]');
  assert.equal(await page.textContent('#voice'), 'George');
  await open('voice',4);
  assert.deepEqual(await list.getByRole('option').allTextContents(), ['George','Alice','Lily','Daniel']);
  await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  assert.equal(await page.textContent('#voice'), 'Alice');
  await open('rate',7);
  await page.keyboard.press('End');
  await page.keyboard.press('Escape');
  assert.ok(await list.isHidden());
  assert.equal(await page.textContent('#rate'), '1×');
  await open('rate',7);
  await tap('#picker [data-value="1.75"]');
  await page.reload();
  await showSettings();
  assert.equal(await page.textContent('#rate'), '1.75×');
  assert.equal(await page.textContent('#voice'), 'Alice');
  await open('rate',7);
  await page.keyboard.press('Escape');
  assert.ok(await list.isHidden());
  await open('model',3);
  await tap('#picker [data-value="2"]');
  assert.ok(await page.isDisabled('#voice'));
  assert.equal(await page.textContent('#voice'), '跟随系统');
  await open('model',3);
  await tap('#picker [data-value="0"]');
  assert.equal(await page.textContent('#voice'), '有声女声');
  await open('voice',4);
  await tap('#playbackTitle');
  assert.ok(await list.isHidden());
  await open('rate',7);
  // Tall displays fit all controls. Constrain the panel to exercise the same
  // scroll-to-dismiss path as a small phone, even on these displays.
  await page.locator('#playbackDrawer .drawerBody').evaluate(panel => {
    panel.style.maxHeight='180px';
    panel.scrollTop = panel.scrollTop > 0 ? 0 : 40;
  });
  await list.waitFor({state:'hidden'});
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`OK ${file} ${width}×${height}`);
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--disable-dev-shm-usage']});
  try {
    for (const size of [[320,568],[390,844],[568,320],[1280,800],[375,667,'mobile-preview.html']]) await check(browser,...size);
  } finally { await browser.close(); }
})();
