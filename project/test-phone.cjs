const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { once } = require('node:events');
const { Script } = require('node:vm');
const phoneSettings = require('./phone-settings.cjs');

test('手机密钥只在服务内存中，拒绝跨站设置和读取', async t => {
  const pages = 'https://xue-ding-e-a.github.io/how-agentic-audio/';
  const server = createServer((req, res) => settings.handle(req, res));
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => server.close());
  const home = 'http://127.0.0.1:' + server.address().port;
  const settings = phoneSettings(home, pages);
  const endpoint = home + '/setup/key';
  const headers = { Origin: home, 'X-Phone-Settings': '1', 'Content-Type': 'text/plain' };
  const key = 'dummy-phone-test-only';
  const change = (method, body, h = headers) => fetch(endpoint, { method, body, headers: h });
  const remote = { ...headers, Origin: new URL(pages).origin };

  assert.equal(settings.key(), '');
  for (const method of ['OPTIONS', 'POST', 'DELETE']) {
    const response = await change(method, undefined, remote);
    assert.equal(response.status, 403);
    assert.equal(response.headers.has('Access-Control-Allow-Origin'), false);
  }
  assert.equal((await change('POST', key, { Origin: home })).status, 403);
  assert.equal((await change('POST', 'Bearer ' + key)).status, 204);
  assert.equal((await change('POST', 'invalid')).status, 400);
  assert.equal((await change('POST', 'a'.repeat(1025))).status, 413);
  assert.equal(settings.key(), key);
  assert.equal((await change('GET')).status, 405);

  const response = await fetch(home + '/setup');
  const html = await response.text();
  assert.ok(html.includes(pages));
  assert.ok(!html.includes(key));
  assert.match(html, /showState\(true\)/);
  const [, nonce, script] = html.match(/<script nonce="([^"]+)">([\s\S]*?)<\/script>/);
  assert.ok(response.headers.get('Content-Security-Policy').includes(`script-src 'nonce-${nonce}'`));
  new Script(script);
  assert.equal(phoneSettings(home, pages).key(), '');
  assert.equal((await change('DELETE')).status, 204);
  assert.equal(settings.key(), '');
});
