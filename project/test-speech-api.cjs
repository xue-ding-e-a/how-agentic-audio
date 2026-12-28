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
  const calls = [], unexpected = [], queries = [];
  let status = 200, listStatus = 200;
  const models = [
    {id:'chat-large'}, {id:'whisper-speech-to-text'}, {id:'tts-1'}, {id:'gpt-4o-mini-tts'},
    {id:'my-tts', voices:[{voice_id:'narrator_01',name:'旁白一'},'narrator_02']},
    {id:'story',task:'text-to-speech',voice_required:false},
    {id:'my-tts'}, {id:'private-tts-'+token}, {id:'plain-tts'}, {id:'no-style', supported_voices:['oak'], supports_instructions:false}
  ];
  let modelData = models;
  let pending;
  page.setDefaultTimeout(9000);
  page.on('pageerror', error => unexpected.push(error.message));
  await page.route('**/*', async route => {
    const request = route.request();
    if (request.url() === site) return route.fulfill({path:path.join(root,'index.html'), contentType:'text/html;charset=utf-8'});
    if (request.url() === 'https://speech.test/custom/v1/models' && request.method() === 'GET') {
      queries.push({headers:await request.allHeaders(), body:request.postData()});
      if (pending) await pending;
      return route.fulfill({status:listStatus, headers:{'Access-Control-Allow-Origin':'*'},
        json:listStatus === 200 ? {data:modelData} : {error:token}});
    }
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
  const choose = (name,value) => page.selectOption('#api'+name, value);
  const fetchModels = async () => {
    await tap('fetchModels');
    await page.waitForSelector('#fetchModels:enabled');
  };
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
  assert.ok(await page.isVisible('#playbackDrawer'));
  assert.ok(await page.isHidden('#apiSettings'));
  await tap('openAPI');
  await page.keyboard.press('Escape');
  assert.ok(await page.isVisible('#playbackDrawer'));
  assert.ok(await page.isHidden('#apiSettings'));
  await tap('openAPI');
  assert.equal(await page.inputValue('#apiEndpoint'), '');
  assert.doesNotMatch(await page.innerText('#apiSettings'), /发送至|api\.openai\.com|paigod\.work/);
  for (const id of ['fetchModels','apiModel','apiVoice','apiStyle','previewAPI','applyAPI']) assert.ok(await page.isDisabled('#'+id));
  assert.equal(await page.getAttribute('#apiKey','type'), 'password');
  for (const [width,height] of [[320,568],[360,800],[844,390],[1280,820],[390,844]]) {
    await page.setViewportSize({width,height});
    assert.ok(await page.evaluate(() => ['#apiSettings','.apiFields','.apiFooter','.apiPair','#apiPresets'].every(selector => {
      const node = document.querySelector(selector);
      const r = node.getBoundingClientRect();
      return node.scrollWidth <= node.clientWidth+1 && r.left >= 0 && r.right <= innerWidth &&
        (node.closest('.apiFields') || (r.top >= 0 && r.bottom <= innerHeight));
    })));
    assert.ok(await page.evaluate(() => {
      const get = selector => document.querySelector(selector);
      const parent = get('#playbackDrawer').getBoundingClientRect();
      const child = get('#apiSettings').getBoundingClientRect();
      const header = id => getComputedStyle(get('#'+id+' .head')).backgroundImage;
      const footer = get('.apiFooter').getBoundingClientRect();
      const form = get('.apiFields');
      form.scrollTop = form.scrollHeight;
      const end = get('#apiStyle').getBoundingClientRect().bottom;
      form.scrollTop = 0;
      return parent.x === child.x && parent.width === child.width && child.right === innerWidth &&
        header('apiSettings') === header('playbackDrawer') && header('apiSettings') !== 'none' &&
        footer.bottom === innerHeight && end <= footer.top + 1;
    }), `Right drawer size, header and fixed footer at ${width}×${height}`);
  }
  for (const bad of ['http://speech.test/', 'https://user:pwd@speech.test/', 'https://speech.test/?key=a']) {
    await fill('Endpoint', bad);
    assert.ok(await page.isDisabled('#fetchModels'));
    assert.match(await feedback(), /HTTPS/);
  }
  await fill('Endpoint', 'https://speech.test/custom/v1/');
  assert.ok(await page.isDisabled('#applyAPI'));
  assert.match(await feedback(), /API Key/);
  await fill('Key', token);
  assert.equal(queries.length,0);
  assert.ok(await page.isDisabled('#apiVoice'));
  await fetchModels();
  assert.equal(queries.length,1);
  assert.deepEqual(await page.locator('#apiModel option').evaluateAll(opts=>opts.map(o=>o.value)),
    ['', 'tts-1','gpt-4o-mini-tts','my-tts','story','plain-tts','no-style','__manual__']);
  await choose('Model', 'tts-1');
  assert.ok(await page.isDisabled('#apiStyle'));
  assert.ok(await page.isDisabled('#apiPresets button:first-child'));
  assert.equal(await page.locator('#apiVoice option[value="coral"]').count(),0);
  await choose('Model','gpt-4o-mini-tts');
  await choose('Voice','coral');
  assert.match(await page.innerText('#voiceSource'),/常用/);
  await choose('Model','no-style');
  assert.equal(await page.inputValue('#apiVoice'),'oak');
  assert.ok(await page.isDisabled('#apiStyle'));
  await choose('Model','plain-tts');
  assert.ok(await page.isVisible('#apiVoiceCustom'));
  assert.ok(await page.isDisabled('#previewAPI'));
  await choose('Model','story');
  assert.equal(await page.inputValue('#apiVoice'),'__default__');
  assert.ok(await page.isEnabled('#apiStyle'));
  await choose('Model', 'my-tts');
  assert.equal(await page.inputValue('#apiVoice'),'');
  assert.match(await page.innerText('#voiceSource'),/服务商/);
  assert.deepEqual(await page.locator('#apiVoice option').allTextContents(),['请选择音色','旁白一','narrator_02','手动填写音色 ID']);
  await choose('Voice', 'narrator_01');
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
  await require('./tests/parked.cjs')(page.locator('#playbackDrawer'));
  assert.equal(await page.getAttribute('#model','value'), '3');
  assert.equal(await page.textContent('#voice'), '旁白一');
  assert.equal(await page.textContent('#apiCurrent'), 'my-tts · 旁白一');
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
  assert.ok(await page.isDisabled('#previewAPI'));
  assert.ok(await page.isDisabled('#apiModel'));
  assert.equal(await page.locator('#apiModel option[value="my-tts"]').count(),0);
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
  assert.ok(await page.isDisabled('#previewAPI'));
  assert.match(await feedback(), /API Key/);
  await fill('Key',token);
  listStatus = 401;
  await fetchModels();
  assert.match(await feedback(), /无效/);
  await checkSecrets();
  listStatus = 200;
  modelData = [{id:'chat-only'}];
  await fetchModels();
  assert.match(await feedback(), /没有识别/);
  listStatus = 404;
  await fetchModels();
  assert.match(await feedback(), /手动填写/);
  await choose('Model','__manual__');
  await fill('ModelCustom','my-tts');
  await fill('VoiceCustom','narrator_01');
  assert.ok(await page.isEnabled('#applyAPI'));
  await tap('applyAPI');
  await page.reload();
  await tap('openPlayback');
  assert.equal(await page.getAttribute('#model','value'),'0');
  await tap('openAPI');
  assert.equal(await page.inputValue('#apiEndpoint'),'https://speech.test/custom/v1/');
  assert.ok(await page.isDisabled('#apiModel'));
  assert.match(await feedback(),/API Key/);
  await fill('Key',token);
  listStatus = 200;
  modelData = models;
  await fetchModels();
  assert.equal(await page.inputValue('#apiModel'),'my-tts');
  assert.equal(await page.inputValue('#apiVoice'),'narrator_01');
  let release;
  pending = new Promise(resolve => {release=resolve;});
  const started = page.waitForRequest('https://speech.test/custom/v1/models');
  await tap('fetchModels');
  await started;
  await fill('Endpoint','https://other.test/v1');
  release();
  assert.ok(await page.isDisabled('#apiModel'));
  assert.equal(await page.inputValue('#apiKey'),'');
  assert.equal(await page.inputValue('#apiModel'),'');
  assert.equal(queries.length,6);
  for (const {headers,body} of queries) {
    assert.equal(headers.authorization,'Bearer '+token);
    assert.ok(!headers.referer && !headers.cookie && !body);
  }
  await tap('forgetAPI');
  assert.equal(await page.evaluate(() => localStorage.getItem('readerSpeechAPI')),null);
  count(6);
  assert.deepEqual(unexpected, []);
  console.log('PASS: empty state, model discovery, voice filtering, manual fallback, stale requests, preview, playback, billing guards and key isolation');
}

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--mute-audio','--disable-dev-shm-usage']});
  try {
    await check(await browser.newPage({viewport:{width:390,height:844},isMobile:true,hasTouch:true,reducedMotion:'reduce'}));
  } finally { await browser.close(); }
})().catch(error => {console.error(error); process.exitCode = 1;});
