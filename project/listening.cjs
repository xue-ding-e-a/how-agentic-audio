const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { setTimeout: delay } = require('node:timers/promises');
const { models, voices, body, endpoint } = require('./synth.cjs');

const failure = (status, wait = 0) => Object.assign(Error('TTS ' + status), { status, wait });
const transient = status => [408, 429, 500, 502, 503, 504].includes(status);

// MiniMax can finish with a copy of the entire MP3, not another fragment.
async function parse(stream, emit) {
  let pending = '', complete = false, final;
  const chunks = [], decoder = new TextDecoder();
  function line(s) {
    if (!s.startsWith('data:') || complete) return;
    const value = s.slice(5).trim();
    if (!value || value === '[DONE]') return;
    const { data, base_resp } = JSON.parse(value);
    const code = base_resp?.status_code;
    if (code) throw failure(({1002:429, 1004:401, 1008:402, 1039:429})[code] || 422);
    if (data?.audio && !/^(?:[\da-f]{2})+$/i.test(data.audio)) throw failure(502);
    const b = Buffer.from(data?.audio || '', 'hex');
    if (data?.status === 2) {
      complete = true;
      final = b.length ? b : Buffer.concat(chunks);
    } else if (b.length) {
      chunks.push(b);
      emit(b);
    }
  }
  for await (const b of stream) {
    pending += decoder.decode(b, { stream: true });
    const lines = pending.split('\n');
    pending = lines.pop();
    for (const s of lines) line(s);
  }
  line(pending + decoder.decode());
  if (!complete || !final?.length) throw failure(502);
  return final;
}

function save(file, bytes) {
  if (bytes.length < 800 || !(bytes[0] === 255 || bytes.toString('ascii',0,3) === 'ID3')) throw failure(502);
  fs.writeFileSync(file + '.part', bytes);
  fs.renameSync(file + '.part', file);
}

function enoughSpace(folder) {
  const { bavail, bsize } = fs.statfsSync(folder);
  return bavail * bsize >= 512 * 1024 * 1024;
}

function createLibrary({ book, key, directory = __dirname, upstream = fetch, hasSpace = enoughSpace,
                         sleep = delay, now = Date.now }) {
  const folder = path.join(directory, 'audio-cache');
  fs.mkdirSync(folder, { recursive:true });
  const tracks = book.flatMap(({parts}, c) => parts.map(({s}, p) => ({s, c, p})));
  const lists = new Map(), running = new Map(), recent = [];
  const events = new Set();

  function list(m, voice = voices[m]?.[0][0]) {
    if (!voices[m]?.some(([id]) => id === voice)) return null;
    const k = m + '/' + voice;
    if (!lists.has(k)) {
      const id = models[m];
      const rows = tracks.map(({s, c, p}, index) => {
        const hash = createHash('sha256').update(JSON.stringify(body(id, s, voice))).digest('hex');
        const file = path.join(folder, id + '-' + hash + '.mp3');
        const sample = path.join(directory, 'pages', `${m}-${c}-${p}.mp3`);
        return { id, voice, s, c, p, index, file, sample: voice === voices[m][0][0] && fs.existsSync(sample) ? sample : null };
      });
      lists.set(k, rows);
    }
    return lists.get(k);
  }

  function ready(rows) {
    const files = new Set(fs.readdirSync(folder));
    return rows.filter(t => t.sample || files.has(path.basename(t.file))).map(t => t.index);
  }

  // Free readiness probe. Recheck before every dispatch as the user may remove
  // the key or run out of space while a page is still open.
  function blocked(credential = key()) {
    if (!credential) return 401;
    try { return hasSpace(folder) ? 0 : 507; } catch { return 507; }
  }

  async function produce(t, emit) {
    const credential = key();
    const problem = blocked(credential);
    if (problem) throw failure(problem);
    const time = now();
    while (recent.length && time - recent[0] >= 60000) recent.shift();
    if (recent.length >= 8) throw failure(429, 60020 - (time - recent[0]));
    recent.push(time);
    const response = await upstream(endpoint + t.id, {
      method:'POST', redirect:'error', signal:AbortSignal.timeout(150000),
      headers:{Authorization:'Bearer ' + credential, 'Content-Type':'application/json'},
      body:JSON.stringify({...body(t.id, t.s, t.voice), stream:true})
    });
    if (!response.ok) {
      const seconds = Number(response.headers.get('retry-after'));
      await response.body?.cancel();
      throw failure(response.status, Math.min(150000, Math.max(0, seconds || 0) * 1000));
    }
    const type = response.headers.get('content-type') || '';
    if (type.includes('event-stream')) return save(t.file, await parse(response.body, emit));
    if (!type.startsWith('audio/')) throw failure(502);
    // Content-Length is usable only when it counts the MP3 itself, not SSE
    // envelopes or compressed HTTP bytes that fetch has already decoded.
    const length = Number(response.headers.get('content-length'));
    const total = !response.headers.has('content-encoding') && Number.isSafeInteger(length) && length > 0 ? length : undefined;
    const chunks = [];
    for await (const b of response.body) { chunks.push(b); emit(b, total); }
    save(t.file, Buffer.concat(chunks));
  }

  // A foreground request for a paragraph already being prefetched joins the same
  // paid call. Never retry a failed write by charging for another synthesis.
  async function get(t, emit = () => {}) {
    if (t.sample) return t.sample;
    if (fs.existsSync(t.file)) return t.file;
    if (running.has(t.file)) return running.get(t.file);
    if (running.size >= 2) throw failure(429, 1200);
    // Count only audio fragments, not the provider's final full-file copy.
    let received = 0;
    const job = produce(t, (chunk, total) => {
      emit(chunk, total);
      received += chunk.byteLength;
      for (const notify of events) notify(t, received, total);
    }).then(() => {
      for (const notify of events) notify(t);
      return t.file;
    }).catch(e => {
      if (e.status) throw e;
      if (e.syscall && ['write','open','rename','statfs'].includes(e.syscall)) throw failure(507);
      throw failure(502);
    }).finally(() => running.delete(t.file));
    running.set(t.file, job);
    return job;
  }

  // The connection belongs to the page, not the audio element. Make one pass
  // from the selected paragraph and wrap to fill any gaps before it.
  async function listen(rows, index, signal, send) {
    let active;
    const notify = (t, received, total) => {
      if (signal.aborted || rows[t.index] !== t) return;
      if (received === undefined) send({ saved:t.index });
      else if (active === t) send(total ? { index:t.index, received, total } : { index:t.index, received });
    };
    events.add(notify);
    try {
      send({ ready:ready(rows) });
      for (let offset = 0; offset < rows.length; offset++) {
        if (signal.aborted) return;
        const t = rows[(index + offset) % rows.length];
        if (t.sample || fs.existsSync(t.file)) continue;
        active = t;
        for (let attempt = 0; !signal.aborted; attempt++) {
          try {
            send({ index:t.index, received:0 });
            await get(t);
            break;
          } catch (err) {
            if (signal.aborted) return;
            if (!transient(err.status) || attempt >= 4) {
              send({ error:err.status, index:t.index, wait:err.wait });
              return;
            }
            const wait = Math.max(err.wait, 1500 * 2 ** attempt);
            send({ retry:err.status, wait });
            await sleep(wait, undefined, {signal});
          }
        }
      }
      if (!signal.aborted) send({ done:true, ready:ready(rows) });
    } finally {
      events.delete(notify);
    }
  }
  return { list, ready, blocked, get, listen };
}

module.exports = { createLibrary, parse, save };
