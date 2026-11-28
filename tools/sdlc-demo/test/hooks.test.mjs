import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { kitRoot } from '../runtime.mjs';

let root;
let kit;
const run = (bin, args, input) => {
  const env = { ...process.env, SDLC_STATE_DIR: join(root, '.sdlc-demo') };
  // The temporary repository has no Git objects from the outer PR.
  delete env.SDLC_BASE_SHA;
  return spawnSync(bin, args, { cwd: root, encoding: 'utf8', input, timeout: 60000, env });
};
const hook = (event, payload) => run(process.execPath, [join(kit, 'hook.mjs'), event], JSON.stringify(payload));
const payload = (command) => ({ tool_name: 'Bash', tool_input: { command }, source: 'fixture', session_id: 'synthetic-hook-fixture' });
before(() => {
  root = mkdtempSync(join(tmpdir(), 'sdlc-hook-test-'));
  kit = join(root, 'tools', 'sdlc-demo');
  cpSync(kitRoot, kit, { recursive: true, filter: (path) => !path.includes('.sdlc-demo') && !path.includes('node_modules') && !path.endsWith('hooks.test.mjs') });
  assert.equal(run('git', ['init', '--initial-branch=sdlc/exhibit-base', root]).status, 0);
});
after(() => rmSync(root, { recursive: true, force: true }));

test('commit hook rejects unstaged and combined commit forms without executing git commit', () => {
  for (const command of ['git commit -am "synthetic"', 'git add tools/sdlc-demo/src/result-pipeline.mjs && git commit -m "synthetic"']) {
    const result = hook('PreToolUse', payload(command));
    assert.equal(result.status, 2, run(process.execPath, [join(kit, 'cli.mjs'), 'doctor']).stdout + result.stderr);
    assert.match(result.stderr, /单独暂存/);
  }
  assert.notEqual(run('git', ['rev-parse', '--verify', 'HEAD']).status, 0);
});
test('commit hook blocks staged source without same-commit product documentation', () => {
  assert.equal(run('git', ['add', 'tools/sdlc-demo/src/result-pipeline.mjs']).status, 0);
  const result = hook('PreToolUse', payload('git commit -m "synthetic"'));
  assert.equal(result.status, 2, run(process.execPath, [join(kit, 'cli.mjs'), 'doctor']).stdout + result.stderr);
  assert.match(result.stderr, /同一提交更新/);
});
test('commit hook blocks a staged source and docs when verification also sees untracked module files', () => {
  assert.equal(run('git', ['add', 'tools/sdlc-demo/docs/result-pipeline.md']).status, 0);
  const result = hook('PreToolUse', payload('git commit -m "synthetic"'));
  assert.equal(result.status, 2, result.stderr);
  assert.match(result.stderr, /未跟踪文件/);
});
test('commit hook allows a separately prepared index only after real tests pass', () => {
  assert.equal(run('git', ['add', 'tools/sdlc-demo']).status, 0);
  const result = hook('PreToolUse', payload('git commit -m "synthetic"'));
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /提交门禁通过/);
  assert.notEqual(run('git', ['rev-parse', '--verify', 'HEAD']).status, 0);
});
test('evidence fingerprint changes with fixtures and scoped review or CI configuration', () => {
  const stamp = () => {
    const result = run(process.execPath, [join(kit, 'cli.mjs'), 'stamp']);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  for (const path of [
    join(kit, 'fixtures', 'results.json'),
    join(root, '.qoder', 'settings.json'),
    join(root, '.qoder', 'agents', 'sdlc-reviewer.md'),
    join(root, '.qoder', 'skills', 'sdlc-demo', 'SKILL.md'),
    join(root, '.github', 'workflows', 'agent-sdlc.yml'),
  ]) {
    const before = stamp();
    const original = path.startsWith(kit) ? readFileSync(path) : null;
    mkdirSync(dirname(path), { recursive: true });
    try {
      writeFileSync(path, original ? Buffer.concat([original, Buffer.from('\n')]) : 'synthetic configuration');
      const changed = stamp();
      assert.equal(changed.head, before.head);
      assert.notEqual(changed.hash, before.hash, path);
    } finally {
      if (original) writeFileSync(path, original);
      else rmSync(path);
    }
    assert.equal(stamp().hash, before.hash);
  }
});
test('hook ignores unrelated commands and does not echo raw tool input', () => {
  const result = hook('PreToolUse', payload('node --version synthetic-sensitive-marker'));
  assert.equal(result.status, 0);
  assert.ok(!(result.stdout + result.stderr).includes('synthetic-sensitive-marker'));
});
test('hook rejects malformed input with an actionable block result', () => {
  const result = run(process.execPath, [join(kit, 'hook.mjs'), 'PreToolUse'], '{bad input');
  assert.equal(result.status, 2, run(process.execPath, [join(kit, 'cli.mjs'), 'doctor']).stdout + result.stderr);
  assert.match(result.stderr, /SDLC hook/);
});
