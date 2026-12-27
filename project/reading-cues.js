// Reading cues: keep the original recording as the playback/cache unit. Scan
// the unmodified string so DOM, SpeechSynthesis and bookmarks use UTF-16 offsets.
function phraseBreaks(text) {
  const breaks = [];
  // Skip technical tokens rather than splitting URLs, decimals, file names,
  // initials or thousands. ASCII punctuation inside vectors/JSON isn't prose.
  const tokens = /(?:https?:\/\/|www\.)[\w./?&=%#~:+@-]*[\w/#]|\b(?:[a-z]\.){2,}|\b(?:mr|mrs|ms|dr|prof|etc|vs)\.|[()[\]{}]|[，。！？；：,!?;:]|\.+/giu;
  let depth = 0;
  for (const {0:mark,index} of text.matchAll(tokens)) {
    if ('([{'.includes(mark)) { depth++; continue; }
    if (')]}'.includes(mark)) { depth = Math.max(0,depth-1); continue; }
    if (/^\w/.test(mark) || depth && /^[,;:.]+$/.test(mark)) continue;
    if (mark === '.' && /[\w/]/.test(text[index+1] || '')) continue;
    if (mark.startsWith('..') && text[index+mark.length] === '/') continue;
    if (mark === ',' && /\d/.test(text[index-1]) && /^\d{3}(?!\d)/.test(text.slice(index+1))) continue;
    // Times, URL schemes and inline key/value fragments such as max_calls: 3.
    if (mark === '：' && /\d/.test(text[index-1]) && /\d/.test(text[index+1])) continue;
    if (mark === ':' && /^(?:\/|\s*(?:\d|<\w+>|(?:true|false|null)\b))/i.test(text.slice(index+1))) continue;
    let end = index + mark.length;
    while (end < text.length && /[”’」』》】〉）)\]}…]/.test(text[end])) end++;
    // A straight quote just after a separator may instead open the next phrase.
    if (/["']/.test(text[end]) && !/[\p{L}\p{N}]/u.test(text[end+1] || '')) end++;
    while (end < text.length && /\s/.test(text[end])) end++;
    const last = breaks.at(-1);
    if (last && index <= last.end) {
      last.end = Math.max(last.end,end);
      last.colon = false;
    } else breaks.push({index,end,colon:mark === '：' || mark === ':'});
  }
  return breaks;
}

function splitCues(text) {
  const pieces = [], breaks = phraseBreaks(text);
  const length = s => (s.match(/[\p{L}\p{N}]/gu) || []).length;
  let start = 0;
  for (const [i,{index,end,colon}] of breaks.entries()) {
    const left = text.slice(start,index);
    if (!/[\p{L}\p{N}\p{S}]/u.test(left)) continue;
    // Keep short labels such as “上篇：智能体基础” and lists joined by 、 intact.
    if (colon && (length(left) < 6 || length(text.slice(end,breaks[i+1]?.index)) < 6)) continue;
    pieces.push(text.slice(start,end));
    start = end;
  }
  const tail = text.slice(start);
  if (!pieces.length || /[\p{L}\p{N}\p{S}]/u.test(tail)) pieces.push(tail);
  else pieces[pieces.length - 1] += tail;
  let offset = 0, units = 0;
  return pieces.map(piece => {
    // Approximate syllables, not bytes: API and a long English word take
    // different amounts of time. Account for pauses even before audio arrives.
    const words = piece.match(/[A-Za-z]+|[\p{L}\p{N}]/gu) || [];
    const spoken = words.reduce((n, word) => n + (/^[A-Za-z]/.test(word) && !/^[A-Z]{1,4}$/.test(word)
      ? Math.max(1, word.length / 3) : word.length), 0);
    // Internal punctuation still contributes to speech time, not visual breaks.
    const marks = piece.match(/[，。！？、；：…!?;\n]+|——+|,(?!\d{3}\b)|:(?!\d{2}\b|\/\/)|\.(?![a-zA-Z0-9])/gu) || [''];
    const pauses = marks.map(mark => /[。？！!?…\n.]/.test(mark) ? 2.6 : mark === '、' ? 1 : 1.6);
    const cue = { text:piece, offset, units, pause:pauses.at(-1) };
    offset += piece.length;
    units += Math.max(1, spoken) + pauses.reduce((sum, pause) => sum + pause, 0);
    cue.end = units;
    return cue;
  });
}

// Each newline separates DOM owners, including headings and table cells. It
// takes one character in the recording transcript but has no painted span.
function splitRecording(text) {
  const cues = [];
  let offset = 0;
  for (const line of text.split('\n')) {
    const units = cues.at(-1)?.end || 0;
    for (const cue of splitCues(line)) {
      cue.offset += offset;
      cue.units += units;
      cue.end += units;
      cues.push(cue);
    }
    offset += line.length + 1;
  }
  return cues;
}
if (typeof module !== 'undefined') module.exports = {splitCues, splitRecording};

// Match likely punctuation to nearby silences, in order. There needn't be
// a pause for every delimiter, and speakers can pause inside a phrase as well.
function cueTimings(cues, samples, sampleRate) {
  const frame = Math.round(sampleRate / 100), levels = [];
  for (let i = 0; i + frame <= samples.length; i += frame) {
    let energy = 0;
    for (let j = i; j < i + frame; j++) energy += samples[j] * samples[j];
    levels.push(energy);
  }
  const threshold = levels.slice().sort((a,b) => a-b)[Math.floor(levels.length * .9)] * .0025;
  const gaps = [];
  for (let i = 0, start = 0; i < levels.length; i++) {
    if (levels[i] < threshold) continue;
    if (start > 0 && i - start >= 12) gaps.push({ at:(i - 4) / levels.length, length:(i - start) / 100 });
    start = i + 1;
  }
  // Pick a sequence for the entire paragraph. A greedy nearest match can
  // shift a whole list by one item when a speaker pauses inside a clause.
  const total = cues.at(-1).end, duration = samples.length / sampleRate;
  let previous = [{ at:0, cost:0 }];
  for (const cue of cues) {
    const expected = cue.end / total, seconds = (cue.end - cue.units) / total * duration;
    const choices = expected === 1 ? [] : gaps.filter(g => Math.abs(g.at - expected) * duration < 3);
    choices.push({ at:expected, length:0 }); // no matching pause
    previous = choices.map(({ at, length }) => {
      const drift = (at - expected) * duration;
      const penalty = length ? Math.max(0, .2 * cue.pause - length) * 1.4 + .036 * drift ** 2 : .53;
      const best = { at, cost:Infinity };
      for (const prev of previous) {
        const interval = (at - prev.at) * duration;
        if (interval < Math.min(.18, seconds * .5)) continue;
        const change = (interval - seconds) / (.3 + seconds * .21);
        const cost = prev.cost + penalty + .4 * change ** 2;
        if (cost < best.cost) { best.cost = cost; best.prev = prev; }
      }
      return best;
    });
  }
  const times = [];
  for (let node = previous[0].prev; node; node = node.prev) times.unshift(node.at);
  return times;
}

let chapterCues, cueBlock, speechTimer, cueTimer, followCue = true;
function stopCue() {
  clearInterval(speechTimer);
  clearTimeout(cueTimer);
}
function resetCue() {
  if (!cueBlock) return;
  const active = cueBlock.cues[cueBlock.index];
  active.owner.classList.remove('on');
  for (const span of active.spans) span.classList.remove('reading-cue');
  cueBlock = null;
}
// Bind the visible chapter once, including recordings that haven't played yet.
// The same spans serve as double-tap targets and as the playback highlight.
function bindChapter(parts) {
  const owners = parts.map(() => []);
  for (const node of paragraphs.querySelectorAll('[data-part]')) owners[+node.dataset.part].push(node);
  chapterCues = parts.map(({s}, i) => bindCues(s, owners[i]));
}
function bindCues(text, owners) {
  const cues = splitRecording(text), replacements = [];
  let index = 0;
  for (const [i,owner] of owners.entries()) {
    const offset = +owner.dataset.offset;
    const end = owners[i+1] ? +owners[i+1].dataset.offset - 1 : text.length;
    if (cues[index]?.offset !== offset) throw Error('自然段和朗读起点不一致');
    const walker = document.createTreeWalker(owner,NodeFilter.SHOW_TEXT);
    let pos = offset, node;
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest('.citation') || !node.length) continue;
      if (text.slice(pos,pos+node.length) !== node.data) throw Error('正文和朗读文字不一致');
      const spans = [];
      let start = 0;
      while (start < node.length) {
        const cue = cues[index];
        if (pos === cue.offset) {
          cue.owner = owner;
          cue.spans = [];
        }
        const size = Math.min(node.length-start, cue.offset+cue.text.length-pos);
        if (size <= 0) throw Error('正文和朗读位置不一致');
        const span = document.createElement('span');
        span.dataset.cue = cue.offset;
        span.textContent = node.data.slice(start,start+size);
        cue.spans.push(span);
        spans.push(span);
        pos += size;
        start += size;
        if (pos === cue.offset+cue.text.length) index++;
      }
      replacements.push({text:node,spans});
    }
    if (pos !== end) throw Error('正文和朗读长度不一致');
  }
  if (index !== cues.length) throw Error('正文和朗读小段数量不一致');
  for (const item of replacements) item.text.replaceWith(...item.spans);
  return {cues, total:cues.at(-1).end};
}
function startOffset() { return cueBlock.cues[cueBlock.index].offset; }
function cueAtOffset(cues, offset) {
  const last = cues.at(-1);
  if (!Number.isInteger(offset) || offset < 0 || offset >= last.offset + last.text.length) return 0;
  return cues.findLastIndex(cue => cue.offset <= offset);
}
function markCue(follow = true, offset = 0) {
  // Keep timing data local to this playback, not to the chapter or voice.
  const restoring = !cueBlock && resumeAt > 0;
  if (!cueBlock) {
    cueBlock = {...chapterCues[p], index:-1};
    // Only the bundled take is known before loading bytes. Its saved clock
    // can identify a newly split phrase even if the old bookmark predates it.
    if (sampleName(selection,current())) {
      const row = recordingCues[model.value + ':' + book[c].parts[p].key];
      if (row?.starts.length === cueBlock.cues.length) cueBlock.starts = row.starts;
    }
  }
  const index = restoring && cueBlock.starts ? cueAt(resumeAt) : cueAtOffset(cueBlock.cues, offset);
  showCue(index, false);
  if (follow) focusText(p === 0 && !index);
}
function positionCue({owner, spans}, instant = false) {
  const table = owner.closest('.table-scroll');
  if (table) {
    const cell = owner.closest('th,td').getBoundingClientRect(), box = table.getBoundingClientRect();
    if (cell.left < box.left || cell.right > box.right) table.scrollLeft += cell.left-box.left;
  }
  // Use layout positions, not the animated edges of the sliding controls.
  const origin = pages.getBoundingClientRect().top;
  const lo = origin + toolbar.offsetTop + toolbar.offsetHeight, hi = origin + dock.offsetTop;
  // Center the highlight itself, including wrapped lines and inline formatting.
  let top = Infinity, bottom = -Infinity;
  for (const span of spans) {
    const rect = span.getBoundingClientRect();
    top = Math.min(top, rect.top);
    bottom = Math.max(bottom, rect.bottom);
  }
  const delta = (top + bottom - lo - hi) / 2;
  const target = pages.scrollTop + delta;
  // Even the very first cue needs enough space above it to reach the center.
  if (target < -0.5) {
    const art = el('art');
    art.style.minHeight = `${art.getBoundingClientRect().height - target}px`;
  }
  // A quick seek back to the centered line must also cancel any pending scroll.
  const jump = instant || motionOff() || Math.abs(delta) < 1 || Math.abs(delta) > pages.clientHeight;
  pages.scrollTo({top:Math.max(0, target), behavior:jump ? 'instant' : 'smooth'});
}
function focusText(instant = false) {
  followCue = true;
  restoredTop = -1;
  reflectFollow();
  positionCue(cueBlock.cues[cueBlock.index], instant);
}
// Native vertical panning cancels the pointer. A sideways catalog swipe should
// not disable tracking, nor should it need a second per-move listener.
function browseText() { followCue = false; reflectFollow(); }
if (typeof document !== 'undefined') {
  pages.addEventListener('pointercancel', () => {
    // The OS can cancel an already claimed drawer swipe without scrolling.
    if (!pages.closest('.sliding')) browseText();
  }, {passive:true});
  pages.addEventListener('wheel', browseText, {passive:true});
  pages.addEventListener('pointermove', e => {
    if (e.pointerType === 'mouse' && e.buttons && followCue) browseText();
  }, {passive:true});
}
function showCue(index, follow = followCue) {
  const block = cueBlock;
  if (index === block.index) return;
  const old = block.cues[block.index], next = block.cues[index];
  // Measure before changing the paint-only highlight, never while browsing.
  if (follow && !document.hidden) positionCue(next);
  if (old) {
    old.owner.classList.remove('on');
    for (const span of old.spans) span.className = '';
  }
  next.owner.classList.add('on');
  for (const span of next.spans) span.className = 'reading-cue';
  block.index = index;
  if (playing && model.value === '2' && old) savePosition();
}
function cueSeconds(index) {
  // Measured starts are absolute media times, independent of playbackRate,
  // MP3 padding and the browser's estimate of the total duration.
  if (cueBlock.starts) return cueBlock.starts[index]/1000;
  const duration = load?.complete && Number.isFinite(audio.duration) && audio.duration > 0
    ? audio.duration : cueBlock.total / 5.2;
  return duration * (cueBlock.times?.[index] ?? cueBlock.cues[index].units / cueBlock.total);
}
function cueAt(seconds) {
  let lo = 0, hi = cueBlock.cues.length;
  while (lo+1 < hi) {
    const mid = (lo+hi) >> 1;
    if (cueSeconds(mid) <= seconds) lo = mid;
    else hi = mid;
  }
  return lo;
}
function syncAudioCue() {
  clearTimeout(cueTimer);
  if (!playing || !cueBlock || model.value === '2' || !load?.started || audio.paused) return;
  const index = cueAt(audio.currentTime);
  showCue(index);
  // timeupdate alone can arrive a quarter second late. Wake at the next
  // boundary, then read the actual media clock; never advance on a timer.
  if (document.hidden || audio.seeking || audio.readyState < 3 || index+1 >= cueBlock.cues.length) return;
  const wait = (cueSeconds(index+1) - audio.currentTime) * 1000 / audio.playbackRate;
  cueTimer = setTimeout(syncAudioCue, Math.max(12, wait));
}
if (typeof document !== 'undefined') {
  for (const event of ['timeupdate','playing','seeked','durationchange','ratechange']) audio.addEventListener(event, syncAudioCue);
  for (const event of ['waiting','pause','seeking','ended','emptied']) audio.addEventListener(event, () => clearTimeout(cueTimer));
  document.addEventListener('visibilitychange', () => {
    clearTimeout(cueTimer);
    if (!document.hidden && playing) {
      syncAudioCue();
      if (followCue && cueBlock) focusText();
    }
  });
}
async function analyzeCues(blob, job) {
  const block = cueBlock;
  const row = recordingCues[model.value + ':' + book[c].parts[p].key];
  const valid = () => block === cueBlock && job === load && !job.signal.aborted;
  if (!block || block.cues.length < 2) return;
  let bytes;
  if (row && row.starts.length === block.cues.length) {
    // Static tracks are checked at build time. A cache may contain another
    // take of the same text, so match its bytes before using the time map.
    let shift = recorded || sampleName(selection, current()) ? 0 : null;
    if (shift === null && window.crypto?.subtle && blob.size <= 5000000) {
      try {
        bytes = await blob.arrayBuffer();
        const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
        const id = Array.from(digest, n => n.toString(16).padStart(2,'0')).join('');
        if (id === row.sha256) shift = 0;
        else if (id === row.local?.[0]) shift = row.local[1];
      } catch { /* Unidentified recording: use waveform analysis below. */ }
    }
    if (!valid()) return;
    if (shift !== null) {
      block.starts = shift ? row.starts.map((t,i) => i ? t+shift : 0) : row.starts;
      syncAudioCue();
      return;
    }
  }
  const Context = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Context || document.hidden || blob.size > 5000000) return;
  try {
    // Downsample only this recording, off the playback path. Never fetch it again.
    const context = new Context(1, 1, 8000);
    const buffer = await context.decodeAudioData(bytes || await blob.arrayBuffer());
    if (!valid()) return;
    block.times = cueTimings(block.cues, buffer.getChannelData(0), buffer.sampleRate);
    syncAudioCue();
  } catch { /* Fall back to the media clock when decoding isn't available. */ }
}
function trackSpeech(utterance, t) {
  stopCue();
  const { cues, total, index:first } = cueBlock;
  showCue(first);
  let start, anchor = cues[first].units, lastBoundary = -1;
  utterance.onstart = () => { start = performance.now(); };
  utterance.onboundary = event => {
    if (t !== token || !playing || !Number.isInteger(event.charIndex) || event.charIndex < lastBoundary) return;
    const position = cues[first].offset + event.charIndex;
    if (event.charIndex < 0 || position >= cues.at(-1).offset + cues.at(-1).text.length) return;
    lastBoundary = event.charIndex;
    const i = cueAtOffset(cues,position);
    showCue(i);
    start = performance.now();
    // Do not let guessed speed run ahead of real word callbacks.
    if (event.name === 'word') clearInterval(speechTimer);
    const cue = cues[i];
    anchor = cue.units + (cue.end-cue.units) * (position-cue.offset)/cue.text.length;
  };
  // Some system voices report only sentence boundaries, or none at all.
  speechTimer = setInterval(() => {
    if (t !== token || !playing || start == null) return;
    const elapsed = (performance.now() - start) / 1000;
    const progress = Math.min(total, anchor + elapsed * 5.2 * utterance.rate);
    let i = cueBlock.index;
    while (i+1 < cues.length && progress >= cues[i+1].units) i++;
    showCue(i);
  }, 150);
}
