// Capture the published UI itself, including real playback, without remote calls.
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const {reader} = require('./test-recorded.cjs');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const folder = path.resolve(__dirname, '../docs/screenshots');
fs.mkdirSync(folder, {recursive:true});

async function capture(browser, mobile) {
  const {page, errors} = await reader(browser, {
    viewport:mobile ? {width:390,height:824} : {width:1280,height:780},
    deviceScaleFactor:mobile ? 2 : 1.5, isMobile:mobile, hasTouch:mobile, locale:'zh-CN'
  });
  const click = target => mobile ? page.locator(target).tap() : page.locator(target).click();
  const settle = () => page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.allSettled(document.getAnimations().filter(a => a.effect.getTiming().iterations !== Infinity && a.effect.getTiming().duration < 1000).map(a=>a.finished));
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  });
  const shot = async name => {
    await settle();
    await page.screenshot({path:path.join(folder, name+'.jpg'),quality:91});
    console.log('Captured',name);
  };
  const chapter = async index => {
    await click('#openCatalog');
    await page.locator('#chapters button').nth(index).click();
    await page.locator('#catalogDrawer[data-parked][inert]').waitFor({state:'attached'});
    await click('#brand');
    await page.waitForFunction(()=>document.querySelector('#pages').scrollTop === 0);
  };
  const focus = async (selector,y) => {
    await page.locator(selector).first().evaluate(async (item,y) => {
      const pages = document.getElementById('pages');
      if (item.matches('img')) item.loading = 'eager';
      pages.scrollTop += item.getBoundingClientRect().top - y;
      if (item.matches('img')) await item.decode();
    },y);
  };
  await chapter(1);
  if (!mobile) {
    await shot('desktop');
    await page.setViewportSize({width:1740,height:1240});
    await focus('#paragraphs img',115);
    await click('#paragraphs img[data-art="435af8e0.svg"]');
    await page.locator('#artPreview img').evaluate(img => img.decode());
    await shot('agent-loop');
  } else {
    await click('#openCatalog');
    await shot('contents');
    await click('#closeCatalog');
    await click('#speed');
    await click('#speed');
    await click('#play');
    await page.waitForSelector('#dock.timed');
    await page.waitForFunction(()=>document.getElementById('elapsed').textContent==='0:02');
    await click('#locate');
    await shot('listening');
    await click('#play');
    const box = await page.locator('#scrubber').boundingBox();
    await page.mouse.move(box.x + 15,box.y+box.height/2);
    await page.mouse.down();
    await page.mouse.move(box.x + box.width * .64,box.y+box.height/2,{steps:5});
    await page.waitForSelector('#preview');
    await shot('scrub');
    await page.mouse.up();
    await chapter(7);
    await focus('#paragraphs img',145);
    await shot('illustrations');
    await chapter(2);
    await focus('#paragraphs pre',180);
    await shot('code');
    await chapter(10);
    await focus('#paragraphs img',160);
    await shot('robot');
    await chapter(4);
    await click('#typeSettings');
    await click('[data-size=large]');
    await shot('reading');
    await click('#closePrefs');
    await click('#openPlayback');
    await shot('sound');
    await click('#rate');
    await shot('speed');
  }
  assert.deepEqual(errors,[]);
  await page.close();
}
(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome',args:['--mute-audio','--disable-dev-shm-usage']});
  try { await capture(browser,false); await capture(browser,true); }
  finally { await browser.close(); }
})().catch(e=>{console.error(e);process.exitCode=1;});
