// Keep the old four fields readable by previous editions. The fifth field is
// the whole, bounded history (one entry per chapter), written atomically.
let historyKey = 'howAiAudio';
let recent = [], readSpot, hasAudio = false, storageFailed = false;
const historyFor = i => recent.find(entry => entry.id === book[i].id);
const chapterOf = entry => book.findIndex(ch => ch.id === entry.id);
function loadPositions(restoreRate = false) {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(historyKey)); }
  catch (error) { storageFailed = !(error instanceof SyntaxError); }
  if (!Array.isArray(saved)) return [];
  const [chapter,part,speed,offset,extra] = saved;
  if (restoreRate && (typeof speed === 'string' || typeof speed === 'number')) rate.value = String(speed);
  const entries = [];
  if (extra?.version === 1 && Array.isArray(extra.recent)) {
    for (const row of extra.recent.slice(0,book.length)) {
      const ch = book.find(b => b.id === row?.id);
      if (!ch || entries.some(e => e.id === ch.id)) continue;
      const i = ch.parts.findIndex(track => track.key === row.key);
      if (i < 0) continue;
      const view = row.view;
      const validView = Number.isSafeInteger(view?.block) && view.block >= -1 &&
        Number.isFinite(view.fraction) && Math.abs(view.fraction) <= 100 && typeof view.label === 'string';
      entries.push({id:ch.id, part:i, key:row.key, heard:row.heard === true,
        offset:Number.isInteger(row.offset) && row.offset >= 0 && row.offset < ch.parts[i].s.length ? row.offset : 0,
        time:Number.isFinite(row.time) && row.time > 0 && row.time < 3600 ? row.time : 0,
        source:typeof row.source === 'string' ? row.source : '',
        view:validView ? view : null, browsing:validView && row.browsing === true,
        finished:row.finished === true && ch === book.at(-1) && i === ch.parts.length-1,
        at:Number.isSafeInteger(row.at) && row.at > 0 && row.at <= 8640000000000000 ? row.at : 0});
    }
  } else if (Number.isInteger(chapter) && Number.isInteger(part) && book[chapter]?.parts[part]) {
    const ch = book[chapter];
    entries.push({id:ch.id, part, key:ch.parts[part].key, offset:Number.isInteger(offset) ? offset : 0, heard:true});
  }
  return entries;
}
recent = loadPositions(true);
if (recent.length) { c = chapterOf(recent[0]); p = recent[0].part; }

// The center line identifies a printed block, not an audio track. This also
// works for silent figures, code and references and while a modal covers it.
let scrollTimer, scrollPending = false, restoredTop = -1;
function readingLine() {
  return pages.getBoundingClientRect().top + (toolbar.offsetTop + toolbar.offsetHeight + dock.offsetTop)/2;
}
function captureView() {
  const y = readingLine(), blocks = paragraphs.children;
  if (pages.scrollTop <= 0 || y < paragraphs.getBoundingClientRect().top) {
    return {block:-1, fraction:pages.scrollTop / el('art').offsetHeight, label:'章首'};
  }
  let lo = 0, hi = blocks.length;
  while (lo+1 < hi) {
    const mid = (lo+hi) >> 1;
    if (blocks[mid].getBoundingClientRect().top <= y) lo = mid; else hi = mid;
  }
  const block = blocks[lo];
  // Prefer a visible phrase for reflow, keeping its distance within the line.
  const phrase = [...block.querySelectorAll('[data-cue]')].find(span => {
    const box = span.getBoundingClientRect();
    return box.top <= y && box.bottom >= y;
  });
  const node = phrase || block, box = node.getBoundingClientRect();
  const label = (node.textContent.trim() || node.querySelector('[data-art]')?.getAttribute('alt') || '插图').slice(0,36);
  const view = {block:lo, fraction:(y-box.top)/Math.max(1,box.height), label};
  if (phrase) {
    const part = +phrase.closest('[data-part]').dataset.part;
    view.key = book[c].parts[part].key;
    view.offset = +phrase.dataset.cue;
    view.span = chapterCues[part].cues.find(q => q.offset === view.offset).spans.indexOf(phrase);
  }
  return view;
}
function restoreView() {
  if (!readSpot || scrollPending) return;
  const {block, fraction, key, offset, span} = readSpot;
  const part = book[c].parts.findIndex(item => item.key === key);
  const cue = chapterCues[part]?.cues.find(q => q.offset === offset);
  const node = Number.isInteger(span) && cue?.spans[span] || paragraphs.children[block];
  if (block === -1) pages.scrollTop = el('art').offsetHeight * fraction;
  else if (node) {
    const box = node.getBoundingClientRect();
    pages.scrollTop += box.top + fraction * box.height - readingLine();
  } else return focusText(true);
  restoredTop = pages.scrollTop;
}
function flushView() {
  if (!scrollPending) return false;
  clearTimeout(scrollTimer);
  scrollPending = false;
  readSpot = captureView();
  savePosition();
  return true;
}
pages.addEventListener('scroll', () => {
  if (followCue || pages.scrollTop === restoredTop) return;
  restoredTop = -1;
  scrollPending = true;
  clearTimeout(scrollTimer);
  scrollTimer = setTimeout(flushView, 220);
}, {passive:true});
pages.addEventListener('keydown', e => {
  if (['ArrowDown','ArrowUp','PageDown','PageUp','Home','End'].includes(e.key)) browseText();
});

// Never reuse a clock from a different voice, a different paragraph or a
// freshly synthesized custom API response. Those resume at the saved cue.
function clockSource() {
  const saved = storedClip(selection,current());
  if (saved) return 'saved:'+saved.version;
  if (selection.model >= 2) return '';
  return sampleName(selection,current()) || `live:${selection.model}:${selection.voice}`;
}
let lastSave = 0;
function savePosition() {
  const track = book[c].parts[p];
  const clock = load?.started && !audio.error;
  const seconds = clock ? audio.currentTime : resumeAt;
  const index = clock ? cueAt(seconds) : cueBlock.index;
  const offset = cueBlock.cues[index].offset;
  const source = clockSource();
  const time = source && !finished && !(clock && audio.ended) ? seconds : 0;
  const entry = {id:book[c].id, key:track.key, part:p, offset, heard:hasAudio,
    time, source, finished, view:readSpot, browsing:!followCue && !!readSpot, at:Date.now()};
  recent = [entry, ...recent.filter(row => row.id !== entry.id)];
  lastSave = performance.now();
  try {
    localStorage.setItem(historyKey, JSON.stringify([c,p,rate.value,offset,{version:1,recent}]));
    storageFailed = false;
  } catch { storageFailed = true; }
}
function checkpoint() {
  if (!flushView() && playing) savePosition();
}
audio.addEventListener('playing', () => {
  if (playing && load?.started) { hasAudio = true; savePosition(); }
});
audio.addEventListener('timeupdate', () => {
  if (playing && load?.started && performance.now()-lastSave >= 1000) savePosition();
});
// pagehide is handled by stop() in the player, before the audio is detached.
document.addEventListener('visibilitychange', () => { if (document.hidden) checkpoint(); });
window.addEventListener('storage', event => {
  if (event.key !== historyKey && event.key !== null) return;
  recent = loadPositions();
});

function restorePosition(entry) {
  readSpot = entry?.view;
  hasAudio = !!entry?.heard;
  finished = !!entry?.finished;
  resumeAt = entry?.source && entry.source === clockSource() ? entry.time : 0;
  mark(!entry?.browsing, entry?.offset || 0);
  if (entry?.browsing) { browseText(); restoreView(); }
}
function openPosition(entry, browsing, start = false) {
  const i = chapterOf(entry);
  if (i === c) {
    // The player might have advanced since the history dialog was opened.
    stop();
    if (browsing && readSpot) { browseText(); restoreView(); }
    else focusText(true);
    savePosition();
    return;
  }
  go(i, entry.part, start && !entry.finished, !browsing, entry.offset, {...entry,browsing});
}

const historyDialog = el('readingHistory');
el('closeHistory').onclick = () => historyDialog.close();
el('openHistory').onclick = () => {
  checkpoint();
  const list = el('historyList');
  list.replaceChildren();
  el('historyNote').textContent = storageFailed ? '浏览器无法保存记录，关闭页面后可能丢失。' :
    recent.length ? '仅保存在此浏览器。点选位置后，按播放键继续听。' : '还没有记录。滑动正文或开始听书后，进度会保存在此浏览器。';
  for (const entry of recent) {
    const chapter = book[chapterOf(entry)];
    const group = document.createElement('section'), title = document.createElement('h3');
    title.textContent = chapter.title;
    if (entry.at) {
      const date = document.createElement('small');
      date.textContent = new Date(entry.at).toLocaleString('zh-CN',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'});
      title.append(date);
    }
    group.append(title);
    function add(label, detail, browsing) {
      const button = document.createElement('button'), text = document.createElement('span');
      text.textContent = detail;
      button.append(label,text);
      button.onclick = () => {
        historyDialog.close();
        closeDrawer();
        openPosition(historyFor(chapterOf(entry)) || entry, browsing);
      };
      group.append(button);
    }
    if (entry.view) add('读到',entry.view.label,true);
    if (entry.heard || !entry.view || entry.part || entry.offset) {
      const text = chapter.parts[entry.part].s.slice(entry.offset,entry.offset+22);
      const detail = `第 ${entry.part+1} 段 · ${entry.time ? formatTime(entry.time) : text}`;
      add(entry.finished ? '听完' : entry.heard ? '听到' : '定位', detail, false);
    }
    list.append(group);
  }
  historyDialog.showModal();
  list.scrollTop = 0;
};
