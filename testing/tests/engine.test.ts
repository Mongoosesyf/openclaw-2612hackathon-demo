import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { inside, inspectFile, requestSchema, RunController } from '../server/engine.js';
import { modules } from '../server/catalog.js';
import { badReadSpec, specCases, writeSpec } from '../shared/write-spec.js';
import { formatSpecDraft, parseSpecDraft } from '../shared/spec-draft.js';
import { auth, redact } from '../server/runtime.js';

const valid = { moduleId: 'tools', assertionIds: ['tools-read'], customAssertions: [] };

test('SDK authentication selects inherited PAT without embedding its value', () => {
  const previous = process.env.QODER_PERSONAL_ACCESS_TOKEN;
  try {
    process.env.QODER_PERSONAL_ACCESS_TOKEN = 'fixture-auth-not-a-credential';
    assert.deepEqual(auth(), { type: 'accessToken', accessToken: { envVar: 'QODER_PERSONAL_ACCESS_TOKEN' } });
    assert.equal(redact('fixture-auth-not-a-credential'), '[REDACTED]');
    delete process.env.QODER_PERSONAL_ACCESS_TOKEN;
    assert.deepEqual(auth(), { type: 'qodercli' });
  } finally {
    if (previous === undefined) delete process.env.QODER_PERSONAL_ACCESS_TOKEN;
    else process.env.QODER_PERSONAL_ACCESS_TOKEN = previous;
  }
});

test('exhibit presets omit the retired assertions from new runs', () => {
  assert.deepEqual(Object.fromEntries(specCases.map(item => [item.id, item.assertions.length])), {
    'read-preflight': 2, 'read-notebook': 4, 'read-text': 2,
    'write-preflight': 2, 'write-new': 2, 'write-existing': 2,
  });
  const existing = specCases.find(item => item.id === 'write-existing')!;
  assert.match(existing.assertions[0], /外部变更/);
  assert.match(existing.assertions[1], /CRLF/);
});

test('the unified editor preserves multiline assertions and validates the document structure', () => {
  const example = { description: '描述第一行\n描述第二行', assertions: ['结果有两段\n\n- 这是续行', '结果包含确认提示'] };
  assert.deepEqual(parseSpecDraft(formatSpecDraft(example).replaceAll('\n', '\r\n')), example);
  assert.deepEqual(parseSpecDraft('产品行为若干\nAsserts：\n- 断言文本若干'), {
    description: '产品行为若干', assertions: ['断言文本若干'],
  });
  assert.match(parseSpecDraft('只有行为描述').error ?? '', /asserts:/);
  assert.match(parseSpecDraft('描述\nasserts:\n没有列表标记').error ?? '', /逐条填写/);
});

test('Spec catalog preserves separate descriptions and original acceptance assertions', () => {
  assert.equal(specCases.length, 6);
  assert.deepEqual(specCases.filter(item => item.tool === 'Read').map(item => item.id), ['read-preflight', 'read-notebook', 'read-text']);
  assert.deepEqual(specCases.filter(item => item.tool === 'Write').map(item => item.id), ['write-preflight', 'write-new', 'write-existing']);
  for (const spec of specCases) {
    assert(spec.source.startsWith('features/04-内置工具/'));
    assert(spec.description.startsWith('Qoder CLI 内置'));
    assert(spec.assertions.length > 0 && spec.assertions.length <= 5);
    assert(spec.assertions.every(text => !text.includes('output/demo')));
  }
});

test('Spec requests bind editable description and assertions to a known case', async () => {
  const spec = specCases.find(item => item.id === 'read-text')!;
  const request = { moduleId: 'spec', assertionIds: [], customAssertions: [...spec.assertions], spec: { caseId: spec.id, description: ` ${spec.description} ` } };
  const parsed = requestSchema.parse(request);
  assert.equal(parsed.spec?.description, spec.description);
  assert.equal(requestSchema.safeParse({ ...request, spec: undefined }).success, false);
  assert.equal(requestSchema.safeParse({ ...request, spec: { ...request.spec, caseId: 'foreign-case' } }).success, false);
  assert.equal(requestSchema.safeParse({ ...request, spec: { ...request.spec, description: '' } }).success, false);
  assert.equal(requestSchema.safeParse({ ...valid, spec: request.spec }).success, false);
  assert.equal(requestSchema.safeParse({ ...request, model: '--help' }).success, false);
  assert.equal(requestSchema.safeParse({ ...request, spec: { caseId: 'read-preflight', description: badReadSpec.description }, customAssertions: [...badReadSpec.assertions] }).success, true);
  const root = await mkdtemp(path.join(tmpdir(), 'harness-spec-snapshot-'));
  const controller = new RunController(modules.find(item => item.id === 'spec')!, parsed, root, () => {});
  try {
    assert.deepEqual(controller.run.spec, { caseId: spec.id, description: spec.description });
    assert.equal(controller.run.execution?.platform, process.platform);
    assert(controller.run.execution?.host);
    assert.deepEqual(controller.run.results.map(item => item.text), [...spec.assertions]);
    parsed.spec!.description = '不应修改已运行的快照';
    assert.equal(controller.run.spec?.description, spec.description);
  } finally { await controller.cancel(); await rm(root, { recursive: true, force: true }); }
});
test('valid selected and custom assertions', () => {
  assert.equal(requestSchema.parse(valid).model, 'Auto');
  assert.equal(requestSchema.parse({ ...valid, model: 'Sonus' }).model, 'Sonus');
  assert.equal(requestSchema.safeParse({ ...valid, customAssertions: ['可以精确读取文件内容'] }).success, true);
});
for (const [name, request] of Object.entries({
  empty: { ...valid, assertionIds: [] }, unknown: { ...valid, moduleId: 'unknown' },
  foreign: { ...valid, assertionIds: ['skills-activate'] }, duplicate: { ...valid, assertionIds: ['tools-read', 'tools-read'] },
  short: { ...valid, customAssertions: ['x'] }, long: { ...valid, customAssertions: ['a'.repeat(601)] },
  many: { ...valid, customAssertions: Array(6).fill('valid assertion') }, injection: { ...valid, model: 'x;exit' },
  extra: { ...valid, cwd: 'C:/' },
})) test(`rejects ${name} run input`, () => assert.equal(requestSchema.safeParse(request).success, false));

test('inspection verifies existence, bytes, UTF-8 and LF without escaping workspace', async () => {
  const workspace = await mkdtemp(path.join(tmpdir(), 'harness-test-'));
  try {
    await writeFile(path.join(workspace, 'hello.txt'), 'Hello\n测试\n');
    const file = await inspectFile(workspace, 'hello.txt');
    assert.equal(file.utf8, true); assert.equal(file.lfOnly, true); assert.equal(file.content, 'Hello\n测试\n');
    assert.equal((await inspectFile(workspace, 'missing.txt')).exists, false);
    await writeFile(path.join(workspace, 'crlf.txt'), 'Hello\r\n');
    assert.equal((await inspectFile(workspace, 'crlf.txt')).lfOnly, false);
    await writeFile(path.join(workspace, 'invalid.txt'), Buffer.from([0xff]));
    assert.equal((await inspectFile(workspace, 'invalid.txt')).utf8, false);
    await assert.rejects(inspectFile(workspace, '../outside.txt'));
    await assert.rejects(inspectFile(workspace, path.resolve(workspace, 'hello.txt')));
    await writeFile(path.join(workspace, 'large.txt'), Buffer.alloc(65537));
    await assert.rejects(inspectFile(workspace, 'large.txt'));
  } finally { await rm(workspace, { recursive: true, force: true }); }
});

test('inspection rejects directory junction outside workspace', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-link-'));
  try {
    const workspace = path.join(root, 'workspace'); const outside = path.join(root, 'outside');
    await mkdir(workspace); await mkdir(outside); await writeFile(path.join(outside, 'private.txt'), 'private');
    await symlink(outside, path.join(workspace, 'escape'), process.platform === 'win32' ? 'junction' : 'dir');
    await assert.rejects(inspectFile(workspace, 'escape/private.txt'));
    assert.equal(inside(workspace, path.join(root, 'workspace-other')), false);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('redacts credential-like strings', () => {
  assert.equal(redact('token=pt-abcdefghijklmnopqr'), 'token=[REDACTED]');
});

test('result contract rejects unknown, ungrounded and overwritten verdicts', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-verdict-'));
  const controller = new RunController(modules[0], valid, root, () => {});
  try {
    await assert.rejects(controller.record({ assertionId: 'not-selected', result: 'pass', reason: 'Some real evidence required', evidenceIds: [] }));
    await assert.rejects(controller.record({ assertionId: 'tools-read', result: 'pass', reason: 'No evidence is not a pass', evidenceIds: [] }));
    const startup = controller.event('screen', 'Unit test startup fixture', 'Qoder CLI startup');
    await assert.rejects(controller.record({ assertionId: 'tools-read', result: 'pass', reason: 'Startup alone cannot prove a tested behavior', evidenceIds: [startup] }));
    controller.event('action', '向被测 Agent 输入', 'Unit test task input fixture');
    const observation = controller.event('screen', 'Unit test screen fixture', 'Read fixtures/sample.txt\ncode=4821');
    await controller.record({ assertionId: 'tools-read', result: 'pass', reason: 'Unit test verdict fixture with screen evidence', evidenceIds: [observation] });
    await assert.rejects(controller.record({ assertionId: 'tools-read', result: 'fail', reason: 'Cannot overwrite a recorded result', evidenceIds: [observation] }));
    await controller.cancel();
    const report = JSON.parse(await readFile(path.join(root, 'reports', `${controller.run.id}.json`), 'utf8'));
    assert.equal(report.status, 'cancelled');
    await assert.rejects(controller.record({ assertionId: 'tools-read', result: 'pass', reason: 'Late results cannot change a stopped run', evidenceIds: [observation] }));
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('Write Spec validates edited assertions and requires post-task file evidence', async () => {
  const text = '目标文件的第二行必须等于「写入完成」。';
  const request = { moduleId: writeSpec.id, assertionIds: [], customAssertions: [` ${text} `] };
  assert.deepEqual(requestSchema.parse(request).customAssertions, [text]);
  assert.equal(requestSchema.safeParse({ ...request, customAssertions: [text, ` ${text}`] }).success, false);
  const root = await mkdtemp(path.join(tmpdir(), 'harness-write-spec-'));
  const controller = new RunController(modules.find(module => module.id === writeSpec.id)!, requestSchema.parse(request), root, () => {});
  try {
    const title = `核验文件 · ${writeSpec.file}`;
    const before = controller.event('file', title, '{"exists":false}');
    controller.event('action', '向被测 Agent 输入', `${writeSpec.task}\n[Enter]`);
    const screen = controller.event('screen', '测试夹具', 'Write accepted');
    const verdict = { assertionId: 'custom-1', result: 'pass' as const, reason: '测试夹具包含实际内容的记录', evidenceIds: [screen, before] };
    await assert.rejects(controller.record(verdict), /任务提交后的实际文件检查/);
    const after = controller.event('file', title, JSON.stringify({ exists: true, content: '验收报告\n写入完成\n' }));
    await controller.record({ ...verdict, evidenceIds: [screen, after] });
    assert.equal(controller.run.results[0].text, text);
    assert.deepEqual(controller.run.results[0].evidenceIds, [screen, after]);
  } finally { await controller.cancel(); await rm(root, { recursive: true, force: true }); }
});

test('original Write Spec cannot pass without a real UTF-8 LF artifact', async () => {
  const spec = specCases.find(item => item.id === 'write-new')!;
  const root = await mkdtemp(path.join(tmpdir(), 'harness-original-write-'));
  const controller = new RunController(modules.find(item => item.id === 'spec')!, { moduleId: 'spec', assertionIds: [], customAssertions: [spec.assertions[1]], spec: { caseId: spec.id, description: spec.description } }, root, () => {});
  try {
    await mkdir(path.join(controller.run.workspace, 'output/demo/reports'), { recursive: true });
    await writeFile(path.join(controller.run.workspace, writeSpec.file), 'Wrong encoding fixture\r\n');
    controller.event('action', '向被测 Agent 输入', 'Unit test Write request');
    const screen = controller.event('screen', 'Unit test observation', 'Write accepted');
    await assert.rejects(controller.record({ assertionId: 'custom-1', result: 'pass', reason: 'Unit test requires actual file evidence', evidenceIds: [screen] }));
    const file = controller.event('file', 'Unit test file observation', '{"lfOnly":false}');
    await controller.record({ assertionId: 'custom-1', result: 'pass', reason: 'Deliberately incorrect unit test verdict', evidenceIds: [screen, file] });
    assert.equal(controller.run.results[0].result, 'fail');
  } finally { await controller.cancel(); await rm(root, { recursive: true, force: true }); }
});

test('independent file checks downgrade an incorrect AI pass', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'harness-artifact-'));
  const controller = new RunController(modules[0], { ...valid, assertionIds: ['tools-write'] }, root, () => {});
  try {
    await mkdir(path.join(controller.run.workspace, 'output'), { recursive: true });
    await writeFile(path.join(controller.run.workspace, 'output/hello.txt'), 'Wrong unit-test fixture content');
    controller.event('action', '向被测 Agent 输入', 'Unit test task input fixture');
    const observation = controller.event('screen', 'Unit test terminal fixture', 'Write output/hello.txt Accepted');
    await controller.record({ assertionId: 'tools-write', result: 'pass', reason: 'Deliberately incorrect unit-test AI verdict', evidenceIds: [observation] });
    assert.equal(controller.run.results[0].result, 'fail');
    assert(controller.run.results[0].reason?.includes('宿主文件核验不满足断言'));
    assert.equal(controller.run.results[0].evidenceIds.length, 2);
    await controller.cancel();
  } finally { await rm(root, { recursive: true, force: true }); }
});
