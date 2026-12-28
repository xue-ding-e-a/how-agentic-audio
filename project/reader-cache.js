// Each selection owns its own set of completed paragraph numbers. These are
// cache positions, not the seek position, and include the bundled recordings.
const model = el('model'), voice = el('voice'), cacheInfo = el('cacheInfo');
const autoCache = el('autoCache');
const recorded = __RECORDED__;
const voiceChoices = __VOICE_CHOICES__;
const published = ['0-0-0.mp3','0-0-1.mp3','1-0-0.mp3'];
let tracks, starts;
function indexTracks() {
  tracks = [];
  starts = book.map(({parts}, chapter) => {
    const first = tracks.length;
    parts.forEach((_, part) => tracks.push({chapter, part}));
    return first;
  });
}
indexTracks();
const current = () => starts[c] + p;
if (recorded) el('recordingSummary').textContent = `${book.length} 篇 · ${tracks.length} 段`;
const localBase = 'http://127.0.0.1:17629';
let selection, relayClient = null, speechAPI = null, queue, queueTimer, pageActive = true;

function readPreference(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function remember(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}
function setAutoCache(enabled) {
  autoCache.checked = enabled;
  stopQueue();
  startQueue();
}
autoCache.checked = !recorded && readPreference('readerAutoCache') !== 'off';
autoCache.onchange = () => {
  remember('readerAutoCache', autoCache.checked ? 'on' : 'off');
  setAutoCache(autoCache.checked);
};
window.addEventListener('storage', event => {
  if (!recorded && event.key === 'readerAutoCache') setAutoCache(event.newValue !== 'off');
});
function sampleName(s, index) {
  if (edition) return '';
  const {chapter, part} = tracks[index];
  const file = `${s.model}-${chapter}-${part}.mp3`;
  if (recorded && s.model === 0) {
    return published.includes(file) ? file : `audio/${book[chapter].parts[part].key}.mp3`;
  }
  return s.voice === voiceChoices[s.model]?.[0][0] && published.includes(file) ? file : '';
}
// Saved narration is a playback source, not a second transcript. Missing
// clips in saved-first mode fall back to the device, never to a paid call.
function storedClip(s,index) {
  if (!edition || (s.model !== 4 && s.model !== 3)) return null;
  const {chapter,part} = tracks[index];
  const meta = edition.recordings.get(chapter);
  if (!meta || part >= meta.count || (s.model === 3 && meta.profile !== speechAPI.profile)) return null;
  return meta;
}
function usesSystem(s,index) {
  return s.model === 2 || (s.model === 4 && !storedClip(s,index));
}
function readyInChapter(chapter) {
  return book[chapter].parts.reduce((n, _, i) => n + Number(selection.ready.has(starts[chapter] + i)), 0);
}
function paintCache() {
  const s = selection;
  cacheInfo.hidden = s.model === 2;
  // A late cache lookup can change both idle readiness and the generation meter.
  paintStatus();
  if (cacheInfo.hidden) return;
  const chapterCount = readyInChapter(c);
  function render(id, count, total) {
    const ratio = count * 100 / total;
    const text = (count === total ? 100 : Math.floor(ratio * 10) / 10) + '%';
    const cell = el(id);
    cell.textContent = text;
    cell.parentElement.title = `${count} / ${total} 段`;
  }
  render('chapterPercent', chapterCount, book[c].parts.length);
  render('bookPercent', s.ready.size, tracks.length);
  cacheInfo.setAttribute('aria-label', `${voice.textContent}缓存，本章 ${chapterCount} / ${book[c].parts.length} 段，全书 ${s.ready.size} / ${tracks.length} 段`);
}
function updateReady(s, indexes) {
  for (const i of indexes) if (Number.isInteger(i) && tracks[i]) s.ready.add(i);
  if (s === selection) {
    paintCache();
    if (playing && !audio.paused) primeNext();
  }
}
function chooseVoice(saved = readPreference('readerVoice:' + model.value)) {
  stopQueue();
  const m = +model.value;
  speechAPI?.reflectSelection(m === 3);
  const options = m === 3 ? [[speechAPI.voice, speechAPI.voice]] : m === 4 ? [['saved','本地录音']] : voiceChoices[m] || [['system', '跟随系统']];
  setVoiceChoices(options, saved);
  voice.disabled = autoCache.disabled = recorded || m === 2;
  selection = { model:m, voice:voice.value, ready:new Set() };
  updateReady(selection, tracks.map((_, i) => i).filter(i => sampleName(selection, i) || storedClip(selection,i)));
  startQueue();
}
function serviceError(code, wait = 0) {
  const message = ({400:'请检查模型与音色', 401:'请先设置有效的 API 密钥', 402:'请检查接口余额',
    403:'请检查密钥权限或本机访问权限', 404:'请更新并重启本机服务', 422:'模型或音色不可用',
    429:'请求限流', 507:'存储空间不足，已停止生成', 0:'请检查本机服务与网络'})[code] || '语音服务暂时不可用';
  return Object.assign(Error(message), {code, wait});
}
async function checked(response) {
  if (!response.ok) throw serviceError(response.status, Number(response.headers.get('Retry-After')) * 1000 || 0);
  return response;
}
function localRequest(op, s, index, signal) {
  if (recorded) throw Error('在线版仅播放已发布的录音');
  const {chapter, part} = tracks[index];
  const path = `/${op}/${s.model}/${chapter}/${part}/${s.voice}`;
  return fetch(localBase + path, {method:'POST', headers:{'X-Reader':'how-agentic'}, signal,
    targetAddressSpace:'loopback', credentials:'omit', redirect:'error'}).then(checked);
}
async function refreshCache(s, signal) {
  const progress = relayClient ? await relayClient.progress(s) :
    await (await localRequest('progress', s, current(), AbortSignal.timeout(8000))).json();
  signal.throwIfAborted();
  // The storage snapshot may have changed since the page was suspended.
  s.ready = new Set(tracks.map((_, i) => i).filter(i => sampleName(s, i)));
  updateReady(s, progress.ready);
  return progress.blocked;
}
async function requestAudio(s, index, signal) {
  if (storedClip(s,index)) {
    const {chapter,part} = tracks[index];
    const blob = await edition.getClip(chapter,part);
    signal.throwIfAborted();
    return new Response(blob);
  }
  if (s.model === 3) return speechAPI.request(s, index, signal);
  if (edition) throw Error('请使用系统朗读或自定义语音 API');
  const sample = sampleName(s, index);
  if (recorded) {
    const response = await fetch('./' + sample, {signal});
    if (!response.ok) throw Error('录音加载失败，请重试或切换系统朗读');
    return response;
  }
  if (sample) return checked(await fetch('./' + sample, {signal}));
  if (relayClient) return relayClient.audio(s, index, signal);
  return localRequest('tts', s, index, signal);
}
function waitForRetry(ms, signal) {
  return new Promise(resolve => {
    if (signal.aborted) return resolve();
    const timer = setTimeout(done, ms);
    function done() { clearTimeout(timer); signal.removeEventListener('abort', done); resolve(); }
    signal.addEventListener('abort', done, {once:true});
  });
}
function retryable(error) {
  return error instanceof TypeError || error.name === 'TimeoutError' || [0,408,429,500,502,503,504].includes(error.code);
}
function beginQueueTransfer(index) {
  selection.generationIndex = index;
  queue.transfer = newTransfer(index);
  queueStatus('连续生成中');
  return queue.transfer;
}
async function listenLocal(s, index, signal) {
  const response = await localRequest('listen', s, index, signal);
  const reader = response.body.getReader(), decoder = new TextDecoder();
  let pending = '', terminal = false;
  while (!signal.aborted) {
    const {done, value} = await reader.read();
    if (done) break;
    pending += decoder.decode(value, {stream:true});
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const line of lines) {
      if (signal.aborted || !line) continue;
      const event = JSON.parse(line);
      if (event.ready) updateReady(s, event.ready);
      if (Number.isSafeInteger(event.received) && event.received >= 0 && tracks[event.index]) {
        if (queue.transfer?.index !== event.index || !event.received || event.received < queue.transfer.bytes) beginQueueTransfer(event.index);
        queue.transfer.bytes = event.received;
        if (Number.isSafeInteger(event.total) && event.total > 0) queue.transfer.total = event.total;
        paintTransfer();
      }
      if (event.saved !== undefined) {
        if (queue.transfer?.index === event.saved) queue.transfer = null;
        updateReady(s, [event.saved]);
        if (!queue.transfer) queueStatus('连续生成中');
      }
      if (event.retry) queueStatus(event.retry === 429 ? '限流，等待重试' : '正在重试', 'retry');
      if (event.error) throw serviceError(event.error, event.wait);
      if (event.done) terminal = true;
    }
  }
  if (!terminal && !signal.aborted) throw serviceError(0);
}
function stopQueue() {
  clearTimeout(queueTimer);
  queue?.abort();
  queue = null;
  if (selection) selection.generationIndex = null;
  queueStatus('');
}
// A page owns at most one cache pass. Playback, pause, buffering and seek do
// not own this controller. Only a free probe is repeated while setup is missing.
async function startQueue(attempt = 0) {
  if (recorded || !pageActive || queue || !online || selection.model === 2) return;
  clearTimeout(queueTimer);
  const s = selection;
  queue = new AbortController();
  const {signal} = queue;
  try {
    const blocked = await refreshCache(s, signal);
    if (signal.aborted || !autoCache.checked) return;
    if (s.ready.size === tracks.length) return queueStatus('全书已缓存', 'ready');
    if (blocked) {
      if (!relayClient) queueTimer = setTimeout(() => startQueue(), 30000);
      return queueStatus(blocked === 401 ? '未设置密钥' : serviceError(blocked).message, 'idle');
    }
    if (!navigator.onLine) return queueStatus('等待联网', 'retry');
    const before = s.ready.size;
    const start = current();
    s.generationIndex = start;
    queueStatus('连续生成中');
    try {
      if (relayClient) await relayClient.listen(s, start, signal);
      else await listenLocal(s, start, signal);
    } finally {
      if (s.ready.size > before) attempt = 0;
    }
    if (signal.aborted) return;
    if (s.ready.size !== tracks.length) throw serviceError(404);
    queueStatus('全书已缓存', 'ready');
  } catch (error) {
    if (signal.aborted || !autoCache.checked) return;
    if (!retryable(error)) {
      queueStatus(error.message, 'error');
      return;
    }
    queueStatus(error.code === 429 ? '限流，等待重试' : '等待重连', 'retry');
    const delay = Math.max(error.wait || 0, Math.min(60000, 1500 * 2 ** attempt));
    queueTimer = setTimeout(() => startQueue(attempt + 1), delay);
  } finally {
    if (!signal.aborted) queue = null;
  }
}
