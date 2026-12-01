import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer, request as httpRequest } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createApi, RunStore } from '../server/index.js';

test('local API only permits its own origin and ordinary preflight', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-tunnel-'));
  const store = new RunStore(root); await store.load();
  const server = createServer(createApi(store));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const origin = base;
    const catalog = await fetch(`${base}/api/modules`, { headers: { Origin: origin } });
    assert.equal(catalog.status, 200);
    assert.equal(catalog.headers.get('access-control-allow-origin'), origin);
    const preflight = await fetch(`${base}/api/runs`, { method: 'OPTIONS', headers: { Origin: origin, 'Access-Control-Request-Method': 'POST', 'Access-Control-Request-Headers': 'content-type', 'Access-Control-Request-Private-Network': 'true' } });
    assert.equal(preflight.status, 204);
    assert.equal(preflight.headers.get('access-control-allow-private-network'), null);
    const denied = await fetch(`${base}/api/modules`, { headers: { Origin: 'https://untrusted.invalid' } });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get('access-control-allow-origin'), null);
    const malformed = await fetch(`${base}/api/runs`, { method: 'POST', headers: { Origin: origin, 'Content-Type': 'application/json' }, body: '{}' });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.headers.get('access-control-allow-origin'), origin);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await store.close(); await rm(root, { recursive: true, force: true }); }
});

test('local API validates requests, protects origin and returns clear errors', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-api-'));
  const store = new RunStore(root); await store.load();
  const server = createServer(createApi(store));
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  const address = server.address(); assert(address && typeof address === 'object');
  const base = `http://127.0.0.1:${address.port}`;
  try {
    const catalog = await fetch(`${base}/api/modules`); assert.equal(catalog.status, 200);
    assert((await catalog.json() as { id: string }[]).some(module => module.id === 'write-spec'));
    const denied = await fetch(`${base}/api/runs`, { method: 'POST', headers: { Origin: 'https://untrusted.invalid', 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(denied.status, 403);
    const wrongHostStatus = await new Promise<number | undefined>((resolve, reject) => {
      const request = httpRequest(`${base}/api/modules`, { headers: { Host: 'untrusted.invalid' } }, response => { response.resume(); resolve(response.statusCode); });
      request.on('error', reject); request.end();
    }); assert.equal(wrongHostStatus, 403);
    const bad = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{' }); assert.equal(bad.status, 400);
    const empty = await fetch(`${base}/api/runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ moduleId: 'tools', assertionIds: [], customAssertions: [] }) }); assert.equal(empty.status, 400);
    assert.equal((await fetch(`${base}/api/runs/missing`)).status, 404);
    assert.equal((await fetch(`${base}/api/runs/missing/report`)).status, 404);
    assert.equal((await fetch(`${base}/api/runs/missing/events`)).status, 404);
    assert.equal((await fetch(`${base}/api/runs/missing/cancel`, { method: 'POST' })).status, 404);
    assert.deepEqual(await (await fetch(`${base}/api/runs`)).json(), []);
    assert.equal((await fetch(`${base}/unit5/api/environment`)).status, 404);
    assert.equal((await fetch(`${base}/api/modules`, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status, 403);
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); await rm(root, { recursive: true, force: true }); }
});
