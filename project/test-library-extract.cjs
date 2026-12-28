// Run after build:pages. All input is synthetic; no server, AI or network.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {zipSync, strToU8} = require('fflate');
const {chromium} = require(process.env.PLAYWRIGHT_CORE || './tests/node_modules/playwright-core');

function docx() {
  const ns = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
  return Buffer.from(zipSync({
    'word/document.xml': strToU8(`<x:document xmlns:x="${ns}"><x:body>
      <x:p><x:pPr><x:pStyle x:val="A1"/></x:pPr><x:r><x:t>标题</x:t></x:r></x:p>
      <x:p><x:pPr><x:pStyle x:val="Heading2"/></x:pPr><x:r><x:t>小节</x:t></x:r></x:p>
      <x:p><x:r><x:t>内容</x:t></x:r><x:r><x:t>相连</x:t><x:br/><x:t>换行</x:t><x:tab/><x:t>&amp; 尾声</x:t></x:r></x:p>
      <x:tbl><x:tr><x:tc><x:p><x:r><x:t>表格</x:t></x:r></x:p></x:tc></x:tr></x:tbl>
    </x:body></x:document>`),
    'word/styles.xml': strToU8(`<w:styles xmlns:w="${ns}"><w:style w:styleId="A1"><w:name w:val="标题 1"/></w:style></w:styles>`),
    'word/header1.xml': strToU8('不要读页眉'),
  }));
}

// A complete xref table, a non-embedded Chinese font requiring packed CMaps,
// and real image XObjects exercise both pdf.js text extraction and rendering.
function pdf(pages) {
  const stream = (s, attrs = '') => `<< ${attrs} /Length ${s.length} >>\nstream\n${s}\nendstream`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Count ${pages.length} /Kids [${pages.map((_, i) => `${8 + 2 * i} 0 R`).join(' ')}] >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    '<< /Type /Font /Subtype /Type0 /BaseFont /STSong-Light /Encoding /UniGB-UCS2-H /DescendantFonts [5 0 R] >>',
    '<< /Type /Font /Subtype /CIDFontType0 /BaseFont /STSong-Light /CIDSystemInfo << /Registry (Adobe) /Ordering (GB1) /Supplement 4 >> /DW 1000 ' +
      '/FontDescriptor << /Type /FontDescriptor /FontName /STSong-Light /Flags 6 /FontBBox [0 -200 1000 900] /Ascent 900 /Descent -200 /ItalicAngle 0 /CapHeight 700 /StemV 80 >> >>',
    stream('\0\xff\xff\0', '/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceGray /BitsPerComponent 8'),
    '<< /Title (Sample) >>',
  ];
  for (const content of pages) {
    objects.push(`<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << /Font << /F 3 0 R /C 4 0 R >> /XObject << /Im 6 0 R >> >> /Contents ${objects.length + 2} 0 R >>`);
    objects.push(stream(content));
  }
  let s = '%PDF-1.5\n', xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  objects.forEach((obj, i) => {
    xref += `${String(s.length).padStart(10, '0')} 00000 n \n`;
    s += `${i + 1} 0 obj\n${obj}\nendobj\n`;
  });
  return Buffer.from(`${s}${xref}trailer\n<< /Size ${objects.length + 1} /Root 1 0 R /Info 7 0 R >>\nstartxref\n${s.length}\n%%EOF\n`, 'latin1');
}

async function run(browser) {
  const base = 'https://reader.test/a-book/';
  const source = fs.readFileSync(path.join(__dirname, 'library-extract.mjs'), 'utf8').replace(/^export /gm, '');
  const context = await browser.newContext();
  const page = await context.newPage();
  const requests = [], errors = [];
  page.on('pageerror', e => errors.push(e.stack));
  context.on('requestfailed', request => errors.push(`${request.url()}: ${request.failure()?.errorText}`));
  context.on('response', response => {
    if (!response.ok()) errors.push(`${response.url()}: ${response.status()}`);
  });
  await context.route('**/*', route => {
    const url = route.request().url();
    if (url === base) return route.fulfill({contentType: 'text/html; charset=utf-8',
      body: `<!doctype html><script>(()=>{${source}\nObject.assign(window,{extractFile,extractWeb});})();</script>`});
    if (url.startsWith(base + 'library-vendor/')) {
      const file = url.slice(base.length);
      requests.push(file);
      const contentType = file.endsWith('.mjs') ? 'text/javascript' : undefined;
      return route.fulfill({path: path.join(__dirname, '..', file), contentType});
    }
    errors.push(url);
    return route.abort();
  });
  await page.goto(base);
  const file = (name, bytes, mode) => page.evaluate(async ({name, data, mode}) => {
    const input = new File([Uint8Array.from(atob(data), c => c.charCodeAt(0))], name);
    const controller = new AbortController(), progress = [], calls = [];
    if (mode === 'abort') controller.abort();
    const ocr = mode === 'ocr' || mode === 'empty' ? async (image, i, total) => {
      if (!image.startsWith('data:image/jpeg;base64,')) throw Error('Expected JPEG');
      const img = new Image();
      img.src = image;
      await img.decode();
      if (img.width * img.height > 2810000 || img.width < 100) throw Error('Unexpected render size');
      calls.push([i, total]);
      return mode === 'empty' ? '' : `识别第 ${i} 页`;
    } : undefined;
    try {
      const result = await extractFile(input, {ocr, signal: controller.signal, progress: message => {
        progress.push(message);
        if (mode === 'cancel-pdf' && message.includes('第 2 /')) controller.abort();
      }});
      return {...result, calls, progress};
    } catch (e) {return {error: e.message, name: e.name, calls, progress};}
  }, {name, data: Buffer.from(bytes).toString('base64'), mode});

  const html = `<title>站点</title><base href="https://remote.test/"><nav>目录</nav><main>题外话
    <article><h1>文章标题</h1><p>正文<b>加粗</b><br>第二行</p><h3>小节</h3><p>A &amp; B</p>
    <aside>小广告</aside><div class="share-links">分享</div><div hidden>隐藏</div><p style="display: none">弹窗</p>
    <script>window.bad=true</script><style>@import 'https://remote.test/1';</style>
    <img src="https://remote.test/2" onerror="window.bad=true"><iframe src="https://remote.test/3"></iframe>
    <footer>页脚</footer></article></main>`;
  const web = await page.evaluate(s => extractWeb(s), html);
  assert.deepEqual(web, {title: '文章标题', text: '# 文章标题\n正文加粗\n第二行\n## 小节\nA & B'});
  assert.equal((await file('example.HTML', html)).text, web.text);
  assert.equal(await page.evaluate(() => !!window.bad || !!document.querySelector('article,img,iframe')), false);
  assert.equal((await file('a.txt', '\ufeff甲\r\n\r\n乙')).text, '甲\n乙');
  assert.equal((await file('a.txt', [0xd6, 0xd0, 0xce, 0xc4])).text, '中文');
  assert.equal((await file('a.txt', '不能开始', 'abort')).name, 'AbortError');
  const md = await file('a.md', '# 书名\n### 小节\n[内容](https://remote.test/) **重点**');
  assert.equal(md.title, '书名');
  assert.equal(md.text, '# 书名\n## 小节\n内容 重点');
  assert.deepEqual(requests, []);
  console.log('PASS: inert article isolation, headings, UTF-8 / GB18030, Markdown, abort and no eager imports');

  const word = await file('sample.docx', docx());
  assert.equal(word.error, undefined);
  assert.equal(word.title, '标题');
  assert.equal(word.text, '# 标题\n## 小节\n内容相连\n换行 & 尾声\n表格');
  const oversized = docx();
  oversized.writeUInt32LE(100 * 1024 * 1024, oversized.indexOf('PK\x01\x02') + 24);
  assert.match((await file('bad.docx', oversized)).error, /过大/);
  assert.match((await file('broken.docx', 'not-a-docx')).error, /DOCX/);
  assert.deepEqual(requests, ['library-vendor/fflate.mjs']);
  console.log('PASS: local fflate, styled Word paragraphs, line breaks, table and decompression limits');

  const text = 'BT /C 20 Tf 50 700 Td <4E2D6587> Tj /F 12 Tf 0 -36 Td (Hello world) Tj ET';
  const image = 'q 600 0 0 800 0 0 cm /Im Do Q';
  const mixed = pdf([text, image, image + ' BT /F 10 Tf 300 15 Td (3) Tj ET']);
  const partial = await file('mixed.pdf', mixed);
  assert.equal(partial.error, undefined);
  assert.equal(partial.title, 'Sample');
  assert.deepEqual(errors, []);
  assert.match(partial.text, /中文\nHello world/, JSON.stringify({partial, requests}));
  assert.match(partial.warning, /2、3.*识别扫描版 PDF/);
  const complete = await file('mixed.pdf', mixed, 'ocr');
  assert.equal(complete.error, undefined);
  assert.deepEqual(complete.calls, [[2, 3], [3, 3]]);
  assert.match(complete.text, /中文\nHello world\n识别第 2 页\n识别第 3 页$/);
  assert.equal(complete.warning, undefined);
  assert.ok(complete.progress.some(s => s.includes('AI 识别扫描页')));
  const prose = 'BT /F 12 Tf 50 700 Td (A paragraph with a wrapped first line) Tj 0 -16 Td (continues here.) Tj 0 -16 Td (A new paragraph.) Tj ET';
  assert.equal((await file('wrap.pdf',pdf([prose]))).text,'A paragraph with a wrapped first line continues here.\nA new paragraph.');
  assert.match((await file('scan.pdf', pdf([image]))).error, /识别扫描版 PDF/);
  assert.match((await file('scan.pdf', pdf([image]), 'empty')).error, /未识别/);
  assert.equal((await file('mixed.pdf', mixed, 'cancel-pdf')).name, 'AbortError');
  assert.ok(requests.includes('library-vendor/pdf.worker.min.mjs'));
  assert.ok(requests.some(s => s.endsWith('UniGB-UCS2-H.bcmap')));
  assert.deepEqual(errors, []);
  console.log('PASS: local PDF worker and Chinese CMaps, mixed scans, bounded OCR, progress and cancellation');
}

(async () => {
  const browser = await chromium.launch({executablePath: process.env.CHROMIUM_PATH, args: ['--disable-dev-shm-usage', '--mute-audio']});
  try { await run(browser); } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
