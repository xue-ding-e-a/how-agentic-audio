// Optional web-only build. A stateless relay cannot keep working once the
// browser is frozen. For screen-off generation use the local Node reader.
relayClient = (() => {
  const relay = '__RELAY__';
  const dialog = el('settings'), input = el('cloudKey'), button = el('connect');
  const pending = new Map();
  let credential = '', resume = false;
  const storage = () => caches.open('how-agentic-tts-v2');
  function url(s, index) {
    const {chapter, part} = tracks[index];
    // Never play an older recording of a changed paragraph at the same index.
    const folder = s.voice === voiceChoices[s.model][0][0] ? '' : s.voice + '/';
    const key = book[chapter].parts[part].key;
    return new URL(`./offline/${folder}${s.model}-${chapter}-${part}-${key}.mp3`, location.href).href;
  }
  async function cached(s, index) {
    try { return await (await storage()).match(url(s, index)); } catch { return null; }
  }
  async function progress(s) {
    try {
      const files = new Set((await (await storage()).keys()).map(r => r.url));
      const ready = tracks.map((_, i) => i).filter(i => files.has(url(s, i)));
      return {ready, blocked:credential ? 0 : 401};
    } catch { throw serviceError(507); }
  }
  function settings(continuePlaying = false) {
    resume = continuePlaying;
    input.value = '';
    el('forget').hidden = !credential;
    if (!dialog.open) dialog.showModal();
  }
  button.onclick = () => settings();
  el('cancel').onclick = () => dialog.close();
  dialog.onclose = () => { input.value = ''; };
  el('forget').onclick = () => {
    stopQueue(); stop(); credential = ''; el('connectLabel').textContent = '手机 AI 设置';
    dialog.close(); ui('已移除本次密钥', 'paused');
  };
  el('saveKey').onclick = () => {
    const v = input.value.trim().replace(/^Bearer\s+/i, '');
    if (!/^[a-zA-Z0-9._-]{16,512}$/.test(v)) {
      input.setCustomValidity('请检查密钥格式'); input.reportValidity(); return;
    }
    const start = resume || playing;
    stopQueue(); stop(); credential = v; input.value = ''; dialog.close(); el('connectLabel').textContent = '云端设置';
    if (start) run(); else ui();
    startQueue();
  };
  input.oninput = () => input.setCustomValidity('');
  // Hold the cross-tab lock until the copy is durable, but hand the stream to
  // the player immediately. A waiting tab will recheck the shared Cache Storage.
  function audio(s, index, signal) {
    if (!navigator.locks) return fetchAudio(s, index, signal);
    const key = url(s, index);
    return new Promise((resolve, reject) => {
      navigator.locks.request('how-agentic:' + key, {signal}, async () => {
        resolve(await fetchAudio(s, index, signal));
        await pending.get(key);
      }).catch(reject);
    });
  }
  async function fetchAudio(s, index, signal) {
    const hit = await cached(s, index);
    signal.throwIfAborted();
    if (hit) { updateReady(s, [index]); return hit; }
    const key = url(s, index);
    if (pending.has(key)) {
      const b = await pending.get(key);
      updateReady(s, [index]);
      return new Response(b);
    }
    if (!credential) throw Object.assign(Error('请先设置手机 AI'), {needsSettings:true});
    const {chapter, part} = tracks[index];
    // Once dispatched, let a single paid request finish and persist even on pause.
    const first = fetch(relay + '/api/tts', { method:'POST', redirect:'error', credentials:'omit',
      referrerPolicy:'no-referrer', signal:AbortSignal.timeout(130000),
      headers:{Authorization:'Bearer ' + credential, 'Content-Type':'application/json'},
      body:JSON.stringify({model:s.model, voice:s.voice, text:book[chapter].parts[part].s})
    }).then(checked).then(r => {
      if (!r.headers.get('content-type')?.startsWith('audio/')) throw serviceError(502);
      return r;
    });
    const copy = first.then(async r => {
      const b = await r.clone().blob();
      if (b.size < 800) throw serviceError(502);
      try { await (await storage()).put(key, new Response(b)); }
      catch { throw serviceError(507); }
      updateReady(s, [index]);
      return b;
    }).finally(() => pending.delete(key));
    pending.set(key, copy);
    copy.catch(e => { if (e.code === 507 && selection === s) queueStatus(e.message, 'error'); });
    const response = await first;
    const headers = new Headers(response.headers);
    headers.set('X-Cache','MISS');
    return new Response(response.body, {headers});
  }
  async function listen(s, index, signal) {
    if (!window.caches) throw serviceError(507);
    for (let offset = 0; offset < tracks.length; offset++) {
      if (signal.aborted) return;
      const i = (index + offset) % tracks.length;
      if (sampleName(s, i) || s.ready.has(i)) continue;
      const transfer = beginQueueTransfer(i);
      const r = await audio(s, i, signal);
      const saved = pending.get(url(s, i));
      await measureAudio(r, transfer).arrayBuffer();
      if (saved) await saved;
      if (!s.ready.has(i)) throw serviceError(507);
      if (!signal.aborted) queueStatus('连续生成中');
    }
  }
  return {settings, progress, audio, listen, cached};
})();
