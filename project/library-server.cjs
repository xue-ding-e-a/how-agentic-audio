'use strict';

// Standalone, loopback-only companion to the recorded reader. No synthesis or API keys.
const fs = require('node:fs/promises');
const path = require('node:path');
const http = require('node:http');
const https = require('node:https');
const dns = require('node:dns/promises');
const net = require('node:net');
const zlib = require('node:zlib');
const {promisify} = require('node:util');
const {pipeline} = require('node:stream/promises');

const ROOT = path.resolve(__dirname, '..');
const HOST = '127.0.0.1';
const PORT = 17630;
const MAX_BODY = 8192;
const MAX_PAGE = 4 * 1024 * 1024;
const MARKER = '<meta name="library-server" content="local">';

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

const mediaTypes = {
  '.html': 'text/html; charset=utf-8', '.mp3': 'audio/mpeg',
  '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png',
  '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml', '.avif': 'image/avif',
  '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.icc': 'application/vnd.iccprofile',
  '.ttf': 'font/ttf', '.otf': 'font/otf', '.woff': 'font/woff', '.woff2': 'font/woff2',
  '.bcmap': 'application/octet-stream', '.pfb': 'application/x-font-type1', '.gz': 'application/gzip',
};

function assetPath(route) {
  if (route === '/' || route === '/index.html') return 'index.html';
  if (/^\/(?:0-0-[01]|1-0-0)\.mp3$/.test(route) ||
      /^\/audio\/[a-f0-9]{20}\.mp3$/.test(route) ||
      /^\/library-vendor\/ocr\/(?:chi_sim|eng)\.traineddata\.gz$/.test(route) ||
      /^\/book-art\/[a-f0-9]{8}\.(?:png|jpe?g|webp|svg|gif|avif)$/.test(route) ||
      /^\/library-vendor\/(?:[a-zA-Z0-9_@+-][a-zA-Z0-9_@+.\-]*\/)*[a-zA-Z0-9_@+-][a-zA-Z0-9_@+.\-]*\.(?:m?js|css|wasm|icc|ttf|otf|woff2?|bcmap|pfb)$/.test(route)) {
    return route.slice(1);
  }
  throw new RequestError(404, '资源不存在。');
}

// Native audio players use a single byte range to seek, including suffix ranges.
function audioRange(header, size) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header);
  if (!m || (!m[1] && !m[2])) return null;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(size - 1, Number(m[2])) : size - 1;
  return start <= end ? {start, end} : null;
}

async function serveAsset(req, res, route) {
  const asset = assetPath(route);
  const filename = path.join(ROOT, asset);
  // Disallow symlinks, including an entire asset directory linked outside the site.
  if (await fs.realpath(filename) !== filename) throw new RequestError(404, '资源不存在。');
  const ext = path.extname(filename);
  const headers = {'Content-Type': mediaTypes[ext]};
  if (asset === 'index.html') {
    const source = await fs.readFile(filename, 'utf8');
    const html = source.replace('<meta charset="utf-8">', '$&' + MARKER);
    res.writeHead(200, {...headers, 'Content-Length': Buffer.byteLength(html)});
    return res.end(req.method === 'HEAD' ? undefined : html);
  }
  if (ext === '.svg') headers['Content-Security-Policy'] = "sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:";
  const stat = await fs.stat(filename);
  if (!stat.isFile()) throw new RequestError(404, '资源不存在。');
  let range;
  if (ext === '.mp3') {
    headers['Accept-Ranges'] = 'bytes';
    if (req.headers.range && req.method === 'GET') {
      range = audioRange(req.headers.range, stat.size);
      if (!range) {
        res.writeHead(416, {'Content-Range': `bytes */${stat.size}`});
        return res.end();
      }
      headers['Content-Range'] = `bytes ${range.start}-${range.end}/${stat.size}`;
    }
  }
  headers['Content-Length'] = range ? range.end - range.start + 1 : stat.size;
  res.writeHead(range ? 206 : 200, headers);
  if (req.method === 'HEAD') return res.end();
  await pipeline((await fs.open(filename, 'r')).createReadStream(range), res);
}

// Deny non-public, documentation, benchmarking, transition and platform addresses.
// Only global-unicast IPv6 is eligible; in particular no mapped IPv4 or NAT64.
const excluded = new net.BlockList();
for (const cidr of [
  '0.0.0.0/8', '10.0.0.0/8', '100.64.0.0/10', '127.0.0.0/8', '169.254.0.0/16',
  '168.63.129.16/32', '172.16.0.0/12', '192.0.0.0/24', '192.0.2.0/24', '192.88.99.0/24',
  '192.168.0.0/16', '198.18.0.0/15', '198.51.100.0/24', '203.0.113.0/24', '224.0.0.0/3',
  '2001::/23', '2001:db8::/32', '2002::/16', '3fff::/20',
]) {
  const [ip, prefix] = cidr.split('/');
  excluded.addSubnet(ip, Number(prefix), ip.includes(':') ? 'ipv6' : 'ipv4');
}

function publicAddress(ip) {
  if (net.isIPv4(ip)) return !excluded.check(ip, 'ipv4');
  return net.isIPv6(ip) && /^[23][a-f0-9]{3}:/i.test(ip) && !ip.includes('%') && !excluded.check(ip, 'ipv6');
}

function requirePublic(ip) {
  if (!publicAddress(ip)) throw new RequestError(403, '仅支持公网网页，不能访问本机、内网或保留地址。');
}

function pageURL(input, base) {
  if (typeof input !== 'string' || !input.trim() || input.length > 4096) throw new RequestError(400, '请提供有效的网页地址。');
  let url;
  try { url = new URL(input, base); }
  catch { throw new RequestError(400, '网页地址格式不正确。'); }
  if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || url.port) {
    throw new RequestError(400, '仅支持不含登录信息、使用默认端口的 HTTP 或 HTTPS 网页。');
  }
  // WHATWG URL canonicalizes decimal, octal and hexadecimal IPv4 literals.
  const host = url.hostname.replace(/^\[|\]$/g, '').replace(/\.$/, '');
  if (net.isIP(host)) requirePublic(host);
  else if (!host.includes('.') || /\.(?:localhost|local|internal|lan|home\.arpa)$/.test(host)) {
    throw new RequestError(403, '请使用公网域名。');
  }
  url.hash = '';
  return url;
}

// Supply the validated IP directly to the socket. No second DNS lookup, connection
// pool, proxy, or custom Host header; HTTPS still verifies the original DNS name.
function publicLookup(host, options, callback) {
  dns.lookup(host, {all: true}).then(records => {
    if (!records.length) throw new RequestError(502, '无法解析网页域名。');
    for (const {address} of records) requirePublic(address);
    return records.find(record => record.family === 4) || records[0];
  }).then(record => {
    if (options.all) callback(null, [record]);
    else callback(null, record.address, record.family);
  }, callback);
}

function requestPage(url, signal) {
  return new Promise((resolve, reject) => {
    const transport = url.protocol === 'https:' ? https : http;
    transport.get(url, {
      agent: false, autoSelectFamily: false, lookup: publicLookup, signal, rejectUnauthorized: true,
      headers: {Accept: 'text/html, application/xhtml+xml', 'Accept-Encoding': 'gzip, deflate, br', 'User-Agent': 'LocalReader/1.0'},
    }, resolve).once('error', reject);
  });
}

async function readLimited(stream, limit) {
  if (Number(stream.headers['content-length']) > limit) throw new RequestError(413, '内容过大，无法导入。');
  let size = 0;
  const chunks = [];
  // Keep the inbound socket available to send a JSON error on oversized chunked POSTs.
  for await (const chunk of stream.iterator({destroyOnReturn: false})) {
    size += chunk.length;
    if (size > limit) throw new RequestError(413, '内容过大，无法导入。');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}

async function readPage(response) {
  const type = response.headers['content-type'] || '';
  if (!/^(?:text\/html|application\/xhtml\+xml)\s*(?:;|$)/i.test(type)) {
    throw new RequestError(415, '链接不是 HTML 网页，请使用正文页面地址。');
  }
  let bytes = await readLimited(response, MAX_PAGE);
  const encoding = response.headers['content-encoding']?.trim().toLowerCase();
  if (encoding && encoding !== 'identity') {
    const decompress = {gzip: zlib.gunzip, deflate: zlib.inflate, br: zlib.brotliDecompress};
    if (!Object.hasOwn(decompress, encoding)) throw new RequestError(415, '不支持此网页的压缩格式。');
    try {
      bytes = await promisify(decompress[encoding])(bytes, {maxOutputLength: MAX_PAGE});
    } catch (err) {
      if (err.code === 'ERR_BUFFER_TOO_LARGE') throw new RequestError(413, '网页解压后过大，无法导入。');
      throw err;
    }
  }
  const charset = /\bcharset\s*=\s*["']?([\w.:-]+)/i;
  const head = bytes.subarray(0, 4096).toString('latin1');
  const bom = head.startsWith('\xef\xbb\xbf') ? 'utf-8' : head.startsWith('\xff\xfe') ? 'utf-16le' : head.startsWith('\xfe\xff') ? 'utf-16be' : '';
  const label = bom || type.match(charset)?.[1] || head.match(/<meta\b[^>]*\bcharset\s*=\s*["']?([\w.:-]+)/i)?.[1];
  if (label) {
    try { return new TextDecoder(/^(gb2312|gbk|cp936)$/i.test(label) ? 'gb18030' : label).decode(bytes); }
    catch { throw new RequestError(415, '不支持此网页的字符编码。'); }
  }
  try { return new TextDecoder('utf-8', {fatal: true}).decode(bytes); }
  catch { return new TextDecoder('gb18030').decode(bytes); }
}

async function importPage(input, signal) {
  let url = pageURL(input);
  for (let hops = 0; hops <= 5; hops++) {
    const response = await requestPage(url, signal);
    try {
      if ([301, 302, 303, 307, 308].includes(response.statusCode)) {
        url = pageURL(response.headers.location, url);
        continue;
      }
      if (response.statusCode < 200 || response.statusCode >= 300) {
        throw new RequestError(502, `网站返回 HTTP ${response.statusCode}，无法读取正文。`);
      }
      const html = await readPage(response);
      signal.throwIfAborted();
      return {html, url: url.href};
    } finally {
      response.destroy();
    }
  }
  throw new RequestError(502, '网页跳转次数过多。');
}

function json(res, status, value) {
  res.writeHead(status, {'Content-Type': 'application/json; charset=utf-8'});
  res.end(JSON.stringify(value));
}

async function handleImport(req, res, origin) {
  if (req.method !== 'POST') throw new RequestError(405, '请使用 POST。');
  if (req.headers.origin !== origin) throw new RequestError(403, '仅接受本机书架的同源请求。');
  if (req.headersDistinct['content-type']?.length !== 1 || !/^application\/json\s*(?:;|$)/i.test(req.headers['content-type'])) {
    throw new RequestError(415, '请使用 application/json。');
  }
  const body = await readLimited(req, MAX_BODY);
  let input;
  try { input = JSON.parse(body.toString('utf8')); }
  catch { throw new RequestError(400, 'JSON 格式不正确。'); }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  res.once('close', () => controller.abort());
  try {
    json(res, 200, await importPage(input?.url, controller.signal));
  } catch (err) {
    if (controller.signal.aborted) throw new RequestError(504, '读取网页超时，请稍后重试。');
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

function createServer() {
  return http.createServer({requestTimeout: 15_000, headersTimeout: 10_000}, async (req, res) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    res.setHeader('Cache-Control', 'no-store');
    const host = `${HOST}:${req.socket.localPort}`;
    const route = req.url.split('?', 1)[0];
    try {
      if (req.headersDistinct.host?.length !== 1 || req.headers.host !== host) throw new RequestError(403, '请通过本机地址打开书架。');
      if (route === '/api/import-url') return await handleImport(req, res, `http://${host}`);
      if (req.method !== 'GET' && req.method !== 'HEAD') throw new RequestError(405, '不支持此请求方式。');
      await serveAsset(req, res, route);
    } catch (err) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      if (!req.complete) res.setHeader('Connection', 'close');
      if (err instanceof RequestError) return json(res, err.status, {error: err.message});
      if (route === '/api/import-url') return json(res, 502, {error: '无法读取此网页，请检查网址和网络。'});
      json(res, 404, {error: '资源不存在。'});
    }
  });
}

module.exports = {createServer};
if (require.main === module) {
  createServer().listen(PORT, HOST, () => console.log(`本机书架：http://${HOST}:${PORT}/`));
}
