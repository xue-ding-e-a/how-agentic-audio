// All page requests stay in this mock. It never uses a running phone service.
const assert = require('node:assert/strict');
const pick = require('./tests/pick.cjs');
const fs = require('node:fs');
const { chromium } = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const { voices } = require('./synth.cjs');
const base = 'http://127.0.0.1:17629/';
const audio = fs.readFileSync('elevenlabs-tts-v3.mobile');
const html = fs.readFileSync('pages/index.html', 'utf8');

(async () => {
  const b = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--mute-audio','--disable-dev-shm-usage']});
  try {
    const p = await b.newPage({viewport:{width:320,height:640}, isMobile:true, hasTouch:true});
    p.setDefaultTimeout(9000);
    const errors = [], calls = [];
    p.on('pageerror', error => errors.push(error.message));
    await p.addInitScript(() => {
      const Audio = window.Audio;
      window.Audio = class extends Audio { constructor() { super(); window.testAudio = this; } };
      window.actions = {};
      const register = navigator.mediaSession.setActionHandler.bind(navigator.mediaSession);
      navigator.mediaSession.setActionHandler = (action, fn) => { window.actions[action] = fn; register(action,fn); };
      window.listenSignals = [];
      const fetch = window.fetch;
      window.fetch = (url, options) => {
        if (String(url).includes('/listen/')) {
          window.listenSignals.push(options.signal);
          const stream = new ReadableStream({start(controller) {
            controller.enqueue(new TextEncoder().encode('{"saved":5}\n'));
            options.signal.addEventListener('abort', () => controller.close());
          }});
          return Promise.resolve(new Response(stream));
        }
        return fetch(url, options);
      };
    });
    const alt = voices[0][1][0], normal = voices[0][0][0];
    let block, release, retry = true;
    await p.route('**/*', async route => {
      const url = route.request().url();
      if (url === base) return route.fulfill({body:html,contentType:'text/html;charset=utf-8'});
      assert.ok(url.startsWith(base));
      const path = url.slice(base.length);
      if (/^book-art\/[a-f0-9]{8}\.(png|jpg|svg)$/.test(path)) return route.fulfill({path:'../'+path});
      calls.push(path);
      const [op,m,c,part,id] = path.split('/');
      if (op === 'progress') return route.fulfill({json:{ready:id === normal ? [0,1,2] : []}});
      if (op === 'tts' || op === 'cached' || path.endsWith('.mp3')) {
        if (op === 'tts' && id === alt && part === '0' && retry) {
          retry = false;
          return route.fulfill({status:429});
        }
        if (op === 'tts' && id === alt && part === '3') await new Promise(r => {release = r; block();});
        return route.fulfill({contentType:'audio/mpeg',headers:{'X-Cache':op === 'tts' ? 'MISS' : 'HIT'},body:audio});
      }
      errors.push(path);
      return route.abort();
    });
    await p.goto(base);
    const waitText = (id, text) => p.waitForFunction(([id,text]) => document.getElementById(id).textContent.includes(text), [id,text]);
    const waitPlayer = state => p.waitForSelector(`#play[data-state=${state}]`);
    await waitText('chapterPercent','60%');
    await waitText('status','连续生成中');
    await waitText('bookPercent','0.6%');
    assert.match(await p.innerText('#play'),/播放/);
    await p.click('#openPlayback');
    await p.locator('#playbackDrawer').evaluate(el => Promise.all(el.getAnimations().map(a=>a.finished)));
    for (const width of [320,360,390,430,768,1280]) {
      await p.setViewportSize({width,height:750});
      const ok = await p.evaluate(() => {
        const [model, voice, percent] = ['model','voice','cacheInfo'].map(id=>document.getElementById(id).getBoundingClientRect());
        const bounds = document.querySelector('#playbackDrawer').getBoundingClientRect();
        return model.left >= bounds.left && model.right <= voice.left+1 && voice.bottom <= percent.top+1 && percent.right <= bounds.right && model.width > 44 && voice.width > 44;
      });
      assert.ok(ok, 'model, voice & percentages at ' + width);
    }
    await pick(p,'voice',alt);
    await p.click('#closePlayback');
    await waitText('chapterPercent','0%');
    await waitText('bookPercent','0.1%');
    const queues = () => p.evaluate(() => window.listenSignals.map(s=>s.aborted));
    assert.deepEqual(await queues(), [true,false]);
    await p.click('#play');
    await waitText('status','重试');
    await waitPlayer('playing');
    await waitText('chapterPercent','20%');
    assert.equal(calls.filter(x => x === `tts/0/0/0/${alt}`).length, 2);
    await p.evaluate(() => window.actions.pause());
    await waitPlayer('paused');
    assert.deepEqual(await queues(), [true,false]);
    // The closed drawer is visibility:hidden; innerText omits its status.
    assert.equal(await p.textContent('#status'), '连续生成中');
    await p.evaluate(() => window.actions.play());
    await waitPlayer('playing');
    assert.equal(calls.filter(x => x === `tts/0/0/0/${alt}`).length, 2);
    await pick(p,'model','1');
    await waitPlayer('playing');
    assert.ok(calls.includes('1-0-0.mp3'));
    await pick(p,'model','0');
    assert.equal(await p.getAttribute('#voice','value'),alt);
    await waitPlayer('playing');
    const blocked = new Promise(r => {block = r;});
    await p.locator('#pages [data-part="3"]').first().dblclick();
    await blocked;
    await p.click('#play');
    release();
    await waitPlayer('paused');
    assert.deepEqual(await queues(), [true,true,true,false]);
    await p.locator('#pages [data-part="4"]').first().dblclick();
    await waitPlayer('playing');
    await p.waitForFunction(() => window.testAudio.duration > 0 && Number.isFinite(window.testAudio.duration));
    await p.evaluate(() => { window.testAudio.currentTime = window.testAudio.duration - .15; });
    await p.waitForFunction(() => document.querySelector('h1').textContent.includes('第 1 章'));
    await waitPlayer('playing');
    assert.deepEqual(await queues(), [true,true,true,false]);
    assert.ok(calls.includes(`cached/0/1/0/${alt}`));
    await p.click('#play');
    await p.click('#openPlayback');
    await pick(p,'model','2');
    assert.ok(await p.isHidden('#cacheInfo'));
    assert.deepEqual(await queues(), [true,true,true,true]);
    assert.deepEqual(errors, []);
    console.log('PASS: model/voice, widths, progress, 429, lock controls, pause in flight, short stream, cross-chapter cache');
  } finally { await b.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
