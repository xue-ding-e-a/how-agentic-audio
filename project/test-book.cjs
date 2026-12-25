// Independent check: read the source lines directly, not through the build parser.
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {JSDOM} = require('jsdom');
const read = name => fs.readFileSync(path.join(__dirname,name),'utf8');
const snapshot = name => read(name).split(' book=')[1].split(';\nlet c=')[0];
const raw = snapshot('../index.html');
const book = JSON.parse(raw);
const ids = ['preface', ...Array.from({length:10},(_,i)=>'chapter'+String(i+1).padStart(2,'0'))];
ids.splice(5,0,'part02');
const selector = 'p,h2,h3,li,pre,th,td,.equation,video';

function inline(s) {
  // In particular, keep <answer> inside backticks, and literal < in inequalities.
  return s.split(/(`[^`]*`)/g).map((x,i)=>i%2 ? x.slice(1,-1) : x
    .replace(/<\/?(?:strong|em|sub|sup|p|span|div|a|video)\b[^>]*>/g,'')
    .replace(/\[([^\]]+)\]\([^)]+\)/g,'$1').replace(/\*\*|\*(.*?)\*/g,'$1')).join('');
}
function sourceRows(id) {
  const name = (id==='part02'?'introduction':id)+'.md';
  const lines = read(name).split(/\r?\n/), rows = [], images = [], speech = [];
  let refs = false;
  for (let i=0;i<lines.length;i++) {
    const s = lines[i], line = i+1;
    if (!s || s==='>' || /^<\/?div(?: class="chapter-film")?>$/.test(s)) continue;
    if (s.startsWith('```')) {
      let text = '';
      while (++i < lines.length && lines[i]!=='```') text += lines[i]+'\n';
      assert.ok(i<lines.length);
      rows.push({line,text});
      continue;
    }
    if (s.startsWith('![')) {
      const [,alt,file] = s.match(/^!\[(.*)\]\(.*-([0-9a-f]{8}\.\w+)\)$/);
      images.push({alt,file});
      continue;
    }
    if (/^\|[ :|\-]+$/.test(s)) continue;
    if (s==='## 参考文献') refs = true;
    const skip = refs || /^(?:# |<em>图 |<video |<div class="equation"|<p class="display-equation"|\[观看.*\.mp4\))/.test(s);
    const chunks = s.startsWith('|') ? s.slice(1,-1).split('|').map(x=>x.trim()) :
      [s.replace(/^(?:#{1,3} |> |[-+*] |\d+\. )/,'')];
    for (const chunk of chunks) {
      rows.push({line,text:inline(chunk)});
      if (!skip) speech.push(inline(chunk.replace(/<sup>\[[^<]*<\/sup>/g,'')));
    }
  }
  return {name,rows,images,speech};
}

function verify(chapter,root) {
  const {name,rows,images,speech} = sourceRows(chapter.id);
  const actual = [chapter.title,...[...root.querySelectorAll(selector)].filter(n=>!n.querySelector('img')).map(n=>n.textContent)];
  for (const [i,{line,text}] of rows.entries()) assert.equal(actual[i],text,`${name}:${line} expected ${JSON.stringify(text.slice(0,70))}, got ${JSON.stringify(actual[i]?.slice(0,70))}`);
  assert.equal(actual.length,rows.length,name);
  assert.deepEqual([...root.querySelectorAll('img')].map(n=>({alt:n.alt,file:n.dataset.art})),images);
  for (const n of root.querySelectorAll('[data-art]')) assert.ok(fs.statSync(path.join(__dirname,'../book-art',n.dataset.art)).size>0);
  assert.equal(root.querySelectorAll(':is(pre,.references,.chapter-film,.illustration,.figcaption,.equation,.display-equation,.film-link) [data-part]').length,0);
  const spoken = chapter.parts.map(t=>t.s).join('').replaceAll('\n','');
  const expected = speech.join('');
  if (spoken!==expected) {
    let i=0;
    while (spoken[i]===expected[i]) i++;
    assert.fail(`${name} speech offset ${i}: ${JSON.stringify(expected.slice(i,i+45))} vs ${JSON.stringify(spoken.slice(i,i+45))}`);
  }
  const tracks = chapter.parts.map(()=>[]);
  for (const node of root.querySelectorAll('[data-part]')) {
    const list = tracks[+node.dataset.part];
    const clone = node.cloneNode(true);
    clone.querySelectorAll('.citation').forEach(n=>n.remove());
    assert.equal(+node.dataset.offset,list.join('\n').length+Number(list.length>0));
    list.push(clone.textContent);
  }
  assert.deepEqual(tracks.map(lines=>lines.join('\n')),chapter.parts.map(t=>t.s));
  const all = actual.join('');
  const count = sel => root.querySelectorAll(sel).length;
  return {chars:[...all].length, punctuation:(all.match(/\p{P}/gu)||[]).length, speech:[...spoken].length,
    parts:tracks.length, code:count('pre'), formulas:count('.equation,.display-equation'), tables:count('table'), images:images.length, refs:count('.references p')};
}

if (require.main===module) {
  assert.deepEqual(book.map(ch=>ch.id),ids);
  for (const file of ['pages/index.html','desktop-version.html','mobile-preview.html']) assert.ok(snapshot(file)===raw,file+' has a different book');
  const totals = {};
  for (const ch of book) {
    const data = verify(ch,JSDOM.fragment(ch.html));
    console.log(ch.title,JSON.stringify(data));
    for (const [k,v] of Object.entries(data)) totals[k] = (totals[k]||0)+v;
  }
  console.log('PASS',JSON.stringify(totals));
}
module.exports = {book,verify};
