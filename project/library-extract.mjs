// The Pages build also embeds this module in a closure. Resolve optional
// dependencies relative to the reader, not the source module or imported HTML.
function libraryAsset(name) {
  return new URL('./library-vendor/' + name, location.href).href;
}

function checkImport(signal) {
  if (signal?.aborted) throw new DOMException('已取消导入', 'AbortError');
}

function plainLine(s) {
  return s.replace(/[\x00-\x08\x0b\x0e-\x1f\u200b\ufeff]/g, '').replace(/\s+/g, ' ').trim();
}

function plainLines(s) {
  return s.split(/[\r\n\f\u2028\u2029]+/).map(plainLine).filter(Boolean).join('\n');
}

// Return strings only. Render as text nodes, even for things like escaped
// markup in a web article or a book about HTML.
export function extractWeb(html) {
  if (typeof html !== 'string' || html.length > 8 * 1024 * 1024) throw Error('网页过大或格式不正确，请改用分章文件');
  const template = document.createElement('template');
  template.innerHTML = html; // inert: never attach this fragment to the live document
  const fragment = template.content;
  const pageTitle = fragment.querySelector('title')?.textContent ||
    fragment.querySelector('meta[property="og:title"]')?.getAttribute('content') || '';
  const noise = 'title,meta,base,link,script,style,noscript,template,svg,canvas,iframe,object,embed,video,audio,' +
    'nav,aside,footer,form,button,select,textarea,dialog,[hidden],[inert],[aria-hidden="true" i],' +
    '[role="navigation"],[role="banner"],[role="contentinfo"],[role="complementary"],[role="advertisement"]';
  for (const el of fragment.querySelectorAll(noise)) el.remove();
  for (const el of fragment.querySelectorAll('[id],[class],[style],header')) {
    const label = el.id + ' ' + el.getAttribute('class');
    if (/(?:^|[\s_-])(?:nav(?:bar|igation)?|sidebar|menu|breadcrumbs?|ads?|advert(?:isement)?|banner|cookie|share|social|comments?|related|recommendations?|subscribe|footer|toolbar)(?:$|[\s_-])/i.test(label) ||
        /(?:display\s*:\s*none|visibility\s*:\s*hidden)/i.test(el.getAttribute('style') || '') ||
        (el.localName === 'header' && !el.querySelector('h1') && !el.closest('article,main'))) el.remove();
  }
  let root;
  for (const selector of ['article', 'main,[role="main"]', '#js_content,.article-content,.post-content,.entry-content']) {
    let size = 0;
    for (const candidate of fragment.querySelectorAll(selector)) {
      const n = candidate.textContent.trim().length;
      if (n > size) { root = candidate; size = n; }
    }
    if (root) break;
  }
  root ||= fragment;
  const title = plainLine(root.querySelector('h1')?.textContent || fragment.querySelector('h1')?.textContent || pageTitle);
  const lines = [];
  let current = '';
  function flush() {
    const line = plainLine(current);
    if (line) lines.push(line);
    current = '';
  }
  function walk(node) {
    if (node.nodeType === 3) { current += node.data; return; }
    if (node.nodeType !== 1 && node.nodeType !== 11) return;
    const name = node.localName;
    if (/^h[1-6]$/.test(name)) {
      flush();
      const heading = plainLine(node.textContent);
      if (heading) lines.push((name === 'h1' ? '# ' : '## ') + heading);
      return;
    }
    const block = /^(?:article|section|header|main|div|p|li|dl|dt|dd|blockquote|br|hr|tr|pre|figcaption|figure|address|summary)$/.test(name);
    if (block) flush();
    if (name === 'pre') {
      const code = plainLines(node.textContent);
      if (code) lines.push(code);
    }
    else for (const child of node.childNodes) walk(child);
    if (name === 'td' || name === 'th') current += ' ';
    if (block) flush();
  }
  walk(root);
  flush();
  if (!lines.length) throw Error('未找到网页正文，可能需要登录或动态加载。可改用文件或图片导入');
  return {title: title || lines[0].replace(/^##? /, '').slice(0, 80), text: lines.join('\n')};
}

function decodeImport(bytes) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes);
  if (bytes.subarray(0, 4096).includes(0)) throw Error('不是可读取的文本文件');
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

function importMarkdown(s) {
  const lines = [];
  for (let line of s.split(/[\r\n\u2028\u2029]+/)) {
    line = plainLine(line);
    if (!line) continue;
    const atx = /^(#{1,6})\s+(.+)/.exec(line);
    if (atx) line = (atx[1] === '#' ? '# ' : '## ') + atx[2].replace(/ +#+$/, '');
    else if (/^(?:={3,}|-{3,})$/.test(line) && lines.length && !lines.at(-1).startsWith('#')) {
      lines[lines.length - 1] = (line[0] === '=' ? '# ' : '## ') + lines.at(-1);
      continue;
    }
    lines.push(line.replace(/!?\[([^\[\]\n]*)\]\([^()\n]*\)/g, '$1').replace(/\*\*([^*]+)\*\*/g, '$1'));
  }
  return lines.join('\n');
}

function wordXml(bytes) {
  const xml = decodeImport(bytes);
  if (/<!DOCTYPE/i.test(xml)) throw Error('DOCX 包含不支持的 XML 声明');
  const doc = new DOMParser().parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagNameNS('*', 'parsererror').length) throw Error('DOCX 内的正文格式不正确');
  return doc;
}

async function importDocx(bytes, signal) {
  const {unzipSync} = await import(libraryAsset('fflate.mjs'));
  checkImport(signal);
  // fflate allocates its output buffer from originalSize. Test the central
  // directory entry *before* that allocation; never inflate embedded media.
  const selected = new Map();
  let count = 0, files;
  const tooBig = Error('DOCX 正文过大或结构异常，请拆分文件后再试');
  try {
    files = unzipSync(bytes, {filter({name, size, originalSize, compression}) {
      if (++count > 10000) throw tooBig;
      const limit = name === 'word/document.xml' ? 12 : name === 'word/styles.xml' ? 2 : 0;
      if (!limit) return false;
      if (selected.has(name) || originalSize > limit * 1024 * 1024 || size > limit * 1024 * 1024 ||
          (!compression && size !== originalSize)) throw tooBig;
      selected.set(name, originalSize);
      return true;
    }});
  } catch (e) {
    if (e === tooBig) throw e;
    throw Error('无法解压 DOCX，请确认文件未加密且格式正确');
  }
  for (const [name, size] of selected) if (files[name].length !== size) throw Error('DOCX 数据不完整');
  if (!files['word/document.xml']) throw Error('未找到 DOCX 正文，请检查文件格式');
  const doc = wordXml(files['word/document.xml']);
  const ns = doc.documentElement.namespaceURI;
  const children = (el, name) => el.getElementsByTagNameNS(ns, name);
  const attr = (el, name) => el?.getAttributeNS(ns, name) || '';
  const val = (el, name) => attr(children(el, name)[0], 'val');
  const styles = new Map();
  if (files['word/styles.xml']) {
    for (const style of children(wordXml(files['word/styles.xml']), 'style')) {
      styles.set(attr(style, 'styleId'), {name: val(style, 'name'), level: val(style, 'outlineLvl')});
    }
  }
  const body = children(doc, 'body')[0];
  if (!body) throw Error('未找到 DOCX 正文');
  const lines = [];
  let title = '';
  for (const p of children(body, 'p')) {
    const id = val(p, 'pStyle'), style = styles.get(id);
    const level = val(p, 'outlineLvl') || style?.level;
    const heading = /^(?:heading|标题)\s*([1-9])$|^(?:title|标题)$/i.exec(style?.name || id);
    let line = '';
    for (const part of p.getElementsByTagNameNS(ns, '*')) {
      if (part.localName === 't') line += part.textContent;
      if (part.localName === 'tab') line += ' ';
      if (part.localName === 'br' || part.localName === 'cr') line += '\n';
    }
    if (!line.trim()) continue;
    if (heading || /^[0-8]$/.test(level)) {
      const top = heading ? !heading[1] || heading[1] === '1' : level === '0';
      if (top && !title) title = plainLine(line);
      lines.push((top ? '# ' : '## ') + plainLine(line));
    } else lines.push(plainLines(line));
  }
  if (!lines.length) throw Error('未找到 DOCX 文字。若文档仅含图片，请使用图片导入，或另存为扫描版 PDF');
  return {title, text: lines.join('\n')};
}

function pdfLines(items) {
  const lines = [];
  let current = '', last, height = 0, left;
  function flush() {
    const text = plainLine(current).replace(/([\u3400-\u9fff，。；：！？]) +(?=[\u3400-\u9fff，。；：！？])/g, '$1');
    if (text && last) lines.push({text, height, left, ...last});
    current = ''; last = null; height = 0; left = undefined;
  }
  for (const item of items) {
    if (typeof item.str !== 'string') continue;
    const [a, b, , , x, y] = item.transform;
    const size = Math.max(1, item.height || Math.hypot(a, b));
    if (last && item.str && item.dir === 'ltr' && Math.abs(a) > Math.abs(b)) {
      // Some producers use absolute coordinates for every run instead of EOL.
      const gap = x - last.right;
      if (Math.abs(y - last.y) > 0.65 * Math.max(size, height) || gap > size * 5) flush();
      else if (gap > 0.15 * size) current += ' ';
    }
    current += item.str;
    if (item.str.trim()) {
      left ??= x;
      height = Math.max(size, height);
      last = {right: x + item.width, y, horizontal:item.dir === 'ltr' && Math.abs(a) > Math.abs(b)};
    }
    if (item.hasEOL) flush();
  }
  flush();
  const sizes = lines.map(line => line.height).sort((a, b) => a - b);
  const body = sizes[Math.floor((sizes.length - 1) / 2)];
  // Joining wrapped lines before making tracks keeps TTS from pausing at every
  // printed line. Only join aligned, similarly sized lines in a single column.
  const paragraphs = [];
  let previous;
  for (const line of lines) {
    const {text, height, left, y} = line;
    if (text.length <= 90 && (height >= body * 1.3 || /^第[零〇一二三四五六七八九十百千万两\d]+[章篇卷部](?:\s|$)/.test(text))) {
      paragraphs.push((height >= body * 1.6 || /^第/.test(text) ? '# ' : '## ') + text);
      previous = null;
      continue;
    }
    const wraps = previous?.horizontal && line.horizontal && Math.abs(previous.height-height) < height*.12 &&
      previous.y-y > height*.7 && previous.y-y < height*1.85 && Math.abs(previous.left-left) < height*.7 &&
      previous.right-previous.left >= height*12 && !/[。！？.!?：:；;”」]$/.test(previous.text) &&
      !/^(?:[-•●◆]|\d+[.、]|第\S{1,5}章)/.test(text);
    if (wraps) {
      const space = /[a-z\d,;]$/i.test(previous.text) && /^[a-z\d]/i.test(text);
      paragraphs[paragraphs.length-1] += (space ? ' ' : '') + text;
    } else paragraphs.push(text);
    previous = line;
  }
  return paragraphs.join('\n');
}

async function pdfNeedsOcr(page, text, ops) {
  // A scanned book may still contain a digital page number or running header.
  // Don't decode the images of ordinary text pages to make this decision.
  const readable = text.replace(/[\s\ufffd\ue000-\uf8ff#]/g, '');
  if (!readable) return true;
  if (readable.length > 48) return false;
  const {fnArray} = await page.getOperatorList();
  return fnArray.some(op => op === ops.paintImageXObject || op === ops.paintInlineImageXObject ||
    op === ops.paintImageMaskXObject || op === ops.paintImageXObjectRepeat || op === ops.paintInlineImageXObjectGroup);
}

// Rasterize one local page at a time. Re-encoding removes file metadata and
// prevents forwarding file names, GPS tags or arbitrary document formats.
export async function bookPageImage(file, thumbnail = false, signal, localOCR = false) {
  checkImport(signal);
  if (!file.size || file.size > 20*1024*1024) throw Error('请选择非空且不超过 20 MB 的图片。');
  const bytes = new Uint8Array(await file.slice(0,12).arrayBuffer());
  const is = (start,sequence) => sequence.every((x,i) => bytes[start+i] === x);
  if (!is(0,[255,216,255]) && !is(0,[137,80,78,71,13,10,26,10]) &&
      !(is(0,[82,73,70,70]) && is(8,[87,69,66,80]))) throw Error('仅支持 JPG、PNG 和 WebP 图片。');
  const canvas = document.createElement('canvas');
  let image;
  try {
    image = await createImageBitmap(file,{imageOrientation:'from-image'});
    checkImport(signal);
    const {width,height} = image;
    const scale = Math.min(1,(thumbnail ? 112 : 2000)/Math.max(width,height),Math.sqrt(2800000/(width*height)));
    canvas.width = Math.max(1,Math.round(width*scale));
    canvas.height = Math.max(1,Math.round(height*scale));
    const context = canvas.getContext('2d',{alpha:false});
    context.fillStyle = '#fff';
    context.fillRect(0,0,canvas.width,canvas.height);
    context.drawImage(image,0,0,canvas.width,canvas.height);
    if (localOCR) {
      const blob = await new Promise(resolve => canvas.toBlob(resolve,'image/jpeg',.95));
      return await blob.arrayBuffer();
    }
    const result = canvas.toDataURL('image/jpeg',thumbnail ? .7 : .9);
    if (!result.startsWith('data:image/jpeg;base64,')) throw Error();
    return result;
  } catch {
    checkImport(signal);
    throw Error('无法读取图片，请换一张清晰的 JPG、PNG 或 WebP 图片。');
  } finally {
    image?.close();
    canvas.width = canvas.height = 0;
  }
}

async function pdfPageImage(page, signal) {
  const {width, height} = page.getViewport({scale: 1});
  const scale = Math.min(3, 2000 / Math.max(width, height), Math.sqrt(2800000 / (width * height)));
  const viewport = page.getViewport({scale});
  const canvas = document.createElement('canvas');
  canvas.width = Math.ceil(viewport.width);
  canvas.height = Math.ceil(viewport.height);
  const render = page.render({canvas, viewport, background: 'white'});
  const cancel = () => render.cancel();
  signal?.addEventListener('abort', cancel, {once: true});
  try {
    await render.promise;
    checkImport(signal);
    const image = canvas.toDataURL('image/jpeg', 0.88);
    if (image === 'data:,') throw Error('无法生成扫描页图片，请拆分 PDF 后重试');
    return image;
  } finally {
    signal?.removeEventListener('abort', cancel);
    canvas.width = canvas.height = 0;
  }
}

async function importPdf(bytes, {ocr, progress, signal}) {
  const pdfjs = await import(libraryAsset('pdf.min.mjs'));
  checkImport(signal);
  pdfjs.GlobalWorkerOptions.workerSrc = libraryAsset('pdf.worker.min.mjs');
  const task = pdfjs.getDocument({
    data: bytes, cMapUrl: libraryAsset('cmaps/'), cMapPacked: true,
    standardFontDataUrl: libraryAsset('standard_fonts/'), wasmUrl: libraryAsset('wasm/'), iccUrl: libraryAsset('iccs/'),
    isEvalSupported: false, canvasMaxAreaInBytes: 16 * 1024 * 1024, maxImageSize: 32000000,
  });
  let destroying;
  const destroy = () => destroying ||= task.destroy().catch(() => {});
  signal?.addEventListener('abort', destroy, {once: true});
  try {
    const doc = await task.promise;
    const meta = await doc.getMetadata().catch(() => null);
    const title = typeof meta?.info?.Title === 'string' ? plainLine(meta.info.Title) : '';
    const pages = [], missing = [];
    let length = 0;
    for (let i = 1; i <= doc.numPages; i++) {
      checkImport(signal);
      progress(`正在提取 PDF 第 ${i} / ${doc.numPages} 页`);
      checkImport(signal);
      const page = await doc.getPage(i);
      try {
        const {items} = await page.getTextContent();
        let text = pdfLines(items);
        checkImport(signal);
        if (await pdfNeedsOcr(page, text, pdfjs.OPS)) {
          let recognized = '';
          if (ocr) {
            checkImport(signal);
            progress(`正在用 AI 识别扫描页 ${i} / ${doc.numPages}`);
            checkImport(signal);
            const image = await pdfPageImage(page, signal);
            const result = await ocr(image, i, doc.numPages);
            checkImport(signal);
            if (typeof result === 'string') recognized = plainLines(result);
          }
          if (recognized) text = recognized;
          else missing.push(i);
        }
        length += text.length;
        if (length > 8 * 1024 * 1024) throw Error('PDF 文字过多，请拆分文件后再试');
        if (text) pages.push(text);
      } finally { page.cleanup(); }
    }
    checkImport(signal);
    const result = {title, text: pages.join('\n')};
    if (missing.length) {
      const which = missing.length <= 8 ? `第 ${missing.join('、')} 页` : `共 ${missing.length} 页`;
      const warning = `${which}可能是扫描页或空白页。` + (ocr ? 'AI 未识别出这些页面的文字，请检查原件' : '只提取了已有文字。如需识别图片，请在文件页点「识别扫描版 PDF」');
      if (!pages.length) throw Error(warning);
      result.warning = warning;
    }
    return result;
  } catch (e) {
    checkImport(signal);
    if (e.name === 'PasswordException') throw Error('PDF 已加密，请提供未加密的文件');
    if (e.name === 'InvalidPDFException') throw Error('无法解析 PDF，请检查文件是否完整');
    throw e;
  } finally {
    signal?.removeEventListener('abort', destroy);
    await destroy();
  }
}

export async function extractFile(file, {ocr, progress = () => {}, signal} = {}) {
  checkImport(signal);
  const name = file.name || '';
  const ext = name.match(/\.([^.]+)$/)?.[1].toLowerCase();
  const limit = ext === 'pdf' || ext === 'docx' ? 50 : 8;
  if (!['docx', 'pdf', 'txt', 'md', 'markdown', 'htm', 'html'].includes(ext)) throw Error('不支持此文件格式');
  if (file.size > limit * 1024 * 1024) throw Error(`文件超过 ${limit} MB，请拆分后再试`);
  if (!file.size) throw Error('文件为空');
  progress(`正在读取 ${ext.toUpperCase()} 文件`);
  const bytes = new Uint8Array(await file.arrayBuffer());
  checkImport(signal);
  let result;
  if (ext === 'pdf') result = await importPdf(bytes, {ocr, progress, signal});
  else if (ext === 'docx') result = await importDocx(bytes, signal);
  else if (ext === 'html' || ext === 'htm') result = extractWeb(decodeImport(bytes));
  else {
    const s = decodeImport(bytes);
    const text = ext === 'txt' ? plainLines(s) : importMarkdown(s);
    result = {text, title: text.match(/^# (.+)$/m)?.[1] || ''};
  }
  checkImport(signal);
  if (!result.text) throw Error('文件中没有可读取的文字');
  if (!result.title) result.title = plainLine(name.replace(/\.[^.]+$/, '')) || '未命名文档';
  return result;
}
