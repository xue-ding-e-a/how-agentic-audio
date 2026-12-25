// Reading cues: keep the original paragraph as the playback/cache unit.
function splitCues(text) {
  const pieces = [];
  // Only ， and 。 advance the highlight. Keep closing quotes with the phrase.
  const breaks = /[，。]+[”’」』》】）)\]"']*\s*/gu;
  let start = 0;
  for (const match of text.matchAll(breaks)) {
    if (!/[\p{L}\p{N}\p{S}]/u.test(text.slice(start, match.index))) continue;
    const end = match.index + match[0].length;
    pieces.push(text.slice(start, end));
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

let chapterCues, cueBlock, speechTimer, followCue = true;
function stopCue() { clearInterval(speechTimer); }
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
  const cues = [], replacements = [];
  for (const [i,owner] of owners.entries()) {
    const offset = +owner.dataset.offset;
    const end = owners[i+1] ? +owners[i+1].dataset.offset - 1 : text.length;
    // A recording can span a heading, several paragraphs and a skipped figure.
    // Keep cues on the right side of those boundaries even without punctuation.
    const local = splitCues(text.slice(offset,end));
    const units = cues.at(-1)?.end || 0;
    for (const cue of local) {
      cue.offset += offset;
      cue.units += units;
      cue.end += units;
      cue.owner = owner;
      cue.spans = [];
      cues.push(cue);
    }
    const walker = document.createTreeWalker(owner,NodeFilter.SHOW_TEXT);
    let pos = offset, index = 0, node;
    while ((node = walker.nextNode())) {
      if (node.parentElement.closest('.citation') || !node.length) continue;
      const spans = [];
      let start = 0;
      while (start < node.length) {
        if (local[index+1]?.offset === pos) index++;
        const size = Math.min(node.length-start, (local[index+1]?.offset ?? end)-pos);
        if (size <= 0) throw Error('正文和朗读位置不一致');
        const span = document.createElement('span');
        span.dataset.cue = local[index].offset;
        span.textContent = node.data.slice(start,start+size);
        local[index].spans.push(span);
        spans.push(span);
        pos += size;
        start += size;
      }
      replacements.push({text:node,spans});
    }
    if (pos !== end) throw Error('正文和朗读长度不一致');
  }
  for (const item of replacements) item.text.replaceWith(...item.spans);
  return {cues, total:cues.at(-1).end};
}
function startOffset() { return cueBlock.cues[cueBlock.start].offset; }
function markCue(follow = true, offset = 0) {
  // Keep timing data local to this playback, not to the chapter or voice.
  if (!cueBlock) cueBlock = {...chapterCues[p], index:-1};
  // The book stores character offsets, not cue indexes. A saved position may
  // come from an older edition that didn't have this paragraph boundary.
  cueBlock.start = Math.max(0, cueBlock.cues.findIndex(cue => cue.offset === offset));
  showCue(cueBlock.start, false);
  if (follow) focusText(p === 0 && !offset);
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
  reflectFollow();
  positionCue(cueBlock.cues[cueBlock.index], instant);
}
// Native vertical panning cancels the pointer. A sideways catalog swipe should
// not disable tracking, nor should it need a second per-move listener.
function browseText() { followCue = false; reflectFollow(); }
pages.addEventListener('pointercancel', browseText, {passive:true});
pages.addEventListener('wheel', browseText, {passive:true});
pages.addEventListener('pointermove', e => {
  if (e.pointerType === 'mouse' && e.buttons && followCue) browseText();
}, {passive:true});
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
}
function cueFraction(index) {
  return cueBlock.times?.[index] ?? cueBlock.cues[index].units / cueBlock.total;
}
function showTimedCue(fraction) {
  const { cues } = cueBlock;
  let i = 0;
  while (i + 1 < cues.length && fraction >= cueFraction(i+1)) i++;
  showCue(i);
}
function syncAudioCue() {
  if (!playing || !cueBlock || model.value === '2' || !load?.started || audio.paused) return;
  // A live MediaSource can report only the buffered portion or Infinity.
  const seconds = load.complete && Number.isFinite(audio.duration) && audio.duration > 0
    ? audio.duration : cueBlock.total / 5.2;
  showTimedCue(audio.currentTime / seconds);
}
for (const event of ['timeupdate','playing','seeked','durationchange']) audio.addEventListener(event, syncAudioCue);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && playing) {
    syncAudioCue();
    if (followCue && cueBlock) focusText();
  }
});
async function analyzeCues(blob) {
  const block = cueBlock, Context = window.OfflineAudioContext || window.webkitOfflineAudioContext;
  if (!Context || !block || document.hidden || block.cues.length < 2 || blob.size > 5000000) return;
  try {
    // Downsample only this recording, off the playback path. Never fetch it again.
    const context = new Context(1, 1, 8000);
    const buffer = await context.decodeAudioData(await blob.arrayBuffer());
    if (block !== cueBlock || document.hidden) return;
    block.times = cueTimings(block.cues, buffer.getChannelData(0), buffer.sampleRate);
    syncAudioCue();
  } catch { /* Fall back to the media clock when decoding isn't available. */ }
}
function trackSpeech(utterance, t) {
  stopCue();
  const { cues, total, start:first } = cueBlock;
  showCue(first);
  let start = performance.now(), anchor = cues[first].units;
  utterance.onstart = () => { start = performance.now(); };
  utterance.onboundary = event => {
    if (t !== token || !playing || !Number.isInteger(event.charIndex)) return;
    const position = cues[first].offset + event.charIndex;
    let i = first;
    while (i + 1 < cues.length && cues[i+1].offset <= position) i++;
    showCue(i);
    start = performance.now();
    anchor = cues[i].units;
  };
  // Some system voices report only sentence boundaries, or none at all.
  speechTimer = setInterval(() => {
    if (t !== token || !playing) return;
    const elapsed = (performance.now() - start) / 1000;
    showTimedCue((anchor + elapsed * 5.2 * utterance.rate) / total);
  }, 150);
}
