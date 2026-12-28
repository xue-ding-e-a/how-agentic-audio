// Offline touch regression on a long chapter. No service, audio or API key needed.
const assert = require('node:assert/strict');
const path = require('node:path');
const parked = require('./tests/parked.cjs');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');

async function check(browser, width, height, reduced) {
  const page = await browser.newPage({viewport:{width,height}, hasTouch:true, isMobile:true,
    reducedMotion:reduced ? 'reduce' : 'no-preference'});
  const errors = [];
  page.setDefaultTimeout(6000);
  page.on('pageerror', e => errors.push(e.message));
  await page.route('**/*', route => {
    if (route.request().url().startsWith('https://reader.test/book-art/')) return route.fulfill({path:path.join(__dirname,'../book-art',path.basename(route.request().url()))});
    if (route.request().url() === 'https://reader.test/') return route.fulfill({
      path:path.join(__dirname,'pages/index.html'), contentType:'text/html; charset=utf-8'
    });
    errors.push(route.request().url());
    return route.abort();
  });
  await page.addInitScript(() => {
    localStorage.readerModel = '2';
    localStorage.howAiAudio = '[6,0,"1"]';
    Object.defineProperty(window, 'speechSynthesis', {value:{cancel(){}, speak(u){window.spoken = u;}}});
    window.SpeechSynthesisUtterance = class {constructor(text){this.text = text;}};
  });
  await page.goto('https://reader.test/');
  const session = await page.context().newCDPSession(page);
  const pages = page.locator('#pages'), drawer = page.locator('#catalogDrawer');
  await parked(drawer);
  await parked(page.locator('#playbackDrawer'));
  await page.waitForFunction(() => {
    const rect = document.querySelector('#chapters [aria-current]').getBoundingClientRect();
    const list = document.querySelector('#catalogDrawer .drawerBody').getBoundingClientRect();
    return rect.top >= list.top && rect.bottom <= list.bottom && document.querySelector('#paragraphs.measured > p[data-prose]');
  });
  assert.ok(await page.evaluate(() => {
    const text = document.getElementById('paragraphs');
    const tops = () => Array.from(text.children, row => row.getBoundingClientRect().top);
    const before = tops();
    text.classList.remove('measured');
    const full = tops();
    text.classList.add('measured');
    return before.every((y,i) => Math.abs(y-full[i]) < .5);
  }), 'skipping offscreen prose preserves the positions of every block');
  const dockStyle = () => page.locator('#dock').evaluate(el => {
    const style = getComputedStyle(el);
    return [style.backgroundColor,style.backdropFilter,style.opacity,style.boxShadow,style.borderRadius];
  });
  const restingDock = await dockStyle();
  const toolbarGlass = () => page.locator('#toolbar').evaluate(el => {
    const s = getComputedStyle(el,'::before');
    return [s.backgroundColor,s.backdropFilter];
  });
  const restingToolbar = await toolbarGlass();
  const bars = hidden => page.waitForFunction(hidden => ['toolbar','dock'].every(id => {
    const bar = document.getElementById(id), style = getComputedStyle(bar);
    if (bar.inert !== hidden || style.opacity !== '1' || style.visibility !== (hidden ? 'hidden' : 'visible')) return false;
    if (bar.getAnimations().some(a=>a.transitionProperty==='transform')) return false;
    const box = bar.getBoundingClientRect(), frame = document.getElementById('pages').getBoundingClientRect();
    if (hidden) return id === 'toolbar' ? box.bottom <= frame.top : box.top >= frame.bottom;
    return Math.abs(box.top - frame.top - bar.offsetTop) < 1;
  }), hidden);
  const touch = (type,x,y,timestamp) => session.send('Input.dispatchTouchEvent', {
    type, timestamp, touchPoints:x === undefined ? [] : [{x,y}]
  });
  const reader = await pages.boundingBox();
  assert.ok(await pages.locator('button').count() > 50);
  const y = reader.y + reader.height / 2;
  const waitOpen = () => page.waitForFunction(() => {
    const el = document.querySelector('#catalogDrawer:modal');
    return el && !el.getAnimations().length && el.getBoundingClientRect().left === 0;
  });
  // Move across neighboring controls and check the moving edge at each step.
  async function swipeFrom(selector, id, opening, distance = 90) {
    const panel = page.locator('#'+id), sign = id === 'catalogDrawer' ? 1 : -1;
    const {x,y} = await page.locator(selector).evaluate(el => {
      const r = el.getBoundingClientRect();
      const gap = el.id === 'toolbar';
      const x = Math.round(gap ? document.getElementById('openCatalog').getBoundingClientRect().right+10 : r.left+r.width/2);
      const y = Math.round(r.top+r.height/2), hit = document.elementFromPoint(x,y);
      if (gap ? hit !== el : !el.contains(hit)) throw Error('missed '+el.id);
      return {x,y};
    });
    const direction = opening ? sign : -sign;
    let t = Date.now()/1000;
    await touch('touchStart',x,y,t);
    for (const fraction of [.55,.8,1]) {
      const d = Math.round(distance*fraction);
      await touch('touchMove',x+direction*d,y,t+=.016);
      await page.waitForFunction(({id,sign,d,opening}) => {
        const el = document.getElementById(id), r = el.getBoundingClientRect();
        const exposed = sign === 1 ? r.right : innerWidth-r.left;
        return el.checkVisibility({visibilityProperty:true}) && Math.abs(exposed-(opening ? d : r.width-d)) < 2;
      }, {id,sign,d,opening});
    }
    if (opening) assert.ok(await panel.evaluate(el=>el.inert && !el.open),'preview must not move focus');
    assert.deepEqual(await toolbarGlass(),restingToolbar,'toolbar glass during drag');
    await touch('touchEnd',undefined,undefined,t+.008);
    await page.waitForFunction(({id,opening}) => {
      const el = document.getElementById(id);
      return el.inert !== opening && el.hasAttribute('data-parked') !== opening && el.matches(':modal') === opening && !el.getAnimations().length;
    }, {id,opening});
  }
  // Scrub the actual compositor timeline, independent of the test device's FPS.
  async function checkSlide(name, opening) {
    const result = await page.evaluate(({name,opening}) => {
      const sheet = document.getElementById(name.toLowerCase()+'Drawer');
      const reader = document.querySelector('.reader'), shade = document.getElementById('drawerShade');
      document.getElementById((opening ? 'open' : 'close') + name).click();
      const presenting = !sheet.open && sheet.hasAttribute('data-presenting') && getComputedStyle(shade).pointerEvents === 'auto';
      const animations = [sheet,reader,shade].map(el=>el.getAnimations()[0]);
      const duration = animations[0].effect.getTiming().duration;
      const samples = [0,16.67,50,duration/2,duration*.68,duration*.85,duration].map(time=>{
        for (const a of animations) { a.pause(); a.currentTime=time; }
        const x = el=>new DOMMatrixReadOnly(getComputedStyle(el).transform).m41;
        const width = sheet.offsetWidth, rect = sheet.getBoundingClientRect();
        const gap = name==='Catalog' ? rect.left : innerWidth-rect.right;
        return [1-Math.abs(x(sheet))/width, Math.abs(x(reader))/(width*.14), +getComputedStyle(shade).opacity,rect.width-width,gap];
      });
      const dock = getComputedStyle(document.getElementById('dock'));
      const toolbar = getComputedStyle(document.getElementById('toolbar'),'::before');
      const glass = [dock.backgroundColor,dock.backdropFilter];
      const header = [toolbar.backgroundColor,toolbar.backdropFilter];
      for (const a of animations) a.finish();
      return {samples,duration,glass,header,presenting};
    }, {name,opening});
    assert.deepEqual(result.glass,restingDock.slice(0,2),'player glass during drawer animation');
    assert.deepEqual(result.header,restingToolbar,'toolbar glass during drawer animation');
    assert.equal(result.presenting,opening,'pointer opening must not synchronously make the chapter inert');
    assert.equal(result.duration, opening ? 320 : 240);
    const progress = result.samples.map(([x,drift,tint,stretch,gap])=>{
      assert.ok(Math.abs(x-drift)<.002 && Math.abs(x-tint)<.002,'panel, background and shade stay in sync');
      assert.ok(gap<.1 && Math.abs(stretch)<.1,'no exposed edge or stretching');
      return opening ? x : 1-x;
    });
    assert.ok(progress[1] > .08 && progress[1] < .21 && progress[3] > .8 && progress[3] < .93,
      `gradual deceleration without a stalled second half: ${progress}`);
    assert.ok(progress.at(-1) > .999 && progress.every((p,i)=>!i || p >= progress[i-1]),'background does not bounce');
    await page.waitForFunction(({name,opening})=>{
      const el=document.getElementById(name.toLowerCase()+'Drawer');
      return el.open===opening && !el.getAnimations().length && !el.hasAttribute('data-presenting');
    },{name,opening});
    if (opening) assert.equal(await page.evaluate(()=>document.activeElement.id),'close'+name);
  }
  async function pullPastEdge(name) {
    const sign = name==='Catalog' ? 1 : -1;
    const x = sign===1 ? 80 : width-80;
    const sheet = page.locator('#'+name.toLowerCase()+'Drawer');
    const before = await sheet.boundingBox();
    await touch('touchStart',x,32);
    for (const d of [24,65,120]) await touch('touchMove',x+sign*d,32);
    assert.deepEqual(await sheet.boundingBox(),before,`${name} stays anchored without stretching`);
    await touch('touchEnd');
    await sheet.evaluate(el=>Promise.all(el.getAnimations().map(a=>a.finished)));
    assert.deepEqual(await sheet.boundingBox(),before);
  }
  // Reference motion: a 320px panel dragged 120px at 800px/s. Check the
  // actual browser animation and interrupt it at 100ms with the opposite drag.
  async function checkFling(sign, inputHz) {
    const id = sign===1 ? 'catalogDrawer' : 'playbackDrawer';
    const result = await page.evaluate(({id,sign,inputHz})=>{
      const sheet = document.getElementById(id), surface = document.getElementById('pages');
      const send = (el,type,time,distance)=>{
        const event = new Event(type,{bubbles:true,cancelable:true});
        const point = {clientX:innerWidth/2+sign*distance,clientY:150};
        Object.defineProperties(event, {timeStamp:{value:time},
          touches:{value:type==='touchend'?[]:[point]},changedTouches:{value:[point]}});
        el.dispatchEvent(event);
      };
      const edge = ()=>{
        const r = sheet.getBoundingClientRect();
        return sign===1 ? r.right : innerWidth-r.left;
      };
      send(surface,'touchstart',0,0);
      const moves = Math.round(.15*inputHz);
      for(let i=1;i<=moves;i++) send(surface,'touchmove',150*i/moves,120*i/moves);
      send(surface,'touchend',150,120);
      const slide = sheet.getAnimations()[0];
      const duration = slide.effect.getTiming().duration;
      const counts = [sheet,document.querySelector('.reader'),document.getElementById('drawerShade')].map(el=>{
        const effect = el.getAnimations()[0].effect;
        return effect.getKeyframes().length-1;
      });
      slide.pause();
      const samples = [0,50,100,150,200,250,300,350].map(t=>{slide.currentTime=t;return edge()});
      slide.currentTime=100;
      send(sheet,'touchstart',250,120);
      const stillRunning = sheet.getAnimations().includes(slide);
      send(sheet,'touchmove',260,110);
      const delta = samples[2]-edge();
      send(sheet,'touchmove',270,100);
      send(sheet,'touchend',270,100);
      return {samples,delta,stillRunning,counts,duration};
    },{id,sign,inputHz});
    const expectedCount = Math.round(result.duration*240/1000);
    assert.ok(result.counts.every(count=>count===expectedCount),'FPS selection must not change the spring resolution');
    const expected = [105,159.5,215.9,259.7,288.9,306.3,315.5,320];
    // Same spring progress as the reference, without its 24px off-screen gutter.
    assert.ok(result.samples.every((x,i)=>Math.abs(x-(expected[i]+24)*320/344)<.5), `${id}: ${result.samples}`);
    assert.ok(result.stillRunning && Math.abs(result.delta-10)<.1,'take over only on drag, without a jump');
    await parked(page.locator('#'+id));
    return result.duration;
  }
  // Explicit input timestamps separate the finger's speed from test-runner load.
  async function release(opening, distances, pauseMs, expected) {
    const start = opening ? reader.x + 32 : 245, row = opening ? y : 30;
    let t = Date.now()/1000;
    await touch('touchStart', start, row, t);
    for (const distance of distances) {
      t += .016;
      await touch('touchMove', start + (opening ? distance : -distance), row, t);
    }
    await touch('touchEnd', undefined, undefined, t + pauseMs/1000);
    if (expected) await waitOpen();
    else await parked(drawer);
    const shift = await page.locator('.reader').evaluate(el => {
      const transform = getComputedStyle(el).transform;
      return transform === 'none' ? 0 : new DOMMatrixReadOnly(transform).m41;
    });
    const width = await drawer.evaluate(el=>el.offsetWidth);
    assert.ok(Math.abs(shift - (expected && !reduced ? width*.14 : 0)) < 1);
    assert.equal(await page.getAttribute('#openCatalog','aria-expanded'),String(expected));
  }
  async function drag(opening, cancel) {
    // Use the drawer header, not the player sliders or a picker.
    const start = opening ? reader.x + 32 : 220;
    const row = opening ? y : 30;
    let t = Date.now()/1000;
    await touch('touchStart',start,row,t);
    for (const distance of [30,65,105,145]) {
      t += distance === 145 ? .055 : .016; // a slower frame before release
      await touch('touchMove',start + (opening ? distance : -distance),row,t);
      if (distance === 105) assert.deepEqual(await dockStyle(),restingDock,'player during catalog drag');
      if (!reduced && distance === 105) {
        await page.waitForFunction(opening => {
          const el = document.getElementById('catalogDrawer');
          const r = el.getBoundingClientRect();
          return el.checkVisibility({visibilityProperty:true}) && Math.abs((opening ? r.right : -r.left) - 105) < 2;
        },opening);
      }
    }
    await touch(cancel ? 'touchCancel' : 'touchEnd', undefined, undefined, t+.010);
    if (opening !== cancel) await waitOpen();
    else await parked(drawer);
    assert.equal(await drawer.evaluate(el=>el.style.transform),'');
    assert.deepEqual(await dockStyle(),restingDock,'player after catalog drag');
  }
  // Text toggles both overlays without seeking; their old hit areas become readable.
  const position = () => pages.evaluate(el=>el.scrollTop);
  const initial = await position();
  const cue = pages.locator('.reading-cue').first();
  const play = await page.locator('#play').boundingBox();
  // Sample the actual transition, not just its final off-screen position.
  await page.evaluate(() => {
    window.slides = [];
    const dock = document.querySelector('#dock');
    document.querySelector('#pages').addEventListener('click', () => {
      const click = performance.now();
      const observer = new MutationObserver(() => {
        window.tapDelay = performance.now() - click;
        observer.disconnect();
      });
      observer.observe(dock, {attributes:true,attributeFilter:['inert']});
    }, {capture:true,once:true});
    document.addEventListener('transitionstart', e => {
      if (e.propertyName !== 'transform' || !e.target.matches('#toolbar,#dock')) return;
      const bar = e.target, style = getComputedStyle(bar);
      window.slides.push([bar.id, bar.inert, style.opacity, style.visibility]);
    });
  });
  await cue.tap();
  await bars(true);
  const delay = await page.evaluate(()=>window.tapDelay);
  assert.ok(delay < 240, `single tap waited ${delay}ms for a double tap`);
  assert.equal(await position(),initial);
  assert.equal(await page.evaluate(()=>!!window.spoken),false);
  await page.touchscreen.tap(play.x+play.width/2,play.y+play.height/2);
  await bars(false);
  const slides = await page.evaluate(()=>window.slides);
  assert.deepEqual(slides.sort(), reduced ? [] : ['toolbar','dock'].flatMap(id =>
    [true,false].map(hidden => [id,hidden,'1','visible'])).sort());
  assert.equal(await page.evaluate(()=>!!window.spoken),false);
  const tapMargin = () => page.touchscreen.tap(reader.x+10,y);
  if (!reduced) {
    // Reverse both bars in mid-flight; neither should reset to an endpoint.
    await tapMargin();
    const reversal = await page.evaluate(() => {
      const bars = ['toolbar','dock'].map(id=>document.getElementById(id));
      const positions = () => bars.map(bar=>bar.getBoundingClientRect().top - bar.offsetTop);
      for (const bar of bars) {
        const slide = bar.getAnimations().find(a=>a.transitionProperty==='transform');
        slide.pause();
        slide.currentTime = slide.effect.getTiming().duration/2;
      }
      const before = positions();
      document.querySelector('#pages').dispatchEvent(new MouseEvent('click',{bubbles:true,detail:1}));
      return {before,after:positions()};
    });
    assert.ok(reversal.before[0] < 0 && reversal.before[1] > 0);
    reversal.before.forEach((v,i)=>assert.ok(Math.abs(reversal.after[i]-v)<1));
    await bars(false);
    for (const name of ['Catalog','Playback']) {
      await checkSlide(name,true);
      await checkSlide(name,false);
      const id = '#'+name.toLowerCase()+'Drawer';
      await page.evaluate(name=>{
        document.getElementById('open'+name).click();
        const panel = document.getElementById(name.toLowerCase()+'Drawer');
        const slide = panel.getAnimations()[0];
        slide.pause(); slide.currentTime = 100;
      },name);
      if (name === 'Catalog') await page.keyboard.press('Escape');
      else await page.touchscreen.tap(12,120);
      await parked(page.locator(id));
      assert.equal(await page.getAttribute('#open'+name,'aria-expanded'),'false');
    }
    if (width >= 376) {
      for (const inputHz of [60,120,240]) {
        await checkFling(1,inputHz);
        await checkFling(-1,inputHz);
      }
      const duration = await checkFling(1,240);
      await page.tap('#typeSettings');
      await page.tap('#motionOptions summary');
      await page.tap('[data-fps="165"]');
      assert.equal(await page.textContent('#motionValue'),'上限 165 FPS');
      await page.tap('#closePrefs');
      await page.waitForSelector('#preferences',{state:'hidden'});
      assert.equal(await checkFling(1,240),duration);
      await page.tap('#typeSettings');
      await page.locator('#motionRate').fill('187');
      assert.equal(await page.evaluate(()=>localStorage.readerMotionFPS),'187');
      await page.tap('[data-fps="30"]');
      await page.waitForFunction(()=>document.getElementById('motionReading').textContent.includes('FPS'));
      assert.ok(await page.evaluate(()=>parseInt(document.getElementById('motionReading').textContent.match(/\d+/)[0]) <= 31));
      await page.tap('#closePrefs');
      await page.waitForSelector('#preferences',{state:'hidden'});
      // Count actual changes of the drawer position, not keyframe descriptions.
      const updates = await page.evaluate(async()=>{
        const panel = document.querySelector('#playbackDrawer');
        document.getElementById('openPlayback').click();
        const positions = new Set();
        for (let i=0;!panel.open && i<120;i++) {
          await new Promise(requestAnimationFrame);
          positions.add(panel.getBoundingClientRect().left);
        }
        return {open:panel.open,count:positions.size};
      });
      assert.ok(updates.open && updates.count>1 && updates.count<=12,JSON.stringify(updates));
      await page.tap('#closePlayback');
      await parked(page.locator('#playbackDrawer'));
      await page.tap('#typeSettings');
      await page.tap('[data-fps="0"]');
      await page.tap('#closePrefs');
      await page.waitForSelector('#preferences',{state:'hidden'});
      assert.equal(await checkFling(1,240),duration);
      console.log('PASS: 60/120/240 Hz input, 30 FPS frame cap, 165/187 FPS preferences and native mode');
    }
  }
  await tapMargin();
  await bars(true);
  await drag(true,true);
  await bars(true);
  await tapMargin();
  await bars(false);
  await page.evaluate(()=>{
    window.buttonClicks = [];
    document.addEventListener('click',e=>buttonClicks.push(e.target.id),true);
  });
  // Exercise the gap, title and both ends over scrolled content, not just the cover.
  await pages.evaluate(el=>{el.scrollTop=500;});
  await page.waitForSelector('#toolbar.solid');
  for (const from of ['#toolbar','#openCatalog','#brand']) {
    await swipeFrom(from,'catalogDrawer',true);
    await swipeFrom('#closeCatalog','catalogDrawer',false);
  }
  for (const from of ['#brand','#typeSettings','#openPlayback']) {
    await swipeFrom(from,'playbackDrawer',true);
    await swipeFrom('#closePlayback','playbackDrawer',false,32);
  }
  assert.equal(await position(),500,'swiping the title must not jump to the cover');
  await pages.evaluate((el,top)=>{el.scrollTop=top;},initial);
  if (height > 700) {
    await swipeFrom('#play','catalogDrawer',true,128);
    await swipeFrom('#chapters [aria-current=true]','catalogDrawer',false);
    await swipeFrom('#typeSettings','playbackDrawer',true);
    await swipeFrom('#model','playbackDrawer',false);
    await swipeFrom('#forward','playbackDrawer',true,128);
    await swipeFrom('#rate','playbackDrawer',false,48);
  }
  assert.deepEqual(await page.evaluate(()=>buttonClicks), [], 'no tap on release');
  assert.equal(await page.inputValue('#scrubber'),'0');
  assert.equal(await page.isChecked('#autoFollow'),true);
  assert.equal(await position(),initial);
  await drag(true,false);
  await pullPastEdge('Catalog');
  await drag(false,true);
  await drag(false,false);
  await release(true,[10,18,28],100,false); // short pull, held before release
  await release(true,[10,18,28],8,true);    // same distance, flick
  await release(false,[12,20,30],8,false);
  await release(true,[40,95,160,210,175,122],8,false); // reverse in one stroke
  const playback = page.locator('#playbackDrawer');
  async function rightGesture(opening, distances, hold, expected) {
    const x = width - (opening ? 52 : 236), row = opening ? y : 30;
    let stamp = Date.now()/1000;
    await touch('touchStart',x,row,stamp);
    for (const d of distances) {
      stamp += .016;
      await touch('touchMove', x + (opening ? -d : d), row, stamp);
      if (d === 105) assert.deepEqual(await dockStyle(),restingDock,'player during settings drag');
      if (!reduced && d === 105) {
        await page.waitForFunction(opening => {
          const r = document.getElementById('playbackDrawer').getBoundingClientRect();
          return Math.abs((opening ? innerWidth-r.left : r.right-innerWidth)-105)<2;
        }, opening);
      }
    }
    await touch('touchEnd',undefined,undefined,stamp+hold/1000);
    if (expected) await page.waitForFunction(()=>{
      const sheet = document.querySelector('#playbackDrawer:modal');
      return sheet && !sheet.getAnimations().length && Math.abs(sheet.getBoundingClientRect().right-innerWidth)<1;
    });
    else await parked(playback);
    assert.deepEqual(await dockStyle(),restingDock,'player after settings drag');
    await parked(drawer);
    assert.equal(await page.getAttribute('#openPlayback','aria-expanded'),String(expected));
    const shift = await page.locator('.reader').evaluate(el=>new DOMMatrixReadOnly(getComputedStyle(el).transform==='none' ? undefined : getComputedStyle(el).transform).m41);
    const w = await playback.evaluate(el=>el.offsetWidth);
    assert.ok(Math.abs(shift + (expected && !reduced ? w*.14 : 0)) < 1);
  }
  await rightGesture(true,[10,18,28],100,false);
  await rightGesture(true,[10,18,28],8,true);
  await rightGesture(false,[30,65,105,145],8,false);
  await rightGesture(true,[40,95,160,210,175,122],8,false);
  await rightGesture(true,[40,105,200],100,true);
  await pullPastEdge('Playback');
  await page.touchscreen.tap(12,120);
  await parked(playback);
  // A fast opening fling must not consume the first click inside the sheet.
  await release(true,[35,70,105,140,175,210],8,true);
  await page.tap('#closeCatalog');
  await parked(drawer);
  await rightGesture(true,[35,70,110,140,175,210],8,true);
  await page.tap('#closePlayback');
  await parked(playback);
  await release(true,[40,110,200],100,true);            // over half, held
  await page.tap('#closeCatalog');
  await parked(drawer);
  await page.tap('#typeSettings');
  await page.check('#quickSwipe');
  await page.tap('#closePrefs');
  await release(true,[9,18,22],100,true);
  await release(false,[9,18,22],100,false);
  await release(true,[9,18,22],100,true);
  await page.keyboard.press('Escape');
  await parked(drawer);
  await rightGesture(true,[9,18,22],100,true);
  await rightGesture(false,[9,18,22],100,false);
  assert.equal(await page.evaluate(()=>!!window.spoken), false);
  await page.tap('#play');
  await page.waitForFunction(()=>!!window.spoken);
  for (const down of [true,true,false]) {
    await tapMargin();
    await bars(true);
    const before = await position();
    const sign = down ? 1 : -1;
    await pages.evaluate(el=>{
      window.scrollDone = new Promise(done=>el.addEventListener('scrollend',()=>done(true),{once:true}));
    });
    await touch('touchStart',130,y+sign*90);
    for (let i=1;i<=6;i++) await touch('touchMove',130+i*2,y+sign*(90-30*i));
    await touch('touchEnd');
    await page.waitForFunction(()=>window.scrollDone);
    await bars(false);
    assert.ok(((await position())-before)*sign > 0);
    await parked(drawer);
    await parked(playback);
  }
  // Check automatic continuation against the real pan, then explicitly rejoin.
  await pages.evaluate(el=>{el.scrollTop=el.scrollHeight/2;});
  const before = await position();
  await page.evaluate(()=>window.spoken.onend());
  assert.equal(await page.inputValue('#scrubber'),'1');
  assert.equal(await position(),before);
  await page.tap('#locate');
  await page.waitForFunction(y=>document.querySelector('#pages').scrollTop < y,before);
  assert.ok(await position() < before);
  assert.deepEqual(errors, []);
  await page.close();
  console.log(`OK ${width}x${height} ${reduced ? 'reduced' : 'animated'}: both drawers, button swipes, flick, hold, reverse, cancel, toggle bars, swipe to reveal, scroll, follow`);
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome',
    args:['--mute-audio','--disable-dev-shm-usage']});
  try {
    await check(browser,360,770,false);
    await check(browser,740,360,false);
    await check(browser,390,844,true);
  } finally { await browser.close(); }
})();
