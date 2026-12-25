// Mobile browser regression. Everything, including the TTS provider, is intercepted.
const assert = require('node:assert/strict');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const {book} = require('./test-book.cjs');
const root = path.resolve(__dirname, '..');
const site = 'https://reader.test/how-agentic-audio/';
const url = 'https://speech.test/custom/v1/audio/speech';
const token = 'fake-test-credential';

async function check(page) {
  const calls = [], unexpected = [];
  let status = 200;
  page.setDefaultTimeout(9000);
  page.on('pageerror', error => unexpected.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    if (request.url() === site) return route.fulfill({path:path.join(root,'index.html'), contentType:'text/html;charset=utf-8'});
    if (request.url() === url && request.method() === 'POST') {
      const headers = await request.allHeaders();
      calls.push({body:request.postDataJSON(), headers});
      const cors = {'Access-Control-Allow-Origin':'*'};
      if (status === 302) return route.fulfill({status, headers:{...cors, location:'https://other.test/'}});
      if (status !== 200) return route.fulfill({status, headers:cors, json:{error:'echo:'+token}});
      return route.fulfill({path:path.join(root,'0-0-0.mp3'), contentType:'audio/mpeg', headers:cors});
    }
    unexpected.push(request.url());
    return route.abort();
  });
  await page.addInitScript(() => {
    window.Audio = class extends Audio {
      constructor(...args) { super(...args); if (!args.length) window.mainAudio = this; }
    };
  });
  const tap = id => page.tap('#'+id);
  const fill = (name, value) => page.fill('#api'+name, value);
  const feedback = () => page.textContent('#apiFeedback');
  const count = n => assert.equal(calls.length, n, 'Unexpected paid call count');
  const checkSecrets = async () => {
    const persisted = await page.evaluate(() => JSON.stringify([localStorage,sessionStorage,location.href,document.body.innerText]));
    assert.equal(persisted.includes(token), false);
  };
  await page.goto(site);
  await tap('openPlayback');
  await tap('model');
  await tap('picker [data-value="3"]');
  assert.equal(await page.getAttribute('#model','value'), '0');
  await tap('closeAPI');
  await tap('openAPI');
  assert.equal(await page.inputValue('#apiModel'), 'gpt-4o-mini-tts');
  assert.equal(await page.getAttribute('#apiKey','type'), 'password');
  for (const width of [320,390]) {
    await page.setViewportSize({width,height:width === 320 ? 568 : 844});
    assert.ok(await page.evaluate(() => ['#apiSettings','.apiFields','.apiFooter'].every(selector => {
      const node = document.querySelector(selector);
      const r = node.getBoundingClientRect();
      return node.scrollWidth <= node.clientWidth+1 && r.top >= 0 && r.bottom <= innerHeight;
    })));
  }
  for (const bad of ['http://speech.test/', 'https://user:pwd@speech.test/', 'https://speech.test/?key=a']) {
    await fill('Endpoint', bad);
    await tap('previewAPI');
    assert.match(await feedback(), /HTTPS/);
  }
  await fill('Endpoint', 'https://speech.test/custom/v1/');
  await tap('applyAPI');
  assert.match(await feedback(), /API Key/);
  await fill('Key', token);
  await fill('Model', 'tts-1');
  assert.ok(await page.isDisabled('#apiStyle'));
  await fill('Model', 'my-tts');
  await fill('Voice', 'narrator_01');
  await page.getByText('专业讲解',{exact:true}).tap();
  assert.match(await page.inputValue('#apiStyle'), /关键词/);
  const style = '轻柔、放松，句与句之间稍停。';
  await fill('Style', style);
  count(0);
  await tap('previewAPI');
  await page.waitForFunction(() => document.querySelector('#apiFeedback').textContent.includes('试听中'));
  count(1);
  const base = {model:'my-tts', voice:'narrator_01', instructions:style,response_format:'mp3'};
  assert.deepEqual(calls[0].body,{...base,input:'欢迎来到远山听书。今天，我们从一个简单的问题开始：什么是智能体？'});
  await tap('applyAPI');
  await page.locator('#playbackDrawer').waitFor({state:'hidden'});
  assert.equal(await page.getAttribute('#model','value'), '3');
  assert.equal(await page.textContent('#voice'), 'narrator_01');
  assert.equal(await page.textContent('#apiCurrent'), 'my-tts · narrator_01');
  assert.equal(await page.inputValue('#apiKey'), '');
  await checkSecrets();
  count(1);
  await tap('play');
  await page.waitForSelector('#dock.timed #play[data-state=playing]');
  await tap('play');
  await tap('play');
  await page.waitForSelector('#play[data-state=playing]');
  count(2);
  assert.deepEqual(calls[1].body,{...base,input:book[0].parts[0].s});
  await page.evaluate(() => { mainAudio.currentTime = mainAudio.duration - .05; });
  await page.waitForFunction(() => JSON.parse(localStorage.howAiAudio)[1] === 1 && document.querySelector('#play').dataset.state === 'playing');
  await tap('play');
  count(3);
  assert.deepEqual(calls[2].body,{...base,input:book[0].parts[1].s});
  await tap('openPlayback');
  await tap('openAPI');
  await fill('Endpoint','https://other.test/v1');
  await tap('previewAPI');
  assert.match(await feedback(),/API Key/);
  count(3);
  await tap('closeAPI');
  await tap('openAPI');
  await tap('applyAPI');
  await tap('play');
  await page.waitForSelector('#play[data-state=playing]');
  await tap('play');
  count(3); // Applying identical settings must not bill the same track twice.
  await tap('openPlayback');
  await tap('openAPI');
  await fill('Style','');
  await tap('applyAPI');
  status = 429;
  await tap('play');
  await page.locator('#play[data-state=error]').waitFor();
  assert.match(await page.textContent('#feedback'),/限流/);
  assert.ok(!('instructions' in calls[3].body));
  count(4);
  await tap('openPlayback');
  await tap('openAPI');
  for (const [code,pattern] of [[401,/API Key/],[302,/跨域/]]) {
    status = code;
    await tap('previewAPI');
    await page.locator('#apiFeedback[data-error]').waitFor();
    assert.match(await feedback(), pattern);
    await checkSecrets();
  }
  count(6);
  for (const {headers} of calls) {
    assert.equal(headers.authorization,'Bearer '+token);
    assert.ok(!headers.referer && !headers.cookie);
  }
  await tap('closeAPI');
  await tap('model');
  await tap('picker [data-value="0"]');
  await tap('openAPI');
  await tap('previewAPI');
  assert.match(await feedback(), /API Key/);
  await fill('Key',token);
  await tap('applyAPI');
  await page.reload();
  await tap('openPlayback');
  assert.equal(await page.getAttribute('#model','value'),'0');
  await tap('openAPI');
  assert.equal(await page.inputValue('#apiVoice'),'narrator_01');
  await tap('previewAPI');
  assert.match(await feedback(),/API Key/);
  await tap('forgetAPI');
  assert.equal(await page.evaluate(() => localStorage.getItem('readerSpeechAPI')),null);
  count(6);
  assert.deepEqual(unexpected, []);
  console.log('PASS: API settings, preview, playback, billing guards, switching, errors and credential isolation');
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--mute-audio','--disable-dev-shm-usage']});
  try {
    await check(await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'}));
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
