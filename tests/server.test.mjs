import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request } from 'node:http';
import { once } from 'node:events';
import { createLocalServer } from '../server.mjs';

async function listen(server, t) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return `http://127.0.0.1:${server.address().port}`;
}

test('local wrapper rejects other hosts and origins and exposes only the two exhibits', async t => {
  const base = await listen(createLocalServer({ testingPort: 9, feedbackPort: 9, home: '<h1>Local Qoder</h1>' }), t);
  assert.equal((await fetch(base)).status, 200);
  assert.match(await (await fetch(base)).text(), /Local Qoder/);
  assert.equal((await fetch(base, { method: 'POST' })).status, 405);
  assert.equal((await fetch(base + '/server.mjs')).status, 404);
  assert.equal((await fetch(base + '/workbench-api/delivery/api')).status, 404);
  assert.equal((await fetch(base, { headers: { Origin: 'https://other.invalid' } })).status, 403);
  assert.equal((await fetch(base, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  const status = await new Promise((resolve, reject) => {
    const req = request(base, { headers: { Host: 'other.invalid' } }, res => { res.resume(); resolve(res.statusCode); });
    req.on('error', reject); req.end();
  });
  assert.equal(status, 403);
  const redirect = await fetch(base + '/testing', { redirect: 'manual' });
  assert.equal(redirect.status, 302);
  assert.equal(redirect.headers.get('location'), '/testing/');
});

test('local proxy preserves requests and streams while dropping browser credentials', async t => {
  const upstream = createServer(async (req, res) => {
    assert.equal(req.headers.authorization, undefined);
    assert.equal(req.headers.cookie, undefined);
    assert.equal(req.headers.origin, `http://${req.headers.host}`);
    if (req.url === '/api/events') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('event: update\ndata: {"state":"running"}\n\n');
      return;
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ method: req.method, path: req.url, body: Buffer.concat(chunks).toString() }));
  });
  await listen(upstream, t);
  const base = await listen(createLocalServer({ testingPort: upstream.address().port, feedbackPort: upstream.address().port, home: '' }), t);
  for (const app of ['testing', 'monitor']) {
    const response = await fetch(`${base}/${app}/api/runs`, {
      method: 'POST', headers: { Origin: base, Cookie: 'fixture-only', Authorization: 'fixture-only', 'Content-Type': 'application/json' }, body: '{"prompt":"测试"}',
    });
    assert.deepEqual(await response.json(), { method: 'POST', path: '/api/runs', body: '{"prompt":"测试"}' });
  }
  const response = await fetch(base + '/testing/api/events', { headers: { Origin: base } });
  assert.match(response.headers.get('content-type'), /text\/event-stream/);
  const reader = response.body.getReader();
  const { value } = await reader.read();
  assert.match(new TextDecoder().decode(value), /"state":"running"/);
  await reader.cancel();
});
