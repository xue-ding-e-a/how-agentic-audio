// Exercise the actual published UI with normal motion. Inspect animation
// timelines instead of assuming a frame rate on the test device.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');

async function check(browser) {
  const page = await browser.newPage({viewport:{width:390,height:844},hasTouch:true,isMobile:true,reducedMotion:'no-preference'});
  page.setDefaultTimeout(8000);
  const errors = [];
  page.on('pageerror',e => errors.push(e.stack));
  await page.route('**/*',route => route.request().isNavigationRequest()
    ? route.fulfill({path:path.join(__dirname,'../index.html'),contentType:'text/html; charset=utf-8'})
    : route.abort());
  await page.goto('https://motion.test/');
  const tap = selector => page.tap(selector);
  const idle = selector => page.locator(selector).evaluate(el => Promise.allSettled(el.getAnimations().map(a=>a.finished)).then(()=>{}));

  // A native close must release input immediately, even during a fade.
  const dialog = await page.evaluate(async () => {
    const prefs = document.getElementById('preferences');
    document.getElementById('typeSettings').click();
    const transitions = prefs.getAnimations({subtree:true});
    const enter = transitions.map(a => a.transitionProperty);
    for (const a of transitions) a.finish();
    await new Promise(requestAnimationFrame);
    document.getElementById('closePrefs').click();
    const exit = prefs.getAnimations().map(a => a.transitionProperty);
    const closed = !prefs.open && getComputedStyle(prefs).pointerEvents === 'none';
    document.getElementById('typeSettings').click();
    return {enter,exit,closed};
  });
  assert.ok(dialog.enter.includes('transform') && dialog.enter.includes('opacity'));
  assert.ok(dialog.exit.includes('display') && dialog.exit.includes('opacity') && dialog.closed);
  await idle('#preferences');
  assert.equal(await page.locator('#preferences').evaluate(el => el.matches(':modal') && getComputedStyle(el).opacity==='1'),true);
  await page.keyboard.press('Escape');
  await page.waitForSelector('#preferences',{state:'hidden'});

  for (const [chapter,direction] of [[1,1],[0,-1]]) {
    await page.evaluate(()=>{ document.getElementById('pages').scrollTop = 390; });
    await page.waitForSelector('#toolbar.solid');
    await tap('#openCatalog');
    await idle('#catalogDrawer');
    const [x,oldX,oldVisible,solid] = await page.evaluate(i => {
      document.querySelector('#chapters').children[i].click();
      const live = document.querySelector('#pages'), old = document.querySelector('.previousPage');
      const pair = [live,old].map(node=>node.getAnimations()[0]);
      for (const animation of pair) { animation.pause(); animation.currentTime = 65; }
      // The reader itself also travels with the closing catalog.
      const origin = live.parentElement.getBoundingClientRect().left;
      const result = [live.getBoundingClientRect().left-origin,old.getBoundingClientRect().left-origin,
        old.inert && !old.hidden,document.querySelector('#toolbar').classList.contains('solid')];
      for (const animation of pair) animation.finish();
      return result;
    },chapter);
    assert.equal(Math.sign(x),direction);
    assert.equal(Math.sign(oldX),-direction);
    assert.ok(oldVisible && solid,'outgoing page stays under glass until the handoff');
    await page.waitForSelector('.previousPage',{state:'hidden'});
    await require('./tests/parked.cjs')(page.locator('#catalogDrawer'));
  }
  console.log('PASS: dialog dismissal, immediate reopen and chapter direction');

  await tap('#openLibrary');
  await tap('#addBook');
  await idle('#importer');
  const tabs = await page.evaluate(() => {
    const list = document.getElementById('importTabs');
    for (const i of [2,0,1]) list.children[i].click();
    const current = document.querySelector('[data-source]:not([hidden])');
    return [current.dataset.source,current.getAnimations().length];
  });
  assert.deepEqual(tabs,['image',1]);
  const png = await page.evaluate(()=>document.createElement('canvas').toDataURL().split(',')[1]);
  await page.setInputFiles('#imageFiles',['a','b','c'].map(name=>({name:name+'.png',mimeType:'image/png',buffer:Buffer.from(png,'base64')})));
  await page.waitForSelector('#imagePages button:enabled');
  await idle('#imagePages');
  const images = await page.evaluate(() => {
    const list = document.getElementById('imagePages'), [a,b,c] = list.children;
    b.querySelector('button').click();
    const moved = list.children[0] === b && list.children[1] === a && b.getAnimations().length === 1;
    b.querySelectorAll('button')[1].click();
    b.lastElementChild.click();
    const exit = b.getAnimations()[0];
    exit.pause(); exit.currentTime = 135;
    return [moved,list.firstElementChild === a,list.lastElementChild === c,b.inert,b.offsetHeight,a.offsetHeight];
  });
  assert.deepEqual(images.slice(0,4),[true,true,true,true]);
  assert.ok(images[4] > 0 && images[4] < images[5]);
  await page.emulateMedia({reducedMotion:'reduce'});
  await page.waitForFunction(()=>document.querySelector('#imagePages').childElementCount === 2);
  assert.deepEqual(await page.locator('#imagePages small').allTextContents(),['a.png','c.png']);
  assert.ok(await page.isChecked('#lessMotion'));
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.waitForFunction(()=>!document.documentElement.classList.contains('quiet'));
  console.log('PASS: rapid tabs, thumbnail reuse, interrupted reorder and deletion, live reduced motion');

  await tap('[data-tab=file]');
  await page.setInputFiles('#bookFile',{name:'test.txt',mimeType:'text/plain',buffer:Buffer.from('第一章 山谷\n\n这是测试用的内容。')});
  const heights = await page.evaluate(async () => {
    const body = document.querySelector('#importer .libBody');
    function sample() {
      const animation = body.getAnimations()[0];
      animation.pause();
      const values = [0,.25,1].map(f => {
        animation.currentTime = f*animation.effect.getTiming().duration;
        return body.offsetHeight;
      });
      animation.finish();
      return values;
    }
    const expanded = await new Promise(resolve => {
      const observer = new MutationObserver(() => {
        observer.disconnect();
        resolve(sample());
      });
      observer.observe(document.getElementById('bookDraft'),{attributes:true,attributeFilter:['hidden']});
      document.getElementById('extractBook').click();
    });
    document.getElementById('resetImport').click();
    return [expanded,sample()];
  });
  const [[start,growing,end],[back,shrinking,rest]] = heights;
  assert.ok(start < growing && growing < end && end === back && back > shrinking && shrinking > rest && start === rest,JSON.stringify(heights));
  await tap('#extractBook');
  await tap('#saveBook');
  await page.waitForSelector('html[data-edition]');
  await tap('#openLibrary');
  await tap('#manageBooks');
  const remove = '#bookList button+button';
  page.once('dialog',d=>d.dismiss());
  await tap(remove);
  assert.equal(await page.locator('#bookList>div:not([inert])').count(),2);
  await page.evaluate(()=>{
    const list = document.getElementById('bookList');
    window.builtin = list.lastElementChild;
    window.shelfTop = list.getBoundingClientRect().top;
    const row = list.firstElementChild;
    new MutationObserver((_,observer)=>{
      if (!row.hasAttribute('aria-hidden')) return;
      observer.disconnect();
      const exit = row.getAnimations()[0];
      exit.pause(); exit.currentTime = 135;
      window.removal = [row.inert, row.offsetHeight, +getComputedStyle(row).opacity, list.contains(window.builtin)];
      exit.play();
    }).observe(row,{attributes:true});
  });
  page.once('dialog',d=>d.accept());
  await tap(remove);
  await page.waitForFunction(()=>document.getElementById('bookList').childElementCount===1);
  const [inert,height,opacity,kept] = await page.evaluate(()=>window.removal);
  assert.ok(inert && kept && height > 0 && opacity < .5);
  assert.ok(await page.evaluate(()=>Math.abs(document.getElementById('bookList').getBoundingClientRect().top-window.shelfTop)<1),'shelf top stays anchored');
  assert.ok(await page.evaluate(()=>window.builtin.querySelector('button').getAttribute('aria-current')==='true'));
  assert.ok(await page.isHidden('#manageBooks'));
  await tap('#library [data-dismiss]');
  await tap('#typeSettings');
  await page.check('#lessMotion');
  await tap('#closePrefs');
  await tap('#openLibrary');
  assert.equal(await page.locator('#library').evaluate(el=>el.getAnimations({subtree:true}).length),0);
  assert.deepEqual(errors,[]);
  console.log('PASS: removal cancel/commit, shelf continuity, active book fallback and app motion preference');
}

(async()=>{
  const browser = await chromium.launch({args:['--disable-dev-shm-usage','--mute-audio']});
  try { await check(browser); } finally { await browser.close(); }
})().catch(error=>{console.error(error); process.exitCode=1;});
