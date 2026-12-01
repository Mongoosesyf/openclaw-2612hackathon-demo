import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';

const root = new URL('../', import.meta.url);

test('package starts and builds both local exhibits', async () => {
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  assert(pkg.scripts.start);
  assert(pkg.scripts.build);
  assert(pkg.scripts.test);
  assert.deepEqual(pkg.workspaces, ['testing', 'feedback']);
  for (const app of pkg.workspaces) {
    const child = JSON.parse(await readFile(new URL(`${app}/package.json`, root), 'utf8'));
    assert(child.scripts.start);
  }
});

test('fresh installs use the lockfile and exclude private runtime data', async () => {
  const pkg = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
  assert.equal(pkg.engines.node, '>=22');
  const launcher = await readFile(new URL('start.cmd', root), 'utf8');
  assert.match(launcher, /call npm ci/);
  const ignore = await readFile(new URL('.gitignore', root), 'utf8');
  for (const entry of ['node_modules/', 'dist/', '.lab/', '.local-data/', '.verification/', '.env', '*.pem', '*.key']) {
    assert(ignore.split(/\r?\n/).includes(entry), `${entry} must not be published`);
  }
  assert(ignore.includes('!feedback/data/feedback-v2/**/qodercli.log'));
  const guide = await readFile(new URL('START-HERE.txt', root), 'utf8');
  for (const entry of ['npm ci', 'qodercli login', 'http://127.0.0.1:3200/', '#hall=testing', '#hall=monitor']) {
    assert(guide.includes(entry));
  }
});

test('testing carries its own specifications and execution source', async () => {
  const spec = await readFile(new URL('testing/shared/write-spec.ts', root), 'utf8');
  assert.match(spec, /read-text/);
  assert.match(spec, /Notebook/);
  const engine = await readFile(new URL('testing/server/engine.ts', root), 'utf8');
  assert.match(engine, /TargetTerminal/);
  assert.match(engine, /record_assertion/);
});

test('feedback carries exactly the synthetic exhibit cases, without server state', async () => {
  const entries = await readdir(new URL('feedback/data/feedback-v2/', root));
  assert.equal(entries.filter(name => /^FB-\d{3}$/.test(name)).length, 100);
  for (const name of entries) assert.match(name, /^(?:FB-\d{3}|index\.json)$/);
  const source = await readFile(new URL('feedback/data/feedback-v2/FB-001/feedback.txt', root), 'utf8');
  assert.match(source, /README/);
});
