// Deterministic partial responses: no network, paid requests or real credentials.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');

async function check(browser, mobile) {
  const page = await browser.newPage({viewport:{width:320, height:640}, isMobile:true});
  const errors = [];
  page.on('pageerror', e => errors.push(e.message));
  page.setDefaultTimeout(6000);
  await page.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.pathname === '/') return route.fulfill({contentType:'text/html; charset=utf-8',
      path:path.join(__dirname, mobile ? 'mobile-preview.html' : 'desktop-version.html')});
    if (url.pathname === '/0-0-0.mp3') return route.fulfill({path:path.join(__dirname,'pages/0-0-0.mp3')});
    errors.push(url.pathname);
    return route.abort();
  });
  await page.addInitScript(() => {
    const fetch = window.fetch;
    // Drive the transfer clock independently of playback and CSS animations.
    window.now = 0;
    performance.now = () => window.now;
    localStorage.setItem('howAiAudio', '[0,2,1]');
    window.fetch = async (url, options) => {
      if (url.includes('/progress/')) return Response.json({ready:[]});
      if (url.includes('/listen/')) {
        return new Response(new ReadableStream({start(controller) {
          window.sendEvent = data => controller.enqueue(new TextEncoder().encode(JSON.stringify(data) + '\n'));
          options.signal.addEventListener('abort', () => controller.close());
        }}));
      }
      if (url.includes('/tts/') || url.endsWith('/api/tts')) {
        const audio = new Uint8Array(await (await fetch('/0-0-0.mp3')).arrayBuffer());
        const headers = {'Content-Type':'audio/mpeg','X-Cache':'MISS'};
        if (url.endsWith('/api/tts') || !window.MediaSource) headers['Content-Length'] = audio.length;
        window.size = audio.length;
        let offset = 0;
        return new Response(new ReadableStream({start(controller) {
          window.pushAudio = size => {
            controller.enqueue(audio.slice(offset, size ? offset + size : audio.length));
            if (size) offset += size;
            else controller.close();
          };
        }}), {headers});
      }
      return fetch(url, options);
    };
  });
  await page.goto('http://127.0.0.1:17629/');
  // The meter must keep updating even when its drawer isn't open.
  const toggle = selector => page.locator(selector).evaluate(control => control.click());
  if (mobile) {
    await toggle('#connect');
    await page.fill('#cloudKey', 'dummy-test-only-no-credentials');
    await page.click('#saveKey');
    await page.waitForFunction(() => !!window.pushAudio);
  } else {
    await page.waitForFunction(() => !!window.sendEvent);
  }
  const verify = async (speed, active, count = 2, fraction = 0) => {
    await page.waitForFunction(([speed, active, count, fraction]) => {
      const meter = document.querySelector('#generationMeter');
      const bytes = document.querySelector('#generationBytes');
      const part = document.querySelector('#generationPart');
      const progress = meter.querySelector('progress');
      return bytes.textContent === (speed ? `加载速率 ${speed}` : '') && bytes.hidden === !speed &&
        part.textContent === (fraction ? `本段 ${Math.floor(fraction * 100)}%` : '') &&
        meter.hasAttribute('data-loading') === active && progress.value === count + fraction &&
        progress.position === (count + fraction) / 5;
    }, [speed, active, count, fraction]);
    assert.equal(await page.getAttribute('#paragraphs .on','data-part'), '2');
  };
  const animation = () => page.locator('#generationTrack').evaluate(el => getComputedStyle(el,'::after').animationName);
  await verify('', true);
  await page.emulateMedia({reducedMotion:'no-preference'});
  await page.click('#openPlayback');
  await page.waitForSelector('#generationProgress');
  assert.equal(await page.locator('#playbackDrawer input[type=range]').count(),0);
  const total = mobile ? await page.evaluate(() => window.size) : 4096;
  if (!mobile) await page.evaluate(() => window.sendEvent({index:2, received:0}));
  await page.evaluate(total => {
    window.now += 500;
    if (window.sendEvent) window.sendEvent({index:2, received:1024, total});
    else window.pushAudio(1024);
  },total);
  await verify('2.0 KB/s', true, 2, 1024 / total);
  assert.equal(await animation(), 'none');
  await page.click('#closePlayback');
  await page.click('#play');
  await verify('2.0 KB/s', true, 2, 1024 / total);
  await page.evaluate(() => {
    window.now += 500;
    if (window.sendEvent) window.sendEvent({index:2, received:3072});
    else window.pushAudio(2048);
  });
  await verify('3.0 KB/s', true, 2, 3072 / total);
  await page.click('#play');
  await verify('3.0 KB/s', true, 2, 3072 / total);
  await page.evaluate(() => { window.now += 1250; });
  await verify('0.0 KB/s', true, 2, 3072 / total);
  if (!mobile) {
    await page.evaluate(() => window.sendEvent({retry:429}));
    await verify('', false);
    await page.evaluate(() => window.sendEvent({index:2, received:0}));
    await verify('', true);
    await page.evaluate(() => { window.now += 500; window.sendEvent({index:2, received:128}); });
    await verify('256 B/s', true);
    await toggle('#openPlayback');
    assert.equal(await animation(), 'receiving');
    await page.emulateMedia({reducedMotion:'reduce'});
    assert.equal(await animation(), 'none');
    await toggle('#closePlayback');
  }
  await toggle('#autoCache');
  await verify('', false);
  if (mobile) {
    // A request already dispatched may finish in storage after opt-out.
    await page.evaluate(() => window.pushAudio());
    await verify('', false, 3);
  } else {
    // The player can start before EOF. Keep measuring after it starts, and
    // discard any late data when the user pauses the incomplete recording.
    if (await page.evaluate(() => window.MediaSource?.isTypeSupported('audio/mpeg'))) {
      await page.evaluate(() => { window.pushAudio = null; });
      await page.click('#play');
      await page.waitForFunction(() => !!window.pushAudio);
      await page.evaluate(() => { window.now += 500; window.pushAudio(32768); });
      await page.waitForSelector('#play[data-state=playing]');
      await verify('64.0 KB/s', true);
      await page.evaluate(() => { window.now += 500; window.pushAudio(8192); });
      await verify('40.0 KB/s', true);
      await page.click('#play');
      await page.evaluate(() => window.pushAudio());
      await verify('', false);
    }
    await page.evaluate(() => { window.pushAudio = null; window.MediaSource = undefined; });
    await page.click('#play');
    await page.waitForFunction(() => !!window.pushAudio);
    await page.evaluate(() => { window.now += 500; window.pushAudio(window.size / 4); });
    const size = await page.evaluate(() => window.size);
    await verify(`${(size / 2048).toFixed(1)} KB/s`, true, 2, .25);
    await page.evaluate(() => { window.now += 500; window.pushAudio(window.size / 2); });
    await verify(`${(size * .75 / 1024).toFixed(1)} KB/s`, true, 2, .75);
    await page.evaluate(() => window.pushAudio());
    await verify('', false, 3);
  }
  assert.equal(await animation(), 'none');
  assert.deepEqual(errors, []);
  await page.close();
  console.log('OK: streamed progress, pause, opt-out, final count and stable paragraph:', mobile ? 'mobile' : 'local');
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--mute-audio','--disable-dev-shm-usage']});
  try { await check(browser, false); await check(browser, true); }
  finally { await browser.close(); }
})();
