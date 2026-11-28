import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { command, kitRoot } from '../runtime.mjs';

test('delivery tests the packaged executable and only releases matching passing bytes', (t) => {
  const state = mkdtempSync(join(tmpdir(), 'sdlc-delivery-'));
  t.after(() => rmSync(state, { recursive: true, force: true }));
  const run = (action) => command(process.execPath, ['cli.mjs', action], {
    cwd: kitRoot,
    env: { ...process.env, SDLC_STATE_DIR: state },
  });
  assert.notEqual(run('release-local').code, 0);
  const build = run('build');
  assert.equal(build.code, 0, build.stderr);
  const report = JSON.parse(build.stdout);
  assert.notEqual(run('release-local').code, 0);
  const verified = run('test-package');
  assert.equal(verified.code, 0, verified.stderr);
  const results = JSON.parse(verified.stdout);
  assert.equal(results.failed, 0);
  assert.ok(results.cases.some((entry) => entry.id === 'FILE-EDIT-UNIQUE' && entry.status === 'passed'));
  assert.ok(results.cases.some((entry) => entry.id === 'FILE-EDIT-AMBIGUOUS' && entry.status === 'passed'));
  assert.equal(results.cases.at(-1).id, 'PACKAGED-CLI');
  assert.equal(results.digest, report.digest);
  const released = run('release-local');
  assert.equal(released.code, 0, released.stderr);
  assert.equal(JSON.parse(released.stdout).digest, report.digest);
  const executed = run('run-release');
  assert.equal(executed.code, 0, executed.stderr);
  assert.equal(JSON.parse(executed.stdout).output.summary.redactions, 10);
  assert.equal(JSON.parse(executed.stdout).fileOutput.status, 'edited');
  const artifact = join(state, 'packages', report.file);
  writeFileSync(artifact, Buffer.concat([readFileSync(artifact), Buffer.from('changed')]));
  assert.notEqual(run('release-local').code, 0);
  assert.notEqual(run('test-package').code, 0);
});
