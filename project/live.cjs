const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { createLibrary, parse, save } = require('./listening.cjs');
const read = f => fs.readFileSync(path.join(__dirname, f), 'utf8');
const pages = read('pages-url.txt').trim();
const origin = new URL(pages).origin;
const home = 'http://127.0.0.1:17629';

function createReader({ library, phone, address = home }) {
  return async function serve(req, res) {
    const url = req.url;
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    const end = (code, data) => { res.writeHead(code); res.end(data); };
    if (req.headers.host !== new URL(address).host) return end(403);
    // Settings deliberately do not inherit the reader's cross-origin policy.
    if (phone && (url === '/setup' || url === '/setup/key')) return phone.handle(req, res);
    if (req.method === 'GET' && url === '/') {
      res.setHeader('Content-Type', 'text/html;charset=utf-8');
      return end(200, read('pages/index.html'));
    }
    const art = /^\/book-art\/([0-9a-f]{8}\.(svg|png|jpg))$/.exec(url);
    if (req.method === 'GET' && art) {
      const file = path.join(__dirname, '../book-art', art[1]);
      if (!fs.existsSync(file)) return end(404);
      res.setHeader('Content-Type', {svg:'image/svg+xml',png:'image/png',jpg:'image/jpeg'}[art[2]]);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return end(200, fs.readFileSync(file));
    }
    if (req.method === 'GET' && /^\/[01]-0-[01]\.mp3$/.test(url) && fs.existsSync(path.join(__dirname, 'pages', url))) {
      res.setHeader('Content-Type', 'audio/mpeg');
      return end(200, fs.readFileSync(path.join(__dirname, 'pages', url)));
    }
    if (![origin, address].includes(req.headers.origin)) return end(403);
    res.setHeader('Access-Control-Allow-Origin', req.headers.origin);
    res.setHeader('Access-Control-Allow-Headers', 'X-Reader');
    res.setHeader('Access-Control-Allow-Methods', 'POST');
    res.setHeader('Access-Control-Expose-Headers', 'X-Cache, Retry-After');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
    if (req.method === 'OPTIONS') return end(204);
    if (req.method !== 'POST' || req.headers['x-reader'] !== 'how-agentic') return end(403);
    // The optional last component keeps the original /tts/m/c/p reader working.
    const match = url.match(/^\/(tts|cached|progress|listen)\/([01])\/(\d{1,2})\/(\d{1,3})(?:\/([A-Za-z0-9_-]{1,60}))?$/);
    if (!match) return end(404);
    const [, op, m, c, p, voice] = match;
    const rows = library.list(+m, voice);
    const t = rows?.find(x => x.c === +c && x.p === +p);
    if (!t) return end(404);
    try {
      if (op === 'progress') {
        res.setHeader('Content-Type', 'application/json');
        return end(200, JSON.stringify({ ready:library.ready(rows), blocked:library.blocked() }));
      }
      if (op === 'listen') {
        res.writeHead(200, { 'Content-Type':'application/x-ndjson', 'Cache-Control':'no-store, no-transform' });
        const controller = new AbortController();
        const send = event => { if (!res.destroyed) res.write(JSON.stringify(event) + '\n'); };
        const pulse = setInterval(() => send({}), 15000);
        res.on('close', () => { controller.abort(); clearInterval(pulse); });
        try {
          await library.listen(rows, t.index, controller.signal, send);
          res.end();
        } finally { clearInterval(pulse); }
        return;
      }
      if (op === 'cached' && !t.sample && !fs.existsSync(t.file)) return end(404);
      const file = await library.get(t, (bytes, total) => {
        if (res.destroyed) return;
        if (!res.headersSent) {
          if (total) res.setHeader('Content-Length', total);
          res.writeHead(200, { 'Content-Type':'audio/mpeg', 'X-Cache':'MISS' });
        }
        res.write(bytes);
      });
      if (res.destroyed) return;
      if (res.headersSent) return res.end();
      const data = fs.readFileSync(file);
      res.writeHead(200, { 'Content-Type':'audio/mpeg', 'X-Cache':'HIT' });
      res.end(data);
    } catch (error) {
      if (res.destroyed) return;
      if (res.headersSent) return res.destroy();
      if (error.wait) res.setHeader('Retry-After', Math.ceil(error.wait / 1000));
      end(error.status || 502);
    }
  };
}

function start() {
  const phone = process.argv.includes('--phone') ? require('./phone-settings.cjs')(home, pages) : null;
  const book = JSON.parse(read('pages/index.html').split(' book=')[1].split(';\nlet c=')[0]);
  const library = createLibrary({ book, key:() => phone ? phone.key() : process.env.AIPROXY_API_KEY?.trim() });
  if (process.argv.includes('--import')) {
    return (async () => {
      const first = m => library.list(m).find(t => t.c === 1 && !t.p).file;
      save(first(0), await parse(fs.createReadStream(path.join(__dirname, 'probe.bin')), () => {}));
      save(first(1), fs.readFileSync(path.join(__dirname, 'eleven.bin')));
      console.log('saved both');
    })();
  }
  return http.createServer(createReader({ library, phone })).listen(17629, '127.0.0.1', () => {
    console.log(phone ? '手机 AI 设置：' + home + '/setup' : 'ready');
  });
}
if (require.main === module) start();
module.exports = { createReader, start };
