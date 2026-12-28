// This is a view of the existing player, not a second player or a second queue.
const toolbar = el('toolbar'), paragraphs = el('paragraphs'), dock = el('dock');
const prefs = el('preferences');
const scrubber = el('scrubber'), fill = el('railFill'), thumb = el('railThumb');
let feedbackTimer, scrub = null, scrubPointer = null, timelineAnimations = [], animationStart = 0;
const formatTime = t => Math.floor(t/60) + ':' + String(Math.floor(t%60)).padStart(2,'0');

// A native modal toggles inertness across the whole chapter. Let the browser
// skip distant text, but keep each block's real height for seek and history.
// Observe the first normal layout just once; no measurements on scroll.
const proseLayout = new ResizeObserver(entries => {
  proseLayout.disconnect();
  for (const {target,contentRect} of entries) {
    if (!contentRect.height) continue;
    target.style.containIntrinsicBlockSize = `${contentRect.height}px`;
    target.setAttribute('data-prose','');
  }
  paragraphs.classList.add('measured');
});
function prepareProse() {
  proseLayout.disconnect();
  paragraphs.classList.remove('measured');
  if (paragraphs.childElementCount < 24 || !CSS.supports('content-visibility','auto') ||
      !CSS.supports('contain-intrinsic-block-size','1px')) return;
  for (const row of paragraphs.querySelectorAll(':scope > p')) {
    if (row.querySelector('[data-part]') && !row.querySelector('img,video,br')) proseLayout.observe(row);
  }
}
// Width and the compact-height breakpoint affect wrapping. A moving browser
// address bar alone shouldn't force a full chapter layout on every frame.
let wrapWidth = innerWidth;
window.addEventListener('resize', () => {
  if (wrapWidth === innerWidth) return;
  wrapWidth = innerWidth;
  prepareProse();
});
for (const height of [500,690]) matchMedia(`(max-height:${height}px)`).addEventListener('change',prepareProse);
document.fonts?.addEventListener('loadingdone',prepareProse);

let drawnBook, drawnChapter;
function draw() {
  const b = book[c], title = $('h1');
  const changing = drawnBook && !pages.closest('[inert]') && (drawnBook !== book || drawnChapter !== c);
  const direction = drawnBook === book ? Math.sign(c-drawnChapter) : 0;
  const captured = changing && capturePaper();
  stopReadingScroll();
  dock.style.setProperty('--digits',String(b.parts.length).length);
  const prefix = edition ? '' : b.title.match(/^第\s*\d+\s*章\s+/)?.[0] || '';
  const name = b.title.slice(prefix.length);
  const chapterNumber = document.createElement('span');
  chapterNumber.textContent = prefix;
  title.replaceChildren(chapterNumber, name);
  title.classList.toggle('long', name.length > 5);
  el('kicker').textContent = edition ? `原文阅读　/　${c+1} · ${book.length}` : '有声读本　/　' + (prefix.trim() || (c === 0 ? '序' : '下篇导读'));
  el('runningTitle').textContent = b.title;
  el('original').href = 'https://datawhalechina.github.io/how-agentic/zh/#' + b.id;
  syncCatalog();
  // Only the built-in edition may contain markup. Imported text, including
  // previously stored data and provider output, is rendered as text nodes.
  cancelTap();
  touchInput = false;
  el('art').style.minHeight = '';
  if (!edition) paragraphs.innerHTML = b.html;
  else {
    paragraphs.replaceChildren();
    b.parts.forEach(({s},i) => {
      const row = document.createElement('p'), button = document.createElement('button');
      button.dataset.part = i;
      button.dataset.offset = 0;
      button.textContent = s;
      row.append(button);
      paragraphs.append(row);
    });
  }
  bindChapter(b.parts);
  prepareProse();
  const artRoot = /\/project\/pages\/(index\.html)?$/.test(location.pathname) ? '../../' :
    /\/project\/(desktop-version|mobile-preview)\.html$/.test(location.pathname) ? '../' : './';
  for (const media of paragraphs.querySelectorAll('[data-art]')) {
    const url = artRoot+'book-art/'+media.dataset.art;
    if (media.matches('video')) media.poster = url;
    else {
      media.src = url;
      media.tabIndex = 0;
      media.setAttribute('role','button');
      media.setAttribute('aria-haspopup','dialog');
    }
  }
  pages.scrollTop = 0;
  if (!captured) toolbar.classList.remove('solid');
  // Translate only the viewport, not every paragraph. Its bounds and the cue
  // rectangles move together, so history and auto-follow keep their anchors.
  if (captured) turnPage(direction);
  else if (changing) revealView(pages,direction);
  drawnBook = book;
  drawnChapter = c;
}
const artPreview = el('artPreview');
el('closeArt').onclick = () => artPreview.close();
artPreview.onclick = e => { if (e.target === artPreview) artPreview.close(); };
artPreview.onclose = () => afterDismiss(artPreview,() => artPreview.querySelector('img').removeAttribute('src'));
// Pair taps within the same printed block, then resolve the precise spoken cue.
function paragraphTarget(node) {
  if (node.closest('a,img,video,.citation')) return null;
  return node.closest('[data-part]') || node.closest('p,h2,h3,li,th,td')?.querySelector('[data-part]:last-child');
}
function tappedOffset(target, event) {
  const span = event.target.closest('[data-cue]');
  if (span) return +span.dataset.cue;
  // A tap between lines can hit the button rather than the glyphs. Ask the
  // layout engine for the nearest text, but never cross into another block.
  const {clientX:x, clientY:y} = event;
  if ((x || y) && !target.classList.contains('link-only')) {
    const text = document.caretPositionFromPoint?.(x,y)?.offsetNode ?? document.caretRangeFromPoint?.(x,y)?.startContainer;
    const near = text?.parentElement?.closest('[data-cue]');
    if (near && target.contains(near)) return +near.dataset.cue;
  }
  return +target.dataset.offset;
}
function playParagraph(target, offset = +target.dataset.offset) {
  flushView();
  const part = +target.dataset.part;
  if (part === p && playing && load && !load.started) {
    // A second choice while loading changes the destination, not the request.
    mark(true, offset);
    resumeAt = 0;
    load.seekCue = cueBlock.index;
    savePosition();
    return;
  }
  if (part !== p || !timedAudio()) return go(c, part, true, true, offset);
  // Several paragraphs can share the MP3 already attached to the player.
  finished = false;
  mark(true, offset);
  seekToCue(cueBlock.index);
  savePosition();
  if (!playing) run();
}
// Mobile browsers don't consistently emit dblclick. Pair completed taps only;
// never start audio on touchend, which also finishes drawer swipes and pans.
// Start responding early without shortening the time allowed for a double tap.
const tapWindow = 360, singleTapDelay = 100;
let touchInput = false, firstTap;
function cancelTap() {
  clearTimeout(firstTap?.timer);
  firstTap = null;
}
function setBarsHidden(hidden) {
  if (toolbar.inert !== hidden) toolbar.inert = dock.inert = hidden;
}
function revealBars() {
  cancelTap();
  setBarsHidden(false);
}
// A second press can stop the pending slide before the finger lifts.
document.addEventListener('pointerdown', e => {
  touchInput = e.pointerType === 'touch' || e.pointerType === 'pen';
  if (!firstTap) return;
  if (!e.isPrimary || firstTap.touchInput !== touchInput || firstTap.target !== paragraphTarget(e.target)) cancelTap();
  else clearTimeout(firstTap.timer);
}, {passive:true});
pages.addEventListener('pointercancel', cancelTap, {passive:true});
pages.addEventListener('wheel', e => {
  if (!e.ctrlKey && Math.abs(e.deltaY) > Math.abs(e.deltaX)) revealBars();
}, {passive:true});
document.addEventListener('keydown', e => {
  cancelTap();
  if ((e.key === 'Tab' || e.key === 'Escape') && !$('dialog[open]')) setBarsHidden(false);
});
paragraphs.addEventListener('mousedown', e => {
  // Suppress only the double-click word selection, not drag-to-copy.
  if (e.detail === 2 && paragraphTarget(e.target)) e.preventDefault();
});
paragraphs.addEventListener('dblclick', e => {
  if (touchInput || e.button !== 0) return;
  const target = paragraphTarget(e.target);
  if (target) {
    cancelTap();
    playParagraph(target, tappedOffset(target, e));
  }
});
pages.addEventListener('click', e => {
  const previous = firstTap;
  cancelTap();
  if (e.button !== 0 || !window.getSelection().isCollapsed) return;
  if (e.target.closest('a,video,.citation,input,button:not([data-part])')) return;
  const image = e.target.closest('img[data-art]');
  if (image) {
    const full = artPreview.querySelector('img');
    full.src = image.src;
    full.alt = image.alt;
    artPreview.showModal();
    full.parentElement.scrollTo(0,0);
    return;
  }
  const target = paragraphTarget(e.target);
  if (!e.detail && !e.pointerType) {
    // Native keyboard and assistive-technology activation has no pointer clicks.
    if (e.isTrusted && target && e.target.matches('[data-part]')) playParagraph(target);
    return;
  }
  const hidden = toolbar.inert;
  if (!target) return setBarsHidden(!hidden);
  const {clientX:x, clientY:y, timeStamp:time} = e;
  const pair = previous?.target === target && (touchInput
    ? time - previous.time <= tapWindow && Math.hypot(x-previous.x, y-previous.y) <= 28
    : e.detail === 2);
  if (pair) {
    // A slower double tap may catch a slide in flight. CSS reverses from there.
    setBarsHidden(previous.hidden);
    if (touchInput) playParagraph(target, tappedOffset(target, e)); // mouse uses dblclick
    return;
  }
  firstTap = {target, x, y, time, touchInput, hidden, timer:setTimeout(() => setBarsHidden(!hidden), singleTapDelay)};
});
paragraphs.addEventListener('keydown', e => {
  if (!e.target.matches('[role=button],[data-part]') || !['Enter',' '].includes(e.key)) return;
  e.preventDefault();
  if (e.repeat) return;
  if (e.target.matches('[data-part]')) playParagraph(e.target);
  else e.target.click();
});
function syncToolbar() {
  const solid = toolbar.classList.contains('solid');
  if (!solid && pages.scrollTop > 36) toolbar.classList.add('solid');
  // The old page may still have text behind the controls. Keep its glass
  // until the cover is in place, including when a turn is interrupted.
  else if (solid && pages.scrollTop < 16 && (!paper || paper.hidden)) toolbar.classList.remove('solid');
}
pages.addEventListener('scroll',syncToolbar,{passive:true});
el('brand').onclick = () => {
  browseText();
  scrollReader(0);
};
function reflectFollow() {
  el('autoFollow').checked = followCue;
  el('locate').classList.toggle('browsing', !followCue);
}
function rejoinAudio() {
  flushView();
  focusText();
  savePosition();
}
el('locate').onclick = rejoinAudio;
function setSize(size) {
  paragraphs.dataset.size = size;
  prepareProse();
  for (const b of prefs.querySelectorAll('[data-size]')) b.setAttribute('aria-pressed', String(size === b.dataset.size));
}
setSize(readPreference('readerFontSize') || 'regular');
for (const b of prefs.querySelectorAll('[data-size]')) b.onclick = () => {
  setSize(b.dataset.size);
  remember('readerFontSize', b.dataset.size);
};
const motionRate = el('motionRate'), motionPresets = el('motionPresets');
const motionOptions = el('motionOptions'), motionReading = el('motionReading'), motionDot = el('motionDot');
let previewStart, previewFrames;
function previewFPS(now) {
  if (!previewStart) previewStart = now;
  else previewFrames++;
  motionDot.style.transform = `translateX(${50-50*Math.cos(now*Math.PI/850)}%)`;
  const elapsed = now-previewStart;
  if (elapsed >= 1000) {
    motionReading.textContent = `预览约 ${Math.round(previewFrames*1000/elapsed)} FPS`;
    previewStart = now;
    previewFrames = 0;
  }
  motionClock.next(previewFPS);
}
function resetPreviewFPS() {
  motionClock.cancel(previewFPS);
  previewStart = previewFrames = 0;
  motionReading.textContent = '预览测量中…';
  if (prefs.open && motionOptions.open && !document.hidden && !motionOff()) motionClock.next(previewFPS);
}
motionOptions.addEventListener('toggle',resetPreviewFPS);
prefs.addEventListener('close',resetPreviewFPS);
document.addEventListener('visibilitychange',resetPreviewFPS);
function displayMotionRate() {
  el('motionValue').textContent = motionFPS ? `上限 ${motionFPS} FPS` : '自动';
  motionRate.value = motionFPS || 240;
  motionRate.setAttribute('aria-valuetext',motionFPS ? `${motionFPS} FPS` : '自动');
  for (const button of motionPresets.children) {
    button.setAttribute('aria-pressed',String(+button.dataset.fps === motionFPS));
  }
  resetPreviewFPS();
}
displayMotionRate();
for (const button of motionPresets.children) button.onclick = () => {
  motionFPS = +button.dataset.fps;
  displayMotionRate();
  motionClock.update();
  remember('readerMotionFPS',String(motionFPS));
};
motionRate.oninput = () => {
  motionFPS = motionRate.valueAsNumber;
  displayMotionRate();
};
motionRate.onchange = () => {
  motionClock.update();
  remember('readerMotionFPS',String(motionFPS));
};
let preferQuiet = readPreference('readerLessMotion') === 'on';
function applyMotion(){
  lessMotion.checked = preferQuiet || systemMotion.matches;
  lessMotion.disabled = systemMotion.matches;
  motionOptions.hidden = motionOff();
  document.documentElement.classList.toggle('quiet',motionOff());
  motionClock.update();
  resetPreviewFPS();
  if (motionOff()) {
    stopReadingScroll(true);
    clearPaper();
    for (const animation of viewAnimations.values()) animation.cancel();
  }
}
applyMotion();
systemMotion.addEventListener('change', () => { applyMotion(); updateTimeline(); });
lessMotion.onchange = () => {
  preferQuiet = lessMotion.checked;
  remember('readerLessMotion',preferQuiet?'on':'off');
  applyMotion();
  updateTimeline();
};
el('autoFollow').onchange = () => el('autoFollow').checked ? rejoinAudio() : browseText();
el('typeSettings').onclick = () => {
  reflectFollow();
  el('quickSwipe').checked = el('shortSwipe').checked;
  prefs.showModal();
  resetPreviewFPS();
};
el('quickSwipe').onchange = () => {
  const legacy = el('shortSwipe');
  legacy.checked = el('quickSwipe').checked;
  legacy.dispatchEvent(new Event('change'));
};
el('closePrefs').onclick = () => prefs.close();
// The visible area and line wrapping change independently (rotation, browser
// chrome, font size). The cover is outside both observed boxes.
const readerResize = new ResizeObserver(() => {
  el('art').style.minHeight = '';
  if (followCue && cueBlock && !document.hidden) positionCue(cueBlock.cues[cueBlock.index], true);
  else if (!followCue && !document.hidden) restoreView();
});
readerResize.observe(pages);
readerResize.observe(paragraphs);
prefs.onclick = e => {
  if (e.target !== prefs) return;
  const b = prefs.getBoundingClientRect();
  if (e.clientX < b.left || e.clientX > b.right || e.clientY < b.top || e.clientY > b.bottom) prefs.close();
};

function refreshDock(message,phase) {
  clearTimeout(feedbackTimer);
  el('speed').textContent = rate.value+'×';
  const feedback = el('feedback');
  feedback.hidden = true;
  if (message && ['busy','retry','error','notice'].includes(phase)) {
    const show = () => {
      feedback.textContent = message;
      feedback.hidden = false;
      if (phase === 'error' || phase === 'notice') feedbackTimer = setTimeout(() => feedback.hidden = true,phase === 'error' ? 6500 : 3200);
    };
    if (phase === 'busy') feedbackTimer = setTimeout(show,330); else show();
  }
  updateTimeline();
}
function timedAudio() {
  // The length of an unfinished MediaSource is only the buffered prefix.
  return !!(load?.started && load.complete && model.value !== '2' && Number.isFinite(audio.duration) && audio.duration > 0);
}
function stopTimeline() {
  for (const a of timelineAnimations) a.cancel();
  timelineAnimations = [];
}
function paintTimeline(fraction) {
  fill.style.transform = `scaleX(${fraction})`;
  thumb.style.transform = `translateX(${100*fraction}%)`;
}
function syncClock() {
  if (scrub || !timedAudio() || document.hidden) return;
  const t = audio.currentTime;
  const label = formatTime(t);
  if (el('elapsed').textContent !== label) el('elapsed').textContent = label;
  scrubber.value = t;
  scrubber.setAttribute('aria-valuetext', label+' / '+formatTime(audio.duration));
  const anim = timelineAnimations[0];
  if (anim && Math.abs(t - animationStart - anim.currentTime*audio.playbackRate/1000) < .14) return;
  if (anim) stopTimeline();
  const x = Math.min(1,t/audio.duration);
  paintTimeline(x);
  if (motionOff() || !fill.animate || !playing || audio.paused || audio.seeking || audio.readyState < 3 || x >= 1) return;
  animationStart = t;
  const timing = {duration:1000*(audio.duration-t)/audio.playbackRate,fill:'forwards'};
  timelineAnimations = [
    fill.animate([{transform:`scaleX(${x})`},{transform:'scaleX(1)'}],timing),
    thumb.animate([{transform:`translateX(${x*100}%)`},{transform:'translateX(100%)'}],timing)
  ];
  timelineAnimations.forEach(motionClock.track);
}
function updateTimeline() {
  if (scrub) return;
  stopTimeline();
  const timed = timedAudio(), total = book[c].parts.length;
  dock.classList.toggle('timed',timed);
  el('backward').setAttribute('aria-label',timed?'后退 10 秒':'上一段');
  el('forward').setAttribute('aria-label',timed?'前进 10 秒':'下一段');
  scrubber.setAttribute('aria-label',timed?'本段播放进度':'本章段落');
  scrubber.step = timed ? '.1' : '1';
  scrubber.max = timed ? audio.duration : total-1;
  el('length').textContent = timed ? formatTime(audio.duration) : `共 ${total} 段`;
  if (timed) return syncClock();
  scrubber.value = p;
  el('elapsed').textContent = `第 ${p+1} 段`;
  scrubber.setAttribute('aria-valuetext', `${p+1} / ${total} 段`);
  paintTimeline(p/Math.max(1,total-1));
}
for (const type of ['loadedmetadata','durationchange','playing','pause','ended','ratechange','seeked']) audio.addEventListener(type,updateTimeline);
for (const type of ['waiting','seeking']) audio.addEventListener(type,stopTimeline);
audio.addEventListener('timeupdate',syncClock);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) return updateTimeline();
  cancelScrub();
  stopTimeline();
});
function seekToCue(index) {
  // Round up to the next millisecond so a truncated media clock doesn't
  // immediately light up the preceding sentence at this exact boundary.
  audio.currentTime = Math.min(audio.duration - .001, Math.ceil(cueSeconds(index) * 1000) / 1000);
}
function seekSeconds(t) {
  if (!timedAudio()) return;
  audio.currentTime = Math.max(0, Math.min(audio.duration-.01,t));
  finished = false;
  if (cueBlock) showCue(cueAt(audio.currentTime));
  savePosition();
  updateTimeline();
}
el('backward').onclick = () => timedAudio() ? seekSeconds(audio.currentTime-10) : step(-1);
el('forward').onclick = () => timedAudio() ? seekSeconds(audio.currentTime+10) : step(1);
el('speed').onclick = () => {
  const speeds = ['1','1.15','1.25','1.5','1.75','2','0.75'];
  rate.value = speeds[(speeds.indexOf(rate.value)+1)%speeds.length];
  rate.textContent = rate.value+'×';
  rate.setAttribute('aria-label','语速：'+rate.textContent);
  rate.dispatchEvent(new Event('change'));
};
function previewPosition() {
  if (!scrub) {
    scrub = {chapter:c, part:p, timed:timedAudio(), job:load};
    stopTimeline();
  }
  const v = Number(scrubber.value);
  paintTimeline(v/Math.max(.01,+scrubber.max));
  const label = scrub.timed ? formatTime(v) : `第 ${v+1} 段`;
  let text = '';
  if (scrub.timed && cueBlock && scrub.job === load) {
    text = cueBlock.cues[cueAt(v)].text;
  } else text = book[scrub.chapter].parts[v]?.s || '';
  el('previewAt').textContent = el('elapsed').textContent = label;
  el('previewLabel').textContent = book[scrub.chapter].title;
  el('previewText').textContent = text;
  el('preview').hidden = false;
}
function finishScrub(commit) {
  const state = scrub;
  scrubPointer = null;
  if (!state) return;
  scrub = null;
  el('preview').hidden = true;
  if (!commit || state.chapter!==c || state.part!==p || state.job!==load) return updateTimeline();
  if (state.timed) seekSeconds(+scrubber.value);
  else if (+scrubber.value !== p) go(c,+scrubber.value);
  else updateTimeline();
}
function cancelScrub() { finishScrub(false); }
// A range dragged back to its original value emits input but no change.
// Match the initiating pointer even outside the rail; change still handles keys.
scrubber.onpointerdown = e => { if (e.isPrimary) scrubPointer = e.pointerId; };
window.addEventListener('pointerup', e => {
  if (e.pointerId === scrubPointer) finishScrub(true);
}, true);
scrubber.oninput = previewPosition;
scrubber.onchange = () => finishScrub(true);
scrubber.onpointercancel = scrubber.onlostpointercapture = e => {
  if (e.pointerId === scrubPointer) cancelScrub();
};
scrubber.onblur = cancelScrub;
window.addEventListener('blur', cancelScrub);
window.addEventListener('pagehide', cancelScrub);
