// Exercise the built reader without a server, credentials or any synthesis.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const {book} = require('./test-book.cjs');
const origin = 'http://127.0.0.1:17629/';

async function check(browser) {
  const page = await browser.newPage({viewport:{width:390,height:810},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  page.setDefaultTimeout(9000);
  const errors = [], requests = [];
  let release;
  const delayed = new Promise(resolve=>{release=resolve;});
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',async route=>{
    const url = route.request().url();
    if (url === origin) return route.fulfill({path:path.join(__dirname,'pages/index.html'),contentType:'text/html;charset=utf-8'});
    if (url.startsWith(origin+'book-art/')) return route.fulfill({status:204});
    if (url.startsWith(origin+'progress/')) return route.fulfill({json:{ready:[]}});
    if (url === origin+'0-0-1.mp3' || url.startsWith(origin+'tts/0/0/3/')) {
      requests.push(url);
      if (!url.endsWith('.mp3')) await delayed;
      return route.fulfill({path:path.join(__dirname,'pages/0-0-1.mp3'),contentType:'audio/mpeg',
        headers:{'X-Cache':url.endsWith('.mp3')?'HIT':'MISS'}});
    }
    errors.push(url);
    return route.abort();
  });
  await page.addInitScript(()=>{
    localStorage.readerModel ||= '2';
    localStorage.readerAutoCache = 'off';
    window.Audio = class extends Audio { constructor(){super();window.recording=this;} };
    window.SpeechSynthesisUtterance = class { constructor(text){this.text=text;} };
    window.calls = [];
    Object.defineProperty(window,'speechSynthesis',{value:{cancel(){},speak(u){calls.push(u);u.onstart();}}});
  });
  await page.goto(origin);
  const active = page.locator('#paragraphs .on');
  const at = line => page.locator(`p[data-line="${line}"] [data-part]`).first();
  const cueAt = (line,index) => at(line).locator('[data-cue]').nth(index);
  const doubleTap = async node => {
    const [x,y] = await node.evaluate(el=>{
      el.scrollIntoView({block:'center'});
      const rect = [...el.getClientRects()].sort((a,b)=>b.width-a.width)[0];
      return [rect.left+rect.width/2,rect.top+rect.height/2];
    });
    await page.touchscreen.tap(x,y);
    await page.touchscreen.tap(x,y);
  };
  const count = () => page.evaluate(()=>calls.length);
  const midpoint = node => node.evaluate(el=>{
    el.scrollIntoView({block:'center'});
    const r = el.getBoundingClientRect();
    return {x:r.left+18,y:r.top+14};
  });
  // Real touch coordinates, not a synthetic double-click on the whole owner.
  await doubleTap(cueAt(3,1));
  const second = '大语言模型带来了新的软件开发方式。';
  assert.equal(await page.locator('.reading-cue').textContent(),second);
  assert.equal(await page.evaluate(()=>calls.at(-1).text),book[0].parts[0].s.slice('过去几年，'.length));
  const later = '究竟由哪些机制共同构成，';
  const laterCue = at(7).getByText(later,{exact:true});
  await doubleTap(laterCue);
  assert.equal(await page.locator('.reading-cue').textContent(),later);
  assert.equal(await page.evaluate(()=>calls.at(-1).text),book[0].parts[1].s.slice(book[0].parts[1].s.indexOf(later)));
  await page.reload();
  assert.equal(await page.locator('.reading-cue').textContent(),later,'restore the tapped cue, not the paragraph');
  const {x,y} = await midpoint(at(7));
  await page.touchscreen.tap(x,y);
  assert.equal(await count(),0,'one tap must not start playback');
  // Even a second tap after the bars have started moving must pair normally.
  await page.waitForFunction(()=>document.getElementById('dock').inert);
  await page.touchscreen.tap(x+4,y+2);
  assert.equal(await count(),1,'two touch taps must start only once');
  assert.equal(await page.locator('#dock').evaluate(el=>el.inert),false,'double tap restores the bar state');
  assert.equal(await active.getAttribute('data-offset'),'110');
  assert.equal(await page.evaluate(()=>calls[0].text),book[0].parts[1].s.slice(110));
  await page.evaluate(()=>calls[0].onboundary({charIndex:calls[0].text.indexOf('框架 API')}));
  assert.equal(await active.getAttribute('data-offset'),'194');
  await at(3).click();
  await at(5).tap();
  assert.equal(await count(),1,'single clicks while playing must not seek');
  assert.equal(await active.getAttribute('data-offset'),'194');
  await page.click('#play');
  await at(7).click();
  assert.equal(await count(),1,'single click when paused must not start playback');
  await page.locator('li strong').first().dblclick();
  assert.equal(await count(),2);
  assert.equal(await active.getAttribute('data-offset'),'228');
  await page.keyboard.press('Enter');
  assert.equal(await count(),3);
  await page.reload();
  assert.equal(await active.getAttribute('data-offset'),'228','restore paragraph inside the recording');
  assert.equal(await count(),0);
  const marker = await midpoint(at(7));
  await page.touchscreen.tap(marker.x,marker.y);
  const next = await midpoint(at(9));
  await page.touchscreen.tap(next.x,next.y);
  assert.equal(await count(),0,'two different paragraphs are not a double tap');
  await page.evaluate(()=>document.querySelector('#chapters').children[2].click());
  const linked = page.locator('.link-only').first();
  const pad = await linked.evaluate(el=>{
    el.scrollIntoView({block:'center'});
    const r = el.getBoundingClientRect();
    return {x:r.right-20,y:r.top+14};
  });
  await page.touchscreen.tap(pad.x,pad.y);
  await page.touchscreen.tap(pad.x,pad.y);
  assert.equal(await count(),1,'a link-only paragraph needs a touch target outside the link');
  assert(await linked.evaluate(el=>el.classList.contains('on')));

  // Cover all owners: headings, list items, table cells, split paragraphs,
  // citations and text nested inside emphasis. Also check the original DOM.
  let total = 0, midTrack = 0, shortCues = 0;
  for (const [i,chapter] of book.entries()) {
    const result = await page.evaluate(({i,parts})=>{
      document.querySelector('#chapters').children[i].click();
      const root = document.getElementById('paragraphs'), before = root.textContent;
      const targets = [...root.querySelectorAll('[data-part]')];
      const fire = (el,type) => el.dispatchEvent(new MouseEvent(type,{bubbles:true,cancelable:true,detail:type==='click'?1:2}));
      for (const el of root.querySelectorAll('a,.citation,video,pre,.references p,.figcaption,.display-equation')) {
        const n = calls.length;
        fire(el,'dblclick');
        if (calls.length!==n) throw Error('Non-narrated content triggered playback');
      }
      let shortCues = 0;
      for (const owner of targets) {
        const {part,offset} = owner.dataset, n = calls.length;
        fire(owner,'click');
        if (calls.length!==n) throw Error('Single click changed playback');
        fire(owner,'dblclick');
        const u = calls.at(-1);
        if (calls.length!==n+1 || u.text!==parts[part].s.slice(+offset)) throw Error(`Wrong speech: ${i}/${part}/${offset}`);
        u.onboundary({charIndex:0});
        if (root.querySelector('.on')!==owner || !owner.querySelector('.reading-cue')) throw Error(`Wrong cue: ${i}/${part}/${offset}`);
        let position = +offset;
        for (const span of owner.querySelectorAll('[data-cue]')) {
          const start = +span.dataset.cue;
          if (start>position || parts[part].s.slice(position,position+span.textContent.length)!==span.textContent) throw Error('Incorrect cue text');
          if (start===position) shortCues++;
          if (!span.closest('a')) {
            fire(span,'dblclick');
            if (calls.at(-1).text!==parts[part].s.slice(start) || !span.classList.contains('reading-cue')) throw Error(`Wrong sub-cue: ${i}/${part}/${start}`);
          }
          position += span.textContent.length;
        }
      }
      if (before!==root.textContent) throw Error('Text changed in chapter '+i);
      return [targets.length,targets.filter(t=>+t.dataset.offset).length,shortCues];
    },{i,parts:chapter.parts});
    total += result[0]; midTrack += result[1]; shortCues += result[2];
  }
  assert.equal(total-midTrack,book.reduce((n,b)=>n+b.parts.length,0));
  assert(midTrack>0);
  assert(shortCues>total);
  console.log('PASS:',total,'blocks, including',midTrack,'inside shared recordings,',shortCues,'cues');

  // Use the bundled preface sample for both a cache hit and a mock live response.
  // Stop before clearing test data: pagehide now checkpoints active playback.
  await page.click('#play');
  await page.evaluate(()=>{localStorage.readerModel='0';localStorage.removeItem('howAiAudio');});
  await page.reload();
  await cueAt(7,0).dblclick();
  await page.waitForFunction(()=>!recording.paused && recording.currentTime>0);
  const time = () => page.evaluate(()=>recording.currentTime);
  assert(await time()>10 && await time()<40);
  assert.equal(await active.getAttribute('data-offset'),'110');
  const firstTime = await time();
  await doubleTap(laterCue);
  await page.waitForFunction(()=>!recording.seeking && !recording.paused);
  assert(await time()>firstTime+2,'same paragraph should seek forward to the selected phrase');
  assert.equal(await page.locator('.reading-cue').textContent(),later);
  await cueAt(9,0).dblclick();
  assert(await time()>30);
  assert.equal(await active.getAttribute('data-offset'),'194');
  await page.click('#play');
  await cueAt(5,0).dblclick();
  await page.waitForFunction(()=>!recording.paused && recording.currentTime<2);
  assert.equal(requests.length,1,'reuse the loaded audio on same-track jumps');
  await cueAt(15,0).dblclick();
  await cueAt(17,0).dblclick();
  assert.equal(await active.getAttribute('data-offset'),'217');
  release();
  await page.waitForFunction(()=>!recording.paused && recording.currentTime>15);
  assert.equal(await active.getAttribute('data-offset'),'217');
  assert.equal(requests.length,2);
  assert.deepEqual(errors,[]);
  console.log('PASS: touch, mouse, keyboard, restoration, sample seeking and uncached jump');
}

(async()=>{
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome',args:['--mute-audio','--disable-dev-shm-usage']});
  try {await check(browser);} finally {await browser.close();}
})().catch(error=>{console.error(error);process.exitCode=1;});
