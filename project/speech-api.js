// Only the published edition includes this client. Credentials never enter
// preferences, URLs, the playback selection, media metadata or error messages.
speechAPI = (() => {
  const panel = el('apiSettings'), endpoint = el('apiEndpoint'), key = el('apiKey');
  const modelId = el('apiModel'), voiceId = el('apiVoice'), style = el('apiStyle');
  const preview = el('previewAPI'), feedback = el('apiFeedback'), forget = el('forgetAPI');
  const presets = [...el('apiPresets').children];
  const pref = 'readerSpeechAPI';
  const defaults = {url:'https://api.openai.com/v1', model:'gpt-4o-mini-tts', voice:'coral', instructions:''};
  const example = '欢迎来到远山听书。今天，我们从一个简单的问题开始：什么是智能体？';
  let saved = defaults, active, audition, clip;
  try {
    const data = JSON.parse(readPreference(pref));
    if (data && Object.keys(defaults).every(k => typeof data[k] === 'string')) saved = data;
  } catch {}

  function address() {
    const value = endpoint.value.trim();
    let url;
    try { url = new URL(value); } catch { return null; }
    if (!/^https:\/\//i.test(value) || /[\s\\?#]/.test(value) || url.username || url.password) return null;
    if (url.pathname === '/') url.pathname = '/v1/audio/speech';
    else if (/\/v1\/?$/.test(url.pathname)) url.pathname = url.pathname.replace(/\/$/, '') + '/audio/speech';
    return url.href;
  }
  function message(text, error = false) {
    feedback.textContent = text;
    feedback.toggleAttribute('data-error', error);
  }
  function reflect() {
    const url = address();
    el('apiDestination').textContent = url ? `发送至 ${url}` : '填写 HTTPS 基础地址或完整语音接口，不带密钥和查询参数。';
    key.placeholder = active && url === active.url ? '已设置 · 留空沿用当前密钥' : '粘贴限额密钥';
    for (const b of presets) b.setAttribute('aria-pressed', String(b.dataset.style === style.value));
    const legacy = /^tts-1(-hd)?$/.test(modelId.value.trim());
    el('apiStyleHint').textContent = legacy ? '此模型不支持风格描述。可切换为 gpt-4o-mini-tts。' : '可直接改写。模型不支持 instructions 时请留空。';
    style.disabled = legacy;
    for (const b of presets) b.disabled = legacy;
    message('试听和逐段播放可能计费，保存不发起请求。');
  }
  function config() {
    const url = address();
    const credential = key.value.trim() || (active?.url === url ? active.credential : '');
    const model = modelId.value.trim(), voice = voiceId.value.trim();
    function invalid(field, text) { field.focus(); throw Error(text); }
    if (!url) invalid(endpoint, '请填写不含账号、密码或查询参数的 HTTPS 地址');
    if (!/^[!-~]+$/.test(credential)) invalid(key, '请填入此接口的 API Key，不含 Bearer 前缀');
    if (!model) invalid(modelId, '请填写语音模型 ID');
    if (!voice) invalid(voiceId, '请填写音色 ID');
    const instructions = style.disabled ? '' : style.value.trim();
    return {url, credential, model, voice, instructions};
  }

  async function synthesize({url, credential, model, voice, instructions}, input, signal) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.throwIfAborted();
    signal.addEventListener('abort', cancel, {once:true});
    const timer = setTimeout(cancel, 90000);
    try {
      const body = {model, voice, input, response_format:'mp3'};
      if (instructions) body.instructions = instructions;
      const result = await fetch(url, {
        method:'POST', mode:'cors', credentials:'omit', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer',
        headers:{'Content-Type':'application/json', Authorization:'Bearer ' + credential},
        body:JSON.stringify(body), signal:controller.signal
      });
      if (!result.ok) {
        const errors = {400:'请检查模型、音色或清空风格', 401:'API Key 无效，请重新填写', 402:'请检查接口余额',
          403:'密钥无语音权限', 404:'请检查接口地址和模型', 422:'请检查语音参数', 429:'接口限流或额度不足'};
        throw Error(errors[result.status] || `语音接口出错（${result.status}）`);
      }
      const mime = result.headers.get('Content-Type')?.split(';')[0].trim().toLowerCase();
      if (!['audio/mpeg','audio/mp3','application/octet-stream'].includes(mime)) throw Error('接口未返回 MP3 音频，请检查地址和模型');
      // Endpoints are user-provided. Bound memory even for chunked responses
      // without a Content-Length, and do not keep the provider's headers.
      if (!result.body) throw Error('接口未返回音频');
      const stream = result.body.getReader(), chunks = [];
      let bytes = 0;
      for (;;) {
        const {value, done} = await stream.read();
        if (done) break;
        bytes += value.byteLength;
        if (bytes > 12 * 1024 * 1024) {
          stream.cancel().catch(() => {});
          throw Error('单段音频超过 12 MB，请检查接口格式');
        }
        chunks.push(value);
      }
      if (bytes < 800) throw Error('接口返回的音频为空或不完整');
      return new Blob(chunks, {type:'audio/mpeg'});
    } catch (error) {
      if (controller.signal.aborted) throw Error('语音请求超时，请稍后再试');
      if (error instanceof TypeError) throw Error('连接失败，请检查地址、网络与跨域权限（CORS）');
      throw error;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener('abort', cancel);
    }
  }

  // Keep only a few recent tracks for jumps back, scoped to one applied voice.
  // Never prime or retry a billable request, even if a response was interrupted.
  async function request(s, index, signal) {
    if (!active) throw Error('请在听书设置中配置 API');
    const {chapter, part} = tracks[index];
    const cache = active.cache;
    const blob = cache.get(index) || await synthesize(active, book[chapter].parts[part].s, signal);
    signal.throwIfAborted();
    cache.delete(index);
    cache.set(index, blob);
    if (cache.size > 4) {
      const oldest = cache.keys().next().value;
      cache.delete(oldest);
      s.ready.delete(oldest);
    }
    return new Response(blob);
  }

  function stopPreview() {
    audition?.abort();
    audition = null;
    if (clip) {
      clip.onended = null;
      clip.pause();
      URL.revokeObjectURL(clip.src);
      clip = null;
    }
    preview.textContent = '试听一句';
  }
  preview.onclick = async () => {
    if (audition) {
      stopPreview();
      return message('已停止试听，已发出的请求仍可能计费。');
    }
    const task = audition = new AbortController();
    try {
      if (!clip) {
        const settings = config();
        message('正在合成试听句…');
        preview.textContent = '取消试听';
        const blob = await synthesize(settings, example, task.signal);
        if (task !== audition) return;
        clip = new Audio(URL.createObjectURL(blob));
        clip.volume = Math.min(1, Number(volume.value) / unityLevel);
        clip.muted = volume.value === '0';
        clip.playbackRate = +rate.value;
        clip.onended = () => {
          audition = null;
          preview.textContent = '再听一次';
          message('试听完成。可修改风格再试，或保存后播放正文。');
        };
      }
      preview.textContent = '停止试听';
      await clip.play();
      if (task === audition) message('试听中 · ' + example);
    } catch (error) {
      if (task !== audition) return;
      if (error.name === 'NotAllowedError') {
        audition = null;
        preview.textContent = '播放试听';
        return message('音频已就绪，请再点一次播放。');
      }
      stopPreview();
      message(error.name === 'NotSupportedError' ? '无法播放，请确认接口返回 MP3' : error.message, true);
    }
  };

  function open() {
    if (playing) stop();
    endpoint.value = saved.url;
    modelId.value = saved.model;
    voiceId.value = saved.voice;
    style.value = saved.instructions;
    key.value = '';
    forget.hidden = !active && saved === defaults;
    reflect();
    panel.showModal();
    panel.querySelector('.apiFields').scrollTop = 0;
  }
  function clearSession() {
    active = null;
    key.value = '';
    stopPreview();
  }
  function resetSound() {
    clearSession();
    if (model.value === '3') {
      stop();
      setModel('0');
      selectSound();
    }
  }
  for (const b of presets) b.onclick = () => {
    style.value = b.dataset.style === style.value ? '' : b.dataset.style;
    style.dispatchEvent(new Event('input', {bubbles:true}));
  };
  panel.oninput = event => {
    stopPreview();
    if (event.target === endpoint) key.value = '';
    reflect();
  };
  el('applyAPI').onclick = () => {
    let settings;
    try { settings = config(); } catch (error) { return message(error.message, true); }
    const {url, model, voice, instructions} = settings;
    saved = {url, model, voice, instructions};
    remember(pref, JSON.stringify(saved));
    // Reload always lands on free recordings, not an unconfigured paid source.
    remember('readerModel', '0');
    if (!active || Object.keys(settings).some(k => settings[k] !== active[k])) {
      clearSession();
      active = {...settings, cache:new Map()};
      setModel('3');
      selectSound();
    }
    panel.close();
    closeDrawer();
    revealBars();
    ui('已启用自定义 API，点播放开始听', 'notice');
  };
  forget.onclick = () => {
    try { localStorage.removeItem(pref); } catch {}
    saved = defaults;
    resetSound();
    panel.close();
  };
  el('openAPI').onclick = open;
  el('closeAPI').onclick = () => panel.close();
  panel.onclose = () => { key.value = ''; stopPreview(); };
  window.addEventListener('pagehide', () => { panel.close(); resetSound(); });
  function reflectSelection(enabled) {
    if (!enabled) clearSession();
    el('openAPI').toggleAttribute('data-enabled', enabled);
    el('openAPI').querySelector('span').textContent = enabled ? '已启用' : '未启用';
    el('recordingSummary').parentElement.hidden = enabled;
    el('apiSummary').hidden = !enabled;
    if (enabled) el('apiCurrent').textContent = active.model + ' · ' + active.voice;
  }
  return {open, reflectSelection, request, get voice() { return active?.voice; }};
})();
