// Local relay + sample fixtures: no real keys or paid requests.
const fs = require('node:fs');
const http = require('node:http');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const pick = require('./tests/pick.cjs');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const service = require('./mobile-cloud/api/tts.js');
const {voices} = require('./synth.cjs');
const origin = 'https://xue-ding-e-a.github.io';
const reader = origin + '/how-agentic-audio/';
const source = fs.readFileSync('mobile-preview.html','utf8');
const snapshot = source.split(' book=')[1].split(';\nlet c=')[0];
const book = JSON.parse(snapshot).slice(0,2);
// Five real paragraphs cover both bundled samples and wrap-around at the end.
book[0].parts.length = 3;
book[1].parts.length = 2;
// Keep the cue targets in sync with the five tracks in the test queue.
for (const chapter of book) {
  const body = new JSDOM(chapter.html).window.document.body;
  for (const node of body.querySelectorAll('[data-part]')) {
    if (+node.dataset.part >= chapter.parts.length) node.remove();
  }
  chapter.html = body.innerHTML;
}
const html = source.replace(snapshot, () => JSON.stringify(book).replaceAll('<','\\u003c'));
const calls = [];
let release;
const held = new Promise(resolve => { release = resolve; });
global.fetch = async (url,opts) => {
  const params = JSON.parse(opts.body);
  const id = params.model ? 'minimax-speech-2.8-turbo' : 'elevenlabs-tts-v3';
  calls.push({text:params.text, voice:params.voice_id || params.voice_setting.voice_id});
  if (calls.length === 1) await held;
  const data = fs.readFileSync(id + '.mobile');
  return new Response(data, {headers:{'content-type':params.model?'text/event-stream':'audio/mpeg','content-length':data.length}});
};
const server = http.createServer(async (req,res) => {
  const chunks = [];
  for await (const b of req) chunks.push(b);
  if (chunks.length) req.body = JSON.parse(Buffer.concat(chunks));
  await service(req,res);
});
server.listen(18920,'127.0.0.1',async () => {
  let b;
  try {
    b = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--mute-audio','--disable-dev-shm-usage']});
    const ctx = await b.newContext({viewport:{width:375,height:812},isMobile:true,userAgent:'Mobile Android Chrome'});
    await ctx.grantPermissions(['local-network-access'],{origin});
    const errors = [];
    ctx.setDefaultTimeout(15000);
    ctx.on('weberror',e => errors.push(e.error().message));
    await ctx.route('**/*', r => {
      const url = r.request().url();
      if (url === 'http://127.0.0.1:18920/api/tts') return r.continue();
      if (url === reader) return r.fulfill({body:html,contentType:'text/html;charset=utf-8'});
      return r.abort();
    });
    const p = await ctx.newPage(), other = await ctx.newPage();
    const status = (page, text) => page.waitForFunction(t => document.querySelector('#status').textContent.includes(t), text);
    const done = () => status(p, '全书已缓存');
    for (const page of [p,other]) {
      await page.goto(reader);
      await status(page,'未设置密钥');
      assert.equal(await page.locator('#settings').isVisible(),false);
      await page.click('#openCatalog');
      await page.locator('#catalogDrawer nav button').last().click();
      await page.click('#openPlayback');
      await page.click('#connect');
      await page.fill('#cloudKey','dummy-test-only-no-real-secret');
      await page.click('#saveKey');
      await page.click('#closePlayback');
      await status(page,'连续生成中');
      assert.match(await page.innerText('#play'),/播放/);
    }
    await p.click('#play');
    await status(p,'本段生成中');
    await p.click('#play');
    assert.match(await p.innerText('#play'),/播放/);
    assert.equal(await p.innerText('#status'),'连续生成中');
    release();
    await done();
    await status(other,'全书已缓存');
    assert.equal(await p.locator('#generationProgress').evaluate(el => el.position), 1);
    assert.equal(await p.textContent('#generationBytes'), '');
    assert.equal(calls.length,3);
    assert.deepEqual(calls.map(x => x.text),[...book[1].parts,book[0].parts[2]].map(x=>x.s));
    assert.equal(await p.innerText('#bookPercent'),'100%');
    await p.click('#openPlayback');
    await p.uncheck('#autoCache');
    await other.waitForSelector('#autoCache:not(:checked)',{state:'attached'});
    await pick(p,'voice',voices[0][1][0]);
    assert.equal(await p.innerText('#bookPercent'),'0%');
    assert.equal(calls.length,3);
    await p.check('#autoCache');
    await done();
    assert.equal(calls.length,8);
    assert.equal(calls.at(-1).voice,voices[0][1][0]);
    await pick(p,'model','1');
    await done();
    assert.equal(calls.length,12);
    assert.equal(calls.at(-1).voice,voices[1][0][0]);
    await pick(p,'model','0');
    await done();
    assert.equal(calls.length,12);
    await p.click('#connect');
    await p.click('#forget');
    await status(p,'已移除');
    await p.reload();
    await done();
    assert.equal(await p.innerText('#chapterPercent'),'100%');
    await p.click('#play');
    await p.waitForSelector('#play[data-state=playing]');
    assert.equal(await p.innerText('#status'),'全书已缓存');
    assert.equal(calls.length,12);
    assert.deepEqual(errors,[]);
    console.log('PASS: mobile idle/pause, wrap, shared tabs, opt-out, 3 voices, replay without key');
  } finally { release(); await b?.close(); server.close(); }
});
