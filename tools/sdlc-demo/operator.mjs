import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { tmpdir } from 'node:os';
import { build, checkToolAssertion, runFileSample, validateAssertions } from './delivery.mjs';
import { command, contentHash, exhibitBase, getRepo, gh, git, isAudience, kitRoot, load, record, repository, requireGithubWrite, repoRoot, reportStamp, save, stateDir } from './runtime.mjs';

const source = 'tools/sdlc-demo/src/result-pipeline.mjs';
const docs = 'tools/sdlc-demo/docs/result-pipeline.md';
const quickstart = 'tools/sdlc-demo/docs/tool-quickstart.md';
const specs = 'tools/sdlc-demo/acceptance.json';
const editable = [source, 'tools/sdlc-demo/src/file-tools.mjs', docs, specs, quickstart];
const issues = [
  { title: '[SDLC Demo] 文件工具编辑后应保留 Windows CRLF', body: '合成发布记录采用 Windows CRLF。编辑一行并插入新行时，新行也应使用 CRLF。', example: 'file-crlf' },
  { title: '[SDLC Demo] +86 电话支持点分隔', body: '展台合成样例。输出中的 +86 138.0000.0000 应替换为电话脱敏标记，普通 request ID 应保留。' },
  { title: '[SDLC Demo] 超时结果需要更清楚的说明', body: '展台合成反馈。用户希望看到 stability 类别与优先级的含义。' },
  { title: '[SDLC Demo] 下载样例希望保留结构', body: '展台合成测试反馈。希望在样例中说明嵌套数组和计数的预期。' },
];
export const operatorActions = new Set(['preview', 'develop-task', 'save-assertions', 'commit-pr', 'commit-local', 'push-branch', 'open-pr', 'save-notes', 'github-release', 'seed-issues', 'pull-issues', 'tag-issues']);

const filePath = 'release-notes.md';
const editCase = (id, title, fixture, oldText, newText, status, content) => ({
  id, title, fixture, operation: { tool: 'edit', path: filePath, oldText, newText },
  asserts: [{ path: ['status'], equals: status }, { path: ['content'], equals: content }],
});
const noChange = editCase('FILE-EDIT-NO-CHANGE', '相同内容返回 unchanged', 'Agent: verified\n',
  'Agent: verified', 'Agent: verified', 'unchanged', 'Agent: verified\n');
const crlf = editCase('FILE-EDIT-CRLF', '编辑多行后保留 Windows CRLF 换行', 'Agent: pending\r\nRedaction: verified\r\n',
  'Agent: pending', 'Agent: verified\nAgent tests: passed', 'edited', 'Agent: verified\r\nAgent tests: passed\r\nRedaction: verified\r\n');
const replacementLine = '  const replacement = newText;';
const writeAnchor = '  const content = before.slice(0, start) + replacement + before.slice(start + oldText.length);';
const unchangedLine = "  if (oldText === replacement) return { status: 'unchanged', path: allowedPath, content: before };";
const crlfLine = "  const replacement = before.includes('\\r\\n') ? newText.replace(/\\r?\\n/g, '\\r\\n') : newText;";
const fileSource = 'src/file-tools.mjs';

export function reproduceFileFeedback() {
  const actual = runFileSample(kitRoot, crlf);
  return { id: crlf.id, actual: actual.content, expected: crlf.asserts[1].equals,
    passed: actual.status === crlf.asserts[0].equals && actual.content === crlf.asserts[1].equals };
}

function developFile(feedback, preview, instruction = '') {
  const test = feedback ? crlf : noChange;
  const current = runFileSample(kitRoot, test);
  if (test.asserts.every(({ path: [key], equals }) => current[key] === equals)) return { ...preview(), alreadyFixed: true, transcript: ['当前源码已满足此断言。'] };
  const stamp = reportStamp();
  const path = join(kitRoot, fileSource);
  const before = readFileSync(path, 'utf8');
  const anchor = feedback ? replacementLine : writeAnchor;
  const edit = feedback ? crlfLine : unchangedLine + (before.includes('\r\n') ? '\r\n' : '\n') + writeAnchor;
  const expected = before.replace(anchor, () => edit);
  if (expected === before) throw new Error('找不到演练需要的源码位置。');
  const temporary = mkdtempSync(join(tmpdir(), 'openclaw-exhibit-file-'));
  try {
    mkdirSync(join(temporary, 'src'));
    writeFileSync(join(temporary, fileSource), expected);
    cpSync(join(kitRoot, 'file-runner.mjs'), join(temporary, 'file-runner.mjs'));
    const cases = JSON.parse(readFileSync(join(kitRoot, 'acceptance.json'), 'utf8')).filter((item) => item.operation);
    for (const item of [...cases, test]) checkToolAssertion(temporary, item);
  } finally { rmSync(temporary, { recursive: true, force: true }); }
  const evidence = { id: test.id, before: 'failed', after: 'passed' };

  if (contentHash() !== stamp.hash || getRepo().head !== stamp.head) throw new Error('工作区发生变化，请重新运行。');
  const assertionPath = join(kitRoot, 'acceptance.json');
  const docPath = join(kitRoot, 'docs/result-pipeline.md');
  const assertions = readFileSync(assertionPath, 'utf8');
  const doc = readFileSync(docPath, 'utf8');
  const cases = validateAssertions([...JSON.parse(assertions), test]);
  const files = [
    [path, before, expected], [assertionPath, assertions, JSON.stringify(cases, null, 2) + '\n'],
    [docPath, doc, doc.trimEnd() + '\n\n- 文件工具 · ' + test.title + '。\n'],
  ];
  try {
    files.forEach(([name, , after]) => writeFileSync(name, after));
  } catch (error) {
    files.forEach(([name, original, after]) => {
      if (readFileSync(name, 'utf8') === after) writeFileSync(name, original);
    });
    throw error;
  }
  record(feedback ? 'repair' : 'develop', 'passed', '固定修复已通过文件断言', test.id);
  return { ...preview(), evidence, transcript: [
    '场景说明：' + instruction, evidence.id + ' · 修改前失败', '应用固定示例修复并验证', evidence.id + ' · 修改后通过',
  ] };
}

function operator(data, remote = false) {
  const repo = getRepo();
  if (process.env.SDLC_OPERATOR !== '1' || !isAudience(repo)) throw new Error('请从指定仓库的观众工作树，以 SDLC_OPERATOR=1 启动。');
  if (remote) {
    if (data?.confirm !== true) throw new Error('请明确确认此次 GitHub 写入。');
    requireGithubWrite();
  }
  return repo;
}

function ensure(run, message) {
  if (run.code) throw new Error(message + (run.stderr ? '：' + run.stderr.trim().slice(0, 500) : ''));
  return run.stdout;
}

function preview() {
  const working = ensure(git(['diff', '--no-ext-diff', 'HEAD', '--', ...editable]), '无法读取差异');
  const committed = !getRepo().dirty && ensure(git(['diff', '--no-ext-diff', exhibitBase, 'HEAD', '--', ...editable]), '无法读取已提交差异');
  return { ...reportStamp(), patch: working || committed || '', committed: Boolean(committed) };
}

function taskText(value) {
  if (typeof value !== 'string' || !value.trim() || value.length > 650) throw new Error('请输入 1 至 650 字的场景内容。');
  if (/(?:\b(?:github_pat_|gh[pousr]_|sk-|pt-)[a-z0-9_-]{16,}|-----BEGIN [^-]*PRIVATE KEY-----)/i.test(value)) throw new Error('公开展台的文档不得包含凭据。');
  return value.trim();
}

function developDocs(note) {
  const path = join(repoRoot, quickstart);
  const before = readFileSync(path, 'utf8');
  const section = '\n## 体验记录\n\n';
  const previous = before.indexOf(section);
  const after = (previous < 0 ? before.trimEnd() : before.slice(0, previous).trimEnd()) + '\n' + section + note + '\n';
  if (after === before) return { ...preview(), alreadyFixed: true, transcript: ['文档已包含相同内容。'] };
  writeFileSync(path, after);
  record('develop', 'passed', '已更新快速开始文档', 'docs/tool-quickstart.md');
  return { ...preview(), transcript: ['读取真实快速开始文档', '写入 docs/tool-quickstart.md 的体验记录', '$ git diff · 工作树改动已就绪'] };
}

function developTask(data) {
  const instruction = taskText(data.prompt);
  if (data.mode === 'docs') return developDocs(instruction);
  if (data.mode === 'file') return developFile(false, preview, instruction);
  if (data.mode !== 'issue') throw new Error('请选择展台研发任务。');
  const issue = load('issues.json')?.items.find((row) => row.number === data.number);
  if (issue?.repair !== 'file-crlf') throw new Error('请选择支持演练修复的 CRLF Issue。');
  const result = developFile(true, preview, instruction);
  return { ...result, issue: issue.number, transcript: ['GitHub Issue #' + issue.number + ' ' + issue.title, ...result.transcript] };
}


async function commitLocal(data, { check, stageDocsGate }) {
  if (data.confirm !== true) throw new Error('请明确确认本地提交。');
  const repo = operator(data);
  const before = preview();
  if (before.head !== data.head || before.hash !== data.hash) throw new Error('工作区发生变化，请刷新并重新审查差异。');
  const changes = ensure(git(['status', '--porcelain=v1', '-z', '--no-renames']), '无法检查工作区').split('\0').filter(Boolean);
  if (changes.some((entry) => !editable.includes(entry.slice(3))) || changes.some((entry) => entry.startsWith('??'))) {
    throw new Error('工作区包含其他文件，请在独立观众工作树操作。');
  }
  const patch = before.patch || ensure(git(['diff', exhibitBase, 'HEAD', '--', ...editable]), '无法读取观众分支差异');
  if (!patch || patch.length > 12000) throw new Error('没有可提交的小改动。');
  if (contentHash() !== before.hash || getRepo().head !== before.head) throw new Error('审查期间工作区变化，请重新审阅。');
  await check();
  if (contentHash() !== before.hash || getRepo().head !== before.head) throw new Error('检查期间工作区变化，请重新审阅。');
  if (repo.dirty) {
    ensure(git(['add', '--', ...editable]), '暂存失败');
    stageDocsGate();
    const staged = ensure(git(['diff', '--cached', '--name-only', '-z']), '无法核对暂存区').split('\0').filter(Boolean);
    if (!staged.length || staged.some((name) => !editable.includes(name))) throw new Error('暂存区与本次展台改动不一致。');
    const message = typeof data.message === 'string' && /^.{1,100}$/u.test(data.message.trim()) ? data.message.trim() : 'feat(sdlc): update Agent acceptance behavior';
    ensure(git(['commit', '-m', message]), '提交失败');
  }
  save('commit-review.json', { ...reportStamp(), branch: repo.branch, status: 'passed', kind: 'deterministic' });
  const current = getRepo();
  return { head: current.head, branch: current.branch, transcript: [
    '$ git diff · 已核对范围', '工作区确定性检查通过',
    repo.dirty ? '$ git commit · ' + current.head.slice(0, 12) : '当前版本已提交 · ' + current.head.slice(0, 12),
  ] };
}

function listIssues(state = 'open') {
  return JSON.parse(gh(['issue', 'list', '--repo', repository, '--state', state, '--limit', '100', '--json', 'number,title,body,url,state']))
    .filter((item) => issues.some((definition) => item.title === definition.title));
}

function pullIssues() {
  const previous = load('issues.json')?.items ?? [];
  const items = listIssues().map((item) => {
    const match = previous.find((row) => row.number === item.number && row.body === item.body);
    return { ...item, body: item.body.slice(0, 800), repair: issues.find((entry) => entry.title === item.title).example ?? null, priority: match?.priority, reason: match?.reason };
  });
  save('issues.json', { time: new Date().toISOString(), items });
  return { items };
}

function tagIssues() {
  const { items } = pullIssues();
  if (!items.length) throw new Error('没有可处理展台 Issues。');
  for (const item of items) {
    item.priority = item.repair === 'file-crlf' ? 'P2' : item.title.includes('+86') ? 'P1' : 'P3';
    item.reason = item.priority === 'P1' ? '涉及合成输出隐私' : item.priority === 'P2' ? '涉及 Windows 编辑兼容性' : '文档或可用性改进';
  }
  save('issues.json', { time: new Date().toISOString(), items });
  return { items };
}


function publishRelease(data, sync) {
  const repo = operator(data, true);
  const draft = load('operator-notes.json');
  if (repo.dirty || draft?.head !== repo.head || draft?.hash !== contentHash() || (draft.branch && draft.branch !== repo.branch)) throw new Error('请提交当前版本并保存其 Changelog。');
  const ci = sync();
  if (ci.status !== 'passed' || ci.stale) throw new Error('当前 PR 的 GitHub Actions 验收通过后才可发布。');
  const runId = ci.checks.find((item) => item.conclusion === 'SUCCESS')?.link?.match(/^https:\/\/github\.com\/Mongoosesyf\/openclaw-2612hackathon-demo\/actions\/runs\/(\d+)(?:\/|$)/i)?.[1];
  if (!runId) throw new Error('未找到通过验收的 Actions 运行。');
  const run = JSON.parse(gh(['run', 'view', runId, '--repo', repository, '--json', 'headSha,conclusion,url,workflowName']));
  if (run.headSha !== repo.head || run.conclusion !== 'success' || run.workflowName !== 'Public SDLC Exhibit') throw new Error('Actions 运行与当前版本不一致。');
  mkdirSync(stateDir, { recursive: true });
  const temporary = mkdtempSync(join(stateDir, 'github-'));
  try {
    gh(['run', 'download', runId, '--repo', repository, '--name', 'sdlc-evidence-' + repo.head, '--dir', temporary]);
    const artifact = JSON.parse(readFileSync(join(temporary, 'build.json'), 'utf8'));
    const tests = JSON.parse(readFileSync(join(temporary, 'package-tests.json'), 'utf8'));
    if (artifact.head !== repo.head || tests.head !== repo.head || tests.digest !== artifact.digest || tests.failed || tests.total <= 0 || tests.passed !== tests.total ||
        !/^[a-f0-9]{64}$/.test(artifact.digest) || artifact.file !== 'agent-' + artifact.digest + '.tgz') throw new Error('CI 产物没有同一版本的通过证据。');
    const archive = join(temporary, 'packages', artifact.file);
    if (createHash('sha256').update(readFileSync(archive)).digest('hex') !== artifact.digest) throw new Error('CI 下载包的 SHA-256 不符。');
    const tag = 'sdlc-exhibit-public-' + repo.branch.slice('demo/audience-public-'.length) + '-' + repo.head.slice(0, 10);
    const notes = join(temporary, 'release-notes.md');
    writeFileSync(notes, draft.text + '\n\n---\n\nGit SHA: ' + repo.head + '\n\nSHA-256: ' + artifact.digest + '\n\nActions: ' + run.url + '\n');
    const result = command(process.env.SDLC_GH_BIN || 'gh', [
      'api', `repos/${repository}/releases/tags/${tag}`,
      '--jq', '{url: .html_url, prerelease, target_commitish, assets: [.assets[] | {name, digest}]}',
    ], { cwd: repoRoot });
    const archivePath = relative(repoRoot, archive) + '#' + artifact.file;
    const url = result.code === 0
      ? (() => {
          const existing = JSON.parse(result.stdout);
          if (!existing.prerelease || existing.target_commitish !== repo.head ||
              !existing.assets.some((item) => item.name === artifact.file && item.digest === 'sha256:' + artifact.digest)) throw new Error('同名发布已存在，版本或制品不一致。');
          return existing.url;
        })()
      : gh(['release', 'create', tag, archivePath, '--repo', repository, '--target', repo.head, '--prerelease', '--title', 'Agent SDLC · ' + tag, '--notes-file', relative(repoRoot, notes)]);
    const report = { ...reportStamp(), branch: repo.branch, url, run: run.url, digest: artifact.digest, tag, transcript: [
      '使用人工保存的 Changelog',
      'gh run view · PR 当前提交的 CI 已通过',
      'gh run download · 包已验收，SHA-256 校验一致',
      'gh release · GitHub 演示预发布 ' + tag,
    ] };
    save('github-release.json', report);
    record('release', 'passed', '已发布 GitHub 演示预发布', tag, url);
    return report;
  } finally { rmSync(temporary, { recursive: true, force: true }); }
}

export async function runOperator(data, commands) {
  operator(data);
  switch (data.action) {
    case 'preview': return preview();
    case 'develop-task': return developTask(data);
    case 'save-assertions':
      writeFileSync(join(repoRoot, specs), JSON.stringify(validateAssertions(data.cases), null, 2) + '\n');
      return build();
    case 'commit-local': return commitLocal(data, commands);
    case 'push-branch':
      operator(data, true);
      if (typeof data.head !== 'string') throw new Error('请刷新并核对当前提交。');
      return commands.pushExhibitHead(true, data.head);
    case 'open-pr':
      operator(data, true);
      return commands.openExhibitPr(true, data.head);
    case 'commit-pr':
      operator(data, true);
      await commitLocal(data, commands);
      return commands.publish(true);
    case 'save-notes': {
      if (typeof data.text !== 'string' || !data.text.trim() || data.text.length > 7000) throw new Error('请输入 1 到 7000 字符的 Changelog。');
      const report = { ...reportStamp(), branch: getRepo().branch, text: data.text.trim() };
      save('operator-notes.json', report);
      return report;
    }
    case 'github-release': return publishRelease(data, commands.sync);
    case 'seed-issues': {
      operator(data, true);
      const existing = listIssues('all');
      for (const issue of issues) if (!existing.some((row) => row.title === issue.title)) gh(['issue', 'create', '--repo', repository, '--title', issue.title, '--body', issue.body]);
      return pullIssues();
    }
    case 'pull-issues': return pullIssues();
    case 'tag-issues': return tagIssues();
    default: throw new Error('未知展台操作。');
  }
}
