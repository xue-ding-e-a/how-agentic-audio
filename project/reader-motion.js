// Short visual transitions never own application state. Replacing a view, or
// enabling reduced motion mid-flight, leaves the new content ready to use.
const systemMotion = matchMedia('(prefers-reduced-motion: reduce)'), lessMotion = el('lessMotion');
const motionOff = () => lessMotion.checked || systemMotion.matches;
// Physics resolution stays fixed. FPS controls when a new visual state is
// presented, never how many points describe a spring or how fast audio plays.
const springResolution = 240;
let motionFPS = Number(readPreference('readerMotionFPS'));
if (!Number.isInteger(motionFPS) || motionFPS < 30 || motionFPS > 240) motionFPS = 0;

// One shared clock for capped animations. Keep fractional time across refreshes
// (e.g. 165 FPS on 240 Hz), never run catch-up frames or a setInterval loop.
// Automatic mode leaves native animations entirely on the compositor.
const motionClock = (() => {
  const animations = new Map(), callbacks = new Set();
  let frame = 0, deadline = 0;
  function schedule() {
    if (!frame && !document.hidden && (animations.size || callbacks.size)) frame = requestAnimationFrame(tick);
  }
  function tick(now) {
    frame = 0;
    if (motionFPS && now+.1 < deadline) return schedule();
    if (motionFPS) {
      const step = 1000/motionFPS;
      if (!deadline || now-deadline > 100) deadline = now;
      deadline += step * Math.max(1,Math.floor((now+.1-deadline)/step)+1);
    }
    for (const [animation,state] of animations) {
      if (animation.playState !== 'paused') { animations.delete(animation); continue; }
      const elapsed = Math.max(0,now-state.start);
      if (elapsed >= state.end) {
        animations.delete(animation);
        animation.finish();
      } else animation.currentTime = elapsed;
    }
    const pending = [...callbacks];
    callbacks.clear();
    for (const callback of pending) callback(now);
    if (!animations.size && !callbacks.size) deadline = 0;
    schedule();
  }
  function track(animation) {
    if (!motionFPS || motionOff() || document.hidden || !animation || animations.has(animation) ||
        animation.playState !== 'running' || animation.playbackRate !== 1) return animation;
    const end = animation.effect.getComputedTiming().endTime;
    if (!(end > 0)) return animation;
    const start = (document.timeline.currentTime ?? performance.now()) - (animation.currentTime || 0);
    animation.pause();
    animations.set(animation,{start,end});
    schedule();
    return animation;
  }
  function release() {
    for (const a of animations.keys()) if (a.playState === 'paused') a.play();
    animations.clear();
    deadline = 0;
  }
  function update() {
    deadline = 0;
    if (document.hidden || motionOff() || !motionFPS) release();
    else for (const a of document.getAnimations()) track(a);
    schedule();
  }
  // CSS transitions (including ::backdrop) and keyframes join the same clock.
  function onStart(event) {
    if (!motionFPS || motionOff()) return;
    for (const a of event.target.getAnimations({subtree:!!event.pseudoElement})) {
      if (a.effect.target !== event.target) continue;
      if (event.type === 'transitionrun' ? a.transitionProperty === event.propertyName : a.animationName === event.animationName) track(a);
    }
  }
  document.addEventListener('transitionrun',onStart,true);
  document.addEventListener('animationstart',onStart,true);
  document.addEventListener('visibilitychange',update);
  window.addEventListener('pagehide',release);
  return {
    track,update,
    next(callback) { callbacks.add(callback); schedule(); },
    cancel(callback) { callbacks.delete(callback); }
  };
})();
const viewAnimations = new Map();
const glide = 'cubic-bezier(.25,.62,.22,1)';
function animateView(node, frames, duration = 260, easing = glide) {
  viewAnimations.get(node)?.cancel();
  if (motionOff() || document.hidden || !node.animate) return;
  const animation = motionClock.track(node.animate(frames,{duration,easing}));
  viewAnimations.set(node,animation);
  animation.onfinish = animation.oncancel = () => {
    if (viewAnimations.get(node) === animation) viewAnimations.delete(node);
  };
  return animation;
}
function revealView(node, direction = 0, duration = 260) {
  const x = direction * 24, y = direction ? 0 : 6;
  animateView(node,[{opacity:.62,transform:`translate3d(${x}px,${y}px,0)`},{opacity:1,transform:'none'}],duration);
}

// Keep just the old viewport while the live chapter is replaced synchronously.
// A shadow tree isolates its IDs, cue classes and controls from the player.
// Never duplicate a chapter-sized DOM or start a second video.
let paper, paperRoot;
function clearPaper() {
  if (!paper || paper.hidden) return;
  viewAnimations.get(paper)?.cancel();
  viewAnimations.get(pages)?.cancel();
  paper.hidden = true;
  paperRoot.lastElementChild.remove();
  syncToolbar();
}
function capturePaper() {
  clearPaper();
  if (motionOff() || document.hidden || !pages.animate || !pages.attachShadow) return false;
  const frame = pages.getBoundingClientRect(), blocks = paragraphs.children;
  const visible = [], cover = el('art').getBoundingClientRect();
  let low = 0, high = blocks.length;
  while (low < high) {
    const mid = (low+high) >> 1;
    if (blocks[mid].getBoundingClientRect().bottom <= frame.top) low = mid+1;
    else high = mid;
  }
  for (let i=low; i<blocks.length; i++) {
    const block = blocks[i];
    if (block.getBoundingClientRect().top >= frame.bottom) break;
    if (block.querySelector('video') || block.childElementCount > 100) return false;
    visible.push(block);
  }
  if (!paper) {
    paper = document.createElement('div');
    paper.className = 'previousPage';
    paper.inert = true;
    paper.setAttribute('aria-hidden','true');
    paperRoot = paper.attachShadow({mode:'closed'});
    paperRoot.append(document.querySelector('style').cloneNode(true));
  }
  const copy = pages.cloneNode(false);
  copy.removeAttribute('tabindex');
  copy.style.overflow = 'clip';
  if (cover.bottom > frame.top) {
    const art = el('art').cloneNode(true);
    art.style.top = `${cover.top-frame.top}px`;
    copy.append(art);
  }
  if (visible.length) {
    const text = paragraphs.cloneNode(false);
    text.style.cssText = `position:absolute;inset:${visible[0].getBoundingClientRect().top-frame.top}px 0 auto;padding-block:0`;
    for (const block of visible) text.append(block.cloneNode(true));
    text.firstElementChild.style.marginTop = '0';
    copy.append(text);
  }
  paperRoot.append(copy);
  paper.hidden = false;
  if (pages.nextElementSibling !== paper) pages.after(paper);
  for (let i=0;i<visible.length;i++) {
    if (visible[i].scrollLeft) copy.lastElementChild.children[i].scrollLeft = visible[i].scrollLeft;
  }
  return true;
}
function turnPage(direction) {
  const returning = direction < 0;
  const duration = direction ? 355 : 310;
  const ease = 'cubic-bezier(.24,.66,.22,1)';
  // The nearer page travels farther. Going back reverses the layering, not
  // just the sign of the translation. One opaque page always covers the frame.
  if (direction > 0) pages.before(paper);
  paper.toggleAttribute('data-turn',!!direction);
  const incoming = direction ? `translateX(${returning ? -22 : 100}%)` : 'translateY(12px)';
  const outgoing = direction ? `translateX(${returning ? 100 : -22}%)` : 'translateY(-8px)';
  animateView(pages,[{transform:incoming,opacity:returning ? .76 : 1},{transform:'none',opacity:1}],duration,ease);
  const exit = animateView(paper,[{transform:'none',opacity:1},{transform:outgoing,opacity:returning ? 1 : direction ? .76 : 0}],duration,ease);
  const done = () => { if (viewAnimations.get(paper) === exit) clearPaper(); };
  exit.finished.then(done,done);
}
pages.addEventListener('pointerdown',clearPaper,{passive:true});
pages.addEventListener('wheel',clearPaper,{passive:true});
window.addEventListener('resize',clearPaper);
window.addEventListener('pagehide',clearPaper);

// Only programmatic travel uses this curve. Native wheel/touch scrolling and
// its inertia are never simulated. A new cue retargets from the current speed
// rather than repeatedly starting a browser smooth-scroll from rest.
let readingScroll;
function stopReadingScroll(finish = false) {
  if (!readingScroll) return;
  motionClock.cancel(readingScroll.tick);
  if (finish) pages.scrollTop = readingScroll.to;
  readingScroll = null;
}
function scrollReader(top, instant = false) {
  const from = pages.scrollTop, distance = top-from, span = Math.abs(distance);
  const immediate = instant || motionOff() || document.hidden || viewAnimations.has(pages);
  if (!immediate && readingScroll && Math.abs(readingScroll.to-top) < 1) return;
  const velocity = readingScroll?.velocity || 0;
  stopReadingScroll();
  if (immediate || span < 1 || span > pages.clientHeight*1.35) {
    const bridge = !immediate && span > 1 && capturePaper();
    pages.scrollTo({top,behavior:'instant'});
    if (bridge) turnPage(0);
    return;
  }
  const duration = Math.min(425,165 + 11*Math.sqrt(span));
  const slope = Math.max(0,Math.min(3,velocity*duration/distance));
  const start = performance.now();
  const run = readingScroll = {to:top,velocity,tick};
  function tick(now) {
    if (run !== readingScroll) return;
    const t = Math.min(1,Math.max(0,(now-start)/duration)), rest = 1-t;
    const progress = t*t*(3-2*t) + slope*t*rest*rest;
    run.velocity = distance/duration * rest*(6*t + slope*(1-3*t));
    pages.scrollTop = from + distance*progress;
    if (t < 1) motionClock.next(tick);
    else readingScroll = null;
  }
  motionClock.next(tick);
}
document.addEventListener('visibilitychange',() => {
  if (document.hidden) { stopReadingScroll(true); clearPaper(); }
});
// Don't empty the outgoing frame during a native dialog's display transition.
// Aborting operations and releasing credentials must stay on the close event.
function afterDismiss(panel, clear) {
  const leaving = panel.getAnimations?.().find(a => a.transitionProperty === 'display');
  const done = () => { if (!panel.open) clear(); };
  if (leaving) leaving.finished.then(done,done);
  else done();
}

// Side motion follows DSH Go 2.3.3 HomeShell: one bounded progress value
// drives the panel, reader and shade. Keep native dialogs and nested pickers.
const {closeDrawer, prepareCatalog} = (() => {
  const reader = $('.reader'), shade = el('drawerShade'), short = el('shortSwipe');
  const left = el('catalogDrawer'), right = playbackDrawer;
  if (!('inert' in left)) document.documentElement.classList.add('noInert');
  // A single owner throughout a drag, even when the finger reverses direction.
  // All physics below use positive movement towards the fully open position.
  let drawer = left, sign = 1;
  // showModal() makes the rest of the document inert, forcing a style pass
  // over every cue. Slide the real sheet first, then promote it in place.
  // A tentative swipe is inert; a committed slide can already receive input.
  const presenting = () => drawer.hasAttribute('data-presenting');
  const mounted = () => !drawer.hasAttribute('data-parked');
  const trigger = () => drawer === left ? el('openCatalog') : el('openPlayback');
  const START = 8, MIN_THROW = 50, PARALLAX = .14;
  const historyMs = 100, sampleLimit = Math.ceil(springResolution*historyMs/1000)+1;
  let width = 0, position = 0, target = 0, animations = [], drag = null;
  short.checked = readPreference('readerShortSwipe') === 'on';
  short.onchange = () => remember('readerShortSwipe', short.checked ? 'on' : 'off');

  // Prepare both panels during layout, not in the first touchmove. Reposition
  // the closed list when the chapter, book or viewport changes, never while
  // the reader is scrolling through an open catalog.
  const widths = new Map();
  const list = left.querySelector('.drawerBody'), settings = right.querySelector('.drawerBody');
  let catalogFrame = 0;
  function alignCatalog() {
    if (!left.hasAttribute('data-parked')) return;
    const current = catalog.children[c];
    if (!current) return;
    const item = current.getBoundingClientRect(), viewport = list.getBoundingClientRect();
    const top = item.top - viewport.top + list.scrollTop;
    list.scrollTop = top + item.height > viewport.height ? top - (viewport.height - item.height) / 2 : 0;
  }
  function prepareCatalog() {
    if (!catalogFrame) catalogFrame = requestAnimationFrame(() => {
      catalogFrame = 0;
      alignCatalog();
    });
  }
  const panelResize = new ResizeObserver(entries => {
    for (const entry of entries) {
      const panel = entry.target;
      if (panel === left || panel === right) {
        widths.set(panel, entry.borderBoxSize?.[0]?.inlineSize || panel.getBoundingClientRect().width);
      }
    }
    if (!catalogFrame) alignCatalog();
  });
  for (const element of [left,right,list,catalog]) panelResize.observe(element);

  // This drawer has no outer shadow: the visible edge travels 1:1 with touch.
  const slide = value => `translate3d(${sign * (value-1) * width}px,0,0)`;
  const drift = value => `translate3d(${sign * value * width * PARALLAX}px,0,0)`;
  const clamp = value => Math.max(0, Math.min(1,value));
  function paint(value) {
    drawer.style.transform = slide(value);
    reader.style.transform = motionOff() ? '' : drift(value);
    shade.style.opacity = String(value);
  }

  // Coalesce input to one paint per display frame. Never ease or extrapolate
  // while the finger owns the edge: release starts at that same position.
  function drawDrag() { if (drag?.locked) paint(position); }
  function stopDragFrame() { motionClock.cancel(drawDrag); }

  function stop() {
    for (const animation of animations) animation.cancel();
    animations = [];
  }
  function freeze() {
    if (!animations.length) return;
    const matrix = new DOMMatrixReadOnly(getComputedStyle(drawer).transform);
    stop();
    position = clamp(1 + sign * matrix.m41 / width);
  }
  function promote() {
    if (!drawer.open) drawer.showModal();
    drawer.removeAttribute('data-presenting');
  }
  function finish(open) {
    stopDragFrame();
    stop();
    // A new finger may already be down while the last few frames settle.
    if (!open || drag?.locked) drag = null;
    target = position = open;
    reader.classList.remove('sliding');
    drawer.style.transform = '';
    reader.style.transform = open && !motionOff() ? drift(1) : '';
    shade.style.opacity = '';
    if (open) promote();
    else {
      drawer.removeAttribute('data-presenting');
      if (drawer.open) drawer.close();
      drawer.setAttribute('inert','');
      drawer.setAttribute('data-parked','');
      if (drawer === left) prepareCatalog();
      else settings.scrollTop = 0;
    }
    trigger().setAttribute('aria-expanded', String(!!open));
  }
  function mount(panel, preview = false) {
    if (mounted()) return panel === drawer;
    if ($('dialog[open]')) return false;
    drawer = panel;
    sign = drawer === left ? 1 : -1;
    // The fallback is only for activation before the first ResizeObserver delivery.
    width = widths.get(panel) || panel.getBoundingClientRect().width;
    drawer.removeAttribute('data-parked');
    if (!preview) {
      drawer.removeAttribute('inert');
      drawer.setAttribute('data-presenting','');
    }
    trigger().setAttribute('aria-expanded', 'true');
    return true;
  }

  // Flutter's withDurationAndBounce(500ms, .15): the period is not a timer.
  // Sample the damped motion once for the compositor, stopping at first arrival.
  function releasePath(open, velocity, fromTouch) {
    const distance = Math.abs(open-position);
    if (!fromTouch && distance === 1) {
      // Give the leading edge the same progressive deceleration as the importer.
      return {values:[position,open],duration:open ? 320 : 240,easing:glide};
    }
    // Match the release velocity at the join. A stationary finger starts at
    // rest; a fast flick near an edge brakes instead of hitting a hard stop.
    const speed = Math.max(0,velocity * (open ? 1 : -1));
    const rate = speed/(distance*width);
    if (speed < MIN_THROW || rate > 7 || distance < .36) {
      const duration = Math.min(125 + 240*Math.sqrt(distance), Math.max(80,2600/rate));
      const slope = Math.min(3.5,rate*duration/1000);
      return {values:[position,open],duration,easing:`cubic-bezier(.25,${slope*.25},.22,1)`};
    }
    const omega = 2*Math.PI/.5, damping = omega*(1-.15);
    const frequency = Math.sqrt(omega*omega-damping*damping);
    const gap = position-open, b = (velocity/width + damping*gap)/frequency;
    const values = [position];
    for (let i=1; i<=springResolution; i++) {
      const t = i/springResolution;
      const delta = Math.exp(-damping*t) * (gap*Math.cos(frequency*t) + b*Math.sin(frequency*t));
      if (open ? delta >= -.001 : delta <= .001) break;
      values.push(open+delta);
    }
    values.push(open);
    const duration = (values.length-1)*1000/springResolution;
    return {values, duration, easing:'linear'};
  }
  function settle(open, velocity) {
    stopDragFrame();
    if (!mounted()) return;
    if (animations.length && target === open) return;
    freeze();
    if (open && drawer.hasAttribute('inert')) {
      drawer.setAttribute('data-presenting','');
      drawer.removeAttribute('inert');
    }
    target = open;
    if (motionOff() || !drawer.animate || Math.abs(open - position) * width < .6) return finish(open);
    const {values,duration,easing} = releasePath(open,velocity || 0,velocity !== undefined);
    reader.classList.add('sliding');
    const timing = {duration,easing,fill:'both'};
    animations = [
      drawer.animate({transform:values.map(slide)},timing),
      reader.animate({transform:values.map(drift)},timing),
      shade.animate({opacity:values},timing)
    ];
    animations.forEach(motionClock.track);
    const panel = animations[0];
    panel.onfinish = () => { if (animations[0] === panel) finish(open); };
  }

  // Use the last 100ms of motion. A long pause before lift is not a fling.
  function sample(g, time, x) {
    const points = g.points, last = points.at(-1);
    if (last && x === last.x) return;
    if (last && time === last.time) { last.x = x; return; }
    // A skipped frame can make a quadratic extrapolate a reversal that never
    // happened. Keep the final segment but don't fit across the sampling gap.
    if (last && time-last.time > 40) points.splice(0,points.length-1);
    points.push({time, x});
    while (points.length > sampleLimit || time - points[0].time > historyMs) points.shift();
  }
  function releaseSpeed(points, time) {
    const last = points.at(-1), age = time - last.time;
    if (age > 40 || points.length < 2) return 0;
    // Fit x(t) = a + v*t + c*t² about the last move, as in VelocityTracker.
    // Center the two predictors to remove the intercept. Fall back to the
    // final segment for a short gesture or a pair of coalesced events.
    const prev = points.at(-2);
    let speed = (last.x-prev.x) / Math.max(1,last.time-prev.time);
    if (points.length >= 3) {
      let t1=0,t2=0,t3=0,t4=0,x0=0,x1=0,x2=0;
      for (const point of points) {
        const t = point.time-last.time, x = point.x-last.x;
        t1+=t; t2+=t*t; t3+=t*t*t; t4+=t*t*t*t;
        x0+=x; x1+=x*t; x2+=x*t*t;
      }
      const n=points.length, a=t2-t1*t1/n, b=t3-t1*t2/n, c=t4-t2*t2/n;
      const det = a*c-b*b;
      if (det > 1e-6) speed = ((x1-x0*t1/n)*c - (x2-x0*t2/n)*b) / det;
    }
    return Math.max(-5200,Math.min(5200,speed*1000));
  }
  function cancel() {
    const g = drag;
    drag = null;
    if (g?.locked) settle(g.origin,0);
  }
  function start(e) {
    if (drag) cancel();
    if (e.touches.length !== 1) return;
    if (e.currentTarget === reader && (mounted() || $('dialog[open]'))) return;
    // Buttons (including closed voice/rate pickers) only need taps. Reserve
    // actual input controls and the expanded list, not entire settings rows.
    if (e.target.closest('input,select,[role=listbox],[role=combobox][aria-expanded=true]')) return;
    const localPan = !!e.target.closest('pre,.table-scroll,.equation,.display-equation,video');
    const {clientX:x, clientY:y} = e.touches[0];
    drag = {x, y, prev:x, low:x, high:x, localPan, origin:target, start:e.timeStamp, points:[{time:e.timeStamp, x}]};
  }
  function advance(g, touch, time) {
    const x = touch.clientX, dx = x - g.x, dy = Math.abs(touch.clientY - g.y);
    if (!g.locked) {
      // Let the native scroller own the rest of this gesture immediately.
      // Do not sample velocity, lay out panels or touch the text on a pan.
      if (dy >= START && dy > Math.abs(dx)) {
        if (!mounted()) revealBars();
        return cancel();
      }
      if (Math.abs(dx) < START || dy > Math.abs(dx)) return;
      if (g.localPan) return cancel();
      if (!mounted() && !mount(dx > 0 ? left : right, true)) return cancel();
      cancelTap();
      // Touching a moving panel isn't a drag. Take over only once horizontal
      // intent is clear, including the displacement accumulated before lock.
      freeze();
      g.locked = true;
      reader.classList.add('sliding');
    }
    sample(g, time, x);
    const next = clamp(position + sign * (x-g.prev) / width);
    if (!g.painted || motionOff()) {
      // The first move must place the newly mounted dialog before it paints.
      paint(next);
      g.painted = true;
    } else if (next !== position) {
      motionClock.next(drawDrag);
    }
    position = next;
    g.prev = x;
    g.low = Math.min(g.low, x);
    g.high = Math.max(g.high, x);
  }
  function move(e) {
    if (!drag) return;
    if (e.touches.length !== 1) return cancel();
    advance(drag, e.touches[0], e.timeStamp);
    // Chromium otherwise interprets a fast horizontal release as a fling
    // and consumes the next tap. Never cancel a vertical or undecided move.
    if (drag?.locked && e.cancelable) e.preventDefault();
  }
  function end(e) {
    const g = drag;
    if (!g) return;
    if (e.touches.length) return cancel();
    const touch = e.changedTouches[0];
    if (!g.locked || touch.clientX !== g.prev) advance(g, touch, e.timeStamp);
    if (!drag || !g.locked) return cancel();
    drag = null;
    if (e.cancelable) e.preventDefault(); // don't also tap a chapter or start audio
    const speed = sign * releaseSpeed(g.points, e.timeStamp);
    const direction = sign * (g.origin ? -1 : 1);
    const distance = (g.prev - g.x) * direction;
    const reversal = direction < 0 ? g.prev - g.low : g.high - g.prev;
    if (short.checked && distance >= 18 && reversal < 12 && speed*sign*direction > -MIN_THROW) return settle(1-g.origin,speed);
    // Predict the resting edge over a short deceleration window. Small
    // last-sample tremors no longer override an almost completed gesture.
    // Short, decisive strokes can slow just before lift. Use their total
    // travel for intent but the measured final speed for the animation.
    if (distance >= 18 && reversal < 6 && e.timeStamp-g.start < 85 && speed*sign*direction > 0) {
      return settle(1-g.origin,speed);
    }
    const projected = position + speed*.24/width;
    settle(Number(projected >= .5),speed);
  }
  // Keep native pan-y and pinch-zoom. Only a claimed swipe needs cancellation.
  for (const surface of [reader, left, right, shade]) {
    surface.addEventListener('touchstart', start, {passive:true});
    surface.addEventListener('touchmove', move, {passive:false});
    surface.addEventListener('touchcancel', cancel, {passive:true});
    surface.addEventListener('touchend', end, {passive:false});
  }

  const close = () => settle(0);
  // During the short pre-modal interval the shade owns outside taps. A click
  // on a control must establish the modal stack before it opens a child dialog.
  shade.onclick = () => { if (presenting()) close(); };
  document.addEventListener('keydown',event => {
    if (!presenting()) return;
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Tab') {
      event.preventDefault();
      if (target) promote();
    } else if (!drawer.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
  },true);
  for (const panel of [left, right]) {
    const opener = panel === left ? el('openCatalog') : el('openPlayback');
    opener.onclick = event => {
      if (!mount(panel)) return;
      // Keyboard and assistive activation need native focus immediately.
      if (event.isTrusted && !event.detail) promote();
      settle(1);
    };
    panel.addEventListener('click',event => {
      if (drawer !== panel || !presenting()) return;
      if (!target) { event.preventDefault(); event.stopPropagation(); return; }
      if (!event.target.closest('.drawerClose')) promote();
    },true);
    panel.querySelector('.drawerClose').onclick = close;
    panel.onclick = e => {
      if (e.target !== panel) return;
      const bounds = panel.getBoundingClientRect();
      if (e.clientX < bounds.left || e.clientX >= bounds.right) close();
    };
    panel.oncancel = e => {
      if (panel === right && pickerButton) return;
      e.preventDefault();
      close();
    };
    panel.onclose = () => {
      // A queued close can outlive the old gesture or a rapid reopen.
      if (panel === drawer && !panel.open && !panel.hasAttribute('inert') && !presenting()) finish(0);
    };
  }
  function reset() {
    drag = null;
    if (!mounted()) return;
    if (drawer.open || presenting()) width = drawer.getBoundingClientRect().width;
    finish(drawer.open || presenting() ? target : 0);
  }
  window.addEventListener('resize', reset);
  window.addEventListener('pagehide', reset);
  systemMotion.addEventListener('change', reset);
  return {closeDrawer:close, prepareCatalog};
})();
