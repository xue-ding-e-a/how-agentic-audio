// Offline end-to-end check. The browser can only load the local book and its images.
const assert = require('node:assert/strict');
const path = require('node:path');
const {JSDOM} = require('jsdom');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const {book,verify} = require('./test-book.cjs');

(async () => {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--disable-dev-shm-usage','--mute-audio']});
  try {
    const page = await browser.newPage({viewport:{width:360,height:740},isMobile:true,hasTouch:true,reducedMotion:'reduce'});
    const errors = [], files = new Set();
    page.on('pageerror',e=>errors.push(e.message));
    await page.route('**/*',route=>{
      const {hostname,pathname} = new URL(route.request().url());
      if (hostname==='reader.test' && pathname==='/') return route.fulfill({path:path.resolve(__dirname,'../index.html'),contentType:'text/html; charset=utf-8'});
      if (hostname==='reader.test' && /^\/book-art\/[a-f0-9]{8}\.(png|jpg|svg)$/.test(pathname)) {
        files.add(pathname);
        return route.fulfill({path:path.join(__dirname,'..',pathname)});
      }
      errors.push(route.request().url());
      return route.abort();
    });
    await page.addInitScript(()=>{
      localStorage.readerModel='2';
      localStorage.readerAutoCache='off';
      window.SpeechSynthesisUtterance=class {constructor(text){this.text=text;}};
      Object.defineProperty(window,'speechSynthesis',{value:{cancel(){},speak(u){window.spoken=u;}}});
    });
    await page.goto('https://reader.test/');
    await page.locator('#play').click();
    let tracks=0;
    for (const ch of book) {
      const texts = await page.evaluate(async ({title,count})=>{
        const root=document.getElementById('paragraphs');
        if (document.querySelector('h1').textContent!==title) throw Error('Unexpected chapter');
        const before=root.textContent;
        for (const img of root.querySelectorAll('img')) {
          img.loading='eager';
          await img.decode();
          if (!img.naturalWidth || !img.clientHeight) throw Error(img.src);
        }
        const video=root.querySelector('video');
        if (video) {const poster=new Image();poster.src=video.poster;await poster.decode();}
        if (document.getElementById('pages').scrollWidth>window.innerWidth+1) throw Error('Horizontal overflow');
        const first=root.querySelector('img');
        if (first) {
          first.click();
          await document.querySelector('#artPreview img').decode();
          if (!document.getElementById('artPreview').open) throw Error('Image preview did not open');
          document.getElementById('closeArt').click();
        }
        const sent=[];
        for (let j=0;j<count;j++) {
          const u=window.spoken;
          sent.push(u.text);
          for (const charIndex of [0,Math.floor(u.text.length/2),u.text.length-1]) {
            u.onboundary({charIndex});
            const owner=root.querySelector('.on');
            if (!owner || +owner.dataset.part!==j || owner.closest('.references,.figcaption,pre,.equation,.display-equation')) throw Error(title+' highlight '+j);
            const highlighted=[...owner.querySelectorAll('.reading-cue')].map(n=>n.textContent).join('');
            if (!highlighted || !u.text.includes(highlighted)) throw Error(title+' cue mismatch '+j);
          }
          if (j+1<count) u.onend();
        }
        if (root.textContent!==before) throw Error(title+' text changed during playback');
        return {sent,html:root.innerHTML};
      },{title:ch.title,count:ch.parts.length});
      assert.deepEqual(texts.sent,ch.parts.map(t=>t.s));
      verify(ch,JSDOM.fragment(texts.html));
      tracks+=texts.sent.length;
      console.log('PASS',ch.title,texts.sent.length);
      await page.evaluate(()=>window.spoken.onend());
    }
    assert.equal(await page.locator('#play').getAttribute('aria-label'),'重听');
    assert.deepEqual(errors,[]);
    assert.equal(files.size,91);
    console.log('PASS: '+tracks+' simulated speech tracks, '+files.size+' decoded local images, no external requests');
  } finally {await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;});
