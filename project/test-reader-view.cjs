// Verify the generated reader, not an isolated player or a mocked UI.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const origin = 'https://reader.test/';

async function check(browser, file) {
  const page = await browser.newPage({viewport:{width:360,height:698},hasTouch:true,isMobile:true});
  const errors = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror',e => errors.push(e.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin+'book-art/')) return route.fulfill({path:path.join(__dirname,'../book-art',path.basename(url))});
    if (url === origin) return route.fulfill({path:path.join(__dirname,file),contentType:'text/html; charset=utf-8'});
    if ([origin+'0-0-0.mp3', origin+'0-0-1.mp3'].includes(url)) return route.fulfill({
      path:path.join(__dirname,'pages',path.basename(url)), contentType:'audio/mpeg'
    });
    if (url.includes('/progress/')) return route.fulfill({json:{ready:[0,1]}});
    errors.push('unexpected request: '+url);return route.abort();
  });
  await page.addInitScript(()=>{
    localStorage.readerAutoCache='off';
    localStorage.howAiAudio ||= '[1,5,"1"]';
    const Audio = window.Audio;
    window.Audio = class extends Audio {constructor(){super();window.recording=this}};
  });
  await page.goto(origin);
  await page.reload();
  const active = page.locator('#paragraphs .on');
  await active.waitFor();
  assert.equal(await page.inputValue('#scrubber'),'5');
  assert.match(await active.textContent(),/^1\.1\.3 大语言模型与运行循环/);
  assert.ok(await active.evaluate(node=>node.closest('h3') && Number(getComputedStyle(node).fontWeight)>=600));
  assert.equal(await page.innerText('#elapsed'),'第 6 段');
  await page.tap('#typeSettings');
  await page.tap('[data-size=large]');
  await page.check('#quickSwipe');
  await page.tap('#closePrefs');
  await page.reload();
  assert.equal(await page.getAttribute('#paragraphs','data-size'),'large');
  assert(await page.isChecked('#shortSwipe'));
  await page.tap('#brand');
  await page.waitForFunction(()=>document.querySelector('#pages').scrollTop===0);
  assert(await page.locator('#art').evaluate(node=>getComputedStyle(node).backgroundImage.includes('data:image/webp;')));
  await page.tap('#speed');
  assert.equal(await page.getAttribute('#rate','value'),'1.15');
  assert.equal(await page.locator('#pages').evaluate(el=>el.scrollTop),0);
  assert.equal(await page.getByRole('button',{name:'回到当前句'}).count(),0);
  await page.tap('#locate');
  await page.waitForFunction(()=>document.querySelector('#pages').scrollTop>300);
  assert(await page.isChecked('#autoFollow'));
  const cdp=await page.context().newCDPSession(page);
  const slider=page.locator('#scrubber'), preview=page.locator('#preview');
  let box=await slider.boundingBox();
  const drag=(type,f)=>cdp.send('Input.dispatchTouchEvent',{type,touchPoints:f===undefined?[]:[{x:box.x+box.width*f,y:box.y+box.height/2}]});
  // Returning to the initial value emits input events but no change on release.
  await slider.press('Home');
  await drag('touchStart',.02);await drag('touchMove',.65);await drag('touchMove',.02);
  assert.equal(await slider.inputValue(),'0');
  assert(await preview.isVisible());
  await drag('touchEnd');
  assert(await preview.isHidden(),'release at the initial value must dismiss the preview');
  await drag('touchStart',.02);await drag('touchMove',.65);
  assert(await preview.isVisible());
  await drag('touchCancel');
  assert(await preview.isHidden());
  assert.equal(await slider.inputValue(),'0');
  await slider.press('ArrowRight');
  assert.equal(await page.innerText('#elapsed'),'第 2 段');
  assert.equal(await active.getAttribute('data-part'),'1');
  await page.tap('#openCatalog');
  await page.locator('#catalogDrawer nav button').first().tap();
  await require('./tests/parked.cjs')(page.locator('#catalogDrawer'));
  await page.tap('#play');
  await page.waitForFunction(()=>recording.currentTime>.12 && document.querySelector('#dock.timed'));
  await page.tap('#play');
  await page.tap('#forward');
  assert(await page.evaluate(()=>recording.paused&&recording.currentTime>=10));
  box=await slider.boundingBox();
  await drag('touchStart',.5);await drag('touchMove',.65);await drag('touchMove',.8);
  await preview.waitFor();
  assert(await page.evaluate(()=>recording.currentTime<14));
  await drag('touchEnd');
  await page.waitForFunction(()=>recording.currentTime>15 && document.querySelector('#preview').hidden);
  assert.equal(await active.getAttribute('data-part'),'0');
  assert.deepEqual(errors,[]);
  await page.close();
  console.log('PASS:',file,'restored paragraph, controls, cover, settings, boost-free seek preview and commit');
}
(async()=>{
  const b=await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined:'chrome',args:['--disable-dev-shm-usage','--mute-audio']});
  try {for(const file of ['../index.html','pages/index.html','mobile-preview.html'])await check(b,file)} finally {await b.close()}
})().catch(error=>{console.error(error);process.exitCode=1});
