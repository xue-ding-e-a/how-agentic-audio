// End-to-end public build: real local HTTP and IndexedDB, synthetic books,
// captured Web Speech utterances and mock providers. No external requests.
const assert = require('node:assert/strict');
const path = require('node:path');
const {once} = require('node:events');
const CFB = require('cfb');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const {createServer} = require('./library-server.cjs');

function legacyWord() {
  const file = CFB.utils.cfb_new(), text = '第一章 出发\r这里是旧格式的正文。\r';
  const word = Buffer.alloc(4096), table = Buffer.alloc(4096);
  word.writeUInt16LE(0xa5ec,0); word.writeUInt16LE(0xc1,2);
  word.writeUInt32LE(text.length,76); word.writeUInt32LE(21,422);
  word.write(text,1024,'utf16le');
  table[0] = 2; table.writeUInt32LE(16,1); table.writeUInt32LE(text.length,9); table.writeUInt32LE(1024,15);
  CFB.utils.cfb_add(file,'WordDocument',word);
  CFB.utils.cfb_add(file,'0Table',table);
  return CFB.write(file,{type:'buffer'});
}

async function run(browser,origin) {
  const page = await browser.newPage({viewport:{width:360,height:780},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
  const errors = [], calls = [], audio = [], scans = [], ocrFiles = [];
  const secret = 'fake-credential-123', cors = {'Access-Control-Allow-Origin':'*'};
  let failOnCall = 0, suspend, listStatus = 200, pendingList;
  const queries = [];
  page.setDefaultTimeout(6500);
  page.on('pageerror',e => { errors.push(e.stack); console.error(e.stack); });
  await page.route('**/*',async route => {
    const req = route.request(), url = req.url();
    if (url.startsWith(origin+'/library-vendor/ocr/')) {
      assert.equal(req.method(),'GET');
      assert.equal(req.postData(),null);
      ocrFiles.push(url.split('/').pop());
    }
    if (url === origin+'/api/import-url') {
      const address = req.postDataJSON().url;
      assert.match(address,/^https:\/\/book.test\/(abc|def)$/);
      return route.fulfill({json:{html:address.endsWith('def') ? '<title>第二章 雾散</title><main>船靠岸了。</main>' : '<nav>菜单</nav><article><h1>网页书</h1><p>海面起雾。</p><script>throw Error()</script></article>'}});
    }
    if (url === origin+'/' || url.startsWith(origin+'/library-vendor/') || url.startsWith(origin+'/book-art/')) return route.continue();
    if (url === 'https://ai.test/v1beta/models' || url === 'https://ai.test/anthropic/v1/models') {
      const headers = await req.allHeaders(), gemini = url.includes('/v1beta/');
      assert.equal(headers[gemini ? 'x-goog-api-key' : 'x-api-key'],secret);
      assert.ok(!headers.authorization && !headers.referer && !req.postData());
      return route.fulfill({headers:cors,json:gemini ? {models:[{name:'models/gemini-demo'}]} : {data:[{id:'claude-demo'}]}});
    }
    if (url === 'https://ai.test/v1/models') {
      queries.push({method:req.method(),headers:await req.allHeaders(),body:req.postData()});
      if (pendingList) await pendingList;
      return route.fulfill({headers:cors,status:listStatus,json:listStatus === 200 ? {data:[
        {id:'chat-test', input_modalities:['text']},'general', {model_id:'vision-test', capabilities:{vision:true}},
        'tts-1','chat-test','embedding-v3','__manual__',null,'echo-'+secret,
        {name:'team/custom:latest',supports_vision:false},{model:'agent-'+ 'x'.repeat(150)}
      ]} : {error:secret}});
    }
    if (url === 'https://ai.test/v1/chat/completions') {
      assert.equal((await req.allHeaders()).authorization,'Bearer '+secret);
      const body = req.postDataJSON();
      if (Array.isArray(body.messages[1].content)) {
        assert.equal(body.model,'vision-test');
        const image = body.messages[1].content[0].image_url.url;
        assert.match(image,/^data:image\/jpeg;base64,/);
        scans.push(image);
        if (scans.length === 2) return route.fulfill({headers:cors,status:429,json:{error:'limited'}});
        const content = scans.length === 1 ? '# 海上日出\n清晨的海面。' : '太阳从云层里升起。';
        return route.fulfill({headers:cors,json:{choices:[{message:{content}}]}});
      }
      assert.equal(body.model,'chat-test');
      calls.push(body);
      const payload = JSON.parse(body.messages[1].content);
      assert.ok(Array.isArray(payload));
      const value = {title:'晚风集',chapters:[{start:0,title:'初见'},{start:2,title:'重逢'}]};
      return route.fulfill({headers:cors,json:{choices:[{message:{content:JSON.stringify(value)}}]}});
    }
    if (url === 'https://tts.test/v1/audio/speech') {
      audio.push(req.postDataJSON());
      if (suspend) await suspend;
      if (audio.length === failOnCall) return route.fulfill({headers:cors,status:429,json:{error:'limited'}});
      return route.fulfill({headers:cors,path:path.join(__dirname,'../0-0-0.mp3'),contentType:'audio/mpeg'});
    }
    errors.push(url); return route.abort();
  });
  await page.addInitScript(() => {
    window.said = [];
    Object.defineProperty(window,'speechSynthesis',{value:{cancel(){},getVoices(){return [];},speak(utterance){
      window.currentTurn = utterance;
      window.said.push([utterance.text,utterance.pitch]);
      utterance.onstart?.();
    }}});
  });
  const click = name => page.tap('#'+name);
  const text = name => page.textContent('#'+name);
  const wait = (selector,options) => page.waitForSelector(selector,options);
  const fill = (name,value) => page.fill('#'+name,value);
  const add = async () => { await click('openLibrary'); await click('addBook'); };
  const manageAudio = async () => { await click('openPlayback'); await click('manageAudio'); };
  const switchTo = async title => {
    await click('openLibrary');
    await page.locator('#bookList button').filter({hasText:title}).first().tap();
    await wait('#library',{state:'hidden'});
    assert.equal(await text('brand i'),title);
  };
  const close = id => click(id+' [data-dismiss]');
  await page.goto(origin+'/');
  await wait('#paragraphs .on');
  assert.equal(await page.locator('#toolbar button').count(),5);
  assert.equal(await page.locator('#openListening').count(),0);
  assert.equal(await page.getAttribute('#openLibrary','aria-label'),'切换电子书');
  assert.equal(await text('openLibrary'),'');
  assert.equal(await page.locator('#openLibrary svg').count(),1);
  await click('openCatalog'); await page.locator('#chapters button').nth(1).tap();
  await add();
  assert.deepEqual(await page.locator('#importTabs button').allTextContents(),['文件','图片','网页']);
  assert.equal(await page.locator('#pastedBook,#useScan').count(),0);
  const importLayout = () => Promise.all(['#importer','#importTabs','#extractBook'].map(s => page.locator(s).boundingBox()));
  const fileLayout = await importLayout();
  assert.equal(await page.locator('#importer .libBody').evaluate(el => el.offsetHeight),394);
  const help = page.locator('#importHelp > summary');
  const guide = page.locator('#importHelp .importGuide');
  const showHelp = async topic => {
    await help.tap();
    const section = guide.locator(`#${topic}ApiGuide`);
    await section.waitFor();
    assert.equal(await guide.locator('section:visible').count(),1);
    assert.deepEqual(await section.locator('h4 strong').allTextContents(),['不配置 AI','配置 AI 后']);
    assert.equal(await page.isVisible('#guideDefault'),topic !== 'outline');
    assert.match(await guide.innerText(),/调用接口需联网.*可能计费/);
    return section.locator(':scope > div').allInnerTexts();
  };
  for (const tab of ['image','url','file']) {
    await click(`importTabs [data-tab=${tab}]`);
    assert.deepEqual(await importLayout(),fileLayout,`Stable import layout: ${tab}`);
    assert.equal(await text('extractBook'),'提取图书');
    assert.ok(await page.isEnabled('#extractBook'));
    assert.ok(await page.locator('#extractBook').evaluate(b => getComputedStyle(b).opacity === '1' && getComputedStyle(b).backgroundColor === 'rgb(23, 90, 76)'));
    assert.ok(await guide.isHidden());
    assert.ok(await help.isVisible());
    assert.ok(await help.evaluate(icon => {
      const group = icon.closest('[role=group]'), settings = group.querySelector('[data-ai]');
      const close = icon.closest('header').querySelector('[data-dismiss]');
      const a = icon.getBoundingClientRect(), b = settings.getBoundingClientRect();
      return a.right === b.left && a.top === b.top && a.height === b.height && a.width >= 36 &&
        getComputedStyle(group).backgroundColor !== 'rgba(0, 0, 0, 0)' &&
        !group.contains(close) && close.getBoundingClientRect().left - b.right >= 8;
    }), 'AI help and settings share a pill, separate from the close button');
    const [local,ai] = await showHelp(tab);
    assert.deepEqual(await importLayout(),fileLayout,'Help does not resize or shift the importer');
    assert.match(local,/本机.*免费/s);
    assert.match(await text('guideDefault'),/提取图书.*不调用外部 AI 接口/);
    assert.equal(await text('guideModel'),'');
    assert.ok(await guide.evaluate(node => {
      const frame = node.closest('dialog').getBoundingClientRect(), rect = node.getBoundingClientRect();
      return rect.left >= frame.left && rect.right <= frame.right && rect.bottom <= frame.bottom &&
        rect.top >= node.previousElementSibling.getBoundingClientRect().bottom && node.scrollWidth <= node.clientWidth;
    }),`Anchored ${tab} comparison fits the importer`);
    if (tab === 'image') {
      assert.match(local,/Tesseract OCR.*LSTM.*逐行.*简体中文.*英文.*不上传图片.*印刷体.*手写字.*多栏/s);
      assert.match(ai,/视觉模型.*改用 AI 识别.*确认.*逐页上传图片.*字形.*上下文.*阅读顺序.*手写字.*漏字/s);
      await help.tap();
    } else if (tab === 'url') {
      assert.match(local,/DOM.*联网.*article.*main.*过滤.*按标题分章.*漏段.*广告/s);
      assert.match(ai,/对话模型.*校对.*AI 识别书名与目录.*段落编号.*段首.*语义.*起始段.*不改正文.*分错章.*不访问网页.*登录.*跨域.*动态加载/s);
      assert.equal(await page.getAttribute('#bookURL','placeholder'),'请粘贴要导入的网页链接');
      assert.equal(await page.inputValue('#bookURL'),'');
      assert.doesNotMatch(await text('importSources [data-source=url]'),/每行|合为|章节|分章/);
      await page.keyboard.press('Escape');
    } else {
      assert.match(local,/PDF\.js.*文字层.*位置.*不上传.*纯扫描页/s);
      assert.match(ai,/视觉模型.*识别扫描版 PDF.*确认.*疑似扫描页.*逐页上传.*上下文.*转录.*漏字/s);
      await page.tap('#fileTools summary');
      assert.match(await guide.innerText(),/DOCX.*fflate.*DOMParser.*DOC.*CFB.*TXT.*TextDecoder.*Markdown.*HTML.*DOM/s);
      await help.tap();
    }
    await guide.waitFor({state:'hidden'});
    assert.ok(await page.isVisible('#importer'));
  }
  await showHelp('file');
  assert.ok(await page.isHidden('#fileTools dl'));
  const action = fileLayout[2];
  // Tap the scrim over the action, just below the guide.
  const popup = await guide.boundingBox();
  const y = action.y+action.height-6;
  assert.ok(y>popup.y+popup.height);
  await page.touchscreen.tap(action.x+action.width/2,y);
  assert.ok(await guide.isHidden());
  assert.equal(await text('importStatus'),'','Dismissing the help must not click through to extraction');
  assert.equal(queries.length+calls.length+scans.length,0,'Import tips do not contact a provider');
  const picker = page.locator('.bookPicker');
  assert.equal(await text('filePrompt'),'从文件夹选择文件');
  assert.match(await picker.innerText(),/PDF.*Word.*DOC.*DOCX\s*）\s*最大 50 MB\s*TXT、Markdown、HTML\s*最大 8 MB/);
  const box = await picker.boundingBox();
  assert.ok(box.width > box.height && box.width === fileLayout[2].width);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'),picker.tap({position:{x:18,y:box.height-18}})]);
  assert.equal(chooser.isMultiple(),false);
  const name = '长文件名'.repeat(12)+'.PDF';
  await chooser.setFiles({name,mimeType:'application/pdf',buffer:Buffer.alloc(2048)});
  assert.equal(await text('pickedFile'),name);
  assert.match(await text('filePrompt'),/2 KB.*更换文件/);
  assert.ok(await page.isVisible('#scanPdf'));
  assert.ok(await picker.evaluate(el => el.scrollWidth <= el.clientWidth && el.parentElement.scrollHeight <= el.parentElement.clientHeight));
  await showHelp('file');
  await help.tap();
  for (const [ext,tool] of [['docx','DOMParser'],['doc','CFB'],['MD','TextDecoder'],['markdown','TextDecoder'],['htm','DOM'],['html','DOM']]) {
    await page.setInputFiles('#bookFile',{name:'示例.'+ext,mimeType:'application/octet-stream',buffer:Buffer.from('example')});
    const [local,ai] = await showHelp('text');
    assert.ok(local.includes(tool));
    assert.match(ai,/对话模型.*段首样本.*不改正文/s);
    assert.doesNotMatch(await guide.innerText(),/扫描版 PDF/);
    await help.tap();
  }
  await page.setInputFiles('#bookFile',{name:'笔记.txt',mimeType:'text/plain',buffer:Buffer.from('初次见面。\n<img src=x onerror=alert(1)>\n后来又见。\n最后一段。')});
  assert.equal(await text('pickedFile'),'笔记.txt');
  assert.ok(await page.isHidden('#scanPdf'));
  assert.deepEqual(await importLayout(),fileLayout,'File selection keeps the import action in place');
  assert.match((await showHelp('text'))[0],/TextDecoder.*UTF-8/);
  await help.tap();
  await click('extractBook');
  const [rules,outline] = await showHelp('outline');
  assert.match(rules,/正则表达式.*第一章.*按长度/s);
  assert.match(outline,/对话模型.*段落编号.*段首样本.*180.*56.*起始段.*合并目录.*不会改写正文/s);
  await help.tap();
  await click('identifyBook');
  assert.match(await text('importStatus'),/设置/);
  await click('importer [data-ai]');
  for (const id of ['fetchChatModels','visionModel','chatModel','saveChat']) assert.ok(await page.isDisabled('#'+id));
  const checkChatLayout = async () => {
    assert.ok(await page.locator('#aiPanel').evaluate(panel => {
      const rect = panel.getBoundingClientRect(), footer = panel.querySelector('footer').getBoundingClientRect();
      const body = panel.querySelector('.libBody');
      return Math.abs(rect.x*2+rect.width-innerWidth) < 1 && Math.abs(rect.y*2+rect.height-innerHeight) < 1 &&
        body.scrollWidth <= body.clientWidth+1 && footer.bottom <= innerHeight && body.getBoundingClientRect().bottom <= footer.top+1;
    }),'Centered settings with a scrollable body and fixed footer');
  };
  await checkChatLayout();
  assert.equal(await page.getAttribute('#chatURL','placeholder'),await page.getAttribute('#apiEndpoint','placeholder'));
  assert.equal(await page.getAttribute('#chatKey','type'),'password');
  assert.ok(await page.isHidden('#forgetChat'));
  await fill('chatURL','http://ai.test/v1'); await fill('chatKey',secret);
  assert.match(await text('aiStatus'),/HTTPS/);
  assert.ok(await page.isDisabled('#fetchChatModels'));
  await fill('chatURL','https://ai.test/v1');
  assert.equal(await page.inputValue('#chatKey'),'');
  await fill('chatKey','Bearer '+secret);
  assert.ok(await page.isDisabled('#fetchChatModels'));
  await fill('chatKey',secret);
  assert.equal(queries.length,0);
  const fetchList = async () => { await click('fetchChatModels'); await wait('#fetchChatModels:enabled'); };
  await fetchList();
  const options = id => page.locator('#'+id+' option').evaluateAll(nodes => nodes.map(o => o.value));
  const allModels = ['','chat-test','general','vision-test','tts-1','embedding-v3','team/custom:latest','agent-'+'x'.repeat(150),'__manual__'];
  assert.deepEqual(await options('chatModel'),allModels);
  assert.deepEqual(await options('visionModel'),allModels);
  assert.ok(await page.isDisabled('#saveChat'));
  await page.selectOption('#chatModel','chat-test');
  assert.match(await text('visionModel option:first-child'),/沿用对话模型/);
  await page.selectOption('#visionModel','vision-test');
  await fetchList();
  assert.equal(await page.inputValue('#chatModel'),'chat-test');
  assert.equal(await page.inputValue('#visionModel'),'vision-test');
  await click('saveChat');
  await wait('#aiPanel',{state:'hidden'});
  assert.equal(await page.inputValue('#chatKey'),'');
  assert.equal(queries.length,2);
  assert.equal(calls.length,0);
  await showHelp('outline');
  assert.equal(await text('guideModel'),'当前对话模型：chat-test');
  await help.tap();
  assert.equal(calls.length+scans.length,0);
  await click('importer [data-ai]');
  assert.equal(await page.inputValue('#chatModel'),'chat-test');
  assert.ok(await page.isEnabled('#saveChat'));
  let finishList;
  pendingList = new Promise(resolve => {finishList=resolve;});
  await Promise.all([page.waitForRequest('https://ai.test/v1/models'),click('fetchChatModels')]);
  assert.ok(await page.isDisabled('#saveChat'));
  await fill('chatURL','https://other.test/v1');
  finishList(); pendingList=null;
  assert.equal(await page.inputValue('#chatKey'),'');
  assert.ok(await page.isDisabled('#fetchChatModels'));
  assert.deepEqual(await options('chatModel'),['','__manual__']);
  await close('aiPanel');
  await click('identifyBook');
  await wait('#draftChapters li:nth-child(2)');
  assert.equal(await page.inputValue('#bookName'),'晚风集');
  await click('saveBook');
  await wait('html[data-edition] #paragraphs .on');
  assert.equal(await text('brand i'),'晚风集');
  assert.equal(await page.locator('#paragraphs img').count(),0);
  assert.match(await text('paragraphs'),/<img/);
  assert.equal(await page.getAttribute('#model','value'),'2');
  await click('play');
  assert.equal((await page.evaluate(() => said[0]))[0],'初次见面。');
  await click('play'); await click('openCatalog'); await page.locator('#chapters button').nth(1).tap();
  assert.equal(await page.textContent('h1'),'重逢');
  await click('forward');
  assert.equal(await text('elapsed'),'第 2 段');
  console.log('PASS: local preview, optional AI outline, text-only rendering, system speech, chapter and part selection');

  await manageAudio(); await click('listenNow');
  assert.equal(await page.evaluate(() => said.at(-1)[0]),'最后一段。');
  await click('play');
  // Clear the chat session: narration must work without a chat model.
  await page.reload(); await wait('html[data-edition] #paragraphs .on');
  await manageAudio(); await click('configureSpeech');
  await fill('apiEndpoint','https://tts.test/v1'); await fill('apiKey','tts-'+secret);
  await page.selectOption('#apiModel','__manual__'); await fill('apiModelCustom','custom-tts');
  await fill('apiVoiceCustom','voice-a'); await click('applyAPI');
  page.once('dialog',d => d.dismiss()); await click('renderBook');
  assert.equal(audio.length,0);
  failOnCall = 2;
  page.once('dialog',d => d.accept()); await click('renderChapter');
  await wait('#studioStatus[data-error]');
  assert.match(await text('studioStatus'),/限流/);
  assert.match(await text('listenSource'),/1\/2/);
  assert.equal(await page.isHidden('#downloadChapter'),true);
  page.once('dialog',d => d.accept()); await click('renderChapter');
  await wait('#downloadChapter');
  assert.deepEqual(audio.map(b => b.input),['后来又见。','最后一段。','最后一段。']);
  assert.ok(audio.every(b => b.voice === 'voice-a' && b.response_format === 'mp3'));
  const [download] = await Promise.all([page.waitForEvent('download'),click('downloadChapter')]);
  assert.match(download.suggestedFilename(),/晚风集.*重逢\.mp3$/);
  const file = require('node:fs').readFileSync(await download.path());
  const seconds = await page.evaluate(async encoded => {
    const decoder = new OfflineAudioContext(1,1,8000);
    const decoded = await decoder.decodeAudioData(Uint8Array.from(atob(encoded),ch => ch.charCodeAt(0)).buffer);
    return decoded.duration;
  },file.toString('base64'));
  assert.ok(seconds > 40 && seconds < 45, `two complete clips: ${seconds}s`);
  page.once('dialog',d => d.accept()); await click('renderBook');
  await page.waitForFunction(() => document.querySelector('#renderBook').hidden);
  assert.deepEqual(audio.slice(3).map(b => b.input),['初次见面。','<img src=x onerror=alert(1)>']);
  await click('listenNow'); await wait('#dock.timed'); await click('play');
  assert.equal(await text('paragraphs .on'),'最后一段。');
  assert.ok(!JSON.stringify(await page.evaluate(() => [localStorage,sessionStorage])).includes(secret));
  await page.reload(); await wait('html[data-edition] #paragraphs .on');
  assert.equal(await page.getAttribute('#model','value'),'4');
  assert.equal(await page.getAttribute('#play','aria-label'),'播放');
  await click('play'); await wait('#dock.timed'); await click('play');
  assert.equal(audio.length,5);
  await manageAudio();
  page.once('dialog',d => d.accept()); await click('clearChapter');
  await wait('#downloadChapter',{state:'hidden'}); await click('listenNow');
  assert.equal(await page.evaluate(() => said.at(-1)[0]),'最后一段。');
  await click('play');
  assert.equal(await text('elapsed'),'第 2 段');
  assert.equal(calls.length,1);
  await manageAudio(); await click('configureSpeech');
  await fill('apiKey','tts-'+secret);
  await page.selectOption('#apiModel','__manual__'); await fill('apiModelCustom','custom-tts');
  await fill('apiVoiceCustom','voice-a'); await click('applyAPI');
  let release;
  suspend = new Promise(resolve => { release = resolve; });
  page.once('dialog',d => d.accept());
  await Promise.all([page.waitForRequest('https://tts.test/v1/audio/speech'),click('renderChapter')]);
  await click('studio [data-cancel]');
  await page.waitForFunction(() => document.querySelector('#studioStatus').textContent.includes('已停止'));
  release(); suspend = null;
  assert.equal(await page.isHidden('#downloadChapter'),true);
  await close('studio');
  console.log('PASS: exact narration, interrupted TTS resume, chapter MP3 decoding, cached playback, system fallback and billing guards');

  await add(); await click('importTabs [data-tab=url]');
  await fill('bookURL','https://book.test/abc\nhttps://book.test/def'); await click('extractBook'); await click('saveBook');
  await wait('#importer:not([open])',{state:'attached'});
  assert.equal(await text('brand i'),'网页书');
  assert.doesNotMatch(await text('paragraphs'),/菜单|throw/);
  assert.equal(await page.locator('#chapters button').count(),2);
  await manageAudio(); await page.selectOption('#audioChapter','1'); await click('listenNow');
  assert.match(await text('paragraphs'),/船靠岸了/);
  assert.equal(audio.length,6);
  await click('play');
  await page.reload(); await wait('html[data-edition] #paragraphs .on');
  assert.equal(await text('brand i'),'网页书');
  await switchTo('晚风集');
  assert.equal(await text('paragraphs .on'),'最后一段。');
  await switchTo('网页书');
  assert.match(await text('paragraphs'),/船靠岸了/);
  await switchTo('网页书');
  assert.match(await text('paragraphs'),/船靠岸了/);
  console.log('PASS: icon-only book switching, reload and independent book positions');
  await add(); await click('importTabs [data-tab=file]');
  assert.equal(await text('pickedFile'),'');
  assert.equal(await text('filePrompt'),'从文件夹选择文件');
  await page.setInputFiles('#bookFile',{name:'旧书.doc',mimeType:'application/msword',buffer:legacyWord()});
  await click('extractBook'); await wait('#bookName');
  assert.match(await page.inputValue('#draftText'),/旧格式的正文/);
  await close('importer');
  await page.locator('#bookList button').filter({hasText:'How Agentic'}).tap();
  await page.waitForFunction(() => document.querySelector('#brand i').textContent === 'How Agentic');
  assert.match(await page.textContent('h1'),/认识智能体/);
  assert.equal(await page.getAttribute('#model','value'),'0');
  await click('openLibrary');
  await wait('#bookList [aria-current=true]');
  assert.match(await text('bookList [aria-current=true]'),/How Agentic/);
  assert.equal(await page.locator('#bookList button+button:visible').count(),0);
  await click('manageBooks');
  page.once('dialog', dialog => dialog.accept());
  await page.locator('#bookList>div').filter({hasText:'晚风集'}).locator('button').last().tap();
  await page.waitForFunction(() => document.querySelectorAll('#bookList>div').length === 2);
  const saved = await page.evaluate(async () => {
    const db = await new Promise(resolve => { const req = indexedDB.open('yuanshan.library'); req.onsuccess = () => resolve(req.result); });
    return Promise.all([...db.objectStoreNames].map(name => new Promise(resolve => {
      const req = db.transaction(name).objectStore(name).getAll(); req.onsuccess = () => resolve([name,req.result]);
    })));
  });
  assert.equal(Object.fromEntries(saved).clips.length,0);
  assert.equal(Object.fromEntries(saved).narrations.length,0);
  assert.doesNotMatch(JSON.stringify(saved),/晚风集|fake-credential/);
  console.log('PASS: URL import, legacy Word worker, built-in recording isolation, persistent shelf and cascading removal');

  await click('addBook'); await click('importTabs [data-tab=image]');
  assert.ok(await page.isHidden('#scanImages'));
  await click('extractBook');
  assert.match(await text('importStatus'),/先选择书页图片/);
  await page.setInputFiles('#imageFiles',{name:'bad.png',mimeType:'image/png',buffer:Buffer.from('<svg/>')});
  await wait('#importStatus[data-error]');
  assert.equal(await page.locator('#imagePages img').count(),0);
  // Real WebAssembly OCR, not a provider stub. Test both languages and reuse
  // results in the new order, without storing the source photographs.
  const samples = await page.evaluate(() => [
    ['第一章 海上日出','清晨的海面，太阳从云层里升起。'],
    ['The morning sun shines over the sea.']
  ].map(lines => {
    const canvas = document.createElement('canvas');
    canvas.width = 950; canvas.height = 220;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = 'white'; ctx.fillRect(0,0,950,220);
    ctx.fillStyle = 'black'; ctx.font = '42px "Noto Sans CJK SC", sans-serif';
    lines.forEach((line,i) => ctx.fillText(line,45,70+i*80));
    return canvas.toDataURL().split(',')[1];
  }));
  await page.setInputFiles('#imageFiles',samples.map((base64,i) => ({name:i+'.png',mimeType:'image/png',buffer:Buffer.from(base64,'base64')})));
  await wait('#imagePages>div:nth-child(2)');
  assert.equal(await text('extractBook'),'提取图书');
  assert.deepEqual(ocrFiles,[],'No OCR download before extraction');
  await click('extractBook');
  await wait('#bookDraft,#importStatus[data-error]',{timeout:30000});
  assert.equal(await text('importStatus'),'');
  const localText = await page.inputValue('#draftText');
  assert.match(localText,/清晨的海面.*\n\n.*morning sun/i);
  assert.match(await text('draftWarning'),/本机/);
  assert.ok(ocrFiles.includes('chi_sim.traineddata.gz') && ocrFiles.includes('eng.traineddata.gz'));
  const downloads = ocrFiles.length;
  await click('resetImport'); await click('imagePages [aria-label="上移第 2 页"]');
  await click('extractBook'); await wait('#bookDraft');
  assert.equal(await page.inputValue('#draftText'),localText.split('\n\n').reverse().join('\n\n'));
  assert.equal(ocrFiles.length,downloads);
  await fill('bookName','图片本机识别'); await click('saveBook');
  await wait('html[data-edition] #paragraphs .on');
  assert.equal(await text('brand i'),'图片本机识别');
  assert.match(await text('paragraphs'),/morning sun/i);
  assert.equal(scans.length,0);
  console.log('PASS: real local Chinese and English OCR, no key, lazy assets, reordering, review and save');
  await add(); await click('importTabs [data-tab=image]');
  const images = await page.evaluate(() => ['blue','red','green'].map((color,i) => {
    const canvas = document.createElement('canvas');
    canvas.width = 2600; canvas.height = 1600;
    const ctx = canvas.getContext('2d'); ctx.fillStyle = color; ctx.fillRect(0,0,2600,1600);
    return canvas.toDataURL(['image/png','image/jpeg','image/webp'][i]);
  }));
  const photos = images.map((uri,i) => ({name:['二.png','一.jpg','三.webp'][i],mimeType:uri.split(';')[0].slice(5),buffer:Buffer.from(uri.split(',')[1],'base64')}));
  await page.setInputFiles('#imageFiles',photos.slice(0,2));
  await wait('#imagePages>div:nth-child(2)');
  await page.setInputFiles('#cameraFile',photos[2]);
  await wait('#imagePages>div:nth-child(3)');
  assert.deepEqual(await importLayout(),fileLayout,'Selected images scroll inside the same dialog');
  await click('imagePages [aria-label="移除第 3 页"]');
  await click('imagePages [aria-label="上移第 2 页"]');
  assert.deepEqual(await page.locator('#imagePages small').allTextContents(),['一.jpg','二.png']);
  await click('importer [data-ai]');
  assert.equal(await page.inputValue('#chatURL'),'https://ai.test/v1');
  assert.equal(await page.inputValue('#chatKey'),'');
  assert.ok(await page.isDisabled('#saveChat'));
  assert.equal(await page.inputValue('#chatModel'),'chat-test');
  assert.equal(await page.inputValue('#visionModel'),'vision-test');
  assert.ok(await page.isHidden('#chatModelCustom'));
  await fill('chatKey',secret);
  listStatus=401; await fetchList();
  assert.match(await text('aiStatus'),/API Key/);
  listStatus=404; await fetchList();
  assert.match(await text('aiStatus'),/手动填写/);
  assert.ok(!(await text('aiPanel')).includes(secret));
  await page.selectOption('#chatModel','');
  await page.selectOption('#visionModel','');
  await page.selectOption('#visionModel','__manual__');
  await fill('visionModelCustom','');
  assert.ok(await page.isDisabled('#saveChat'));
  await fill('visionModelCustom','vision-test');
  for (const [width,height] of [[320,568],[844,390],[360,780]]) {
    await page.setViewportSize({width,height});
    await checkChatLayout();
  }
  await click('saveChat');
  for (const {method,headers,body} of queries) {
    assert.equal(method,'GET');
    assert.equal(headers.authorization,'Bearer '+secret);
    assert.ok(!body && !headers.referer && !headers.cookie);
  }
  console.log('PASS: document model lookup, all provider IDs, stale lookup, manual fallback, key isolation and settings restore');
  await wait('#scanImages');
  await showHelp('image');
  assert.equal(await text('guideModel'),'当前视觉模型：vision-test');
  await help.tap();
  assert.equal(await text('extractBook'),'提取图书');
  await click('extractBook'); await wait('#importStatus[data-error]',{timeout:30000});
  assert.match(await text('importStatus'),/未识别到文字/);
  assert.equal(scans.length,0,'Even a configured key must not upload images by default');
  page.once('dialog',dialog => dialog.dismiss()); await click('scanImages');
  assert.equal(scans.length,0);
  page.once('dialog',dialog => dialog.accept()); await click('scanImages');
  await wait('#importStatus[data-error]'); assert.match(await text('importStatus'),/第 2 页.*429/);
  page.once('dialog',dialog => { assert.match(dialog.message(),/发送 1 张/); dialog.accept(); });
  await click('scanImages'); await wait('#bookDraft');
  assert.equal(scans.length,3);
  assert.equal(scans[1],scans[2]);
  const pixels = await page.evaluate(async urls => Promise.all(urls.map(async url => {
    const img = new Image(); img.src = url; await img.decode();
    const canvas = document.createElement('canvas'), ctx = canvas.getContext('2d'); ctx.drawImage(img,0,0);
    const [r,,b] = ctx.getImageData(0,0,1,1).data;
    return [r>b ? 'red' : 'blue',img.width];
  })),scans.slice(0,2));
  assert.deepEqual(pixels,[['red',2000],['blue',2000]]);
  assert.equal(await page.inputValue('#draftText'),'# 海上日出\n清晨的海面。\n\n太阳从云层里升起。');
  assert.equal(await page.inputValue('#bookName'),'海上日出');
  await click('saveBook'); await wait('html[data-edition] #paragraphs .on');
  await page.reload(); await wait('html[data-edition] #paragraphs .on');
  assert.match(await text('paragraphs'),/清晨的海面。太阳从云层里升起。/);
  await click('play'); assert.equal(await page.evaluate(() => said.at(-1)[0]),'海上日出');
  const speechPref = await page.evaluate(() => localStorage.readerSpeechAPI);
  await page.evaluate(() => localStorage.setItem('yuanshan:chat',JSON.stringify({url:'https://ai.test/v1/chat/completions',model:'chat-test',vision:''})));
  await add(); await click('importer [data-ai]');
  assert.equal(await page.inputValue('#chatModel'),'chat-test');
  assert.equal(await page.inputValue('#chatKey'),'');
  await fill('chatKey',secret); listStatus=200; await fetchList();
  assert.equal(await page.inputValue('#chatModel'),'chat-test');
  await click('saveChat'); await click('importer [data-ai]'); await click('forgetChat');
  await wait('#aiPanel',{state:'hidden'});
  assert.equal(await page.evaluate(() => localStorage.getItem('yuanshan:chat')),null);
  assert.equal(await page.evaluate(() => localStorage.readerSpeechAPI),speechPref);
  await click('importer [data-ai]');
  assert.equal(await page.inputValue('#chatURL'),'');
  assert.ok(await page.isDisabled('#saveChat'));
  assert.ok(await page.isHidden('#forgetChat'));
  for (const [suffix,protocol,id] of [['v1beta','Gemini','gemini-demo'],['anthropic/v1/messages','Anthropic Messages','claude-demo'],['v1/responses','OpenAI Responses','chat-test']]) {
    await fill('chatURL','https://ai.test/'+suffix);
    assert.equal(await text('chatProtocol'),protocol);
    assert.equal(await page.inputValue('#chatKey'),'');
    await fill('chatKey',secret); await fetchList();
    assert.ok((await options('visionModel')).includes(id));
    await page.selectOption('#chatModel',id);
    assert.ok(await page.isEnabled('#saveChat'));
  }
  assert.deepEqual(errors,[]);
  console.log('PASS: image previews, camera input, ordering, vision-only settings, consent, partial retry and saved narration');
}

(async () => {
  const server = createServer().listen(0,'127.0.0.1');
  await once(server,'listening');
  let browser;
  try {
    browser = await chromium.launch({args:['--mute-audio','--disable-dev-shm-usage']});
    await run(browser,'http://127.0.0.1:'+server.address().port);
  } finally { await browser?.close(); server.close(); }
})().catch(e => {console.error(e); process.exitCode=1;});
