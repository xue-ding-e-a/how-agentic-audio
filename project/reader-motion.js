// V4 gestures, keeping the reader's native modal, focus trap and nested pickers.
// The title, backdrop, Escape and touch all use the same settling path.
const closeDrawer = (() => {
  const reader = $('.reader'), shade = el('drawerShade'), short = el('shortSwipe');
  const left = el('catalogDrawer'), right = playbackDrawer;
  // A single owner throughout a drag, even when the finger reverses direction.
  // All physics below use positive movement towards the fully open position.
  let drawer = left, sign = 1;
  const trigger = () => drawer === left ? el('openCatalog') : el('openPlayback');
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  const START = 8, MIN_THROW = 50, PARALLAX = .14;
  let width = 0, position = 0, target = 0, animations = [], drag = null;
  short.checked = readPreference('readerShortSwipe') === 'on';
  short.onchange = () => remember('readerShortSwipe', short.checked ? 'on' : 'off');

  const slide = value => `translate3d(${sign * (value - 1) * 100}%,0,0)`;
  const drift = value => `translate3d(${sign * value * width * PARALLAX}px,0,0)`;
  function place(value) {
    position = Math.max(0, Math.min(1, value));
    drawer.style.transform = position === 1 ? '' : slide(position);
    reader.style.transform = position && !motionOff() ? drift(position) : '';
    shade.style.opacity = String(position);
  }

  function stop() {
    for (const animation of animations) animation.cancel();
    animations = [];
  }
  function freeze() {
    if (!animations.length) return;
    const offset = new DOMMatrixReadOnly(getComputedStyle(drawer).transform).m41;
    stop();
    place(1 + sign * offset / width);
  }
  function finish(open) {
    stop();
    drag = null;
    target = position = open;
    if (!open && drawer.open) drawer.close();
    drawer.style.transform = '';
    reader.style.transform = open && !motionOff() ? drift(1) : '';
    shade.style.opacity = '';
    trigger().setAttribute('aria-expanded', String(!!open));
  }
  function mount(panel = drawer) {
    if (drawer.open) return panel === drawer;
    if ($('dialog[open]')) return false;
    drawer = panel;
    sign = drawer === left ? 1 : -1;
    drawer.showModal();
    const body = drawer.querySelector('.drawerBody');
    body.scrollTop = 0;
    if (drawer === left) {
      const current = catalog.querySelector('[aria-current=true]');
      if (current && current.getBoundingClientRect().bottom > body.getBoundingClientRect().bottom) {
        body.scrollTop = current.getBoundingClientRect().top - body.getBoundingClientRect().top
          - (body.clientHeight - current.offsetHeight) / 2;
      }
    }
    width = drawer.getBoundingClientRect().width;
    trigger().setAttribute('aria-expanded', 'true');
    return true;
  }

  // Sample the damped release once. All three compositor animations share the
  // same progress; clip the first crossing so the panel never overshoots.
  function pathTo(open, velocity) {
    if (Math.abs(velocity) < MIN_THROW || (open - position) * velocity <= 0) {
      return {values:[position, open], duration:open ? 340 : 240, easing:'cubic-bezier(.32,.72,0,1)'};
    }
    const w = 2 * Math.PI / .5, decay = w * .85, freq = Math.sqrt(w*w - decay*decay);
    const gap = position - open, b = (velocity / width + decay * gap) / freq;
    const values = [position];
    for (let i = 1; i < 65; i++) {
      const t = i / 120;
      const delta = Math.exp(-decay*t) * (gap * Math.cos(freq*t) + b * Math.sin(freq*t));
      if (open ? delta >= -.001 : delta <= .001) break;
      values.push(open + delta);
    }
    values.push(open);
    return {values, duration:(values.length - 1) * 1000 / 120, easing:'linear'};
  }
  function settle(open, velocity = 0) {
    if (open ? !mount() : !drawer.open) return;
    freeze();
    target = open;
    if (motionOff() || Math.abs(open - position) * width < .6) return finish(open);
    const {values, duration, easing} = pathTo(open, velocity);
    const timing = {duration, easing, fill:'both'};
    animations = [
      drawer.animate(values.map(value => ({transform:slide(value)})), timing),
      reader.animate(values.map(value => ({transform:drift(value)})), timing),
      shade.animate(values.map(opacity => ({opacity})), timing)
    ];
    const panel = animations[0];
    panel.onfinish = () => { if (animations[0] === panel) finish(open); };
  }

  // Measure the last 100ms, weighted toward the final direction. A busy frame
  // can space two moves >40ms apart: only a pause *after* the last movement
  // counts as holding still. Do not discard the only pair of velocity samples.
  function sample(g, time, x) {
    const points = g.points, last = points.at(-1);
    if (last && x === last.x) return;
    if (last && time === last.time) { last.x = x; return; }
    points.push({time, x});
    while (points.length > 20 || time - points[0].time > 100) points.shift();
  }
  function releaseSpeed(points, time) {
    const last = points.at(-1), age = time - last.time;
    if (age > 40 || points.length < 2) return 0;
    let sum = 0, weight = 0;
    for (const point of points) {
      const dt = last.time - point.time;
      if (dt < 1) continue;
      const k = 1 / (1 + dt/26) ** 2;
      sum += k * (last.x - point.x) * 1000 / dt;
      weight += k;
    }
    if (!weight) return 0;
    return Math.max(-5200, Math.min(5200, sum / weight)) * Math.min(1, (42 - age) / 21);
  }
  function cancel() {
    const g = drag;
    drag = null;
    if (g?.locked || g?.held) settle(g.origin);
  }
  function start(e) {
    if (drag) cancel();
    if (e.touches.length !== 1) return;
    const localPan = !!e.target.closest('input,select,label,[role=combobox],[role=listbox],pre,.table-scroll,.equation,.display-equation,video');
    if (e.currentTarget === pages && $('dialog[open]')) return;
    if (localPan && e.currentTarget !== pages) return;
    const held = !!animations.length;
    freeze();
    const {clientX:x, clientY:y} = e.touches[0];
    drag = {x, y, prev:x, low:x, high:x, held, localPan, origin:target, points:[{time:e.timeStamp, x}]};
  }
  function advance(g, touch, time) {
    const x = touch.clientX, dx = x - g.x, dy = Math.abs(touch.clientY - g.y);
    sample(g, time, x);
    if (!g.locked) {
      // Follow the finger, not scroll events: the player also scrolls the text.
      if (dy > 18 && dy > Math.abs(dx)) {
        if (!drawer.open) setBarsHidden(false);
        return cancel();
      }
      if (Math.abs(dx) < START || dy > Math.abs(dx)) return;
      if (g.localPan) return cancel();
      if (!drawer.open && !mount(dx > 0 ? left : right)) return cancel();
      g.locked = true;
    }
    // Apply the whole initial displacement, then only deltas. Pulling beyond
    // either stop must not leave a dead zone when the finger reverses.
    place(position + sign * (x - g.prev) / width);
    g.prev = x;
    g.low = Math.min(g.low, x);
    g.high = Math.max(g.high, x);
  }
  function move(e) {
    if (!drag) return;
    if (e.touches.length !== 1) return cancel();
    advance(drag, e.touches[0], e.timeStamp);
    // On the open sheet, keep a horizontal fling from swallowing the next tap.
    if (drag?.locked && e.currentTarget === drawer && e.cancelable) e.preventDefault();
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
  for (const surface of [pages, left, right]) {
    surface.addEventListener('touchstart', start, {passive:true});
    surface.addEventListener('touchmove', move, {passive:surface === pages});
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
    panel.onclose = () => { if (panel === drawer && !panel.open) finish(0); };
  }
  function reset() {
    if (drawer.open) width = drawer.getBoundingClientRect().width;
    finish(drawer.open ? target : 0);
  }
  window.addEventListener('resize', reset);
  window.addEventListener('pagehide', reset);
  reduced.addEventListener('change', reset);
  return close;
})();
