// The two settings panels share the OpenAI-compatible listing protocol, not
// credentials, model permissions or active requests.
const apiModels = (() => {
  const manual = '__manual__', automatic = '__default__';
  const selected = (list, field) => list.value === manual ? field.value.trim() : list.value;

  function options(list, entries, prompt, customLabel, preferred, optional = false) {
    const placeholder = new Option(prompt, '');
    placeholder.disabled = !optional;
    const items = document.createDocumentFragment();
    items.append(placeholder);
    for (const [id,name] of entries) items.append(new Option(name,id));
    items.append(new Option(customLabel,manual));
    list.replaceChildren(items);
    list.value = entries.has(preferred) ? preferred : '';
  }

  // Limit even chunked responses from user-selected servers.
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

  function bindLookup({button, connection, updateControls, message, suffix, parse, onModels, beforeLookup, auth}) {
    let pending;
    button.onclick = async () => {
      const {url, credential, valid} = connection();
      if (!valid || pending) return;
      beforeLookup?.();
      const task = pending = new AbortController();
      const timer = setTimeout(() => task.abort(), 15000);
      updateControls();
      try {
        const path = new URL(url);
        if (!suffix.test(path.pathname)) throw Error('此地址无法识别模型列表，请手动填写模型 ID。');
        path.pathname = path.pathname.replace(suffix, '/models');
        const headers = auth ? auth(url,credential) : {Authorization:'Bearer ' + credential};
        const response = await fetch(path, {method:'GET', headers,
          credentials:'omit', redirect:'error', cache:'no-store', referrerPolicy:'no-referrer', signal:task.signal});
        if (response.status === 401) throw Error('API Key 无效，请检查密钥。');
        if (!response.ok) throw Error(`无法读取模型列表（${response.status}），可手动填写。`);
        const body = await readBody(response, 2, '服务商返回的模型列表过大，请手动填写。');
        const payload = JSON.parse(await body.text());
        const rows = Array.isArray(payload) ? payload : payload?.data ?? payload?.models;
        if (!Array.isArray(rows)) throw Error('服务商未提供模型列表，可手动填写。');
        const clean = (text,limit = 128) => typeof text === 'string' && text.trim() && text.length <= limit &&
          !/[\x00-\x1F\x7F]/.test(text) && ![manual, automatic].includes(text.trim()) &&
          !(credential.length >= 6 && text.includes(credential)) ? text.trim() : '';
        if (pending !== task) return;
        const catalog = parse(rows,clean,url);
        pending = null;
        onModels(catalog,url);
      } catch (error) {
        if (pending !== task) return;
        pending = null;
        updateControls();
        message(task.signal.aborted ? '获取超时，请重试或手动填写。' : error instanceof TypeError ?
          '无法连接，请检查网络或跨域权限，也可手动填写。' : error instanceof SyntaxError ?
          '未获取到模型列表，可手动填写。' : error.message, true);
      } finally { clearTimeout(timer); }
    };
    return {
      get busy() { return !!pending; },
      cancel() { pending?.abort(); pending = null; }
    };
  }
  return {manual, automatic, selected, options, readBody, bindLookup};
})();
