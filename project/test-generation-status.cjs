// Run with node test-generation-status.cjs. All requests are mocked, including TTS.
const assert = require('node:assert/strict');
const pick = require('./tests/pick.cjs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');

async function checkLayout(page) {
  const sizes = [[320,568],[360,740],[375,667],[390,844],[430,932],[440,710],[441,668],
    [481,320],[510,320],[521,720],[540,320],[568,320],[640,360],[740,360],[761,768],[844,390],[881,430],[1280,800]];
  for (const [width,height] of sizes) {
    await page.setViewportSize({width,height});
    const issues = await page.evaluate(() => {
      const body = document.querySelector('#playbackDrawer .drawerBody');
      const status = body.querySelector('.voiceOptions #status');
      const meter = body.querySelector('.cacheOptions #generationMeter');
      const label = meter.querySelector('#generationLabel'), progress = meter.querySelector('progress');
      const bytes = meter.querySelector('#generationBytes');
      const part = meter.querySelector('#generationPart');
      const saved = [status.textContent, label.textContent];
      const errors = [];
      label.textContent = '第 10 章 · 已生成 35/70';
      bytes.hidden = false;
      bytes.textContent = '加载速率 1023.9 KB/s';
      part.textContent = '本段 100%';
      for (const msg of ['','本段待生成','连续生成中','限流，等待重试','请先设置有效的 API 密钥']) {
        status.textContent = msg;
        if (!msg && status.offsetWidth) errors.push('empty status takes space');
        const title = body.querySelector('#voiceTitle').getBoundingClientRect();
        const message = status.getBoundingClientRect();
        if (msg && ((message.top < title.bottom && message.left < title.right) ||
            message.bottom > body.querySelector('.sounds').getBoundingClientRect().top)) errors.push('status overlap');
        const overlaps = (a,b) => a.right > b.left && a.bottom > b.top;
        if (overlaps(meter.querySelector('h3').getBoundingClientRect(),bytes.getBoundingClientRect()) ||
            overlaps(label.getBoundingClientRect(),part.getBoundingClientRect()) ||
            progress.getBoundingClientRect().top < Math.max(label.getBoundingClientRect().bottom,part.getBoundingClientRect().bottom)) errors.push('chapter label overlap');
        if (body.scrollWidth > body.clientWidth + 1 || meter.scrollWidth > meter.clientWidth + 1 ||
            progress.offsetWidth < 30 || status.offsetHeight > 2 * parseFloat(getComputedStyle(status).lineHeight) + 1) {
          errors.push(msg);
        }
      }
      [status.textContent, label.textContent] = saved;
      bytes.hidden = true;
      bytes.textContent = '';
      part.textContent = '';
      return errors;
    });
    assert.deepEqual(issues, [], `${width}×${height}: ${issues}`);
  }
  console.log('OK: generation bar at', sizes.length, 'viewport sizes');
}

async function checkPlayer(browser) {
  const page = await browser.newPage({viewport:{width:375,height:667}, isMobile:true, reducedMotion:'reduce'});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = 'http://127.0.0.1:17629';
  const audio = {path:path.join(__dirname,'pages/0-0-0.mp3'), contentType:'audio/mpeg'};
  let finish, fail = false, save;
  const held = new Promise(resolve => { finish = resolve; });
  const filling = new Promise(resolve => { save = resolve; });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    assert.equal(url.origin, origin);
    if (url.pathname === '/') return route.fulfill({path:path.join(__dirname,'desktop-version.html'), contentType:'text/html; charset=utf-8'});
    if (url.pathname.startsWith('/progress/')) return route.fulfill({json:{ready:[],blocked:0}});
    if (url.pathname.startsWith('/tts/')) {
      if (fail) return route.fulfill({status:401});
      await held;
      return route.fulfill({...audio, headers:{'X-Cache':'MISS'}});
    }
    if (url.pathname.startsWith('/listen/')) {
      await filling;
      return route.fulfill({contentType:'application/x-ndjson', body:'{"saved":3}\n{"saved":3}\n{"retry":429}\n{"error":402}\n'});
    }
    if (url.pathname.startsWith('/cached/') || url.pathname.endsWith('.mp3')) return route.fulfill(audio);
    errors.push(url.pathname);
    await route.abort();
  });
  await page.goto(origin);
  const verify = async (phase, text, value) => {
    await page.waitForSelector(`#status[data-phase=${phase}]`, {state:'attached'});
    assert.match(await page.innerText('#status'), text);
    assert.deepEqual(await page.locator('#generationProgress').evaluate(p => [p.value,p.max]), [value,5]);
    assert.equal(await page.innerText('#generationLabel'), `前言 · 已生成 ${value}/5`);
  };
  await page.click('#openPlayback');
  await verify('busy', /连续生成中/, 2);
  await checkLayout(page);
  await page.setViewportSize({width:375,height:667});
  await page.uncheck('#autoCache');
  await verify('ready', /已就绪/, 2);
  await page.click('#closePlayback');
  await page.click('#forward');
  await page.click('#forward');
  await verify('idle', /待生成/, 2);
  await page.click('#play');
  await verify('busy', /生成中/, 2);
  await page.click('#openPlayback');
  await page.check('#autoCache');
  await page.click('#closePlayback');
  finish();
  await page.waitForSelector('#play[data-state=playing]');
  await page.waitForFunction(() => document.getElementById('generationProgress').value === 3);
  await verify('busy', /^连续生成中$/, 3);
  assert.match(await page.innerText('#play'), /暂停/);
  assert.equal(await page.getAttribute('#paragraphs .on','data-part'), '2');
  await page.click('#play');
  assert.match(await page.innerText('#play'), /播放/);
  await verify('busy', /^连续生成中$/, 3);
  save();
  await verify('error', /^请检查接口余额$/, 4);
  await page.click('#openPlayback');
  await page.uncheck('#autoCache');
  assert.ok(await page.isHidden('#status'));
  await page.click('#closePlayback');
  await page.click('#play');
  await page.waitForSelector('#play[data-state=playing]');
  assert.equal(await page.textContent('#status'), '');
  await page.click('#play');
  assert.equal(await page.textContent('#status'), '');
  await pick(page,'model','1');
  await verify('idle', /待生成/, 1);
  fail = true;
  await page.click('#play');
  await verify('error', /密钥/, 1);
  await page.click('#openPlayback');
  await pick(page,'model','2');
  assert.equal(await page.isVisible('#generationMeter'), false);
  assert.match(await page.innerText('#status'), /浏览器/);
  assert.deepEqual(errors, []);
  console.log('OK: bundled samples, generation, queue, pause, model change, error, browser voice');
}

async function checkChapters(browser) {
  const page = await browser.newPage({viewport:{width:360,height:740}, isMobile:true});
  page.setDefaultTimeout(6000);
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  const origin = 'http://127.0.0.1:17629/';
  const html = require('node:fs').readFileSync(path.join(__dirname,'desktop-version.html'),'utf8');
  const book = JSON.parse(html.split(' book=')[1].split(';\nlet c=')[0]);
  const ids = book.flatMap(ch => ch.parts.map(() => ch.id));
  const first = ids.lastIndexOf('chapter01'), second = ids.indexOf('chapter02');
  const intro = ids.indexOf('part02'), fifth = ids.indexOf('chapter05'), last = ids.length - 1;
  const gaps = [first, second, second+1, intro, fifth, last];
  const ready = ids.map((_,i) => i).filter(i => !gaps.includes(i));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url.startsWith(origin+'book-art/')) return route.fulfill({path:path.join(__dirname,'../book-art',path.basename(url))});
    if (url === origin) return route.fulfill({body:html,contentType:'text/html; charset=utf-8'});
    if (url.startsWith(origin+'progress/')) return route.fulfill({json:{ready}});
    if (/\/(cached|tts)\/0\/1\/[01]\//.test(url)) return route.fulfill({path:path.join(__dirname,'pages/0-0-0.mp3'),contentType:'audio/mpeg'});
    errors.push(url);
    return route.abort();
  });
  // A nearly cached book, including entire chapters the queue must skip.
  await page.addInitScript(() => {
    localStorage.setItem('howAiAudio', '[1,0,1]');
    const fetch = window.fetch;
    window.fetch = async (url, options) => {
      if (url.includes('/listen/')) return new Response(new ReadableStream({start(controller) {
        window.send = event => {
          controller.enqueue(new TextEncoder().encode(JSON.stringify(event) + '\n'));
          if (event.done) controller.close();
        };
      }}));
      return fetch(url, options);
    };
  });
  await page.goto(origin);
  await page.waitForFunction(() => !!window.send);
  const send = event => page.evaluate(e => window.send(e), event);
  const verify = async (name, count, total, receiving = false) => {
    await page.waitForFunction(([label,active]) => {
      const speed = document.querySelector('#generationBytes');
      return document.querySelector('#generationLabel').textContent === label &&
        (active ? /^加载速率 [\d.]+ [KM]?B\/s$/.test(speed.textContent) : speed.hidden && !speed.textContent);
    }, [`${name} · 已生成 ${count}/${total}`, receiving]);
    assert.deepEqual(await page.locator('#generationProgress').evaluate(p => [p.value,p.max,p.getAttribute('aria-label')]),
      [count,total,`${name}音频生成进度`]);
    assert.match(await page.innerText('h1'), /^第 1 章/);
    assert.equal(await page.getAttribute('#paragraphs .on','data-part'), '0');
  };
  await verify('第 1 章',33,34);
  await page.click('#play');
  await page.waitForSelector('#play[data-state=playing]');
  await send({index:first,received:2048});
  await verify('第 1 章',33,34,true);
  await send({saved:first});
  await verify('第 2 章',48,50);
  assert.equal(await page.innerText('#chapterPercent'),'100%');
  assert.equal(await page.getAttribute('#play','data-state'),'playing');
  await page.click('#play');
  await send({index:second,received:0});
  await send({index:second,received:1024});
  await verify('第 2 章',48,50,true);
  await send({retry:429});
  await verify('第 2 章',48,50);
  await send({index:second,received:4096});
  await verify('第 2 章',48,50,true);
  await send({saved:second});
  await verify('第 2 章',49,50);
  await send({saved:second+1});
  await verify('下篇导读',4,5);
  await send({saved:intro});
  await verify('第 5 章',69,70);
  await send({saved:fifth});
  await verify('第 10 章',60,61);
  await send({saved:last});
  await send({done:true});
  await page.click('#openPlayback');
  await page.waitForSelector('#status[data-phase=ready]');
  await verify('第 10 章',61,61);
  assert.equal(await page.innerText('#status'), '全书已缓存');
  assert.deepEqual(errors, []);
  await page.close();
  console.log('OK: automatic chapter progress, partial cache, retry, skip, interlude and completion without moving playback');
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--mute-audio','--disable-dev-shm-usage']});
  try { await checkPlayer(browser); await checkChapters(browser); } finally { await browser.close(); }
})();
