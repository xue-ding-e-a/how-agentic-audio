// Offline regression tests. No API key, TTS service or network access needed.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {readFileSync} = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const {book} = require('./test-book.cjs');
const {splitCues,splitRecording} = require('./reading-cues.js');
const source = require('./recording-cues.json');
const {align} = require('./align-recordings.cjs');
const root = path.resolve(__dirname,'..');
const html = readFileSync(path.join(root,'index.html'),'utf8');
const sheet = JSON.parse(html.split('const recordingCues = ')[1].split(';\n')[0]);

test('多读、漏读、同音字及重复短句不会把后续起点拖偏', () => {
  const cues = splitCues('保存行程，检查，检查，继续执行。');
  const levels = Array(610).fill(23);
  for (const [a,b] of [[10,130],[180,220],[270,315],[400,595]]) levels.fill(65,a,b);
  const tokens = [[100,'保'],[300,'存'],[590,'形'],[940,'成'],[1780,'检'],[2000,'查'],
    [2700,'检'],[2940,'查'],[3010,'啊'],[4010,'继'],[4310,'续'],[5560,'行']];
  assert.deepEqual(align(cues,{tokens,levels,ms:6100}).starts, [0,1770,2670,3970]);
  assert.deepEqual(align(cues,{tokens,levels,ms:6100},{[cues[2].offset]:2730}).starts, [0,1770,2700,3970]);
});

test('全书每个高亮点：切换前后、倒退及跳转使用同一边界', () => {
  const env = {};
  vm.runInNewContext(readFileSync(path.join(__dirname,'reading-cues.js'),'utf8') +
    '\nglobalThis.setBlock = block => { cueBlock = block; };',env);
  let total=0, recordings=0;
  for (const {parts} of book) for (const {s,key} of parts) {
    const cues = splitRecording(s), {starts} = sheet['0:'+key];
    const row = source[`audio/${key}.mp3`] || source[`0-0-${recordings}.mp3`];
    assert.deepEqual(cues.map(q=>q.offset),row.offsets,key);
    assert.deepEqual(starts,row.starts,key);
    assert.equal(cues.length, starts.length,key);
    env.setBlock({cues,starts});
    for (let i=cues.length-1; i>=0; i--) {
      const t = starts[i]/1000;
      assert.equal(env.cueSeconds(i),t);
      assert.equal(env.cueAt(t),i);
      if (i) assert.equal(env.cueAt(t-.001),i-1);
      total++;
    }
    recordings++;
  }
  assert.equal(recordings,Object.keys(sheet).length);
  console.log(`${recordings} recordings, ${total} cue starts checked`);
});

// Onsets independently checked against the source waveforms and the spoken
// words. The old proportional/pause-only estimates missed these by seconds.
const cases = [
  ['c3e4bc430f654f7092a1','一次任务经历应当留下什么经验？',43.80],
  ['c3e4bc430f654f7092a1','经验怎样转化为可持续执行的指令与技能？',46.79],
  ['c3e4bc430f654f7092a1','哪些规则明确的步骤可以进一步写入运行程序？',50.79],
  ['201bf6712765e0b88ce7','模型随后发出的实际工具调用',26.98],
  ['243a2b81206b60dbc37f','工具返回帮助模型继续推进',32.15],
  ['1d24e5f9350d23328753','可以看到，',52.49],
];
test('真机尺寸：连续提前、滞后、数字表后的双击定位、变速、暂停预览和回跳', async t => {
  const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome',
    args:['--disable-dev-shm-usage','--mute-audio']});
  t.after(()=>browser.close());
  const page = await browser.newPage({viewport:{width:390,height:844}, isMobile:true, hasTouch:true,reducedMotion:'reduce'});
  page.setDefaultTimeout(9000);
  const origin = 'https://reader.test/', errors = [];
  page.on('pageerror',e=>errors.push(e.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (url === origin) return route.fulfill({body:html,contentType:'text/html;charset=utf-8'});
    const file = url.slice(origin.length);
    if (url.startsWith(origin) && /^(audio\/[a-f0-9]{20}\.mp3|book-art\/[a-f0-9]{8}\.(png|jpg|svg))$/.test(file)) {
      return route.fulfill({path:path.join(root,file)});
    }
    errors.push(url);
    return route.abort();
  });
  await page.addInitScript(() => {
    window.Audio = class extends Audio { constructor(){ super(); window.recording = this; } };
    // A measured recording must still work when offline decoding isn't available.
    window.OfflineAudioContext = window.webkitOfflineAudioContext = undefined;
  });
  await page.goto(origin);
  for (const [key,prefix,at] of cases) {
    const c=book.findIndex(b=>b.parts.some(p=>p.key===key));
    const p=book[c].parts.findIndex(p=>p.key===key), {s}=book[c].parts[p];
    const offset=s.indexOf(prefix), i=splitRecording(s).findIndex(c=>c.offset===offset);
    assert.ok(offset>=0 && i>0);
    const start=sheet['0:'+key].starts[i]/1000;
    assert.ok(Math.abs(start-at)<.1,`${prefix}: ${start}`);
    await page.evaluate(c=>document.querySelector('#chapters').children[c].click(),c);
    const selector=`[data-part="${p}"] [data-cue="${offset}"]`;
    await page.locator(selector).first().evaluate(node=>node.dispatchEvent(new MouseEvent('dblclick',{bubbles:true})));
    await page.waitForFunction(()=>!recording.paused && !recording.seeking && recording.readyState>=3);
    const time=await page.evaluate(()=>recording.currentTime);
    assert.ok(time>=start-.01 && time<start+.6,`${prefix}: ${time} vs ${start}`);
    assert.ok(await page.locator(selector+'.reading-cue').count());
    await page.evaluate(()=>document.getElementById('play').click());
    const preview = await page.evaluate(t=>{
      const slider=document.getElementById('scrubber');
      slider.value=t+.2;
      slider.dispatchEvent(new Event('input'));
      const text=document.getElementById('previewText').textContent;
      slider.value=t-.8;
      slider.dispatchEvent(new Event('change'));
      return text;
    },start);
    assert.ok(preview.startsWith(prefix));
    assert.equal(await page.locator(selector+'.reading-cue').count(),0);
    await page.evaluate(()=>{
      const rate=document.getElementById('rate');
      rate.value='2'; rate.dispatchEvent(new Event('change'));
      document.getElementById('play').click();
    });
    await page.waitForFunction(sel=>document.querySelector(sel+'.reading-cue'),selector);
    const crossed=await page.evaluate(()=>recording.currentTime);
    assert.ok(crossed>=start && crossed<start+.45,`${prefix}: crossed at ${crossed} vs ${start}`);
    await page.evaluate(()=>document.getElementById('play').click());
  }
  assert.deepEqual(errors,[]);
});
