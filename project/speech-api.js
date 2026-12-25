// Only the published edition includes this client. Credentials never enter
// preferences, URLs, the playback selection, media metadata or error messages.
speechAPI = (() => {
  const panel = el('apiSettings'), endpoint = el('apiEndpoint'), key = el('apiKey');
  const modelList = el('apiModel'), voiceList = el('apiVoice'), style = el('apiStyle');
  const customModel = el('apiModelCustom'), customVoice = el('apiVoiceCustom');
  const discover = el('fetchModels'), apply = el('applyAPI');
  const preview = el('previewAPI'), feedback = el('apiFeedback'), forget = el('forgetAPI');
  const presets = [...el('apiPresets').children];
  const pref = 'readerSpeechAPI';
  const defaults = {url:'', model:'', voice:'', instructions:''};
  const example = '欢迎来到远山听书。今天，我们从一个简单的问题开始：什么是智能体？';
  let saved = defaults, active, audition, clip, lookup;
  let catalog = [];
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
  function connection() {
    const url = address();
    const credential = key.value.trim() || (active?.url === url ? active.credential : '');
    return {url, credential, valid:!!url && /^[!-~]+$/.test(credential)};
  }
  const manual = '__manual__', automatic = '__default__';
  const selected = (list, field) => list.value === manual ? field.value.trim() : list.value;
  const modelValue = () => selected(modelList, customModel);
  const voiceValue = () => selected(voiceList, customVoice);
  const currentModel = () => catalog.find(entry => entry.id === modelValue());
  function config() {
    const {url, credential, valid} = connection();
    const model = modelValue(), voice = voiceValue();
    if (!valid || !model || !voice || lookup) throw Error('请先完成接口和声音设置');
    return {url, credential, model, voice:voice === automatic ? '' : voice,
      instructions:style.disabled ? '' : style.value.trim()};
  }

  // Model listing is optional. A compatible speech service need not publish
  // voice metadata, and a chat model in the same account is not a TTS model.
  function parseCatalog(payload, credential) {
    const rows = Array.isArray(payload) ? payload : payload?.data ?? payload?.models;
    if (!Array.isArray(rows)) throw Error('服务商未提供模型列表，可手动填写');
    const clean = text => typeof text === 'string' && text.trim() && text.length <= 128 &&
      !/[\x00-\x1F\x7F]/.test(text) && ![manual, automatic].includes(text.trim()) &&
      !(credential.length >= 6 && text.includes(credential)) ? text.trim() : '';
    const models = new Map();
    for (const row of rows) {
      const id = clean(typeof row === 'string' ? row : row?.id ?? row?.model_id);
      if (!id || models.has(id)) continue;
      const caps = row.capabilities;
      const voices = row.voices ?? row.supported_voices ?? row.available_voices ?? caps?.voices;
      const task = [id, row.type, row.task, row.model_type, ...(Array.isArray(caps) ? caps : [])]
        .filter(value => typeof value === 'string').join(' ');
      if (/speech[-_ ]?to[-_ ]?text|transcri|whisper|\basr\b/i.test(task)) continue;
      if (!/tts|speech|voice[-_ ]?synthesis|语音合成|文本转语音/i.test(task) &&
          !caps?.tts && !voices?.length && !row.output_modalities?.includes?.('audio')) continue;
      const names = new Map();
      if (Array.isArray(voices)) for (const voice of voices) {
        const value = clean(typeof voice === 'string' ? voice : voice?.id ?? voice?.voice_id ?? voice?.name);
        if (value) names.set(value, clean(voice.name) || value);
      }
      models.set(id, {id, voices:names, optional:row.voice_required === false,
        style:row.supports_instructions ?? caps?.instructions});
    }
    return [...models.values()];
  }
  function commonVoices(id) {
    const base = ['alloy','echo','fable','nova','onyx','shimmer'];
    if (/^tts-1(-hd)?(-\d+)?$/.test(id)) return base;
    if (/^gpt-4o-mini-tts(-[\d-]+)?$/.test(id)) return [...base,'ash','ballad','coral','sage','verse','marin','cedar'];
    return [];
  }
  function options(list, entries, prompt, customLabel, preferred) {
    const placeholder = new Option(prompt, '');
    placeholder.disabled = true;
    list.replaceChildren(placeholder);
    for (const [id,name] of entries) list.add(new Option(name, id));
    list.add(new Option(customLabel, manual));
    list.value = entries.has(preferred) ? preferred : '';
  }
  function updateControls() {
    const {url, valid} = connection();
    const model = modelValue(), entry = currentModel();
    const noStyle = entry?.style === false || /^tts-1(-hd)?(-\d+)?$/.test(model);
    key.placeholder = active && active.url === url ? '已设置 · 可更换' : '粘贴你的密钥';
    discover.disabled = !valid || !!lookup;
    discover.textContent = lookup ? '获取中…' : catalog.length ? '刷新模型' : '获取模型';
    modelList.disabled = !valid || !!lookup;
    voiceList.disabled = modelList.disabled || !model;
    // Keep the two compact selectors side by side unless a name needs a full row.
    for (const list of [modelList, voiceList]) {
      const label = list.selectedOptions[0]?.text || '';
      list.toggleAttribute('data-wide', !!list.value && label.replace(/[^\x00-\x7F]/g, 'xx').length > 10);
    }
    customModel.hidden = modelList.value !== manual;
    customVoice.hidden = voiceList.value !== manual;
    customModel.disabled = modelList.disabled;
    customVoice.disabled = voiceList.disabled;
    style.disabled = voiceList.disabled || noStyle;
    for (const b of presets) {
      b.disabled = style.disabled;
      b.setAttribute('aria-pressed', String(!style.disabled && b.dataset.style === style.value));
    }
    el('apiStyleHint').hidden = !model;
    el('apiStyleHint').textContent = noStyle ? '这个模型只支持选择音色，不能调整描述。' :
      '声音、情绪和语速可一起描述。';
    preview.disabled = apply.disabled = voiceList.disabled || !voiceValue();
    if (!endpoint.value.trim()) message('请填写语音服务的接口地址和密钥。');
    else if (!url) message('请填写不含账号、密码或查询参数的 HTTPS 地址。', true);
    else if (!valid) message('请填写 API Key，不含 Bearer 前缀。');
    else if (lookup) message('正在读取服务商的模型列表…');
    else if (!model) message(catalog.length ? `识别到 ${catalog.length} 个语音模型，请选择。` : '点「获取模型」，也可手动填写模型 ID。');
    else if (!voiceValue()) message('请选择基础音色或填写音色 ID。');
    else message('试听和逐段播放可能计费，保存不发起请求。');
  }
  function showVoices(preferred = '') {
    const id = modelValue(), entry = currentModel();
    const voices = new Map(entry?.voices);
    const fromProvider = voices.size > 0;
    if (!fromProvider) for (const name of commonVoices(id)) voices.set(name, name);
    el('voiceSource').textContent = !id ? '' : fromProvider ? '服务商提供' : voices.size ? '模型常用音色' : entry?.optional ? '可用默认音色' : '未提供列表';
    if (entry?.optional) voices.set(automatic, '模型默认音色');
    options(voiceList, voices, id ? '请选择音色' : '先选择模型', '手动填写音色 ID', preferred);
    customVoice.value = '';
    if (id && !voiceList.value) {
      if (preferred && !fromProvider) {
        voiceList.value = manual;
        customVoice.value = preferred;
      } else if (entry?.optional) voiceList.value = automatic;
      else if (!voices.size) voiceList.value = manual;
      else if (voices.size === 1) voiceList.value = voices.keys().next().value;
    }
    updateControls();
  }
  function showModels(restore = false) {
    const choices = new Map(catalog.map(({id}) => [id,id]));
    options(modelList, choices, choices.size ? '请选择语音模型' : '请先获取模型', '手动填写模型 ID', restore ? saved.model : '');
    customModel.value = '';
    if (restore && !modelList.value && saved.model) {
      modelList.value = manual;
      customModel.value = saved.model;
    }
    showVoices(restore ? saved.voice : '');
  }
  function cancelLookup() {
    lookup?.abort();
    lookup = null;
  }
  discover.onclick = async () => {
    const {url, credential, valid} = connection();
    if (!valid || lookup) return;
    stopPreview();
    const task = lookup = new AbortController();
    const timer = setTimeout(() => task.abort(), 15000);
    updateControls();
    try {
      const path = new URL(url);
      if (!/\/audio\/speech\/?$/.test(path.pathname)) throw Error('此地址无法识别模型列表，请手动填写模型 ID。');
      path.pathname = path.pathname.replace(/\/audio\/speech\/?$/, '/models');
      const response = await fetch(path, {method:'GET', headers:{Authorization:'Bearer ' + credential},
        credentials:'omit', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer', signal:task.signal});
      if (response.status === 401) throw Error('API Key 无效，请检查密钥。');
      if (!response.ok) throw Error(`无法读取模型列表（${response.status}），可手动填写。`);
      const payload = await readBody(response, 2, '服务商返回的模型列表过大，请手动填写。');
      const result = parseCatalog(JSON.parse(await payload.text()), credential);
      if (lookup !== task) return;
      lookup = null;
      catalog = result;
      const restore = saved.url === url && result.some(entry => entry.id === saved.model);
      showModels(restore);
      if (!result.length) message('没有识别到语音模型，可手动填写模型 ID。');
    } catch (error) {
      if (lookup !== task) return;
      lookup = null;
      updateControls();
      message(task.signal.aborted ? '获取超时，请重试或手动填写。' : error instanceof TypeError ?
        '无法连接，请检查网络或跨域权限，也可手动填写。' : error instanceof SyntaxError ?
        '未获取到模型列表，可手动填写。' : error.message, true);
    } finally { clearTimeout(timer); }
  };

  // Both responses come from user-selected servers. Limit even chunked bodies.
  async function readBody(response, limitMB, warning) {
    if (!response.body) throw Error('接口没有返回内容');
    const stream = response.body.getReader(), chunks = [];
    let bytes = 0;
    for (;;) {
      const {value, done} = await stream.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limitMB * 1024 * 1024) {
        stream.cancel().catch(() => {});
        throw Error(warning);
      }
      chunks.push(value);
    }
    return new Blob(chunks);
  }

  async function synthesize({url, credential, model, voice, instructions}, input, signal) {
    const controller = new AbortController();
    const cancel = () => controller.abort();
    signal.throwIfAborted();
    signal.addEventListener('abort', cancel, {once:true});
    const timer = setTimeout(cancel, 90000);
    try {
      const body = {model, input, response_format:'mp3'};
      if (voice) body.voice = voice;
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
      const data = await readBody(result, 12, '单段音频超过 12 MB，请检查接口格式');
      if (data.size < 800) throw Error('接口返回的音频为空或不完整');
      return data.slice(0, data.size, 'audio/mpeg');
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
    endpoint.value = saved.address || saved.url;
    style.value = saved.instructions;
    key.value = '';
    forget.hidden = !active && saved === defaults;
    catalog = active?.catalog || [];
    showModels(!!active);
    panel.showModal();
    panel.querySelector('.apiFields').scrollTop = 0;
  }
  function clearSession() {
    cancelLookup();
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
    const field = event.target;
    if (field === endpoint || field === key) {
      cancelLookup();
      catalog = [];
      if (field === endpoint) {
        key.value = '';
        style.value = '';
      }
      return showModels(false);
    }
    if (field === modelList || field === customModel) return showVoices();
    updateControls();
  };
  el('applyAPI').onclick = () => {
    let settings;
    try { settings = config(); } catch (error) { return message(error.message, true); }
    const {url, model, voice, instructions} = settings;
    saved = {url, address:endpoint.value.trim(), model, voice, instructions};
    remember(pref, JSON.stringify(saved));
    // Reload always lands on free recordings, not an unconfigured paid source.
    remember('readerModel', '0');
    if (!active || Object.keys(settings).some(k => settings[k] !== active[k])) {
      clearSession();
      active = {...settings, catalog, cache:new Map()};
      setModel('3');
      selectSound();
    } else active.catalog = catalog;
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
  panel.onclose = () => { key.value = ''; cancelLookup(); stopPreview(); catalog = []; };
  window.addEventListener('pagehide', () => { panel.close(); resetSound(); });
  function reflectSelection(enabled) {
    if (!enabled) clearSession();
    el('openAPI').toggleAttribute('data-enabled', enabled);
    el('openAPI').querySelector('span').textContent = enabled ? '已启用' : '未启用';
    el('recordingSummary').parentElement.hidden = enabled;
    el('apiSummary').hidden = !enabled;
    if (enabled) el('apiCurrent').textContent = active.model + ' · ' + voiceName();
  }
  function voiceName() {
    const entry = active.catalog.find(item => item.id === active.model);
    return entry?.voices.get(active.voice) || active.voice || '默认音色';
  }
  return {open, reflectSelection, request, get voice() { return voiceName(); }};
})();
