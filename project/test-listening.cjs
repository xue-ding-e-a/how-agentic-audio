const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { once } = require('node:events');
const { createLibrary, parse } = require('./listening.cjs');
const { createReader } = require('./live.cjs');
const { voices } = require('./synth.cjs');
const book = ['ab','cde'].map(text => ({parts:[...text].map(s => ({s}))}));
const mp3 = fs.readFileSync(path.join(__dirname, 'pages/0-0-0.mp3'));
const response = () => new Response(mp3, {headers:{'Content-Type':'audio/mpeg'}});

function fixture(t, overrides = {}) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'how-agentic-test-'));
  t.after(() => {
    const root = fs.realpathSync(directory);
    assert.equal(path.dirname(root), fs.realpathSync(os.tmpdir()));
    assert.match(path.basename(root), /^how-agentic-test-[A-Za-z0-9]{6}$/);
    fs.rmSync(root, {recursive:true});
  });
  const calls = [], waits = [];
  const options = {directory, book, key:() => 'dummy-only', hasSpace:() => true,
    sleep:async n => waits.push(n), ...overrides,
    upstream:async (url, opts) => {
      calls.push(JSON.parse(opts.body));
      return overrides.upstream ? overrides.upstream(calls.length) : response();
    }};
  return {library:createLibrary(options), calls, waits, options};
}

test('one connection keeps generating through chapter boundaries, without timeupdate or polling', async t => {
  const {library, calls, options} = fixture(t);
  const rows = library.list(0), events = [];
  await library.get(rows[0]);
  await library.listen(rows, 0, new AbortController().signal, e => events.push(e));
  assert.deepEqual(calls.map(r => r.text), [...'abcde']);
  assert.deepEqual(events.at(-1), {done:true, ready:[0,1,2,3,4]});
  const again = createLibrary(options);
  await again.listen(again.list(0), 0, new AbortController().signal, () => {});
  assert.equal(calls.length, 5);
  for (const m of [0,1]) {
    const v = voices[m][1][0], alternate = again.list(m, v);
    assert.deepEqual(again.ready(alternate), []);
    await again.get(alternate[0]);
    assert.equal(m ? calls.at(-1).voice_id : calls.at(-1).voice_setting.voice_id, v);
    assert.deepEqual(again.ready(alternate), [0]);
    assert.equal(again.list(m, voices[1-m][1][0]), null);
  }
});

test('two tabs and playback share a paragraph; closing both stops new work, reopening fills the gaps', async t => {
  let finish;
  const {library, calls} = fixture(t, {upstream:n => n === 1 ? new Promise(r => {finish = r;}) : response()});
  const rows = library.list(1), control = new AbortController();
  const work = library.listen(rows, 1, control.signal, () => {});
  const another = new AbortController();
  const second = library.listen(rows, 1, another.signal, () => {});
  const foreground = library.get(rows[1]);
  assert.deepEqual(library.ready(rows), []);
  control.abort();
  another.abort();
  finish(response());
  await Promise.all([work, second, foreground]);
  assert.equal(calls.length, 1);
  assert.deepEqual(library.ready(rows), [1]);
  await library.listen(rows, 3, new AbortController().signal, () => {});
  assert.deepEqual(calls.map(x => x.text), [...'bdeac']);
  assert.deepEqual(library.ready(rows), [0,1,2,3,4]);
});

test('listeners see cumulative audio bytes before save, with one shared generation', async t => {
  let source;
  const stream = new ReadableStream({start(controller) { source = controller; }});
  const {library, calls} = fixture(t, {book:[{parts:[{s:'a'}]}],
    upstream:() => new Response(stream, {headers:{'Content-Type':'audio/mpeg'}})});
  const rows = library.list(1), events = [];
  const control = new AbortController();
  let received;
  const firstChunk = new Promise(resolve => {received = resolve;});
  const player = library.get(rows[0]);
  const work = library.listen(rows, 0, control.signal, event => {
    events.push(event);
    if (event.received) received();
  });
  source.enqueue(mp3.subarray(0, 1024));
  await firstChunk;
  assert.deepEqual(events, [{ready:[]}, {index:0, received:0}, {index:0, received:1024}]);
  assert.deepEqual(library.ready(rows), []);
  source.enqueue(mp3.subarray(1024));
  source.close();
  await Promise.all([work, player]);
  assert.equal(calls.length, 1);
  assert.deepEqual(events.slice(3), [{index:0, received:mp3.length}, {saved:0}, {done:true, ready:[0]}]);
});

test('only raw audio lengths drive fractional playback and queue progress', async t => {
  const {library} = fixture(t, {upstream:n => {
    const headers = {'Content-Type':'audio/mpeg', 'Content-Length':mp3.length};
    if (n === 2) headers['Content-Encoding'] = 'gzip';
    return new Response(mp3, {headers});
  }});
  const rows = library.list(1), events = [];
  const player = library.get(rows[0], (chunk,total) => assert.equal(total, mp3.length));
  await library.listen(rows, 0, new AbortController().signal, event => {
    if (event.received) events.push(event);
  });
  await player;
  assert.deepEqual(events[0], {index:0, received:mp3.length, total:mp3.length});
  assert.deepEqual(events[1], {index:1, received:mp3.length});
});

test('temporary failures back off; quota, key and space failures never loop', async t => {
  const {library, calls, waits} = fixture(t, {upstream:n => {
    if (n === 1) return new Response(null, {status:429, headers:{'Retry-After':'17'}});
    if (n === 2) throw TypeError('offline');
    if (n === 4) return new Response(null, {status:402});
    return response();
  }});
  const events = [];
  await library.listen(library.list(0), 0, new AbortController().signal, e => events.push(e));
  assert.deepEqual(waits, [17000, 3000]);
  assert.deepEqual(calls.map(x => x.text), [...'aaab']);
  assert.equal(events.at(-1).error, 402);
  for (const [opts, status] of [[{key:() => ''},401], [{hasSpace:() => false},507]]) {
    const x = fixture(t, opts);
    assert.equal(x.library.blocked(), status);
    await x.library.listen(x.library.list(0), 0, new AbortController().signal, e => events.push(e));
    assert.equal(events.at(-1).error, status);
    assert.equal(x.calls.length, 0);
  }
});

test('internal eight-per-minute limit waits and continues instead of dropping a paragraph', async t => {
  let clock = 0;
  const {library, calls} = fixture(t, {book:[{parts:[...'abcdefghijkl'].map(s => ({s}))}], now:() => clock,
    sleep:async n => {clock += n;}});
  await library.listen(library.list(0), 0, new AbortController().signal, () => {});
  assert.equal(calls.length, 12);
  assert.equal(clock, 60020);
});

test('MiniMax split SSE and final full copy never double the MP3; reject incomplete data', async () => {
  const emitted = [];
  const data = 'data: {"data":{"status":1,"audio":"ffab"}}\r\ndata: {"data":{"status":2,"audio":"ffab"}}';
  const bytes = Buffer.from(data);
  const final = await parse([bytes.subarray(0,13), bytes.subarray(13)], b => emitted.push(b));
  assert.deepEqual(Buffer.concat(emitted), final);
  await assert.rejects(parse([bytes.subarray(0,data.indexOf('\n') + 1)], () => {}), {status:502});
});

test('loopback stream exposes only supported voices, progress is free, abort stops next dispatch', async t => {
  let finish, started;
  const first = new Promise(r => {started = r;});
  const {library, calls} = fixture(t, {upstream:() => new Promise(r => {finish = r; started();})});
  const server = http.createServer();
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(() => {server.closeAllConnections(); server.close();});
  const address = 'http://127.0.0.1:' + server.address().port;
  server.on('request', createReader({library, address}));
  const post = (p, signal, origin = address) => fetch(address + p, {method:'POST', signal, headers:{Origin:origin, 'X-Reader':'how-agentic'}});
  const suffix = '/0/0/0/' + voices[0][1][0];
  assert.equal((await post('/listen' + suffix, undefined, 'https://invalid.example')).status,403);
  assert.equal((await post('/listen' + suffix + 'bad')).status,404);
  assert.equal((await post('/cached' + suffix)).status,404);
  assert.deepEqual(await (await post('/progress' + suffix)).json(), {ready:[], blocked:0});
  assert.equal(calls.length, 0);
  const control = new AbortController();
  const closed = new Promise(resolve => server.once('request', (req,res) => res.on('close', resolve)));
  const stream = await post('/listen' + suffix, control.signal);
  assert.equal(stream.status,200);
  await first;
  control.abort();
  await closed;
  finish(response());
  const r = await post('/tts' + suffix);
  assert.equal(r.headers.get('x-cache'),'HIT');
  assert.deepEqual(Buffer.from(await r.arrayBuffer()), mp3);
  assert.equal(calls.length,1);
});
