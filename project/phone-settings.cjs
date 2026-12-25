const { randomBytes } = require('node:crypto');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');

module.exports = function phoneSettings(home, pagesUrl) {
  const template = readFileSync(join(__dirname, 'phone-settings.html'), 'utf8');
  const pages = new URL(pagesUrl);
  if (pages.protocol !== 'https:') throw Error('Expected HTTPS reader URL');
  let key = '';

  async function handle(req, res) {
    function end(status, body) {
      res.writeHead(status);
      res.end(body);
    }
    res.setHeader('Referrer-Policy', 'no-referrer');
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
    if (req.url === '/setup' && req.method === 'GET') {
      const nonce = randomBytes(18).toString('base64');
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
      res.setHeader('Content-Security-Policy', [
        "default-src 'none'", "connect-src 'self'", "frame-ancestors 'none'",
        "base-uri 'none'", "form-action 'none'", `style-src 'nonce-${nonce}'`,
        `script-src 'nonce-${nonce}'`
      ].join('; '));
      return end(200, template.replaceAll('__NONCE__', nonce)
        .replace('__PAGES__', () => pages.href.replaceAll('&', '&amp;'))
        .replace('__CONFIGURED__', String(Boolean(key))));
    }

    // No remote origin, including GitHub Pages, can manage the local credential.
    if (req.headers.origin !== home || req.headers['x-phone-settings'] !== '1') return end(403);
    if (req.url !== '/setup/key') return end(404);
    if (req.method === 'DELETE') {
      key = '';
      return end(204);
    }
    if (req.method !== 'POST') return end(405);
    if (req.headers['content-type'] !== 'text/plain') return end(415);
    let value = '';
    try {
      for await (const chunk of req) {
        if (value.length + chunk.length > 1024) return end(413);
        value += chunk.toString('utf8');
      }
    } catch {
      return end(400);
    }
    value = value.trim().replace(/^Bearer\s+/i, '');
    if (!/^[a-zA-Z0-9._-]{16,512}$/.test(value)) return end(400);
    key = value;
    return end(204);
  }

  return { handle, key: () => key };
};
