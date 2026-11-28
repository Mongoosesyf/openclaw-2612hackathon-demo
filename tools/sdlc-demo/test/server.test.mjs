import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { request } from 'node:http';
import { setImmediate } from 'node:timers/promises';
import { createDemoServer } from '../server.mjs';

let server;
let base;
before(async () => {
  server = createDemoServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  await new Promise((resolve) => server.close(resolve));
});
const post = (path, data, headers = {}) => fetch(base + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(data) });

test('HTTP sample is synthetic and real process endpoint sanitizes it', async () => {
  const sample = await (await fetch(base + '/api/sample')).json();
  assert.ok(sample.every((item) => item.id.startsWith('synthetic-')));
  const response = await post('/api/process', { rows: sample });
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.equal(result.summary.total, 8);
  assert.equal(result.summary.duplicates, 1);
  assert.equal(result.summary.redactions, 10);
  assert.ok(!JSON.stringify(result).includes('@example.invalid'));
  assert.ok(!JSON.stringify(result).includes('fake-synthetic-'));
});
test('HTTP preserves Chinese text split across UTF-8 transport chunks', async () => {
  const message = '超时反馈';
  const body = Buffer.from(JSON.stringify({ rows: [{ id: 'synthetic-unicode', result: { message } }] }));
  const split = body.indexOf(Buffer.from('超')) + 1;
  const response = await new Promise((resolve, reject) => {
    const req = request(base + '/api/process', { method: 'POST', headers: { 'Content-Type': 'application/json', 'Content-Length': body.length } }, (res) => {
      let output = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => { output += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, data: JSON.parse(output) }));
    });
    req.on('error', reject);
    req.write(body.subarray(0, split), async () => {
      await setImmediate();
      req.end(body.subarray(split));
    });
  });
  assert.equal(response.status, 200);
  assert.equal(response.data.items[0].result.message, message);
  assert.deepEqual(response.data.items[0].tags, ['stability']);
  assert.equal(response.data.items[0].severity, 'P1');
});
test('HTTP state provides real specs and pending remote evidence', async () => {
  const state = await (await fetch(base + '/api/state')).json();
  assert.equal(state.spec.asserts.length, 15);
  assert.equal(state.spec.asserts[2].id, 'INTERNATIONAL-PHONE');
  assert.ok(Array.isArray(state.events));
  assert.ok(Object.hasOwn(state.reports, 'ci'));
  assert.ok(Object.hasOwn(state.reports, 'pushed'));
  assert.ok(Object.hasOwn(state.reports, 'pullRequest'));
});
test('HTTP rejects cross-site commands without executing them', async () => {
  const response = await post('/api/action', { action: 'verify' }, { Origin: 'https://untrusted.invalid' });
  assert.equal(response.status, 403);
});
test('HTTP rejects non-JSON writes', async () => {
  const response = await post('/api/action', { action: 'verify' }, { 'Content-Type': 'text/plain' });
  assert.equal(response.status, 415);
});
test('HTTP cannot publish, merge or run arbitrary commands', async () => {
  for (const action of ['publish', 'merge', 'exec', 'reset']) assert.equal((await post('/api/action', { action })).status, 400);
});
test('HTTP operator actions require the exact local origin and opt-in', async () => {
  assert.equal((await post('/api/action', { action: 'commit-pr', confirm: true })).status, 403);
  for (const action of ['develop-task', 'commit-local', 'push-branch', 'open-pr']) {
    assert.equal((await post('/api/action', { action, confirm: true })).status, 403);
  }
  const denied = await post('/api/action', { action: 'preview' }, { Origin: base });
  assert.equal(denied.status, 400);
  assert.match((await denied.json()).error, /SDLC_OPERATOR=1/);
});
test('HTTP rejects malformed batches with no raw values in errors', async () => {
  const response = await post('/api/process', { rows: [{ id: 'synthetic-sensitive-marker', result: null, extra: 'synthetic-sensitive-marker' }] });
  assert.equal(response.status, 400);
  assert.ok(!(await response.text()).includes('synthetic-sensitive-marker'));
});
test('HTTP empty batch and malformed JSON edge cases are explicit', async () => {
  assert.equal((await post('/api/process', { rows: [] })).status, 200);
  const response = await fetch(base + '/api/process', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{bad input' });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: 'JSON 格式不正确。' });
});
test('HTTP artifact allowlist prevents local file reads', async () => {
  assert.equal((await fetch(base + '/api/artifact?name=../../.git/config')).status, 400);
  assert.equal((await fetch(base + '/api/artifact?name=server.mjs')).status, 400);
});
test('HTTP rejects oversized requests', async () => {
  assert.equal((await post('/api/process', { rows: [{ id: 'synthetic-large', result: 'x'.repeat(270000) }] })).status, 413);
});
test('HTTP page includes security headers and a dashboard', async () => {
  const response = await fetch(base + '/');
  assert.equal(response.status, 200);
  assert.equal(response.headers.get('x-content-type-options'), 'nosniff');
  assert.ok(response.headers.get('content-security-policy').includes("frame-ancestors 'none'"));
  assert.ok((await response.text()).includes('SDLC'));
});
