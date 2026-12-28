// Run with `node test-layout.cjs` from project/ after `npm ci --prefix tests`.
const assert = require('node:assert/strict');
const pick = require('./tests/pick.cjs');
const parked = require('./tests/parked.cjs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const origin = 'https://xue-ding-e-a.github.io/how-agentic-audio/';
const sizes = [[320,568], [360,740], [375,667], [390,844], [430,932], [568,320], [740,360], [844,390], [932,430], [1280,800]];

async function checkSwipes(page) {
  const session = await page.context().newCDPSession(page);
  const drawer = page.locator('#catalogDrawer');
  const pages = page.locator('#pages');
  async function swipe(surface, x, y, dx, dy, {checkDrag=false, cancel=false} = {}) {
    const box = await surface.boundingBox();
    const send = (type, fraction) => session.send('Input.dispatchTouchEvent', {
      type, touchPoints: type === 'touchEnd' || type === 'touchCancel' ? [] : [{
        x:box.x + box.width * (x + fraction * dx), y:box.y + box.height * (y + fraction * dy)
      }]
    });
    await send('touchStart', 0);
    for (let i=1;i<=6;i++) {
      await send('touchMove', i/6);
      if (checkDrag && i === 3) {
        // Check the actual edge before release, not just the final open state.
        await page.waitForFunction(({opening, distance}) => {
          const el = document.getElementById('catalogDrawer');
          const r = el.getBoundingClientRect();
          const edge = opening ? r.right : -r.left;
          return el.checkVisibility({visibilityProperty:true}) && r.left < 0 && r.right > 0 && Math.abs(edge-distance) < 2;
        }, {opening:dx>0, distance:Math.abs(dx)*box.width/2});
      }
    }
    await send(cancel ? 'touchCancel' : 'touchEnd', 1);
  }
  await swipe(pages, .2, .5, .38, 0, {checkDrag:true, cancel:true});
  await parked(drawer);
  await swipe(pages, .2, .5, .5, .02, {checkDrag:true});
  await page.waitForSelector('#catalogDrawer:modal nav .on');
  await drawer.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  const bounds = await drawer.boundingBox();
  assert.equal(bounds.x,0);
  assert.ok(bounds.width < page.viewportSize().width);
  assert.equal(await drawer.locator('[aria-current=true]').getAttribute('aria-label'),'前言');
  await swipe(drawer, .6, .05, -.5, 0, {checkDrag:true, cancel:true});
  await page.waitForFunction(()=>document.querySelector('#catalogDrawer[open]')?.getBoundingClientRect().left === 0);
  await swipe(drawer, .6, .05, -.5, 0, {checkDrag:true});
  await parked(drawer);
  assert.equal(await page.inputValue('#scrubber'),'0');
  assert.equal(await page.innerText('h1'),'前言');
  assert.match(await page.innerText('#play'), /播放/);
  // A tap during kinetic scrolling can be consumed by the browser to stop it.
  async function scrollText(down) {
    await pages.evaluate(el => {
      delete el.dataset.scrolled;
      el.addEventListener('scrollend', () => {el.dataset.scrolled='yes'}, {once:true});
    });
    // Start and finish on the text, not on the floating transport.
    await swipe(pages, .4, down ? .65 : .22, .07, down ? -.43 : .43);
    await page.waitForSelector('#pages[data-scrolled=yes]');
    return pages.evaluate(el=>el.scrollTop);
  }
  const scrolled = await scrollText(true);
  assert.ok(scrolled > 0);
  assert.ok(await scrollText(false) < scrolled);
  await parked(drawer);
  await page.tap('#openCatalog');
  await page.waitForSelector('#catalogDrawer:modal nav .on');
  await page.touchscreen.tap(page.viewportSize().width-10, 100);
  await parked(drawer);
  const playback = page.locator('#playbackDrawer');
  const seek = page.locator('#scrubber');
  await swipe(seek, .03, .5, .72, 0);
  const position = Number(await seek.inputValue());
  assert.ok(position>0);
  await swipe(seek, .75, .5, -.65, 0);
  assert.ok(Number(await seek.inputValue()) < position);
  await parked(playback);
  await seek.press('Home');
  await page.tap('#openPlayback');
  await playback.evaluate(el => Promise.all(el.getAnimations().map(a => a.finished)));
  await page.tap('#openVolume');
  const volume = page.locator('#volume');
  await swipe(volume, .25, .5, .5, 0);
  assert.ok(Number(await volume.inputValue())<100);
  assert.equal(await playback.evaluate(el=>el.matches(':modal')),true);
  await page.tap('[data-level="100"]');
  await page.tap('#closeVolume');
  await page.keyboard.press('Escape');
  await parked(playback);
  assert.equal(await page.getAttribute('#openPlayback','aria-expanded'),'false');
  await page.emulateMedia({reducedMotion:'reduce'});
  await swipe(pages, .2, .5, .5, 0);
  await page.waitForSelector('#catalogDrawer:modal');
  assert.equal(await drawer.evaluate(el=>el.getAnimations().length),0);
  await swipe(drawer, .6, .05, -.5, 0);
  await parked(drawer);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await session.detach();
}

async function check(browser, width, height) {
  const mobile = width < 1100;
  const page = await browser.newPage({ viewport: {width,height}, isMobile: mobile, hasTouch: mobile });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  page.setDefaultTimeout(5000);
  // Only local samples and simulated cache events. Never call a live TTS service.
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin+'book-art/')) return route.fulfill({path:path.join(__dirname,'../book-art',path.basename(url))});
    if (url === origin) return route.fulfill({ path: path.join(__dirname,'pages/index.html'), contentType:'text/html; charset=utf-8' });
    if ([origin+'0-0-0.mp3',origin+'0-0-1.mp3'].includes(url)) return route.fulfill({ path:path.join(__dirname,'pages',path.basename(url)),contentType:'audio/mpeg' });
    if (/^http:\/\/127\.0\.0\.1:17629\/(progress|listen)\//.test(url)) return route.fulfill({
      headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'X-Reader','Access-Control-Allow-Private-Network':'true'},
      body:'{"ready":[0,1],"done":true}\n'
    });
    errors.push('Unexpected request: '+url);
    return route.abort();
  });
  await page.goto(origin);
  await page.waitForSelector('#pages .on');
  const click = selector => mobile ? page.tap(selector) : page.click(selector);
  const layout = async () => {
    await parked(page.locator('#catalogDrawer'));
    await parked(page.locator('#playbackDrawer'));
    const issues = await page.evaluate(() => {
      const bad = [];
      const rect = id => document.getElementById(id).getBoundingClientRect();
      const root = document.documentElement;
      if (root.scrollWidth > innerWidth || root.scrollHeight > innerHeight+1) bad.push('document overflow');
      const text = rect('pages'), dock = rect('dock'), title = rect('openCatalog');
      if (text.height < innerHeight*.8 || text.bottom > innerHeight || dock.top < rect('toolbar').bottom + 70) bad.push('reader clipped');
      if (title.left < 0 || title.height < 44 || rect('typeSettings').right > innerWidth) bad.push('top bar');
      if (dock.bottom > innerHeight || dock.left < 0 || dock.right > innerWidth || rect('scrubber').width < 45) bad.push('floating player');
      if (!getComputedStyle(document.querySelector('#art')).backgroundImage.includes('data:image/webp')) bad.push('missing cover');
      let edge = dock.left;
      for (const id of ['speed','backward','play','forward','locate']) {
        const r = rect(id);
        if (r.left < edge-1 || r.right > dock.right || r.width < 44 || r.height < 44 || r.bottom > dock.bottom) bad.push('control '+id);
        edge = r.right;
      }
      for (const id of ['autoCache','cacheInfo','status','rate','model','voice','openVolume','more']) {
        const control = document.querySelector('#playbackDrawer #'+id);
        if (!control?.closest('[data-parked][inert]') || control.getBoundingClientRect().right > 0 && control.getBoundingClientRect().left < innerWidth) bad.push('not tucked away: '+id);
      }
      if (document.querySelector('#playbackDrawer :is(#bar,#seek,#prev,#next,#follow,#playbackChapter,.listeningHeading)')) bad.push('duplicate playback navigation');
      if (document.querySelectorAll('#chapters .track small').length !== 12 || document.querySelector('#catalogDrawer .settingCard')) bad.push('catalog content');
      if (rect('openPlayback').left < rect('typeSettings').right || rect('openPlayback').right > innerWidth) bad.push('right opener');
      return bad;
    });
    assert.deepEqual(issues, [], `${width}x${height}: ${issues.join(', ')}`);
  };
  await layout();
  if (width===390 || width===740) await checkSwipes(page);
  await click('#play');
  await page.waitForSelector('#play[data-state=playing]');
  await click('#openPlayback');
  const drawer = page.locator('#playbackDrawer');
  const catalog = page.locator('#catalogDrawer');
  await drawer.evaluate(el => Promise.all(el.getAnimations().map(a=>a.finished)));
  const clipped = await drawer.evaluate(el => {
    const body = el.querySelector('.drawerBody');
    const bad = [];
    if (body.scrollWidth > body.clientWidth + 1) bad.push('drawer overflow');
    const bounds = el.getBoundingClientRect();
    const dock = getComputedStyle(document.querySelector('#dock'));
    let bottom = body.getBoundingClientRect().top;
    for (const card of body.children) {
      const style = getComputedStyle(card), rect = card.getBoundingClientRect();
      if (!card.matches('.settingCard') || style.backgroundColor !== dock.backgroundColor || style.boxShadow !== dock.boxShadow ||
          rect.top <= bottom || rect.left < bounds.left || rect.right > bounds.right) bad.push('settings card: ' + card.className);
      bottom = rect.bottom;
    }
    for (const group of [['rate'],['model','voice'],['openVolume'],['more'],['closePlayback']]) {
      let x = bounds.left;
      for (const id of group) {
        const r = document.getElementById(id).getBoundingClientRect();
        if (r.left < x-1 || r.right > bounds.right+1 || r.height < 44 || r.width < 44) bad.push(id);
        x = r.right;
      }
    }
    return bad;
  });
  assert.deepEqual(clipped,[],`${width}x${height}: ${clipped.join(', ')}`);
  await click('#openVolume');
  assert.equal(await page.inputValue('#volume'), '100');
  await click('[data-level="25"]');
  assert.equal(await page.innerText('#volumeValue'), '25%');
  await click('[data-level="50"]');
  assert.equal(await page.innerText('#volumeValue'), '50%');
  await click('[data-level="100"]');
  assert.equal(await page.innerText('#volumeValue'), '100%');
  await click('[data-level="0"]');
  assert.equal(await page.getAttribute('#openVolume','data-muted'), 'true');
  await page.locator('#volume').fill('75');
  assert.equal(await page.innerText('#volumeValue'), '75%');
  await click('#closeVolume');
  await click('#closePlayback');
  await parked(drawer);
  assert.equal(await page.getAttribute('#play','data-state'),'playing');
  await click('#play');
  assert.match(await page.innerText('#play'), /播放/);
  assert.doesNotMatch(await page.innerText('#status'), /暂停/);
  await click('#play');
  await page.waitForSelector('#play[data-state=playing]');
  assert.match(await page.innerText('#play'), /暂停/);
  assert.doesNotMatch(await page.innerText('#status'), /正在朗读/);
  await click('#play');
  if (mobile) {
    await click('#openPlayback');
    await click('#more');
    await page.waitForSelector('#bookInfo[open]');
    await click('#closeInfo');
    await pick(page,'model','2');
    await click('#openVolume');
    assert.equal(await page.isVisible('#volume'), false);
    await click('#closeVolume');
    await pick(page,'model','1');
    assert.match(await page.innerText('#voiceName'), /ElevenLabs/);
    await pick(page,'rate','1.75');
    await click('#closePlayback');
    const chapters = page.locator('#catalogDrawer nav button');
    for (const id of [1,5,10,11]) {
      await click('#openCatalog');
      await chapters.nth(id).tap();
      await parked(catalog);
      assert.equal(await chapters.nth(id).getAttribute('aria-current'),'true');
      assert.equal(await page.innerText('h1'),await chapters.nth(id).getAttribute('aria-label'));
      await layout();
    }
    await click('#forward');
    assert.equal(await page.inputValue('#scrubber'), '1');
    await click('#backward');
    assert.equal(await page.inputValue('#scrubber'), '0');
    await page.locator('#scrubber').press('ArrowRight');
    assert.equal(await page.inputValue('#scrubber'), '1');
    await page.locator('#pages').evaluate(el => {el.scrollTop=el.scrollHeight});
    await click('#locate');
    await page.waitForFunction(() => document.querySelector('.reading-cue').getBoundingClientRect().bottom > 0);
    await page.reload();
    await page.waitForSelector('#pages .on');
    assert.equal(await page.inputValue('#volume'), '75');
    assert.equal(await page.getAttribute('#rate','value'), '1.75');
    assert.equal(await chapters.nth(11).getAttribute('aria-current'),'true');
    assert.equal(await page.inputValue('#scrubber'), '1');
    await click('#openPlayback');
    assert.equal(await page.textContent('#volumeSummary'),'75%');
    assert.ok(await page.locator('#model').evaluate(el => el.getBoundingClientRect().top >= 0));
    await click('#closePlayback');
    await click('#openCatalog');
    await catalog.evaluate(el => Promise.all(el.getAnimations().map(a=>a.finished)));
    assert.ok(await chapters.nth(11).evaluate(el => el.getBoundingClientRect().bottom <= innerHeight));
    if (width===390) {
      await page.setViewportSize({width:1280,height:800});
      assert.equal(await catalog.evaluate(el=>el.matches(':modal')),true);
      await page.setViewportSize({width,height});
      assert.equal(await chapters.nth(11).getAttribute('aria-current'),'true');
    }
    await click('#closeCatalog');
  } else {
    await click('#openCatalog');
    await catalog.locator('nav button').nth(1).click();
    await parked(catalog);
    assert.match(await page.innerText('h1'),/第 1 章/);
  }
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`OK ${width}x${height}`);
}

(async () => {
  const browser = await chromium.launch({channel: process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--mute-audio','--disable-dev-shm-usage']});
  try { for (const size of sizes) await check(browser, ...size); }
  finally { await browser.close(); }
})();
