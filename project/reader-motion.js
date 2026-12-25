// Side motion follows DSH Go 2.3.3 HomeShell: one bounded progress value
// drives the panel, reader and shade. Keep native dialogs and nested pickers.
const closeDrawer = (() => {
  const reader = $('.reader'), shade = el('drawerShade'), short = el('shortSwipe');
  const left = el('catalogDrawer'), right = playbackDrawer;
  // A single owner throughout a drag, even when the finger reverses direction.
  // All physics below use positive movement towards the fully open position.
  let drawer = left, sign = 1;
  // While pulling a closed panel, show the existing sheet as an inert preview.
  // showModal() moves focus and restyles the entire chapter; don't do that on
  // the first touchmove, or at all for a swipe that goes back to closed.
  const mounted = () => drawer.open || drawer.inert;
  const trigger = () => drawer === left ? el('openCatalog') : el('openPlayback');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const START = 8, MIN_THROW = 50, PARALLAX = .14;
  let width = 0, position = 0, target = 0, animations = [], drag = null, dragFrame = 0;
  short.checked = readPreference('readerShortSwipe') === 'on';
  short.onchange = () => remember('readerShortSwipe', short.checked ? 'on' : 'off');

  // This drawer has no outer shadow: the visible edge travels 1:1 with touch.
  const slide = value => `translate3d(${sign * (value-1) * width}px,0,0)`;
  const drift = value => `translate3d(${sign * value * width * PARALLAX}px,0,0)`;
  const clamp = value => Math.max(0, Math.min(1,value));
  function paint(value) {
    drawer.style.transform = slide(value);
    reader.style.transform = motionOff() ? '' : drift(value);
    shade.style.opacity = String(value);
  }

  // Input and display clocks differ on mobile. Keep the true drag position for
  // release, but consume only the newest sample once per frame. Leave at most
  // 4px to bridge a missed sample; never extrapolate beyond the finger.
  function drawDrag(now) {
    dragFrame = 0;
    const g = drag;
    if (!g?.locked) return;
    const delta = position-g.shown;
    const dt = Math.max(1,now-g.frameTime);
    const tail = Math.min(4/width, Math.abs(delta)*Math.exp(-dt/11));
    g.frameTime = now;
    g.shown = tail*width < .25 ? position : position-Math.sign(delta)*tail;
    paint(g.shown);
    if (g.shown !== position) dragFrame = requestAnimationFrame(drawDrag);
  }
  function stopDragFrame() {
    if (dragFrame) cancelAnimationFrame(dragFrame);
    dragFrame = 0;
  }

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
  function finish(open) {
    stopDragFrame();
    stop();
    // A new finger may already be down while the last few frames settle.
    if (!open || drag?.locked) drag = null;
    target = position = open;
    drawer.inert = false;
    if (!open && drawer.open) drawer.close();
    reader.classList.remove('sliding');
    drawer.style.transform = '';
    reader.style.transform = open && !motionOff() ? drift(1) : '';
    shade.style.opacity = '';
    trigger().setAttribute('aria-expanded', String(!!open));
  }
  function mount(panel, preview = false) {
    if (mounted()) return panel === drawer;
    if ($('dialog[open]')) return false;
    drawer = panel;
    sign = drawer === left ? 1 : -1;
    if (preview) drawer.inert = true;
    else drawer.showModal();
    width = drawer.getBoundingClientRect().width;
    const body = drawer.querySelector('.drawerBody');
    const current = drawer === left && catalog.querySelector('[aria-current=true]');
    let scroll = 0;
    if (current) {
      const item = current.getBoundingClientRect(), viewport = body.getBoundingClientRect();
      const top = item.top - viewport.top + body.scrollTop;
      if (top + item.height > viewport.height) scroll = top - (viewport.height - item.height) / 2;
    }
    body.scrollTop = scroll;
    trigger().setAttribute('aria-expanded', 'true');
    return true;
  }

  // Flutter's withDurationAndBounce(500ms, .15): the period is not a timer.
  // Sample the damped motion once for the compositor, stopping at first arrival.
  function releasePath(open, velocity) {
    if (Math.abs(velocity) < MIN_THROW) {
      return {values:[position,open], duration:open ? 340 : 240, easing:'cubic-bezier(.32,.72,0,1)'};
    }
    const omega = 2*Math.PI/.5, damping = omega*(1-.15);
    const frequency = Math.sqrt(omega*omega-damping*damping);
    const gap = position-open, b = (velocity/width + damping*gap)/frequency;
    const values = [position], hz = 120;
    for (let i=1; i<=hz; i++) {
      const t = i/hz;
      const delta = Math.exp(-damping*t) * (gap*Math.cos(frequency*t) + b*Math.sin(frequency*t));
      if (open ? delta >= -.001 : delta <= .001) break;
      values.push(open+delta);
    }
    values.push(open);
    return {values, duration:(values.length-1)*1000/hz, easing:'linear'};
  }
  function settle(open, velocity = 0) {
    stopDragFrame();
    if (!mounted()) return;
    freeze();
    if (open && drawer.inert) {
      drawer.inert = false;
      drawer.showModal();
    }
    target = open;
    if (motionOff() || Math.abs(open - position) * width < .6) return finish(open);
    const {values,duration,easing} = releasePath(open,velocity);
    reader.classList.add('sliding');
    const timing = {duration,easing,fill:'both'};
    animations = [
      drawer.animate({transform:values.map(slide)},timing),
      reader.animate({transform:values.map(drift)},timing),
      shade.animate({opacity:values},timing)
    ];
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
    while (points.length > 20 || time - points[0].time > 100) points.shift();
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
    if (g?.locked) settle(g.origin);
  }
  function start(e) {
    if (drag) cancel();
    if (e.touches.length !== 1) return;
    if (e.currentTarget === reader && (drawer.inert || $('dialog[open]'))) return;
    // Buttons (including closed voice/rate pickers) only need taps. Reserve
    // actual input controls and the expanded list, not entire settings rows.
    if (e.target.closest('input,select,[role=listbox],[role=combobox][aria-expanded=true]')) return;
    const localPan = !!e.target.closest('pre,.table-scroll,.equation,.display-equation,video');
    const {clientX:x, clientY:y} = e.touches[0];
    drag = {x, y, prev:x, low:x, high:x, localPan, origin:target, points:[{time:e.timeStamp, x}]};
  }
  function advance(g, touch, time) {
    const x = touch.clientX, dx = x - g.x, dy = Math.abs(touch.clientY - g.y);
    sample(g, time, x);
    if (!g.locked) {
      // Follow the finger, not scroll events: the player also scrolls the text.
      if (dy >= 12 && dy > Math.abs(dx)) {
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
      g.frameTime = performance.now();
      g.shown = null;
    }
    const next = clamp(position + sign * (x-g.prev) / width);
    if (g.shown === null || motionOff()) {
      // The first move must place the newly mounted dialog before it paints.
      paint(next);
      g.shown = next;
    } else if (next !== position && !dragFrame) {
      dragFrame = requestAnimationFrame(drawDrag);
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
    // Cancel only a claimed horizontal gesture. Otherwise native fling handling
    // can swallow the first tap after a fast swipe, even on the newly opened sheet.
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
    if (Math.abs(speed) >= MIN_THROW) return settle(Number(speed > 0), speed);
    const direction = sign * (g.origin ? -1 : 1);
    const distance = (g.prev - g.x) * direction;
    const reversal = direction < 0 ? g.prev - g.low : g.high - g.prev;
    if (short.checked && distance >= 18 && reversal < 12) return settle(1 - g.origin);
    settle(Number(position >= .5));
  }
  // Touch events stay on the original target. Listen above the floating bars
  // too, and let a new finger interrupt a preview returning to closed.
  for (const surface of [reader, left, right, shade]) {
    surface.addEventListener('touchstart', start, {passive:true});
    surface.addEventListener('touchmove', move, {passive:false});
    surface.addEventListener('touchcancel', cancel, {passive:true});
    surface.addEventListener('touchend', end, {passive:false});
  }

  const close = () => settle(0);
  for (const panel of [left, right]) {
    const opener = panel === left ? el('openCatalog') : el('openPlayback');
    opener.onclick = () => { if (mount(panel)) settle(1); };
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
    panel.onclose = () => { if (panel === drawer && !mounted()) finish(0); };
  }
  function reset() {
    drag = null;
    if (drawer.open) width = drawer.getBoundingClientRect().width;
    finish(drawer.open ? target : 0);
  }
  window.addEventListener('resize', reset);
  window.addEventListener('pagehide', reset);
  reduced.addEventListener('change', reset);
  return close;
})();
