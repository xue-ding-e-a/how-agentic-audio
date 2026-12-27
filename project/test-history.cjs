// Run against the generated Pages reader. No remote requests, speech service or account.
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const assert = require('node:assert/strict');
const path = require('node:path');
const {book} = require('./test-book.cjs');
const origin = 'https://reader.test/';

async function test(browser) {
  const page = await browser.newPage({isMobile:true,hasTouch:true,reducedMotion:'reduce',viewport:{width:360,height:740}});
  page.setDefaultTimeout(10000);
  const errors = [], files = [];
  page.on('pageerror', e => errors.push(e.stack));
  await page.route('**/*', route => {
    const url = route.request().url(), name = url.slice(origin.length) || 'index.html';
    if (!url.startsWith(origin) || !/^(index\.html|book-art\/[a-f0-9]{8}\.(jpg|png|svg)|0-0-[01]\.mp3|audio\/[a-f0-9]{20}\.mp3)$/.test(name)) {
      errors.push(url);
      return route.abort();
    }
    if (name.endsWith('.mp3')) files.push(name);
    return route.fulfill({path:path.join(__dirname,'..',name),contentType:name === 'index.html' ? 'text/html;charset=utf-8' : undefined});
  });
  await page.addInitScript(() => {
    window.Audio = class extends Audio { constructor() { super(); window.recording = this; } };
    window.SpeechSynthesisUtterance = class { constructor(text) { this.text = text; } };
    Object.defineProperty(window,'speechSynthesis',{value:{cancel(){},speak(u){ window.spoken = u; }}});
    if (sessionStorage.deny) Object.defineProperty(window,'localStorage',{get(){throw new DOMException('disabled','SecurityError');}});
  });
  const active = page.locator('#paragraphs .reading-cue').first();
  const paused = async () => assert.equal(await page.evaluate(() => recording.paused && !window.spoken),true);
  const saved = () => page.evaluate(() => JSON.parse(localStorage.howAiAudio)[4].recent);
  const reload = async () => {
    const n = files.length;
    await page.reload();
    await active.waitFor();
    await paused();
    assert.equal(files.length,n,'restore must not request audio');
  };
  const open = async () => { await page.tap('#openCatalog'); await page.tap('#openHistory'); };
  const chapter = async i => { await page.tap('#openCatalog'); await page.locator('#chapters button').nth(i).tap(); };
  const scroll = () => page.locator('#pages').evaluate(node => node.scrollTop);
  // Centering the first spoken cue can temporarily enlarge the cover. Check
  // the text's screen position rather than the document's absolute scrollTop.
  const anchor = page.locator('#paragraphs [data-part="3"] [data-cue]').first();
  const screenY = () => anchor.evaluate(node => node.getBoundingClientRect().top);
  const browse = async selector => {
    const y = await page.locator(selector).first().evaluate(target => {
      const el = document.getElementById('pages');
      el.dispatchEvent(new WheelEvent('wheel',{deltaY:100}));
      const center = (document.querySelector('#toolbar').offsetHeight + document.querySelector('#dock').offsetTop)/2;
      const box = target.getBoundingClientRect();
      el.scrollTop += box.top + .45*box.height - center;
      return el.scrollTop;
    });
    await page.waitForFunction(() => JSON.parse(localStorage.howAiAudio)?.[4]?.recent[0].browsing);
    return y;
  };
  await page.goto(origin);
  await open();
  assert.match(await page.innerText('#historyNote'), /还没有/);
  await page.tap('#closeHistory');
  await page.tap('#closeCatalog');
  // A prior edition recorded a single cue at offset 39 across the colon.
  // Restore the new right-hand phrase from the saved clock, before any fetch.
  await page.evaluate(key => {
    const row = {id:'preface',key,offset:39,time:11,source:'0-0-0.mp3',heard:true};
    localStorage.howAiAudio=JSON.stringify([0,0,'1',39,{version:1,recent:[row]}]);
  },book[0].parts[0].key);
  await reload();
  assert.equal(await active.textContent(),'如果模型不只是回答问题，');
  await page.evaluate(() => localStorage.howAiAudio = '[0,0,"1",53]');
  await reload();
  assert.equal(await active.getAttribute('data-cue'),'51','旧字符偏移落入当前小句');
  await page.evaluate(() => localStorage.howAiAudio = '[1,5,"1.25"]');
  await reload();
  assert.equal(await page.inputValue('#scrubber'),'5');
  assert.equal(await page.innerText('#speed'),'1.25×');
  const codeTop = await browse('#paragraphs pre');
  await reload();
  assert.ok(Math.abs(await scroll()-codeTop) < 2,'silent code block restored');
  assert.equal(await page.inputValue('#scrubber'),'5','scroll did not change playback');
  await page.tap('#typeSettings');
  await page.tap('[data-size=large]');
  await page.tap('#closePrefs');
  await page.setViewportSize({width:412,height:812});
  await page.waitForFunction(() => {
    const r = document.querySelector('#paragraphs pre').getBoundingClientRect();
    return r.top < innerHeight/2 && r.bottom > innerHeight/2;
  });
  await chapter(0);
  await page.tap('#play');
  await page.waitForFunction(() => !recording.paused && recording.currentTime > 1.3);
  assert.ok((await saved())[0].time > .5,'periodic checkpoint');
  await page.tap('#play');
  await page.evaluate(() => {
    const s = document.querySelector('#scrubber');
    s.value = '13.7';
    s.dispatchEvent(new Event('input'));
    s.dispatchEvent(new Event('change'));
    s.value = '18';
    s.dispatchEvent(new Event('input')); // not committed
    window.dispatchEvent(new Event('blur'));
  });
  const cue = await active.textContent();
  assert.ok(Math.abs((await saved())[0].time-13.7)<.01,'commit but not preview');
  await browse('#paragraphs [data-part="3"] [data-cue]');
  const top = await screenY();
  await reload();
  const after = await screenY();
  assert.ok(Math.abs(after-top)<2,`reading position restored: ${top} → ${after}, ${JSON.stringify((await saved())[0])}`);
  assert.equal(await active.textContent(),cue,'audio cue independent from reading position');
  await page.tap('#locate');
  await page.tap('#play');
  await page.waitForFunction(() => !recording.paused && !recording.seeking);
  const t = await page.evaluate(() => recording.currentTime);
  assert.ok(t >= 13.69 && t < 14.35, `expected playback near 13.7, got ${t}`);
  await page.tap('#play');
  const stopTime = await page.evaluate(() => recording.currentTime);
  assert.ok(Math.abs((await saved())[0].time-stopTime)<.04,'exact time on pause');
  await chapter(1);
  assert.equal(await page.inputValue('#scrubber'),'5');
  await open();
  assert.equal(await page.locator('#historyList section').count(),2);
  assert.match(await page.locator('#historyList h3').first().textContent(),/认识智能体/);
  await page.locator('#historyList section').last().getByText('读到',{exact:false}).first().tap();
  await paused();
  assert.ok(Math.abs(await screenY()-top)<2,'return from a different chapter');
  await open();
  await page.locator('#historyList section').first().getByText('听到',{exact:false}).first().tap();
  assert.ok(Math.abs(await screenY()-top)>100);
  await paused();
  await page.tap('#play');
  await page.waitForFunction(() => !recording.paused && !recording.seeking);
  const resumed = await page.evaluate(() => recording.currentTime);
  assert.ok(resumed >= stopTime-.01 && resumed < stopTime+.7);
  await page.evaluate(() => {
    recording.currentTime = 6.25;
    Object.defineProperty(document,'hidden',{value:true,configurable:true});
    document.dispatchEvent(new Event('visibilitychange'));
  });
  assert.ok(Math.abs((await saved())[0].time-6.25)<.2,'background flush');
  await page.evaluate(() => window.dispatchEvent(new Event('pagehide')));
  await paused();
  console.log('PASS: old positions, silent blocks and reflow, independent reading and playback, real MP3 resume, history navigation and background');

  await page.evaluate(() => {
    localStorage.readerModel='2';
    localStorage.howAiAudio='[0,0,"1",5]';
  });
  await reload();
  assert.equal(await active.getAttribute('data-cue'),'5');
  await page.tap('#play');
  await page.evaluate(() => spoken.onboundary({charIndex:spoken.text.indexOf('规划步骤'),name:'word'}));
  const speechCue = await active.textContent();
  await page.tap('#play');
  await reload();
  assert.equal(await active.textContent(),speechCue);
  await page.tap('#play');
  assert.ok(await page.evaluate(s => spoken.text.startsWith(s),speechCue));
  await page.tap('#play');
  await chapter(1);
  await browse('#paragraphs .illustration');
  const figure = (await saved())[0].view;
  await chapter(0);
  await page.locator('#scrubber').press('End');
  await page.tap('#play');
  await page.evaluate(() => spoken.onend());
  assert.equal(await page.textContent('h1'),book[1].title);
  assert.equal(await page.inputValue('#scrubber'),'0','continuous speech did not skip to a bookmark');
  assert.deepEqual((await saved())[0].view,figure,'preserve the reading location on auto-advance');
  await open();
  await page.locator('#historyList section').first().getByText('读到',{exact:false}).first().tap();
  const bounds = await page.locator('#paragraphs .illustration').first().boundingBox();
  assert.ok(bounds.y < 410 && bounds.y+bounds.height > 360,'history restored the figure');
  assert.equal(await page.getAttribute('#play','aria-label'),'播放');
  console.log('PASS: automatic chapter transition keeps the saved illustration');
  for (const invalid of ['{','[99,-5,100]', '[0,0,1,0,{"version":1,"recent":[null,{"id":"preface","key":"old"}]}]']) {
    await page.evaluate(s => localStorage.howAiAudio=s, invalid);
    await reload();
    assert.equal(await active.getAttribute('data-cue'),'0');
  }
  await page.evaluate(() => sessionStorage.deny = 'yes');
  await reload();
  await page.tap('#forward');
  await open();
  assert.match(await page.innerText('#historyNote'),/无法保存/);
  assert.equal(await page.locator('#historyList section').count(),1);
  assert.deepEqual(errors,[]);
  console.log('PASS: system speech boundaries, invalid data, changed tracks and storage disabled');
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome',args:['--mute-audio','--disable-dev-shm-usage']});
  try { await test(browser); } finally { await browser.close(); }
})().catch(e => {console.error(e);process.exitCode=1;});
