let objectURL, load, primed, resumeAt = 0;
const media = navigator.mediaSession;
const playLabel = el('playLabel');
function ui(msg, phase) {
  const label = playing ? '暂停' : finished ? '重听' : '播放';
  playLabel.textContent = label;
  play.setAttribute('aria-label', label);
  play.dataset.state = phase || 'idle';
  renderStatus(msg, phase);
  refreshDock(msg, phase);
}
function mediaState(state) {
  if (!media) return;
  try {
    media.playbackState = state;
    if (state === 'playing' && window.MediaMetadata) {
      media.metadata = new MediaMetadata({title:book[c].title, artist:voice.textContent,
        album:`${edition?.title || 'How-Agentic'} · 第 ${p + 1} 段`});
    }
  } catch {}
}
function stop() {
  // A pause or voice change may land just after a boundary but before the
  // next timeupdate. Freeze the same phrase we checkpoint on the media clock.
  if (playing && load?.started && !audio.error && cueBlock) showCue(cueAt(audio.currentTime), false);
  checkpoint();
  playing = false;
  token++;
  if (typeof stopCue === 'function') stopCue();
  if (load && !load.complete) {
    if (load.started) resumeAt = audio.currentTime;
    load.abort();
    load = null;
  }
  audio.pause();
  window.speechSynthesis?.cancel();
  mediaState('paused');
  ui('', finished ? 'finished' : 'paused');
}
function go(i, j, start = playing, follow = true, offset = 0, entry = null) {
  stop();
  load?.abort();
  load = null;
  resumeAt = 0;
  if (primed?.index !== starts[i] + j || primed?.s !== selection) primed = null;
  finished = false;
  const changedChapter = i !== c;
  // Auto-advance starts at the next chapter's first cue, but must not erase
  // an independent reading location saved in that chapter.
  if (changedChapter) { c = i; readSpot = historyFor(i)?.view; draw(); }
  p = j;
  if (typeof resetCue === 'function') resetCue();
  if (entry) restorePosition(entry);
  else {
    hasAudio = false;
    mark(follow, offset);
  }
  savePosition();
  if (start) run(); else ui();
}
function selectSound(voiceId) {
  const start = playing;
  stop();
  chooseVoice(voiceId);
  go(c, p, start, followCue, startOffset());
}
model.onchange = () => {
  if (model.value === '3') {
    setModel(String(selection.model));
    return speechAPI.open();
  }
  if (!edition) remember('readerModel', model.value);
  selectSound();
};
voice.onchange = () => { remember('readerVoice:' + model.value, voice.value); selectSound(voice.value); };
chooseVoice();

// Only move a *completed* recording from disk into memory, never start a second
// paid lookahead here. Keep one shared audio element for Android media controls.
function primeNext() {
  const index = current() + 1, s = selection;
  if (!playing || s.model >= 3 || !s.ready.has(index) || (primed?.index === index && primed.s === s)) return;
  const item = {index, s};
  primed = item;
  item.result = (async () => {
    const file = sampleName(s, index);
    if (file) return checked(await fetch('./' + file));
    if (relayClient) return relayClient.cached(s, index);
    return localRequest('cached', s, index, AbortSignal.timeout(12000));
  })().then(r => r?.ok ? r.blob() : null).catch(() => null);
}
function once(obj, name, signal) {
  return new Promise((resolve, reject) => {
    const finish = event => {
      obj.removeEventListener(name, finish);
      obj.removeEventListener('error', finish);
      signal.removeEventListener('abort', finish);
      if (event.type === name) resolve(); else reject(serviceError(502));
    };
    obj.addEventListener(name, finish);
    obj.addEventListener('error', finish);
    signal.addEventListener('abort', finish, {once:true});
  });
}
function attach(source) {
  if (objectURL) URL.revokeObjectURL(objectURL);
  audio.playsInline = true;
  audio.src = objectURL = URL.createObjectURL(source);
  audio.playbackRate = +rate.value;
}
async function begin(job) {
  if (job !== load || !playing) return;
  audio.playbackRate = +rate.value;
  if ((resumeAt > 0 || job.seekCue) && job.complete) {
    if (!audio.readyState) await once(audio, 'loadedmetadata', job.signal);
    if (job.seekCue) await job.analysis;
    if (job !== load || !playing) return;
    if (job.seekCue) {
      seekToCue(job.seekCue);
      job.seekCue = 0;
    } else if (resumeAt < audio.duration) audio.currentTime = resumeAt;
    else if (cueBlock.index) {
      await job.analysis;
      if (job !== load || !playing) return;
      seekToCue(cueBlock.index);
    }
    resumeAt = 0;
  }
  job.started = true;
  await audio.play();
  if (job !== load || !playing) return;
  ui('', 'playing');
  mediaState('playing');
  primeNext();
}
async function loadAudio(job, s, index) {
  const {signal} = job;
  if (!s.ready.has(index)) {
    job.transfer = newTransfer(index);
    paintTransfer();
  }
  const warm = primed?.s === s && primed.index === index ? primed.result : null;
  primed = null;
  const blob = await warm;
  if (signal.aborted) return;
  const response = blob?.size >= 800 ? new Response(blob) : await requestAudio(s, index, signal);
  if (signal.aborted) return;
  const r = measureAudio(response, job.transfer);
  const live = r.headers.get('X-Cache') === 'MISS';
  // A live stream does not know its duration yet. For a mid-track jump, wait
  // for this same response to finish rather than playing the wrong paragraph.
  const stream = live && !resumeAt && !job.seekCue && !job.useBlob && r.body && window.MediaSource?.isTypeSupported('audio/mpeg');
  if (stream) {
    const ms = new MediaSource(), opened = once(ms, 'sourceopen', signal);
    // Keep a bounded copy only for post-stream cue analysis, not playback.
    let chunks = [], size = 0;
    attach(ms);
    await opened;
    if (signal.aborted) return;
    const sb = ms.addSourceBuffer('audio/mpeg'), reader = r.body.getReader();
    while (!signal.aborted) {
      const {done, value} = await reader.read();
      if (signal.aborted) return;
      if (done) break;
      size += value.byteLength;
      if (size > 5000000) chunks = null;
      else chunks.push(value);
      sb.appendBuffer(value);
      await once(sb, 'updateend', signal);
      if (!job.started && !job.seekCue && sb.buffered.length && sb.buffered.end(0) > .35) await begin(job);
    }
    if (signal.aborted) return;
    ms.endOfStream();
    if (chunks) job.analysis = analyzeCues(new Blob(chunks, {type:'audio/mpeg'}), job);
  } else {
    const data = await r.blob();
    if (signal.aborted) return;
    if (data.size < 800) throw serviceError(502);
    attach(data);
    job.analysis = analyzeCues(data, job);
  }
  job.complete = true;
  if (job.started) syncAudioCue();
  job.transfer = null;
  updateTimeline();
  paintTransfer();
  if (!relayClient || sampleName(s, index)) updateReady(s, [index]);
  if (!job.started) await begin(job);
}
function fail(error) {
  const denied = error.name === 'NotAllowedError';
  stop();
  if (!denied) { load?.abort(); load = null; }
  const network = recorded ? '请检查网络或切换系统朗读' : '请检查本机服务与网络';
  ui(denied ? '请再点一次播放' : error instanceof TypeError ? network : error.message.slice(0, 42), 'error');
  if (error.needsSettings) relayClient?.settings(true);
}
async function run() {
  if (playing || el('apiSettings')?.open || el('studio')?.open || el('library')?.open) return;
  if (finished) return go(0, 0, true);
  unlockVolume();
  const s = selection, index = current(), t = ++token;
  playing = true;
  const loading = recorded && s.model === 0 ? '正在加载录音' : s.ready.has(index) ? '正在读取缓存' : '本段生成中';
  ui(loading, 'busy');
  if (usesSystem(s,index)) {
    if (!window.speechSynthesis) return fail(Error('浏览器不支持朗读'));
    hasAudio = true;
    savePosition();
    const part = book[c].parts[p];
    utter = new SpeechSynthesisUtterance(part.s.slice(startOffset()));
    utter.lang = 'zh-CN'; utter.rate = +rate.value;
    utter.onend = () => { if (t === token) step(1, true); };
    utter.onerror = () => { if (t === token) fail(Error('请检查中文语音')); };
    if (typeof trackSpeech === 'function') trackSpeech(utter, t);
    speechSynthesis.speak(utter);
    ui('', 'playing');
    return;
  }
  if (load?.complete && !audio.ended) {
    try { await begin(load); } catch (error) { if (t === token) fail(error); }
    return;
  }
  const job = load = new AbortController();
  job.seekCue = resumeAt ? 0 : cueBlock.index;
  for (let attempt = 0; t === token; attempt++) {
    try {
      if (attempt) ui(loading, 'busy');
      await loadAudio(job, s, index);
      return;
    } catch (error) {
      if (job.signal.aborted || t !== token) return;
      job.transfer = null;
      if (s.model >= 3 || attempt >= 4 || !(retryable(error) || error.name === 'NotSupportedError')) return fail(error);
      if (job.started) resumeAt = audio.currentTime;
      job.started = false;
      job.complete = false;
      job.useBlob = true;
      audio.pause();
      ui(`${error.code === 429 ? '限流等待' : '连接中断'} · 重试 ${attempt + 1}/4`, 'retry');
      await waitForRetry(Math.max(error.wait || 0, 1500 * 2 ** attempt), job.signal);
    }
  }
}
audio.onended = () => { if (playing && load?.complete && audio.ended) step(1, true); };
// Also handle the native pause button, headphone controls and audio focus loss.
audio.onpause = () => {
  if (playing && audio.paused && !audio.ended && load?.started && !audio.error) stop();
};
audio.onplay = () => { if (!playing && load?.complete && !audio.paused) run(); };
audio.onerror = () => { if (playing && load?.complete && audio.error) fail(Error('音频解码失败，请重试')); };
if (media) {
  const actions = { play:run, pause:stop, stop, previoustrack:() => step(-1), nexttrack:() => step(1) };
  for (const [name, handler] of Object.entries(actions)) {
    try { media.setActionHandler(name, handler); } catch {}
  }
}
window.addEventListener('pagehide', () => {
  pageActive = false;
  stopQueue();
  stop();
});
window.addEventListener('pageshow', () => {
  if (pageActive) return;
  pageActive = true;
  startQueue();
});
window.addEventListener('offline', () => {
  stopQueue();
  if (autoCache.checked && selection.model !== 2 && selection.ready.size < tracks.length) queueStatus('等待联网', 'retry');
});
window.addEventListener('online', () => startQueue());
document.addEventListener('visibilitychange', () => {
  if (document.hidden) return;
  startQueue();
  if (playing && !audio.paused && engine?.state === 'suspended') unlockVolume();
});
