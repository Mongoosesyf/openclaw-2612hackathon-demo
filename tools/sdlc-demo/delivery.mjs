import { createHash } from 'node:crypto';
import { deepStrictEqual } from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { command, contentHash, getRepo, kitRoot, load, record, reportStamp, save, stateDir } from './runtime.mjs';
import { samplePath, sampleText } from './src/file-tools.mjs';

const files = ['src/result-pipeline.mjs', 'src/file-tools.mjs', 'process-runner.mjs', 'file-runner.mjs', 'spec-runner.mjs', 'specs.json', 'acceptance.json', 'test/spec-cases.mjs', 'fixtures/results.json', 'docs/result-pipeline.md', 'docs/tool-quickstart.md'];
const digestOf = (bytes) => createHash('sha256').update(bytes).digest('hex');
const current = (report) => report?.hash === contentHash() && report?.head === getRepo().head;
const archiveName = (digest) => `agent-${digest}.tgz`;

function successful(run, message) {
  if (run.code !== 0) throw new Error(`${message}：${String(run.stderr).trim().slice(0, 700)}`);
  return run.stdout;
}

export function build() {
  const stamp = reportStamp();
  record('build', 'running', '正在归档 Agent');
  const bytes = successful(command('tar', ['-czf', '-', ...files], { encoding: 'buffer' }), '打包失败，请确认本机可以运行 tar');
  if (!current(stamp)) throw new Error('打包期间源码发生变化，请重新打包。');
  const digest = digestOf(bytes);
  const file = archiveName(digest);
  mkdirSync(join(stateDir, 'packages'), { recursive: true });
  save(join('packages', file), bytes);
  const report = { ...stamp, branch: getRepo().branch, digest, file, size: bytes.length, files };
  save('build.json', report);
  record('build', 'passed', 'Agent 包已生成', `SHA-256 ${digest.slice(0, 12)}`, 'agent.tgz');
  return report;
}

export function artifactBytes(report) {
  if (!/^[a-f0-9]{64}$/.test(report?.digest ?? '') || report.file !== archiveName(report.digest)) throw new Error('还没有可下载的 Agent 包。');
  const bytes = readFileSync(join(stateDir, 'packages', report.file));
  if (digestOf(bytes) !== report.digest) throw new Error('Agent 包的 SHA-256 与构建记录不符，请重新打包。');
  return bytes;
}

function runExecutable(cwd, rows) {
  const result = command(process.execPath, ['process-runner.mjs'], { cwd, input: JSON.stringify({ rows }), timeout: 10000 });
  return JSON.parse(successful(result, 'Agent CLI 执行失败'));
}

export function runFileSample(cwd = kitRoot, input = {
  fixture: sampleText,
  operation: { tool: 'edit', path: samplePath, oldText: 'Agent file editing: pending', newText: 'Agent file editing: verified' },
}) {
  const result = command(process.execPath, ['file-runner.mjs'], { cwd, input: JSON.stringify(input), timeout: 10000 });
  const output = JSON.parse(result.stdout || '{}');
  if (result.code !== 0) throw new Error(output.error || '文件工具执行失败。');
  return output;
}

export function checkToolAssertion(cwd, { rows, fixture, operation, asserts }) {
  const result = operation ? runFileSample(cwd, { fixture, operation }) : runExecutable(cwd, rows);
  for (const assertion of asserts) {
    const actual = assertion.path.reduce((value, key) => value != null && Object.hasOwn(value, key) ? value[key] : undefined, result);
    deepStrictEqual(actual, assertion.equals, `字段 ${assertion.path.join('.')} 不符合预期。`);
  }
}

function withPackage(bytes, run) {
  const cwd = mkdtempSync(join(tmpdir(), 'sdlc-agent-'));
  try {
    successful(command('tar', ['-xzf', '-'], { cwd, input: bytes }), '解包失败');
    return run(cwd);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

function runSample(cwd) {
  return runExecutable(cwd, JSON.parse(readFileSync(join(cwd, 'fixtures', 'results.json'), 'utf8')));
}

export function validateAssertions(cases, cwd = kitRoot) {
  if (!Array.isArray(cases) || cases.length < 1 || cases.length > 20) throw new Error('请提供 1 到 20 条 JSON 用例。');
  const specs = JSON.parse(readFileSync(join(cwd, 'specs.json'), 'utf8'));
  const ids = new Set(['PACKAGED-CLI', ...specs.specs.map((item) => item.testId)]);
  for (const item of cases) {
    const { id, title, rows, fixture, operation, asserts } = item ?? {};
    const validInput = operation === undefined ? Array.isArray(rows) && rows.length <= 50 :
      rows === undefined && typeof fixture === 'string' && fixture.length <= 20000 && operation?.path === samplePath &&
      (operation.tool === 'read' || (operation.tool === 'edit' && typeof operation.oldText === 'string' && operation.oldText.length > 0 && typeof operation.newText === 'string'));
    if (typeof id !== 'string' || !/^[A-Z0-9-]{1,40}$/.test(id) || ids.has(id) ||
        typeof title !== 'string' || !title.trim() || title.length > 240 || !validInput ||
        !Array.isArray(asserts) || !asserts.length || asserts.length > 20) throw new Error('用例需要唯一 id、标题、rows 及 1 到 20 条断言。');
    for (const condition of asserts) {
      const path = condition?.path;
      if (!Array.isArray(path) || !path.length || path.length > 20 || !path.every((key) => typeof key === 'string' || Number.isSafeInteger(key)) ||
          !Object.hasOwn(condition, 'equals')) throw new Error(`${id} 的断言需要有效 path 数组和 equals。`);
    }
    ids.add(id);
  }
  return cases;
}

function assertionCases(cwd) {
  const cases = validateAssertions(JSON.parse(readFileSync(join(cwd, 'acceptance.json'), 'utf8')), cwd);
  return cases.map((item) => {
    const { id, title } = item;
    try {
      checkToolAssertion(cwd, item);
      return { id, title, status: 'passed' };
    } catch (error) {
      return { id, title, status: 'failed', detail: error.message };
    }
  });
}

export function testPackage() {
  const candidate = load('build.json');
  if (!current(candidate)) throw new Error('请先为当前版本打包。');
  const bytes = artifactBytes(candidate);
  record('test', 'running', '正在解包并执行验收', candidate.digest.slice(0, 12));
  return withPackage(bytes, (cwd) => {
    const run = command(process.execPath, ['spec-runner.mjs', 'current'], { cwd, timeout: 30000 });
    if (![0, 1].includes(run.code) || !run.stdout.trim()) successful({ ...run, code: 1 }, '包内断言执行失败');
    const cases = JSON.parse(run.stdout);
    cases.push(...assertionCases(cwd));
    const smoke = { id: 'PACKAGED-CLI', title: '启动解包后的 Agent CLI，处理合成样例' };
    try {
      deepStrictEqual(runSample(cwd).summary, { total: 8, unique: 7, duplicates: 1, redactions: 10 });
      cases.push({ ...smoke, status: 'passed' });
    } catch (error) {
      cases.push({ ...smoke, status: 'failed', detail: error.message });
    }
    if (!current(candidate) || load('build.json')?.digest !== candidate.digest) throw new Error('验收期间构建已变更，请重新运行。');
    const passed = cases.filter((item) => item.status === 'passed').length;
    const result = { head: candidate.head, hash: candidate.hash, time: new Date().toISOString(), digest: candidate.digest, passed, failed: cases.length - passed, total: cases.length, cases };
    save('package-tests.json', result);
    record('test', result.failed ? 'failed' : 'passed', 'Agent 包验收结束', `${passed}/${result.total} 通过`, 'package-tests.json');
    return result;
  });
}

export function releaseLocal() {
  const candidate = load('build.json');
  const tests = load('package-tests.json');
  if (!current(candidate) || !current(tests) || tests.digest !== candidate.digest || tests.failed || !tests.total || tests.passed !== tests.total) {
    throw new Error('当前 Agent 包必须通过全部断言才可以本机发布。');
  }
  artifactBytes(candidate);
  const generated = load('notes.json');
  const draft = load('operator-notes.json');
  const notesKind = current(draft) ? 'edited' : current(generated) && generated.digest === candidate.digest ? 'template' : 'spec';
  const summary = notesKind === 'edited' ? draft.text : notesKind === 'template' ? generated.text : null;
  const spec = JSON.parse(readFileSync(join(kitRoot, 'specs.json'), 'utf8'));
  const log = [`# Agent 本机发布 ${candidate.digest.slice(0, 12)}`, '', `提交 ${candidate.head ?? '无'}`, `包 SHA-256 ${candidate.digest}`, `产物验收 ${tests.passed}/${tests.total}`, '', summary ? '## 发布说明' : '## 规约摘要', '', summary ?? spec.feature, ''].join('\n');
  const report = { ...candidate, time: new Date().toISOString(), target: 'local', passed: tests.passed, total: tests.total, notesKind, changelog: log };
  save('release.json', report);
  record('release', 'passed', 'Agent 已发布到本机', candidate.digest.slice(0, 12), 'released-agent.tgz');
  return report;
}

export function runRelease() {
  const release = load('release.json');
  if (!release) throw new Error('请先发布本机版本。');
  return withPackage(artifactBytes(release), (cwd) => ({
    digest: release.digest,
    output: runSample(cwd),
    fileOutput: release.files?.includes('file-runner.mjs') ? runFileSample(cwd) : undefined,
  }));
}
