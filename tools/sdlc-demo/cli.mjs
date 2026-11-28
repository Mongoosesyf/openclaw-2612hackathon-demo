import { copyFileSync, existsSync, readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { command, contentHash, exhibitBase, getRepo, gh, git, isAudience, kitRoot, load, pushAudience, record, repository, repoRoot, reportStamp, requireGit, save, stateDir, trackedInputs } from './runtime.mjs';
import { build, releaseLocal, runRelease, testPackage } from './delivery.mjs';
import { aiNotes, feedback, repair } from './assistant.mjs';

export async function verify(legacy = false) {
  const stage = legacy ? 'feedback' : 'test';
  record(stage, 'running', legacy ? '复现历史版本：国际电话脱敏缺陷' : '运行 Feature + Asserts 验收');
  const stamp = reportStamp();
  const previous = legacy ? null : load('tests.json');
  const run = command(process.execPath, ['spec-runner.mjs', legacy ? 'legacy' : 'current'], { timeout: 30000 });
  if (!run.stdout.trim()) throw new Error('验收执行器未返回报告：' + run.stderr.slice(0, 800));
  const cases = JSON.parse(run.stdout);
  const report = { ...stamp, total: cases.length, passed: cases.filter((item) => item.status === 'passed').length, failed: cases.filter((item) => item.status === 'failed').length, cases, legacy };
  if (contentHash() !== stamp.hash || getRepo().head !== stamp.head) throw new Error('验收期间代码发生变化，请重新运行。');
  save(legacy ? 'reproduction.json' : 'tests.json', report);
  record(stage, report.failed ? 'failed' : 'passed', legacy ? '历史缺陷复现结果' : '验收结果', `${report.passed}/${report.total} 通过，${report.failed} 失败。${legacy ? '隔离历史快照；未修改当前实现。' : ''}`, legacy ? 'reproduction.json' : 'tests.json');
  if (!legacy && !report.failed && previous?.failed > 0 && previous.hash !== report.hash) record('repair', 'passed', '代码变更后回归通过', `此前 ${previous.failed} 条失败；当前 ${report.passed}/${report.total} 通过。`, 'tests.json');
  if (legacy && !report.failed) throw new Error('历史版本未复现失败，不应宣称复现成功。');
  return report;
}

export function review() {
  record('review', 'running', '确定性质量审查（非 AI Review）');
  const findings = [];
  const rules = [
    [/\beval\s*\(/, 'P1', '不允许动态 eval'],
    [/\b(?:exec|execSync)\s*\(/, 'P1', '审查 shell 字符串执行；应使用参数数组'],
    [/console\.(?:log|debug)\s*\(/, 'P1', '业务模块不允许记录原始结果'],
    [/\b(?:fetch|https?\.request)\s*\(/, 'P1', '脱敏模块不允许上传原始数据'],
  ];
  for (const file of trackedInputs().filter((path) => path.includes(`${join('src', '')}`) && path.endsWith('.mjs'))) {
    const lines = readFileSync(file, 'utf8').split('\n');
    for (const [index, line] of lines.entries()) {
      for (const [pattern, severity, message] of rules) if (pattern.test(line)) findings.push({ severity, file: relative(kitRoot, file).replaceAll('\\', '/'), line: index + 1, message });
    }
  }
  for (const path of ['AGENTS.md', 'docs/result-pipeline.md', 'specs.json']) if (!existsSync(join(kitRoot, path))) findings.push({ severity: 'P1', file: path, line: 1, message: '缺少架构契约、产品说明或验收 Spec' });
  const report = { ...reportStamp(), status: findings.length ? 'failed' : 'passed', kind: 'deterministic', findings };
  save('review.json', report);
  record('review', report.status, '规则审查完成', `${findings.length} 项发现；不能代替独立 AI 审查与人审。`, 'review.json');
  return report;
}

export async function check() {
  if (process.env.SDLC_BASE_SHA) {
    const base = process.env.SDLC_BASE_SHA;
    if (!/^[a-f0-9]{40}$/.test(base)) throw new Error('无效的 CI base SHA。');
    const diff = git(['diff', '--name-only', '-z', base, 'HEAD']);
    if (diff.code !== 0) throw new Error('无法读取 PR base diff；请获取 base SHA 后再检查文档同步。');
    const changed = diff.stdout.split('\0').filter(Boolean);
    const prefix = relative(repoRoot, kitRoot).replaceAll('\\', '/') + '/';
    if (changed.some((file) => file.startsWith(`${prefix}src/`)) && !changed.includes(`${prefix}docs/result-pipeline.md`)) throw new Error('CI 文档门禁：演示源码变更缺少同 PR 产品文档更新。');
  }
  const tests = await verify();
  const rules = review();
  const testEnv = { ...process.env };
  delete testEnv.SDLC_OPERATOR;
  delete testEnv.QODER_PERSONAL_ACCESS_TOKEN;
  const unit = command(process.execPath, ['--test', ...readdirSync(join(kitRoot, 'test')).filter((name) => name.endsWith('.test.mjs')).map((name) => join('test', name))], { timeout: 60000, env: testEnv });
  save('unit-tests.txt', unit.stdout + unit.stderr);
  if (tests.failed || rules.status === 'failed' || unit.code !== 0) throw new Error('质量门禁未通过；检查 tests.json、review.json 或 unit-tests.txt，修复后重跑 check。');
  return { tests, review: rules };
}

export function docs() {
  const stamp = reportStamp();
  const tests = load('tests.json');
  const rules = load('review.json');
  const ai = load('ai-review.json');
  const valid = (report) => report?.hash === stamp.hash && report?.head === stamp.head;
  const logs = git(['log', '-8', '--format=%h %s']).stdout.trim().split('\n').filter(Boolean);
  const spec = JSON.parse(readFileSync(join(kitRoot, 'specs.json'), 'utf8'));
  const commits = logs.length ? logs.map((line) => `- ${line.replace(/[\r\n]/g, ' ')}`).join('\n') : '- 尚未接入已提交的 Git 仓库。';
  const changelog = `# 展台版本 Changelog\n\n提交：${stamp.head ?? '未提交'}\n内容指纹：${stamp.hash}\n生成时间：${stamp.time}\n\n## 功能\n\n${spec.feature}\n\n## 最近提交（非正式发行范围）\n\n${commits}\n\n## 验证\n\n${valid(tests) ? `${tests.passed}/${tests.total} 验收通过，${tests.failed} 失败。` : '当前代码尚无有效验收报告。'}\n\n仅演示适配器；不表示 OpenClaw 全仓测试、部署或合并完成。\n`;
  const summary = `# 研发交付摘要\n\n提交：${stamp.head ?? '未提交'}\n内容指纹：${stamp.hash}\nSpec 版本：${spec.version}\n生成时间：${stamp.time}\n\n## 验收证据\n\n${valid(tests) ? tests.cases.map((item) => `- ${item.id} ${item.title}: ${item.status}`).join('\n') : '未验证或证据已过期。'}\n\n## 审查\n\n确定性审查：${valid(rules) ? rules.status : '待验证'}（不是 LLM Review）\n独立 AI Review：${valid(ai) ? ai.status : '未采集有效报告'}\n\n## 版本对应说明\n\n文档来自上面的 Git SHA 与本地内容指纹；工作区未提交变更不可冒称已经发布。产品契约见 docs/result-pipeline.md。\n\n## 人工决策\n\n需求确认、PR 合并与对外发布仍待人审核。CI 结论以 GitHub 对应 head SHA 的真实 checks 为准。\n`;
  save('CHANGELOG.md', changelog);
  save('SUMMARY.md', summary);
  const report = { ...stamp, files: ['CHANGELOG.md', 'SUMMARY.md'] };
  save('docs.json', report);
  record('docs', 'passed', '生成代码版本关联的交付文档', `SHA ${stamp.head?.slice(0, 12) ?? '未提交'}；文档不将待验证状态写成通过。`, 'SUMMARY.md');
  return report;
}

export function importAiReview(input) {
  const value = JSON.parse(readFileSync(resolve(input), 'utf8'));
  const stamp = reportStamp();
  if (value.head !== stamp.head || value.hash !== stamp.hash || !['passed', 'failed'].includes(value.status) || !Array.isArray(value.findings)) throw new Error('AI Review 必须包含当前 head、hash、status 和 findings；代码变化后需重新审查。');
  if (value.findings.some((finding) => !['P1', 'P2', 'P3'].includes(finding.severity) || typeof finding.message !== 'string' || typeof finding.file !== 'string' || !Number.isInteger(finding.line) || finding.line < 1)) throw new Error('AI Review 发现项格式错误。');
  if (value.status === 'passed' && value.findings.some((finding) => ['P1', 'P2'].includes(finding.severity))) throw new Error('仍有 P1/P2 发现，不可标记 AI 审查通过。');
  save('ai-review.json', { ...value, time: stamp.time, kind: 'qoder-agent' });
  record('review', value.status, '独立 Qoder AI Review 已采集', `${value.findings.length} 项发现；审查与开发角色分离。`, 'ai-review.json');
}

function assertRemoteBranch() {
  requireGit();
  const repo = getRepo();
  if (!isAudience(repo)) throw new Error('远端操作仅允许指定演示仓库的 demo/audience-* 分支。');
  return repo;
}

export async function pushExhibitHead(confirmed, expectedHead) {
  if (!confirmed) throw new Error('会写入 GitHub；先取得操作者授权，再执行 publish --confirm。');
  const repo = assertRemoteBranch();
  if (expectedHead !== undefined && repo.head !== expectedHead) throw new Error('本地提交已变化，请刷新后重新确认。');
  if (repo.dirty) throw new Error('先审查并提交当前工作区变更；publish 不会自动 add/commit。');
  await check();
  const ai = load('ai-review.json');
  if (ai?.head !== repo.head || ai?.hash !== contentHash() || ai.status !== 'passed') throw new Error('发布前必须完成当前版本的独立 AI Review，并用 import-review 导入报告。');
  docs();
  if (gh(['api', 'user', '--jq', '.login']).toLowerCase() !== 'mongoosesyf') throw new Error('请用 Mongoosesyf 登录 GitHub CLI。');
  if (git(['ls-remote', '--exit-code', '--heads', 'origin', exhibitBase]).code !== 0) throw new Error('请先授权提交并推送 sdlc/exhibit-base 基础分支，再创建体验 PR。');
  if (getRepo().head !== repo.head || getRepo().dirty) throw new Error('推送前工作区已变化，请重新检查。');
  const stamp = reportStamp();
  const pushed = pushAudience(repo.branch, repo.head);
  if (pushed.code !== 0) throw new Error(pushed.stderr.trim() || 'push 失败。');
  const report = {
    ...stamp,
    branch: repo.branch,
    url: 'https://github.com/' + repository + '/tree/' + repo.branch,
    transcript: ['$ git push · ' + repo.branch, '已推送 ' + repo.head.slice(0, 12)],
  };
  save('push.json', report);
  return report;
}

export function openExhibitPr(confirmed, expectedHead) {
  if (!confirmed) throw new Error('请明确确认创建或查看 GitHub PR。');
  const repo = assertRemoteBranch();
  if (repo.head !== expectedHead || repo.dirty) throw new Error('请从当前已提交版本创建 PR。');
  const stamp = reportStamp();
  const pushed = load('push.json');
  if (pushed?.branch !== repo.branch || pushed.head !== stamp.head || pushed.hash !== stamp.hash) throw new Error('请先在展台确认并推送当前提交。');
  if (gh(['api', 'user', '--jq', '.login']).toLowerCase() !== 'mongoosesyf') throw new Error('请用 Mongoosesyf 登录 GitHub CLI。');
  const remoteHead = git(['ls-remote', '--exit-code', '--heads', 'origin', repo.branch]);
  if (remoteHead.code !== 0 || remoteHead.stdout.split(/\s+/)[0] !== repo.head) throw new Error('请先推送当前提交。');
  const base = exhibitBase;
  const existing = JSON.parse(gh(['pr', 'list', '--repo', repository, '--head', repo.branch, '--base', base, '--state', 'open', '--json', 'url']));
  const bodyFile = relative(repoRoot, join(stateDir, 'SUMMARY.md'));
  if (!existing.length) docs();
  const title = git(['log', '-1', '--format=%s']).stdout.trim().slice(0, 100);
  const url = existing[0]?.url ?? gh(['pr', 'create', '--repo', repository, '--head', repo.branch, '--base', base, '--title', title || 'OpenClaw 工具子包演练', '--body-file', bodyFile]);
  record('pr', 'passed', existing.length ? '更新同一个体验 PR' : '创建体验 PR', `head ${repo.head.slice(0, 12)}；等待真实 CI。`, url);
  if (load('ci.json')?.head !== repo.head) save('ci.json', { head: repo.head, time: new Date().toISOString(), status: 'pending', url, checks: [] });
  const report = { ...stamp, branch: repo.branch, url, transcript: [existing.length ? 'gh pr list → 找到现有 PR' : 'gh pr create → 已创建 PR', url] };
  save('pull-request.json', report);
  return report;
}

export async function publish(confirmed) {
  const pushed = await pushExhibitHead(confirmed);
  return openExhibitPr(confirmed, pushed.head);
}

export function sync() {
  const repo = assertRemoteBranch();
  const pr = JSON.parse(gh(['pr', 'view', repo.branch, '--repo', repository, '--json', 'url,headRefOid,statusCheckRollup,state']));
  const allChecks = (pr.statusCheckRollup ?? []).map((item) => ({ name: item.name ?? item.context, status: item.status ?? item.state, conclusion: item.conclusion ?? item.state, link: item.detailsUrl ?? item.targetUrl ?? null }));
  const checks = allChecks.filter((item) => item.name === 'SDLC / Spec, Review & Package');
  const failed = checks.some((item) => ['FAILURE', 'ERROR', 'CANCELLED', 'TIMED_OUT', 'ACTION_REQUIRED', 'STARTUP_FAILURE', 'STALE'].includes(item.conclusion));
  const complete = checks.some((item) => item.name === 'SDLC / Spec, Review & Package' && item.conclusion === 'SUCCESS') && checks.every((item) => ['SUCCESS', 'SKIPPED', 'NEUTRAL'].includes(item.conclusion));
  const status = pr.headRefOid !== repo.head ? 'pending' : failed ? 'failed' : complete ? 'passed' : 'pending';
  const report = { head: pr.headRefOid, time: new Date().toISOString(), status, url: pr.url, checks, otherChecks: allChecks.filter((item) => !checks.includes(item)), scope: 'sdlc-demo', prState: pr.state, stale: pr.headRefOid !== repo.head || repo.dirty };
  save('ci.json', report);
  record('ci', status, '同步 GitHub 真实 checks', `${checks.length} 个检查；${pr.headRefOid.slice(0, 12)}${report.stale ? ' 与本地版本不同，不能验收' : ''}`, pr.url);
  return report;
}

export function exercise(slug) {
  requireGit();
  if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(slug ?? '')) throw new Error('编号只能包含小写字母、数字和短横线，最多 40 字符。');
  const current = getRepo();
  if (current.branch !== 'sdlc/exhibit-base' || current.dirty) throw new Error('先将展台基础设施提交到干净的 sdlc/exhibit-base 分支。');
  const target = join(repoRoot, '..', `audience-${slug}`);
  if (existsSync(target)) throw new Error('体验目录已存在；请选择新编号，不覆盖已有工作。');
  const sparse = git(['sparse-checkout', 'list']);
  const created = git(['worktree', 'add', ...(sparse.code === 0 ? ['--no-checkout'] : []), '-b', `demo/audience-${slug}`, target, 'HEAD']);
  if (created.code !== 0) throw new Error(created.stderr.trim());
  if (sparse.code === 0) {
    for (const args of [
      ['read-tree', 'HEAD'],
      ['sparse-checkout', 'set', '--cone', ...sparse.stdout.trim().split('\n').filter(Boolean)],
      ['checkout-index', '--all'],
    ]) {
      const checkout = git(['-C', target, ...args]);
      if (checkout.code !== 0) throw new Error(`体验 worktree 已创建，但按需检出失败：${checkout.stderr.trim()}；保留目录供人工恢复。`);
    }
  }
  const copiedKit = join(target, relative(repoRoot, kitRoot));
  copyFileSync(join(copiedKit, 'fixtures', 'legacy-result-pipeline.mjs'), join(copiedKit, 'src', 'result-pipeline.mjs'));
  record('develop', 'info', '创建隔离体验 worktree', `audience-${slug}：真实旧版缺陷作为待修复工作区变更；没有自动提交或发布。`);
  return { target, branch: `demo/audience-${slug}`, prompt: '请运行 /sdlc-demo，修复国际电话号码脱敏缺陷，保留现有行为。' };
}

export function stageDocsGate() {
  requireGit();
  const staged = git(['diff', '--cached', '--name-only', '-z']).stdout.split('\0').filter(Boolean);
  const prefix = relative(repoRoot, kitRoot).replaceAll('\\', '/') + '/';
  if (staged.some((file) => file.startsWith(`${prefix}src/`)) && !staged.includes(`${prefix}docs/result-pipeline.md`)) throw new Error('演示模块代码变更必须在同一提交更新 docs/result-pipeline.md（行为或修复说明），不能只生成被忽略的 artifact。');
  const unstaged = git(['diff', '--name-only', '-z']).stdout.split('\0').filter(Boolean);
  const untracked = git(['ls-files', '--others', '--exclude-standard', '-z', '--', prefix]).stdout.split('\0').filter(Boolean);
  if (staged.some((file) => file.startsWith(prefix)) && (unstaged.some((file) => file.startsWith(prefix)) || untracked.length)) throw new Error('演示模块存在未暂存或未跟踪文件；暂存完整变更后重验，避免测试工作区却提交另一版本。');
}

export async function runAction(action) {
  if (action === 'build') return build();
  if (action === 'test-package') return testPackage();
  if (action === 'release-local') return releaseLocal();
  if (action === 'run-release') return runRelease();
  if (action === 'ai-notes') return aiNotes();
  if (action === 'feedback') return feedback();
  if (action === 'repair') return repair('FB-01', verify, check);
  if (action === 'verify') return verify();
  if (action === 'reproduce') return verify(true);
  if (action === 'review') return review();
  if (action === 'docs') return docs();
  if (action === 'sync') return sync();
  throw new Error('未知演示操作。');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [action, arg] = process.argv.slice(2);
  try {
    let result;
    if (action === 'check') result = await check();
    else if (action === 'publish') result = await publish(arg === '--confirm');
    else if (action === 'exercise') result = exercise(arg);
    else if (action === 'import-review') result = importAiReview(arg);
    else if (action === 'repair') result = await repair(arg, verify, check);
    else if (action === 'stamp') result = reportStamp();
    else if (action === 'doctor') result = { node: process.version, repo: getRepo(), kitRoot, repoRoot, gh: command(process.env.SDLC_GH_BIN || 'gh', ['--version']).code === 0, stateDir };
    else result = await runAction(action);
    console.log(JSON.stringify(result ?? { ok: true }, null, 2));
    if (['verify', 'test-package'].includes(action) && result.failed) process.exitCode = 1;
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
