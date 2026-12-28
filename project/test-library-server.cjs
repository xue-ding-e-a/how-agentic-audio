'use strict';

const {test, before, after} = require('node:test');
const assert = require('node:assert/strict');
const {once, EventEmitter} = require('node:events');
const {Readable} = require('node:stream');
const {gzipSync} = require('node:zlib');
const {readFile} = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns/promises');
const {createServer} = require('./library-server.cjs');

const server = createServer();
let origin;
before(async () => {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());

// Use a raw request target so the client won't normalize traversal or replace Host.
function local(route, {method = 'GET', headers, body} = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(origin, {path: route, method, headers, agent: false}, async res => {
      try {
        const chunks = [];
        for await (const chunk of res) chunks.push(chunk);
        resolve({status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks)});
      } catch (err) { reject(err); }
    });
    req.on('error', reject);
    req.end(body);
  });
}

function post(url, headers = {}) {
  return local('/api/import-url', {
    method: 'POST', body: JSON.stringify({url}),
    headers: {Origin: origin, 'Content-Type': 'application/json; charset=utf-8', ...headers},
  });
}

function error(res, status) {
  assert.equal(res.status, status, res.body.toString().slice(0, 150));
  assert.match(res.headers['content-type'], /^application\/json/);
  assert.equal(res.headers['access-control-allow-origin'], undefined);
  assert.match(JSON.parse(res.body).error, /[\u4e00-\u9fff]/);
}

test('本机首页插入标记，不改变静态站，HEAD 报告正确字节数', async () => {
  const src = await readFile(path.resolve(__dirname, '..', 'index.html'), 'utf8');
  const marker = '<meta name="library-server" content="local">';
  assert.ok(!src.includes(marker));
  const res = await local('/?v=1');
  assert.equal(res.status, 200);
  assert.match(res.headers['content-type'], /^text\/html/);
  const html = res.body.toString();
  assert.ok(html.includes('<meta charset="utf-8">' + marker));
  assert.ok(html.replace(marker, '') === src);
  const head = await local('/index.html', {method: 'HEAD'});
  assert.equal(head.status, 200);
  assert.equal(Number(head.headers['content-length']), res.body.length);
  assert.equal(head.body.length, 0);
});

test('仅提供书架录音、插图、解析依赖；支持单段 MP3 定位', async () => {
  for (const [route, type] of Object.entries({
    '/0-0-0.mp3': 'audio/mpeg', '/0-0-1.mp3': 'audio/mpeg', '/1-0-0.mp3': 'audio/mpeg',
    '/audio/eb5681e502fe6939d3ed.mp3': 'audio/mpeg',
    '/book-art/22ed0f9f.svg': 'image/svg+xml', '/book-art/7b39887f.png': 'image/png',
    '/library-vendor/pdf.worker.min.mjs': 'text/javascript',
    '/library-vendor/ocr/library-ocr.js': 'text/javascript',
    '/library-vendor/ocr/tesseract-core-simd-lstm.wasm': 'application/wasm',
    '/library-vendor/ocr/chi_sim.traineddata.gz': 'application/gzip',
    '/library-vendor/ocr/eng.traineddata.gz': 'application/gzip',
    '/library-vendor/wasm/openjpeg_nowasm_fallback.js': 'text/javascript',
    '/library-vendor/cmaps/Adobe-GB1-UCS2.bcmap': 'application/octet-stream',
    '/library-vendor/standard_fonts/FoxitFixed.pfb': 'application/x-font-type1',
    '/library-vendor/standard_fonts/LiberationSans-Regular.ttf': 'font/ttf',
    '/library-vendor/wasm/qcms_bg.wasm': 'application/wasm',
    '/library-vendor/iccs/CGATS001Compat-v2-micro.icc': 'application/vnd.iccprofile',
  })) {
    const res = await local(route, {method: 'HEAD'});
    assert.equal(res.status, 200, route);
    assert.equal(res.headers['content-type'].split(';')[0], type, route);
    assert.ok(Number(res.headers['content-length']) > 0, route);
  }
  const media = await local('/0-0-0.mp3');
  const bytes = media.body;
  assert.equal(media.headers['accept-ranges'], 'bytes');
  const range = Range => local('/0-0-0.mp3', {headers: {Range}});
  const piece = await range('bytes=3-12');
  assert.equal(piece.status, 206);
  assert.equal(piece.headers['content-range'], `bytes 3-12/${bytes.length}`);
  assert.deepEqual(piece.body, bytes.subarray(3, 13));
  assert.deepEqual((await range('bytes=-3')).body, bytes.subarray(-3));
  assert.equal((await range(`bytes=${bytes.length}-`)).status, 416);
});

test('拒绝非本机 Host、跨域及非法路径、方法或请求体', async () => {
  for (const route of ['/project/api-key.cjs', '/.git/config', '/audio/file.mp3', '/9-9-9.mp3',
    '/library-vendor/../project/player.js', '/library-vendor/%2e%2e/project/player.js',
    '/library-vendor/LICENSE-pdfjs', '/library-vendor/.hidden.js', '//index.html']) {
    error(await local(route), 404);
  }
  error(await local('/', {headers: {Host: 'untrusted.example'}}), 403);
  error(await local('/', {method: 'POST'}), 405);
  error(await local('/api/import-url'), 405);
  error(await local('/api/import-url', {method: 'POST'}), 403);
  error(await post('', {Host: 'untrusted.example', Origin: 'http://untrusted.example'}), 403);
  error(await post('', {Origin: 'http://127.0.0.1:1'}), 403);
  error(await post('', {'Content-Type': 'text/plain'}), 415);
  error(await local('/api/import-url', {method: 'POST', headers: {Origin: origin, 'Content-Type': 'application/json'}, body: '{'}), 400);
  error(await post('x'.repeat(8192)), 413);
});

// Only the client-to-shelf connection is real. Stub both remote protocols and DNS,
// including the same lookup callback passed to Node's socket, with no external I/O.
function offline(t, reply, lookup = () => [{address: '8.8.8.8', family: 4}]) {
  const calls = [];
  t.mock.method(dns, 'lookup', async (host, opts) => lookup(host, opts));
  function get(url, options, onResponse) {
    const req = new EventEmitter();
    const call = {url: url.href, options};
    calls.push(call);
    options.lookup(url.hostname, {all: false}, (err, ip, family) => {
      if (err) return req.emit('error', err);
      call.ip = ip;
      call.family = family;
      const {status = 200, headers = {}, body = ''} = reply(call, calls.length);
      const response = Readable.from([Buffer.from(body)]);
      response.statusCode = status;
      response.headers = {'content-type': 'text/html', ...headers};
      onResponse(response);
    });
    return req;
  }
  for (const transport of [http, https]) t.mock.method(transport, 'get', get);
  return calls;
}

test('禁止非网页协议、凭据、非常规端口、内网、地址别名和 IPv6 过渡网段', async t => {
  const calls = offline(t, () => ({}));
  for (const url of [null, '', 'not a URL', 'file:///tmp/test', 'ftp://reader.example', 'https://user:pwd@reader.example', 'https://reader.example:9443']) {
    error(await post(url), 400);
  }
  for (const host of ['localhost', 'device.local', 'x.localhost.', '127.1', '2130706433', '0x7f000001', '0177.0.0.1',
    '0.0.0.0', '10.1.2.3', '100.64.1.2', '169.254.169.254', '172.16.2.3', '192.168.1.1', '198.18.0.1', '224.0.0.1',
    '[::1]', '[::ffff:127.0.0.1]', '[fe80::1]', '[fc00::1]', '[64:ff9b::7f00:1]', '[2002:7f00:1::1]', '[2001:db8::1]']) {
    error(await post(`http://${host}/`), 403);
  }
  assert.equal(calls.length, 0);
});

test('逐跳查验并绑定 DNS，拒绝域名重绑定和指向内网的跳转', async t => {
  let answers = 0;
  const calls = offline(t, ({url}) => ({status: 302, headers: {location: url.endsWith('/direct') ? 'http://127.0.0.1/' : '/next'}}),
    () => ++answers === 2 ? [{address: '8.8.8.8', family: 4}, {address: '::1', family: 6}] : [{address: '8.8.8.8', family: 4}]);
  error(await post('https://reader.example/start'), 403);
  assert.equal(answers, 2);
  assert.equal(calls[0].ip, '8.8.8.8');
  assert.equal(calls[1].ip, undefined);
  error(await post('http://reader.example/direct'), 403);
  assert.equal(calls.length, 3);
});

test('返回最终网页和地址，处理压缩与中文编码，不转发请求头或执行脚本', async t => {
  const gbk = Buffer.from('d6d0cec4', 'hex');
  const markup = '<meta charset="gb2312"><script>throw Error()</script>';
  const calls = offline(t, ({url}) => {
    if (url.endsWith('/start')) return {status: 301, headers: {location: 'https://book.example/chapter#intro'}};
    if (url.endsWith('/chapter')) return {headers: {'content-encoding': 'gzip'}, body: gzipSync(Buffer.concat([Buffer.from(markup), gbk]))};
    if (url.endsWith('/header')) return {headers: {'content-type': 'text/html; charset=gbk'}, body: gbk};
    return {body: '正文'};
  });
  const res = await post('http://reader.example/start', {Cookie: 'local=only', Authorization: 'Bearer local', 'X-Api-Key': 'test'});
  assert.equal(res.status, 200);
  assert.deepEqual(JSON.parse(res.body), {html: markup + '中文', url: 'https://book.example/chapter'});
  assert.equal(calls.length, 2);
  for (const {options} of calls) {
    assert.equal(options.agent, false);
    assert.equal(options.rejectUnauthorized, true);
    assert.deepEqual(Object.keys(options.headers).sort(), ['Accept', 'Accept-Encoding', 'User-Agent']);
  }
  assert.equal(JSON.parse((await post('https://book.example/header')).body).html, '中文');
  assert.equal(JSON.parse((await post('https://book.example/utf8')).body).html, '正文');
});

test('限制跳转、网页类型、原始大小和解压后大小', async t => {
  const big = Buffer.alloc(4 * 1024 * 1024 + 1);
  const calls = offline(t, ({url}) => {
    if (url.endsWith('/loop')) return {status: 302, headers: {location: '/loop'}};
    if (url.endsWith('/pdf')) return {headers: {'content-type': 'application/pdf'}};
    if (url.endsWith('/big')) return {body: big};
    if (url.endsWith('/compressed')) return {headers: {'content-encoding': 'gzip'}, body: gzipSync(big)};
    return {status: 403};
  });
  error(await post('https://reader.example/loop'), 502);
  assert.equal(calls.length, 6);
  error(await post('https://reader.example/pdf'), 415);
  error(await post('https://reader.example/big'), 413);
  error(await post('https://reader.example/compressed'), 413);
  error(await post('https://reader.example/paywall'), 502);
});
