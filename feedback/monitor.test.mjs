import assert from 'node:assert/strict';
import { fork, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { request } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { makeFixtures } from './fixtures.mjs';
import { cliChat, cliRunner, createMonitorServer, loadCases, loadSamples, parseResults, readCliStream, resolveCli } from './server.mjs';

const root = fileURLToPath(new URL('.', import.meta.url));
const fixtures = makeFixtures();
const cases = new Map(fixtures.map(item => [item.id, item]));
const sample = fixtures[0];
const finding = {
  id: sample.id, kind: 'CODE_DEFECT', area: 'CLI', tags: ['重复调用'],
  conclusion: '重试后重复完成，需核查请求标识。', summary: '重试后重复完成',
  timeline: [{ line: 'L3', detail: '请求事件' }, { line: 'L2', detail: '会话事件' }, { line: 'L9', detail: '非法引用' }],
  rootCause: { status: 'hypothesis', analysis: '需核对请求与重试关联。', evidence: ['L2', 'L3', 'L9'] },
  repro: ['运行并行读取'], fix: ['在重试时复用请求标识。'], missing: [],
};
const transport = rows => JSON.stringify({ result: JSON.stringify(rows) });
const reportFor = batch => parseResults(transport(batch.map(({ id }) => ({ ...finding, id }))), batch);
const headers = { 'Content-Type': 'application/json' };
const payload = (scope = 'all', extra = {}) => ({ prompt: '按日志给反馈分类', scope, ...extra });

function credentialFreeEnv() {
  return Object.fromEntries(Object.entries(process.env).filter(([key]) => !/token|secret|password|api[_-]?key|credentials_directory|state_directory/i.test(key)));
}

async function temporary(t) {
  const dir = await mkdtemp(join(root, '.test-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  return dir;
}

async function serve(t, options = {}) {
  const server = createMonitorServer({ cases, analyze: async (_prompt, batch) => reportFor(batch), ...options }).listen(0, '127.0.0.1');
  t.after(() => server.shutdown());
  await once(server, 'listening');
  const base = 'http://127.0.0.1:' + server.address().port;
  return { server, base };
}

async function startRun(base, body = payload()) {
  const response = await fetch(base + '/api/runs', { method: 'POST', headers, body: JSON.stringify(body) });
  assert.equal(response.status, 201);
  return response.json();
}

async function finished(base, id) {
  const deadline = Date.now() + 10_000;
  while (Date.now() < deadline) {
    const response = await fetch(base + '/api/runs/' + id);
    assert.equal(response.status, 200);
    const run = await response.json();
    if (run.status !== 'running') return run;
  }
  assert.fail('Run did not finish');
}

function raw(base, path, customHeaders = {}, method = 'GET') {
  return new Promise((done, fail) => {
    const req = request(base + path, { method, headers: customHeaders }, res => {
      const chunks = [];
      res.on('data', chunk => chunks.push(chunk));
      res.on('end', () => done({ status: res.statusCode, text: Buffer.concat(chunks).toString(), headers: res.headers }));
    });
    req.on('error', fail);
    req.end();
  });
}

// A transport fixture only; no installed CLI or model is executed by these tests.
async function streamFixture(t, body) {
  const dir = await temporary(t);
  const path = join(dir, 'transport fixture.js');
  await writeFile(path, body);
  return path;
}

const emitResult = value => `console.log(JSON.stringify({type:'result',result:${JSON.stringify(value)}}));`;

test('local regression: UI uses the root proxy monitor API', async () => {
  const source = await readFile(new URL('./monitor.js', import.meta.url), 'utf8');
  assert.equal(source.split(/\r?\n/)[6], "const apiRoot = '/monitor/api';");
});

test('local regression: loopback service is credential-free and serves its page', async t => {
  const { base } = await serve(t);
  const response = await fetch(base + '/');
  assert.equal(response.status, 200);
  assert.match(await response.text(), /<html/);
});

test('there are 100 original feedback fixtures, covering 25 distinct scenarios and four environments', async () => {
  assert.equal(fixtures.length, 100);
  assert.equal(cases.size, 100);
  assert.equal(new Set(fixtures.map(row => row.title)).size, 25);
  assert.equal(new Set(fixtures.map(row => row.feedback)).size, 100);
  assert.equal(new Set(fixtures.map(row => row.context.platform)).size, 4);
  const loaded = await loadCases();
  assert.equal(loaded.size, 100);
  for (const [id, item] of loaded) assert.deepEqual({ ...item, feedback: item.feedback.trimEnd() }, cases.get(id));
  const samples = await loadSamples(loaded);
  assert.equal(samples.size, 100);
  for (const [id, report] of samples) {
    const source = loaded.get(id);
    assert.ok(report.conclusion && report.rootCause.analysis && Array.isArray(report.fix));
    for (const citation of [...report.timeline, ...report.rootCause.evidence]) {
      assert.ok(source.logs.includes(citation.event));
      assert.ok(citation.event.startsWith(citation.line + ' '));
    }
  }
});

test('sample catalog rejects wrong revision, missing coverage and unknown IDs', async t => {
  const dir = await temporary(t);
  const path = join(dir, 'samples.json');
  const reports = Object.fromEntries(fixtures.map(({ id }) => [id, finding]));
  for (const catalog of [
    { dataRevision: 'old', reports },
    { dataRevision: 'cli-bundle-v2', reports: { ...reports, 'FB-001': undefined } },
    { dataRevision: 'cli-bundle-v2', reports: { ...reports, 'FB-101': finding } },
  ]) {
    await writeFile(path, JSON.stringify(catalog));
    await assert.rejects(loadSamples(cases, path), /incomplete|revision/);
  }
});

test('reports are accepted only for their selected case and cite original log lines', () => {
  const other = { ...finding, id: 'FB-002' };
  const invalid = { ...finding, rootCause: { ...finding.rootCause, evidence: ['L9'] } };
  assert.equal(parseResults(transport([other, invalid]), [sample]).size, 0);
  const results = parseResults(transport([finding]), [sample]);
  assert.deepEqual(results.get(sample.id).rootCause.evidence, [
    { line: 'L2', event: sample.logs[1] }, { line: 'L3', event: sample.logs[2] },
  ]);
  assert.deepEqual(results.get(sample.id).timeline.map(item => item.line), ['L2', 'L3']);
  assert.equal(parseResults(transport([{ ...finding, timeline: [{ line: 'L9', detail: '不存在' }] }]), [sample]).size, 0);
  assert.throws(() => parseResults('{"result":"invalid"}', [sample]), SyntaxError);
  assert.throws(() => parseResults(JSON.stringify({ is_error: true, result: '[]' }), [sample]), /Unavailable/);
  assert.equal(parseResults(transport([finding, finding]), [sample]).size, 1);
  assert.equal(parseResults(JSON.stringify({ result: '```json\n' + JSON.stringify([finding]) + '\n```' }), [sample]).size, 1);
  const insufficient = { ...finding, kind: 'NEEDS_INFO', rootCause: { status: 'insufficient', analysis: '缺少关联日志', evidence: [] }, missing: ['请求日志'] };
  assert.equal(parseResults(transport([insufficient]), [sample]).size, 1);
  assert.equal(parseResults(transport([{ ...insufficient, missing: [] }]), [sample]).size, 0);
  assert.equal(parseResults(transport([{ ...insufficient, kind: 'CODE_DEFECT' }]), [sample]).size, 0);
  for (const row of [{ ...finding, conclusion: '' }, { ...finding, rootCause: undefined }, { ...finding, fix: [] }]) {
    assert.equal(parseResults(transport([row]), [sample]).size, 0);
  }
});

test('same-origin protection applies to every static/API/unknown route', async t => {
  const { base } = await serve(t);
  const host = new URL(base).host;
  for (const path of ['/', '/monitor.js', '/monitor.css', '/api/cases', '/api/runs', '/unknown']) {
    for (const invalid of [
      { Host: 'evil.example' }, { Host: 'localhost.evil.example' }, { Host: '127.1' },
      { Host: '[::1]' }, { Host: 'localhost:65536' }, { Host: 'localhost:0' },
      { Origin: 'http://evil.example' }, { Origin: 'null' }, { Origin: 'http://localhost:3200' },
      { Origin: base + '/' }, { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' },
    ]) assert.equal((await raw(base, path, invalid)).status, 403, path + ' ' + JSON.stringify(invalid));
  }
  assert.equal((await raw(base, '/api/cases', { Host: host, Origin: base, 'Sec-Fetch-Site': 'same-origin' })).status, 200);
  assert.equal((await raw(base, '/', { 'Sec-Fetch-Site': 'none' })).status, 200);
  assert.equal((await raw(base, '/api/cases', { Host: host.replace('127.0.0.1', 'localhost') })).status, 200);
  assert.equal((await raw(base, '/api/runs', { Origin: 'http://evil.example' }, 'POST')).status, 403);
});

test('only exact static assets are exposed; source/data and unknown methods/routes are 404', async t => {
  const samples = await loadSamples(cases);
  const { base } = await serve(t, { samples });
  for (const [path, type] of [['/', 'text/html'], ['/index.html', 'text/html'], ['/monitor.js', 'text/javascript'], ['/monitor.css', 'text/css']]) {
    const response = await raw(base, path);
    assert.equal(response.status, 200);
    assert.match(response.headers['content-type'], new RegExp(type));
    const head = await raw(base, path, {}, 'HEAD');
    assert.equal(head.status, 200);
    assert.equal(head.text, '');
    assert.equal((await raw(base, path, {}, 'POST')).status, 404);
  }
  for (const path of ['/unknown', '/server.mjs', '/feedback-tool.mjs', '/prompt.mjs', '/fixtures.mjs', '/package.json',
    '/data/samples-cli-bundle-v2.json', '/data/feedback-v2/FB-001/feedback.txt', '/.local-data/workspace',
    '/%2e%2e/server.mjs', '/api/unknown', '/monitor.js?source=1', '/api/cases/FB-101', '/api/cases/FB-101/sample']) {
    assert.equal((await raw(base, path)).status, 404, path);
  }
  assert.equal((await fetch(base + '/api/cases')).status, 200);
  assert.deepEqual(await (await fetch(base + '/api/cases/FB-001')).json(), sample);
  assert.deepEqual(await (await fetch(base + '/api/cases/FB-001/sample')).json(), samples.get('FB-001'));
  assert.match((await (await fetch(base + '/api/prompt')).json()).prompt, /rootCause/);
});

test('protected runs process all 100 cases individually and retain/download/restore case reports', async t => {
  const stateDir = await temporary(t);
  const sizes = [];
  let inFlight = 0;
  let maxInFlight = 0;
  const { server, base } = await serve(t, {
    stateDir,
    async analyze(prompt, batch) {
      assert.equal(prompt, '按日志给反馈分类');
      sizes.push(batch.length);
      maxInFlight = Math.max(maxInFlight, ++inFlight);
      await new Promise(resolve => setImmediate(resolve));
      inFlight--;
      return reportFor(batch);
    },
  });
  assert.equal((await (await fetch(base + '/api/cases')).json()).length, 100);
  const { id } = await startRun(base);
  const run = await finished(base, id);
  assert.equal(run.status, 'completed');
  assert.equal(run.processed, 100);
  assert.equal(Object.keys(run.results).length, 100);
  assert.equal(Object.keys(run.artifacts).length, 100);
  assert.deepEqual(sizes, Array(100).fill(1));
  assert.ok(maxInFlight <= 3);
  for (const [caseId, report] of Object.entries(run.results)) {
    assert.deepEqual(JSON.parse(await readFile(join(stateDir, run.artifacts[caseId].path), 'utf8')), report);
  }
  const report = await fetch(base + '/api/runs/' + id + '/reports/FB-001');
  assert.equal(report.status, 200);
  assert.match(report.headers.get('content-disposition'), /FB-001\.json/);
  assert.deepEqual(await report.json(), run.results['FB-001']);
  await server.shutdown();
  const restored = await serve(t, { stateDir });
  assert.deepEqual(await (await fetch(restored.base + '/api/runs/' + id)).json(), run);
  assert.deepEqual(await (await fetch(restored.base + '/api/runs/' + id + '/reports/FB-001')).json(), run.results['FB-001']);
});

test('selected/five/sample scopes and invalid/oversize requests retain their meaning', async t => {
  const sizes = [];
  const { base } = await serve(t, { async analyze(_prompt, batch) { sizes.push(batch.length); return reportFor(batch); } });
  for (const [scope, count] of [['selected', 1], ['five', 5], ['sample', 10]]) {
    const { id } = await startRun(base, payload(scope, { caseId: 'FB-083' }));
    const run = await finished(base, id);
    assert.equal(run.total, count);
    assert.equal(run.processed, count);
    assert.equal(run.status, 'completed');
    if (scope === 'selected') assert.deepEqual(Object.keys(run.results), ['FB-083']);
    assert.equal((await fetch(base + '/api/runs/' + id + '/reports/FB-100')).status, 404);
  }
  assert.deepEqual(sizes, Array(16).fill(1));
  for (const body of [payload('invalid'), payload('selected', { caseId: 'FB-101' }), payload('all', { prompt: '' }), payload('all', { mode: 'invalid' }), payload('all', { prompt: 'x'.repeat(1601) })]) {
    assert.equal((await fetch(base + '/api/runs', { method: 'POST', headers, body: JSON.stringify(body) })).status, 400);
  }
  assert.equal((await fetch(base + '/api/runs', { method: 'POST', headers, body: '{invalid' })).status, 400);
  assert.equal((await fetch(base + '/api/runs', { method: 'POST', headers, body: 'x'.repeat(12001) })).status, 413);
  assert.equal((await fetch(base + '/api/runs/00000000-0000-0000-0000-000000000000')).status, 404);
});

test('cancel interrupts active work, preserves state, rejects concurrent work and ends SSE', async t => {
  let aborted = false;
  const { base } = await serve(t, { async analyze(_prompt, _batch, signal) {
    await new Promise(resolve => signal.addEventListener('abort', () => { aborted = true; resolve(); }, { once: true }));
    return new Map();
  } });
  const { id } = await startRun(base, payload('selected', { caseId: sample.id }));
  const events = await fetch(base + '/api/runs/' + id + '/events');
  assert.match(events.headers.get('content-type'), /text\/event-stream/);
  assert.equal((await fetch(base + '/api/runs', { method: 'POST', headers, body: JSON.stringify(payload()) })).status, 409);
  assert.equal((await fetch(base + '/api/runs/' + id + '/cancel', { method: 'POST' })).status, 200);
  const run = await finished(base, id);
  assert.equal(aborted, true);
  assert.equal(run.status, 'cancelled');
  assert.equal(run.processed, 0);
  assert.deepEqual(run.results, {});
  assert.match(await events.text(), /"status":"cancelled"/);
  assert.equal((await fetch(base + '/api/runs/' + id + '/cancel', { method: 'POST' })).status, 200);
});

test('real analysis/chat failures are error or partial, never successful fixture fallback', async t => {
  const { base } = await serve(t, {
    async analyze(_prompt, batch) { if (batch[0].id === 'FB-001') throw new Error('failure'); return reportFor(batch); },
    async chat() { throw new Error('failure'); },
  });
  let run = await startRun(base, payload('five'));
  run = await finished(base, run.id);
  assert.equal(run.status, 'partial');
  assert.equal(run.processed, 5);
  assert.equal(Object.keys(run.results).length, 4);
  run = await startRun(base, payload('selected', { caseId: sample.id }));
  assert.equal((await finished(base, run.id)).status, 'error');
  run = await startRun(base, { mode: 'chat', prompt: '你好' });
  assert.equal((await finished(base, run.id)).status, 'error');
});

test('shutdown aborts active tasks, waits for cleanup, then closes SSE/HTTP; idempotent', async t => {
  let release;
  let aborted = false;
  const cleanup = new Promise(resolve => { release = resolve; });
  const { server, base } = await serve(t, { async analyze(_prompt, _batch, signal) {
    await new Promise(resolve => signal.addEventListener('abort', () => { aborted = true; resolve(); }, { once: true }));
    await cleanup;
    return new Map();
  } });
  const { id } = await startRun(base, payload('selected', { caseId: sample.id }));
  const events = await fetch(base + '/api/runs/' + id + '/events');
  const stopping = server.shutdown();
  assert.equal(server.shutdown(), stopping);
  assert.equal(aborted, true);
  assert.equal(server.listening, true);
  assert.equal((await fetch(base + '/api/runs', { method: 'POST', headers, body: JSON.stringify(payload()) })).status, 503);
  release();
  await stopping;
  assert.equal(server.listening, false);
  assert.match(await events.text(), /"status":"cancelled"/);
  await server.shutdown();
});

test('Windows CLI discovery uses configured JS, APPDATA bundle or PATH exe, never cmd/bat', async t => {
  const dir = await temporary(t);
  const bundle = join(dir, 'npm', 'node_modules', '@qoder-ai', 'qodercli', 'bundle');
  await mkdir(bundle, { recursive: true });
  const js = join(bundle, 'qodercli.js');
  await writeFile(js, '// credential-free entry fixture');
  const env = { APPDATA: dir, Path: dir };
  assert.deepEqual(await resolveCli({ env, platform: 'win32' }), { command: process.execPath, args: [js] });
  assert.deepEqual(await resolveCli({ env: { QODERCLI_PATH: js }, platform: 'win32' }), { command: process.execPath, args: [js] });
  const exe = join(dir, 'qodercli.exe');
  await writeFile(exe, 'entry fixture, not executable');
  assert.deepEqual(await resolveCli({ env: { Path: dir }, platform: 'win32' }), { command: exe, args: [] });
  assert.deepEqual(await resolveCli({ env: { QODERCLI_PATH: exe }, platform: 'win32' }), { command: exe, args: [] });
  for (const name of ['qodercli.cmd', 'qodercli.bat']) {
    const path = join(dir, name);
    await writeFile(path, 'must not run');
    await assert.rejects(resolveCli({ env: { QODERCLI_PATH: path }, platform: 'win32' }), /不能使用/);
    await assert.rejects(readCliStream(path, [], { env: credentialFreeEnv() }, undefined, () => {}), /不能使用/);
  }
  await assert.rejects(resolveCli({ env: { QODERCLI_PATH: join(dir, 'missing.js'), APPDATA: dir }, platform: 'win32' }), /未找到本机/);
  await assert.rejects(resolveCli({ env: {}, platform: 'win32' }), /未找到本机/);
});

test('Windows JS spawn uses real node plus JS prefix, no shell, and preserves argument boundaries', async t => {
  const path = await streamFixture(t, `console.log(JSON.stringify({type:'result',result:JSON.stringify({node:process.execPath,args:process.argv.slice(2)})}));`);
  const args = ['--', '中文 with spaces & never a shell command'];
  const result = await readCliStream(path, args, { env: credentialFreeEnv(), shell: true }, undefined, () => {});
  const seen = JSON.parse(result.result);
  assert.equal(seen.node, process.execPath);
  assert.deepEqual(seen.args, args);
  const entry = await resolveCli({ env: { QODERCLI_PATH: path }, platform: 'win32' });
  assert.equal((await readCliStream(entry, args, { env: credentialFreeEnv() }, undefined, () => {})).result, result.result);
});

test('CLI adapters preserve local profile/proxy and original strict read-only permissions', async t => {
  const originalEnv = process.env;
  process.env = { ...credentialFreeEnv(), HOME: join(root, 'fixture-home'), USERPROFILE: join(root, 'fixture-profile'), HTTP_PROXY: 'http://127.0.0.1:19000', QODER_ENV: 'prod', QODER_PERSONAL_ACCESS_TOKEN: 'fixture-auth-not-a-credential' };
  t.after(() => { process.env = originalEnv; });
  const dir = await temporary(t);
  const inspector = `JSON.stringify({args:process.argv.slice(2),home:process.env.HOME,profile:process.env.USERPROFILE,proxy:process.env.HTTP_PROXY,environment:process.env.QODER_ENV,hasExpectedPat:process.env.QODER_PERSONAL_ACCESS_TOKEN==='fixture-auth-not-a-credential'})`;
  const chatPath = await streamFixture(t, `console.log(JSON.stringify({type:'result',result:${inspector}}));`);
  const output = [];
  await cliChat(chatPath, dir)('你好', new AbortController().signal, text => output.push(text));
  const seen = JSON.parse(output[0]);
  assert.equal(seen.home, process.env.HOME);
  assert.notEqual(seen.home, dir);
  assert.equal(seen.profile, process.env.USERPROFILE);
  assert.equal(seen.proxy, process.env.HTTP_PROXY);
  assert.equal(seen.environment, 'prod');
  assert.equal(seen.hasExpectedPat, true);
  assert.equal(seen.args[seen.args.indexOf('--tools') + 1], '');
  assert.equal(seen.args[seen.args.indexOf('--permission-mode') + 1], 'dont_ask');
  assert.ok(seen.args.includes('--strict-mcp-config'));
  assert.equal(seen.args[seen.args.indexOf('--mcp-config') + 1], '{"mcpServers":{}}');
  assert.match(seen.args[seen.args.indexOf('--system-prompt') + 1], /本机/);
  const batchPath = await streamFixture(t, `
    const args = process.argv.slice(2);
    const config = JSON.parse(args[args.indexOf('--mcp-config')+1]);
    if (args[args.indexOf('--tools')+1] !== '' || args[args.indexOf('--permission-mode')+1] !== 'dont_ask' ||
        !args.includes('--strict-mcp-config') || args[args.indexOf('--allowed-tools')+1] !== 'mcp__feedback__read_feedback' ||
        Object.keys(config.mcpServers).join() !== 'feedback' || config.mcpServers.feedback.command !== process.execPath) process.exit(2);
    console.log(JSON.stringify({type:'assistant',message:{content:[{type:'tool_use',id:'read',name:'mcp__feedback__read_feedback'}]}}));
    console.log(JSON.stringify({type:'user',message:{content:[{type:'tool_result',tool_use_id:'read',content:'fixture attachments'}]}}));
    ${emitResult(JSON.stringify([finding]))}
  `);
  const results = await cliRunner(batchPath, dir)('按日志给反馈分类', [sample], new AbortController().signal, () => {});
  assert.equal(results.size, 1);
});

test('CLI transport rejects nonzero/error/missing tool reads, enforces timeout/output limit and cancellation', async t => {
  for (const code of [
    emitResult('answer') + 'process.exitCode=2;',
    `console.log(JSON.stringify({type:'result',is_error:true,result:'failure'}));`,
    `console.log('not a result');`,
  ]) {
    const path = await streamFixture(t, code);
    await assert.rejects(readCliStream(path, [], { env: credentialFreeEnv() }, undefined, () => {}), /本机 Qoder CLI/);
  }
  const missingRead = await streamFixture(t, emitResult(JSON.stringify([finding])));
  await assert.rejects(readCliStream(missingRead, [], { env: credentialFreeEnv() }, { range: 'FB-001', count: 1, logLines: 7 }, () => {}), /未读取原始附件/);
  const hanging = await streamFixture(t, `console.log(JSON.stringify({type:'system',subtype:'init'}));setInterval(()=>{},1000);`);
  await assert.rejects(readCliStream(hanging, [], { env: credentialFreeEnv(), timeoutMs: 100 }, undefined, () => {}), /超时/);
  const flooding = await streamFixture(t, `process.stdout.write('x'.repeat(2048));setInterval(()=>{},1000);`);
  await assert.rejects(readCliStream(flooding, [], { env: credentialFreeEnv(), maxOutputBytes: 1024 }, undefined, () => {}), /超过上限/);
  const controller = new AbortController();
  await assert.rejects(readCliStream(hanging, [], { env: credentialFreeEnv(), signal: controller.signal }, undefined, () => controller.abort()), /取消/);
  await assert.rejects(readCliStream(hanging, [], { env: credentialFreeEnv(), signal: controller.signal }, undefined, () => {}), /取消/);
});

test('cancellation terminates the JS CLI fixture and its child process tree', async t => {
  const dir = await temporary(t);
  const pidFile = join(dir, 'nested.pid');
  const path = await streamFixture(t, `
    import {spawn} from 'node:child_process';
    import {writeFileSync} from 'node:fs';
    const nested=spawn(process.execPath,['-e','setInterval(()=>{},1000)'],{shell:false,stdio:'ignore'});
    writeFileSync(${JSON.stringify(pidFile)},String(nested.pid));
    console.log(JSON.stringify({type:'system',subtype:'init'}));
    setInterval(()=>{},1000);
  `);
  const controller = new AbortController();
  await assert.rejects(readCliStream(path, [], { env: credentialFreeEnv(), signal: controller.signal }, undefined, () => controller.abort()), /取消/);
  const pid = Number(await readFile(pidFile, 'utf8'));
  t.after(() => { try { process.kill(pid, 'SIGKILL'); } catch {} });
  assert.throws(() => process.kill(pid, 0), { code: 'ESRCH' });
});

test('CLI output does not reveal environment token values (noncredential sentinel)', async t => {
  const sentinel = 'fixture-only-not-a-real-credential';
  const path = await streamFixture(t, emitResult(sentinel));
  const output = [];
  await readCliStream(path, [], { env: { ...credentialFreeEnv(), QODER_PERSONAL_ACCESS_TOKEN: sentinel } }, undefined, text => output.push(text));
  assert.equal(output.join('').includes(sentinel), false);
  assert.match(output.join(''), /已隐藏凭证/);
});

test('read-only MCP exposes selected attachments only and rejects other tools/path arguments', async t => {
  const dir = await temporary(t);
  const manifest = join(dir, 'inputs.json');
  await writeFile(manifest, JSON.stringify([{ id: sample.id, feedback: sample.feedback }]));
  const child = spawn(process.execPath, [join(root, 'feedback-tool.mjs'), manifest], { shell: false, env: credentialFreeEnv(), stdio: ['pipe', 'pipe', 'ignore'] });
  t.after(() => child.kill());
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  const exit = once(child, 'close');
  child.stdin.end([
    { id: 1, method: 'tools/list' },
    { id: 2, method: 'tools/call', params: { name: 'read_feedback', arguments: {} } },
    { id: 3, method: 'tools/call', params: { name: 'read_feedback', arguments: { path: '../server.mjs' } } },
    { id: 4, method: 'tools/call', params: { name: 'write_file', arguments: {} } },
  ].map(row => JSON.stringify({ jsonrpc: '2.0', ...row })).join('\n') + '\n');
  assert.equal((await exit)[0], 0);
  const replies = output.trim().split('\n').map(line => JSON.parse(line));
  assert.deepEqual(replies[0].result.tools.map(tool => tool.name), ['read_feedback']);
  assert.deepEqual(JSON.parse(replies[1].result.content[0].text), [{ id: sample.id, feedback: sample.feedback }]);
  assert.equal(replies[2].error.code, -32602);
  assert.equal(replies[3].error.code, -32602);
});

test('main accepts IPC shutdown during startup without opening an HTTP listener', { timeout: 10_000 }, async t => {
  const child = fork(join(root, 'server.mjs'), [], {
    env: { ...credentialFreeEnv(), PORT: '13222', QODERCLI_PATH: join(root, 'missing-test-cli.js') },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  let output = '';
  child.stdout.on('data', chunk => { output += chunk; });
  const exit = once(child, 'exit');
  child.send('shutdown');
  const [code, signal] = await exit;
  assert.equal(code, 0);
  assert.equal(signal, null);
  assert.equal(output.includes('listening'), false);
});

test('credential-free main honors PORT, serves samples without CLI, reports local CLI error and exits on IPC shutdown', { timeout: 15_000 }, async t => {
  const probe = createNetServer().listen(0, '127.0.0.1');
  await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const child = fork(join(root, 'server.mjs'), [], {
    env: { ...credentialFreeEnv(), PORT: String(port), QODERCLI_PATH: join(root, 'missing-test-cli.js') },
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
  });
  t.after(() => { if (child.exitCode === null) child.kill(); });
  const exit = once(child, 'exit');
  await new Promise((done, fail) => {
    const timer = setTimeout(() => fail(new Error('Main did not listen')), 10_000);
    child.stdout.on('data', chunk => { if (chunk.toString().includes('listening on loopback')) { clearTimeout(timer); done(); } });
    child.once('error', error => { clearTimeout(timer); fail(error); });
    child.once('exit', code => { clearTimeout(timer); fail(new Error('Main exited early: ' + code)); });
  });
  const base = 'http://127.0.0.1:' + port;
  assert.equal((await fetch(base + '/')).status, 200);
  assert.equal((await fetch(base + '/api/cases/FB-100/sample')).status, 200);
  const run = await startRun(base, { mode: 'chat', prompt: 'fixture request, do not call a model' });
  const result = await finished(base, run.id);
  assert.equal(result.status, 'error');
  assert.match(result.output.join('\n'), /未找到本机 Qoder CLI.*QODERCLI_PATH/);
  child.send('shutdown');
  const [code, signal] = await exit;
  assert.equal(code, 0);
  assert.equal(signal, null);
});
