// node --test test-reading-cues.cjs. Set PLAYWRIGHT_CORE to run the browser tests
// with a local Chromium build instead of the project's Chrome installation.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const pick = require('./tests/pick.cjs');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const read = name => fs.readFileSync(path.join(__dirname,name), 'utf8');
const html = read('pages/index.html');
const source = read('reading-cues.js').trimEnd();
const api = { pages:{addEventListener(){}}, audio:{addEventListener(){}}, document:{addEventListener(){}} };
vm.runInNewContext(source, api);

const split = s => Array.from(api.splitCues(s), cue => cue.text);
test('自然停顿：连续问句、引号和组合标点不串句，冒号两侧都够长才拆开', () => {
  const pieces = ['她问：“第 1.2 节，','3.14 和 1,000 吗？！”','好的……\nAI test, ', '12:30 见。', '他说：“甲、乙；','丙。”\n','下一句'];
  assert.deepEqual(split(pieces.join('')), pieces);
  assert.deepEqual(split('先做什么？再做什么！请回答；然后，继续。'),['先做什么？','再做什么！','请回答；','然后，','继续。']);
  assert.deepEqual(split('上篇：智能体基础。越来越多开发者开始思考：如果模型不只是回答问题，应该怎么办？'),
    ['上篇：智能体基础。','越来越多开发者开始思考：','如果模型不只是回答问题，','应该怎么办？']);
  assert.deepEqual(split('真正的答案只有一个：不行。'),['真正的答案只有一个：不行。']);
  assert.deepEqual(split('“开始？！”  “结束。”， 再试，，  。'),['“开始？！”  ','“结束。”， ','再试，，  。']);
  assert.deepEqual(split('奖励 R1，…，RK。'),['奖励 R1，…，','RK。']);
  assert.deepEqual(split('先理解目标，规划步骤、调用工具、观察反馈。结束'), ['先理解目标，','规划步骤、调用工具、观察反馈。','结束']);
});

test('中英混排不切开小数、时间、版本、网址和代码参数', () => {
  const pieces = ['Dr. Li, ', 'see v1.2.3. ', 'Ready? ', 'Yes! ', 'Go; ', 'next.'];
  assert.deepEqual(split(pieces.join('')),pieces);
  for (const text of ['3.14 和 1,000,000，','12:30 及 17：00。','读取 ../.env 和 main.py，',
    '访问 https://example.org/a?x=1&y=2。','向量 (1.5, 1) 和区间 [start, end)，',
    'additionalProperties: False 表示不接受额外字段。','取 {"name": "A.md"} 的值。']) {
    assert.deepEqual(split(text+'结束'), [text,'结束']);
  }
});

test('全书小句精确覆盖朗读原文，不生成孤立标点或空白', () => {
  const book = JSON.parse(html.split(' book=')[1].split(';\nlet c=')[0]);
  for (const {parts} of book) for (const {s} of parts) {
    let start = 0;
    for (const cue of api.splitRecording(s)) {
      if (s[start] === '\n') start++;
      assert.equal(cue.offset, start);
      assert.match(cue.text, /[\p{L}\p{N}\p{S}]/u);
      assert.doesNotMatch(cue.text,/^[，。！？；、：…]/u);
      start += cue.text.length;
      assert.equal(cue.text, s.slice(cue.offset,start));
      if (start < s.length && s[start] !== '\n') assert.match(cue.text, /[，。！？；：,!?;:.][”’」』》】）)\]"']*\s*$/u);
    }
    assert.equal(start,s.length);
  }
  assert.ok(html.includes('// cues:start\n' + source + '\n// cues:end'));
});

test('实测停顿优先；无停顿时仍按时间单调前进', () => {
  const cues = api.splitCues('一二三，四五六，七八九。');
  const audio = new Float32Array(3000).fill(.4);
  audio.fill(0,720,1190).fill(0,1740,2110);
  const times = api.cueTimings(cues,audio,1000);
  assert.equal(times.length, 3);
  assert.equal(times[0],0);
  assert.ok(times[1] > .37 && times[1] < .4 && times[2] > .68 && times[2] < .71);
  const fallback = api.cueTimings(cues,audio.fill(.4),1000);
  assert.equal(fallback[1], cues[1].units / cues.at(-1).end);
});

test('实时流不拿缓冲长度当总长，暂停时冻结，结束后按实际进度校准', () => {
  const env = { ...api, clearTimeout, audio:{addEventListener(){},currentTime:1,duration:1.1,readyState:2},
    playing:true, load:{started:true,complete:false}, model:{value:'0'} };
  vm.runInNewContext(source + `\ncueBlock={total:52,cues:[{units:0},{units:13}]};showCue=i=>globalThis.position=i`,env);
  env.syncAudioCue();
  assert.equal(env.position,0);
  assert.equal(env.cueSeconds(1),2.5);
  env.audio.currentTime = 3.1;
  env.audio.duration = 12;
  env.load.complete = env.audio.paused = true;
  env.syncAudioCue();
  assert.equal(env.position,0);
  env.audio.paused=false;
  env.syncAudioCue();
  assert.equal(env.cueSeconds(1),3);
  assert.equal(env.position,1);
});

test('以录音实测时间切换，倍速只影响下次检查；卡顿、暂停、回跳不累积误差', () => {
  let pending;
  const env = {...api, audio:{addEventListener(){},currentTime:1,duration:180,readyState:4,playbackRate:2},
    playing:true, load:{started:true,complete:true}, model:{value:'0'},
    setTimeout(fn,ms){ pending = {fn,ms}; return 5; }, clearTimeout(){ pending = null; }};
  vm.runInNewContext(source+`\ncueBlock={cues:[{},{},{},{}],starts:[0,1300,4570,8040]};showCue=i=>globalThis.position=i`,env);
  env.syncAudioCue();
  assert.ok(Math.abs(pending.ms-150)<.01);
  pending.fn();
  assert.equal(env.position,0,'elapsed wall time is not playback progress');
  env.audio.duration = 21.528;
  env.audio.currentTime = 1.3;
  pending.fn();
  assert.equal(env.position,1);
  env.audio.currentTime = 8.04;
  env.syncAudioCue();
  assert.equal(env.position,3);
  assert.equal(pending,null);
  env.audio.currentTime = 4.569;
  env.audio.playbackRate = .75;
  env.syncAudioCue();
  assert.equal(env.position,1);
  env.audio.paused = true;
  env.audio.currentTime = 5;
  pending.fn();
  assert.equal(env.position,1);
  assert.equal(pending,null);
});

test('音频指纹不匹配不套用原录音时间；高清缓存补偿编码偏移，过期分析不能覆盖新段', async () => {
  const raw = new Blob(['test recording']);
  const digest = require('node:crypto').createHash('sha256').update('test recording').digest('hex');
  const env = {...api, recorded:false, window:{crypto}, crypto, selection:{}, sampleName:()=>'', current:()=>0,
    c:0,p:0, book:[{parts:[{key:'key'}]}], playing:false, model:{value:'0'},clearTimeout,
    load:new AbortController(), block:{cues:[{},{}]},recordingCues:{'0:key':{starts:[0,1300],local:[digest,-46]}}};
  vm.runInNewContext(source+'\ncueBlock=block',env);
  await env.analyzeCues(new Blob(['other']),env.load);
  assert.equal(env.block.starts,undefined);
  const stale = env.analyzeCues(raw,env.load);
  env.load = new AbortController();
  await stale;
  assert.equal(env.block.starts,undefined);
  await env.analyzeCues(raw,env.load);
  assert.deepEqual(Array.from(env.block.starts),[0,1254]);
});

test('系统朗读收到逐词事件后按真实位置切换，不再叠加估算定时器', () => {
  let timer;
  const env = {...api, playing:true, token:1,performance:{now:()=>1000}, clearTimeout,
    setInterval(fn){timer=fn; return 1;}, clearInterval(){timer=null;}};
  vm.runInNewContext(source+`\ncueBlock={cues:splitCues('第一，第二，第三。'),index:0};showCue=i=>globalThis.position=i`,env);
  const u = {rate:1};
  env.trackSpeech(u,1);
  u.onstart();
  u.onboundary({name:'word',charIndex:3});
  assert.equal(env.position,1);
  assert.equal(timer,null);
  u.onboundary({name:'word',charIndex:0});
  assert.equal(env.position,1);
  u.onboundary({name:'word',charIndex:6});
  assert.equal(env.position,2);
});

test('从中间续读：同文、跨段、表情与乱序事件仍按原文偏移定位', () => {
  const text = '导语：开始。\n📖继续？继续？继续！\n最后。';
  const env = {...api, text, playing:true, token:3, performance:{now:()=>100}, clearTimeout,
    setInterval(){},clearInterval(){}};
  vm.runInNewContext(source+`\ncueBlock={cues:splitRecording(text),index:1};showCue=i=>globalThis.position=i`,env);
  const u = {rate:1};
  env.trackSpeech(u,3);
  const word = charIndex => u.onboundary({name:'word',charIndex});
  word(4); assert.equal(env.position,1);
  word(5); assert.equal(env.position,2);
  word(999); word(0); assert.equal(env.position,2);
  word(8); assert.equal(env.position,3);
  word(12); assert.equal(env.position,4);
  const cues = api.splitRecording(text);
  assert.equal(api.cueAtOffset(cues,text.lastIndexOf('续')),3,'旧书签在小句内部');
  assert.equal(api.cueAtOffset(cues,text.length),0,'越界的旧书签');
});

const playwright = process.env.PLAYWRIGHT_CORE || path.join(__dirname,'tests/node_modules/playwright-core');
// Wait for native smooth scrolling to settle, then check the text, not the
// scroll offset (which depends on the cover, fonts and preceding paragraphs).
const centered = page => page.waitForFunction(() => {
  const rect = s => document.querySelector(s).getBoundingClientRect();
  const mid = (rect('#toolbar').bottom + rect('#dock').top) / 2;
  const boxes = [...document.querySelectorAll('#paragraphs .reading-cue')].flatMap(n => [...n.getClientRects()]);
  const top = Math.min(...boxes.map(b => b.top)), bottom = Math.max(...boxes.map(b => b.bottom));
  return Math.abs((top + bottom) / 2 - mid) < 1;
});

test('手机页面：音频、倍速、定位、暂停、跳段和浏览器边界事件', {
  skip: !fs.existsSync(playwright) && 'Install Playwright to run the offline browser check'
}, async t => {
  const {chromium} = require(playwright);
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome',
    args:['--mute-audio','--disable-dev-shm-usage']});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:375,height:667},isMobile:true,hasTouch:true});
  page.setDefaultTimeout(6500);
  const origin = 'https://reader.test/', errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*',route => {
    const url = route.request().url();
    if (url === origin) return route.fulfill({body:html,contentType:'text/html;charset=utf-8'});
    if (/^https:\/\/reader\.test\/[01]-0-[01]\.mp3$/.test(url)) return route.fulfill({
      path:path.join(__dirname,'pages',path.basename(url)),contentType:'audio/mpeg'});
    if (/\/(listen|progress)\//.test(url)) return route.fulfill({
      body:JSON.stringify({ready:/\/(listen|progress)\/1\//.test(url) ? [0] : [0,1], done:true})+'\n',
      headers:{'Access-Control-Allow-Origin':'*','Access-Control-Allow-Headers':'X-Reader'}});
    errors.push(url);
    return route.abort();
  });
  await page.addInitScript(() => {
    window.Audio = class extends Audio { constructor(){super();window.recording=this;} };
    Object.defineProperty(window,'speechSynthesis',{value:{cancel(){},speak(u){window.spoken=u;u.onstart();}}});
    window.SpeechSynthesisUtterance = class {constructor(text){this.text=text;}};
  });
  await page.goto(origin);
  const active = page.locator('#pages [data-part].on .reading-cue');
  const until = text => page.waitForFunction(s => document.querySelector('.reading-cue')?.textContent === s, text);
  const first = '过去几年，';
  const second = '大语言模型带来了新的软件开发方式。';
  const list = '而是能够理解目标、规划步骤、调用工具、观察反馈并持续推进任务，';
  await until(first);
  await centered(page);
  const scroll = () => page.locator('#pages').evaluate(el => el.scrollTop);
  const firstTop = await scroll();
  assert.equal(await active.count(),1);
  const checkHighlight = async () => {
    const styles = await active.evaluate(async cue => {
      await Promise.all(cue.getAnimations().map(a => a.finished));
      const paragraph = cue.closest('p');
      const others = [...document.querySelectorAll('#paragraphs p')].filter(p => p !== paragraph);
      return {
        cue: getComputedStyle(cue).backgroundColor,
        paragraph: getComputedStyle(paragraph).backgroundColor,
        othersClear: others.every(p => getComputedStyle(p).backgroundColor === 'rgba(0, 0, 0, 0)')
      };
    });
    assert.deepEqual(styles, {cue:'rgb(213, 232, 217)', paragraph:'rgba(213, 232, 217, 0.4)', othersClear:true});
  };
  await checkHighlight();
  await page.tap('#play');
  await until(second);
  await centered(page);
  await page.evaluate(()=>{recording.currentTime=5;});
  await until('随着自然语言成为更通用的交互界面，');
  await centered(page);
  await page.evaluate(()=>{recording.currentTime=14.45;});
  await until(list);
  await centered(page);
  assert.ok(await scroll() > firstTop,'同一自然段内换到后面的小段也应居中');
  assert.ok(await active.evaluate(n => n.getClientRects().length > 1),'跨行高亮');
  await page.tap('#play');
  assert.equal(await page.evaluate(()=>recording.paused),true);
  await pick(page,'rate','1.5');
  assert.equal(await active.textContent(),list);
  await page.tap('#play');
  await page.waitForFunction(()=>recording.currentTime > 16.5);
  assert.equal(await active.textContent(),list);
  await page.evaluate(()=>{recording.currentTime=recording.duration-.25;});
  await page.waitForFunction(()=>!recording.paused && recording.duration > 80);
  assert.match(await active.textContent(),/^Hello-Agents/);
  await centered(page);
  await checkHighlight();
  const secondTop = await scroll();
  assert.ok(secondTop > firstTop);
  await page.evaluate(()=>{recording.currentTime=86;});
  await until('把核心原理、设计取舍与动手实验串成一条清晰路线。');
  await centered(page);
  assert.equal(await active.evaluate(cue => cue.closest('p').querySelectorAll('[data-part]').length),2,'自然段跨两段录音');
  await checkHighlight();
  assert.ok(await scroll() > secondTop,'同一音频内跨自然段也要滚动');
  const visible = () => active.evaluate(el=>{
    const r=el.getBoundingClientRect(),v=document.getElementById('pages').getBoundingClientRect();
    return r.top >= v.top && r.bottom <= v.bottom;
  });
  assert.ok(await visible());
  await page.tap('#play');
  await page.locator('#pages').evaluate(el=>{el.scrollTop=0;});
  assert.equal(await visible(),false);
  await page.tap('#locate');
  await centered(page);
  assert.ok(await visible());
  // Re-selecting the current chapter must not rewind; explicitly jump to its first cue.
  await page.tap('#openCatalog');
  await page.locator('#chapters button').first().tap();
  await require('./tests/parked.cjs')(page.locator('#catalogDrawer'));
  await until('把核心原理、设计取舍与动手实验串成一条清晰路线。');
  await page.tap('#openPlayback');
  await pick(page,'model','1');
  await pick(page,'rate','1');
  await page.tap('#closePlayback');
  await page.locator('#paragraphs [data-cue]').first().dblclick();
  await page.waitForFunction(()=>!recording.paused && recording.duration > 23 && recording.duration < 25);
  await page.evaluate(()=>{recording.currentTime=17.75;});
  await until(list);
  await page.tap('#play');
  await pick(page,'model','2');
  await page.tap('#play');
  assert.match(await page.innerText('#play'), /暂停/);
  assert.equal(await page.textContent('#status'),'');
  assert.ok(await page.evaluate(text => spoken.text.startsWith(text),list),'切换声音从当前句续读');
  await page.locator('#paragraphs [data-cue]').first().dblclick();
  await page.evaluate(()=>spoken.onboundary({charIndex:spoken.text.indexOf('大语言模型')}));
  assert.equal(await active.textContent(),second);
  await centered(page);
  await page.evaluate(()=>spoken.onboundary({charIndex:spoken.text.indexOf('规划步骤')}));
  await until(list);
  await centered(page);
  await page.evaluate(()=>spoken.onboundary({charIndex:spoken.text.indexOf('观察反馈')}));
  assert.equal(await active.textContent(),list);
  await page.tap('#play');
  assert.match(await page.innerText('#play'), /播放/);
  assert.equal(await page.textContent('#status'),'');
  await page.evaluate(()=>spoken.onboundary({charIndex:0}));
  assert.equal(await active.textContent(),list);
  await page.tap('#forward');
  assert.equal(await page.locator('.reading-cue').count(),1);
  assert.match(await active.textContent(),/^Hello-Agents/);
  await centered(page);
  assert.deepEqual(errors,[]);
});

test('首尾高亮小段、跨格式文字、字号和横竖屏变化均按高亮范围居中', {
  skip: !fs.existsSync(playwright) && 'Install Playwright to run the offline browser check'
}, async t => {
  const {chromium} = require(playwright);
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome',
    args:['--mute-audio','--disable-dev-shm-usage']});
  t.after(() => browser.close());
  const page = await browser.newPage({viewport:{width:768,height:1024},reducedMotion:'reduce',isMobile:true,hasTouch:true});
  page.setDefaultTimeout(6000);
  const origin = 'https://reader.test/';
  await page.route('**/*',r => r.request().url() === origin
    ? r.fulfill({body:html,contentType:'text/html;charset=utf-8'}) : r.abort());
  await page.addInitScript(() => {
    localStorage.readerModel='2';
    Object.defineProperty(window,'speechSynthesis',{value:{cancel(){},speak(u){window.spoken=u;u.onstart();}}});
    window.SpeechSynthesisUtterance = class {constructor(text){this.text=text;}};
  });
  await page.goto(origin);
  await centered(page);
  await page.locator('#scrubber').press('End');
  await page.waitForFunction(() => document.querySelector('#paragraphs .on') === document.querySelector('#paragraphs p:last-child [data-part]'));
  await centered(page);
  await page.tap('#play');
  await page.evaluate(() => spoken.onboundary({charIndex:spoken.text.indexOf('code/')}));
  await page.tap('#play');
  assert.ok(await page.locator('.reading-cue').count() > 1,'高亮跨越行内代码');
  await centered(page);
  await page.setViewportSize({width:390,height:844});
  await centered(page);
  await page.tap('#typeSettings');
  await page.tap('[data-size=large]');
  await page.tap('#closePrefs');
  await centered(page);
  await page.setViewportSize({width:568,height:320});
  await centered(page);
  await page.tap('#play');
  await page.evaluate(() => spoken.onboundary({charIndex:spoken.text.length-1}));
  await page.tap('#play');
  assert.ok(await page.locator('#paragraphs [data-cue]').last().evaluate(n => n.classList.contains('reading-cue')));
  await centered(page);
  await page.locator('#scrubber').press('Home');
  await page.waitForFunction(() => document.querySelector('#paragraphs .on').dataset.part === '0');
  await page.setViewportSize({width:430,height:932});
  await centered(page);
});
