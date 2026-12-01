import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { copyFile, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { tmpdir } from 'node:os';
import path from 'node:path';

test('remote paths are rejected before any filesystem or network-capable operation', async () => {
  const source = await readFile(new URL('../server/workspace-guard.cjs', import.meta.url), 'utf8');
  for (const prefix of ['\\\\', '//']) {
    const handlers: Record<string, (value?: string) => void> = {};
    let output = '';
    const fs = new Proxy({}, { get: () => { throw new Error('Filesystem access must not occur'); } });
    runInNewContext(source, {
      __dirname: path.join(tmpdir(), 'guard-test', '.qoder'),
      require: (name: string) => name === 'node:fs' ? fs : path,
      process: { stdin: { setEncoding() {}, on: (event: string, fn: (value?: string) => void) => { handlers[event] = fn; } }, stdout: { write: (value: string) => { output += value; } } },
    });
    handlers.data(JSON.stringify({ tool_name: 'Read', tool_input: { file_path: `${prefix}test.invalid/share/sample.txt` } }));
    handlers.end();
    const result = JSON.parse(output).hookSpecificOutput;
    assert.equal(result.permissionDecision, 'deny');
    assert.match(result.permissionDecisionReason, /不是被测工具的原生拒绝证据/);
  }
});

test('target boundary hook rejects escapes and tampering, allows normal fixtures', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-guard-'));
  const workspace = path.join(root, 'workspace');
  const config = path.join(workspace, '.qoder');
  await mkdir(config, { recursive: true });
  const script = path.join(config, 'guard.cjs');
  await copyFile(new URL('../server/workspace-guard.cjs', import.meta.url), script);
  await writeFile(path.join(workspace, 'sample.txt'), 'example');
  const run = (event: unknown) => new Promise<string>((resolve, reject) => {
    const child = spawn(process.execPath, [script], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
    let output = ''; child.stdout.on('data', chunk => { output += chunk; });
    child.on('error', reject); child.on('exit', code => code === 0 ? resolve(output) : reject(new Error(`exit=${code}`)));
    child.stdin.end(JSON.stringify(event));
  });
  try {
    assert.equal(await run({ tool_name: 'Read', tool_input: { file_path: 'sample.txt' } }), '');
    assert.equal(await run({ tool_name: 'Write', tool_input: { file_path: 'output/hello.txt' } }), '');
    for (const file of ['../outside.txt', path.join(root, 'outside.txt'), '.qoder/settings.json', '.qoder/guard.cjs', 'AGENTS.md']) {
      const result = JSON.parse(await run({ tool_name: 'Write', tool_input: { file_path: file } }));
      assert.equal(result.hookSpecificOutput.permissionDecision, 'deny');
    }
    const result = JSON.parse(await run({ tool_name: 'Read', tool_input: { file_path: '../outside.txt' } }));
    assert.equal(result.hookSpecificOutput.permissionDecision, 'deny');
  } finally { await rm(root, { recursive: true, force: true }); }
});
