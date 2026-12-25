// Load the same relative paths as a Pages project site, without a local TTS server.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');
const {book} = require('./test-book.cjs');
const root = path.resolve(__dirname, '..');
const source = 'https://reader.test/how-agentic-audio/';

async function reader(browser, options, site = source) {
  const page = await browser.newPage(options);
  const errors = [], files = [];
  page.setDefaultTimeout(15000);
  page.on('pageerror', e => errors.push(e.message));
  page.on('response', r => { if (r.status() >= 400) errors.push(`${r.status()} ${r.url()}`); });
  await page.route('**/*', route => {
    const req = route.request();
    const file = req.url().slice(site.length) || 'index.html';
    if (req.method() !== 'GET' || !req.url().startsWith(site) ||
        !/^(index\.html|book-art\/[a-f0-9]{8}\.(jpg|png|svg)|0-0-[01]\.mp3|audio\/[a-f0-9]{20}\.mp3)$/.test(file)) {
      errors.push(req.url());
      return route.abort();
    }
    files.push(file);
    if (site !== source) return route.continue();
    return route.fulfill({path:path.join(root, file),
      contentType:file === 'index.html' ? 'text/html;charset=utf-8' : undefined});
  });
  await page.goto(site);
  await page.locator('#paragraphs .on').waitFor();
  return {page, errors, files};
}

async function test() {
  const browser = await chromium.launch({channel:process.env.PLAYWRIGHT_CORE ? undefined : 'chrome', args:['--mute-audio','--disable-dev-shm-usage']});
  try {
    const site = process.argv.includes('--online') ? fs.readFileSync(path.join(__dirname,'pages-url.txt'),'utf8').trim() : source;
    const {page,errors,files} = await reader(browser, {viewport:{width:390,height:844}, isMobile:true, hasTouch:true, reducedMotion:'reduce'}, site);
    assert.equal(await page.locator('#chapters button').count(), book.length);
    assert.equal(files.filter(f => f.endsWith('.mp3')).length, 0);
    await page.tap('#openPlayback');
    assert.ok(await page.isHidden('.cacheOptions'));
    assert.ok(await page.isDisabled('#voice'));
    await page.tap('#model');
    assert.deepEqual(await page.locator('#picker [role=option]').allTextContents(), ['MiniMax Speech 2.8 Turbo','浏览器中文朗读','自定义 API']);
    await page.tap('#picker [data-value="2"]');
    assert.equal(await page.innerText('#voice'), '跟随系统');
    await page.tap('#model');
    await page.tap('#picker [data-value="0"]');
    await page.tap('#closePlayback');
    for (const i of [0,1,7,book.length-1]) {
      await page.tap('#openCatalog');
      await page.locator('#chapters button').nth(i).tap();
      await page.tap('#play');
      await page.waitForFunction(() => document.querySelector('#dock.timed') && document.querySelector('#elapsed').textContent === '0:01');
      await page.tap('#play');
      assert.ok(files.includes(i ? `audio/${book[i].parts[0].key}.mp3` : '0-0-0.mp3'));
      assert.equal(await page.textContent('h1'), book[i].title);
      console.log('MP3 OK:',book[i].title,await page.innerText('#length'));
    }
    await page.reload();
    await page.locator('#paragraphs .on').waitFor();
    assert.equal(await page.textContent('h1'), book.at(-1).title);
    assert.deepEqual(errors, []);
    console.log('PASS: playback, sound switch, navigation and resume at',site);
  } finally { await browser.close(); }
}
if (require.main === module) test().catch(e => {console.error(e); process.exitCode = 1;});
module.exports = {reader};
