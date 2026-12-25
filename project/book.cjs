// Generate the visual edition and the speech tracks from the same Markdown tree.
// track-starts preserves saved positions: one-based source line, or [line, spoken offset].
const fs = require('node:fs');
const path = require('node:path');
const {createHash} = require('node:crypto');
const {JSDOM} = require('jsdom');
const {imageSize} = require('image-size');
const md = require('markdown-it')({html:true, typographer:false, linkify:false});
const starts = require('./track-starts.json');
const repo = 'https://github.com/datawhalechina/how-agentic/blob/main/';
const samples = ['c9dd6cc9284c1d82e77fba87a93fdf45b4688d9ca9051d439312642dd4b3e528',
  '4ecbc138b6e88f5f9abf6a92cdbb6d375df8ada15e166861f2f05bf02d33eef2'];
const hash = s => createHash('sha256').update(s).digest('hex');

// The source uses actual HTML for equations, superscripts and the film. Refuse
// unknown HTML instead of silently dropping text or embedding executable markup.
const tags = new Set('h1 h2 h3 p em strong sub sup div span pre code li ol ul blockquote table thead tbody tr th td img video a'.split(' '));
function prepare(root, base) {
  for (const node of root.querySelectorAll('*')) {
    if (!tags.has(node.localName)) throw Error('Unexpected tag: ' + node.localName);
    for (const {name,value} of node.attributes) {
      if (/^(class|data-line|alt|controls|playsinline|preload|aria-label)$/.test(name)) continue;
      if (name === 'style' && /^text-align:(left|right|center)$/.test(value)) continue;
      if (name === 'href' && node.matches('a') || name === 'src' && node.matches('img,video') || name === 'poster' && node.matches('video')) continue;
      throw Error('Unexpected attribute: '+name);
    }
  }
  for (const a of root.querySelectorAll('a')) {
    const url = new URL(a.getAttribute('href'),base);
    if (url.protocol !== 'https:') throw Error('Unexpected link: '+url);
    a.href = url.href;
    a.target = '_blank';
    a.rel = 'noreferrer noopener';
  }
  for (const n of root.querySelectorAll('img,video')) {
    const attr = n.matches('img') ? 'src' : 'poster';
    const file = n.getAttribute(attr).match(/-([a-f0-9]{8}\.(?:png|jpg|svg))$/)?.[1];
    if (!file) throw Error('Unrecognized artwork: '+n.outerHTML);
    const {width,height} = imageSize(fs.readFileSync(path.join(__dirname,'../book-art',file)));
    n.setAttribute('width',width);
    n.setAttribute('height',height);
    n.removeAttribute(attr);
    n.dataset.art = file;
    if (attr === 'poster') {
      const video = new URL(n.getAttribute('src'),base);
      if (!video.href.startsWith(repo+'docs/assets/') || !video.pathname.endsWith('.mp4')) throw Error('Unknown film');
      n.preload = 'none';
      n.src = video.href.replace(repo,'https://raw.githubusercontent.com/datawhalechina/how-agentic/main/');
    } else {
      n.setAttribute('loading','lazy');
      n.setAttribute('decoding','async');
      n.parentElement.className = 'illustration';
    }
  }
  for (const s of root.querySelectorAll('sup')) if (s.textContent.startsWith('[')) s.className = 'citation';
  for (const p of root.querySelectorAll('p')) {
    if (p.firstElementChild?.matches('em') && /^图 \d+-/.test(p.textContent)) p.className = 'figcaption';
    if (p.firstElementChild?.matches('em') && /^表 \d+-/.test(p.textContent)) p.className = 'table-caption';
    if (p.querySelector('a[href$=".mp4"]')) p.className = 'film-link';
  }
  const refs = [...root.querySelectorAll('h2')].find(h => h.textContent === '参考文献');
  if (refs) {
    const section = root.ownerDocument.createElement('section');
    section.className = 'references';
    while (refs.nextSibling) section.append(refs.nextSibling);
    section.prepend(refs);
    root.append(section);
  }
  for (const table of root.querySelectorAll('table')) {
    const wrap = root.ownerDocument.createElement('div');
    wrap.className = 'table-scroll';
    table.replaceWith(wrap);
    wrap.append(table);
  }
}

// A long source paragraph may straddle two recordings. Split the DOM range,
// not the HTML string; formatting and the original punctuation stay in place.
function splitBlock(node, offset) {
  const doc = node.ownerDocument, walker = doc.createTreeWalker(node,4);
  let text;
  while ((text = walker.nextNode())) {
    if (text.parentElement.closest('.citation')) continue;
    if (offset <= text.length) {
      const range = doc.createRange();
      range.setStart(node,0);
      range.setEnd(text,offset);
      return range.extractContents();
    }
    offset -= text.length;
  }
  throw Error('Track boundary outside paragraph: '+node.dataset.line);
}

function compile(id) {
  const file = (id === 'part02' ? 'introduction' : id)+'.md';
  const base = repo+'docs/zh/'+(id==='preface'?'':id<'chapter05'?'part01/':'part02/')+file;
  const source = fs.readFileSync(path.join(__dirname,file),'utf8');
  const tokens = md.parse(source,{});
  for (const t of tokens) if (t.map && t.nesting === 1) t.attrSet('data-line',String(t.map[0]+1));
  const root = JSDOM.fragment(md.renderer.render(tokens,md.options,{}));
  const heading = root.querySelector('h1'), title = heading.textContent;
  heading.remove();
  prepare(root,base);
  const boundaries = starts[id].map(x => Array.isArray(x) ? x : [x,0]);
  const parts = boundaries.map(() => ({s:'', h:false}));
  const doc = root.ownerDocument;
  function add(node, content, index) {
    const part = parts[index], first = !part.s;
    const wrap = doc.createElement(first && !content.querySelector('a') ? 'button' : 'span');
    wrap.append(content);
    const spoken = wrap.cloneNode(true);
    for (const cite of spoken.querySelectorAll('.citation')) cite.remove();
    if (!spoken.textContent.trim()) throw Error('Empty content: '+file+':'+node.dataset.line);
    if (first) part.h = node.matches('h2,h3');
    else part.s += '\n';
    wrap.dataset.part = index;
    wrap.dataset.offset = part.s.length;
    if (wrap.localName === 'span') {
      wrap.tabIndex = 0;
      // A link must keep its own role and its own single-click action.
      const link = wrap.querySelector('a');
      if (!link) wrap.setAttribute('role','button');
      else {
        wrap.setAttribute('aria-keyshortcuts','Enter Space');
        if (link.textContent.trim() === wrap.textContent.trim()) wrap.className = 'link-only';
      }
    }
    part.s += spoken.textContent;
    return wrap;
  }
  let index = 0;
  for (const node of root.querySelectorAll('p,h2,h3,li,th,td')) {
    if (node.closest('.references,.display-equation,.illustration,.figcaption,.chapter-film,.film-link')) continue;
    const line = Number(node.closest('[data-line]').dataset.line);
    while (boundaries[index+1]?.[0] < line || (boundaries[index+1]?.[0] === line && !boundaries[index+1][1])) index++;
    const pieces = [];
    if (boundaries[index+1]?.[0] === line) {
      const chunk = splitBlock(node,boundaries[index+1][1]);
      pieces.push(add(node,chunk,index++));
    }
    const rest = doc.createDocumentFragment();
    rest.append(...node.childNodes);
    node.append(...pieces,add(node,rest,index));
  }
  parts.forEach((part,i) => {
    if (!part.s.trim() || part.s.length > 500) throw Error(`${file} track ${i+1}: ${part.s.length} characters`);
    if (id === 'preface' && i < samples.length && hash(part.s) !== samples[i]) throw Error('Pre-recorded sample mismatch');
    part.key = hash(part.s).slice(0,20);
  });
  const body = doc.createElement('div');
  body.append(root);
  return {id,title,parts,html:body.innerHTML};
}

function buildBook() {
  // This JSON is embedded inside a module script, including literal code samples.
  return JSON.stringify(Object.keys(starts).map(compile)).replaceAll('<','\\u003c');
}
module.exports = {buildBook};
