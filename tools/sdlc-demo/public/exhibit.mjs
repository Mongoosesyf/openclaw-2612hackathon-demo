const repository = 'Mongoosesyf/openclaw-2612hackathon-demo';
const remote = 'https://github.com/' + repository;
const base = 'sdlc/exhibit-public';
const cli = 'node tools/sdlc-demo/cli.mjs ';
const stages = [
  { id: 'development', name: '研发与构建', title: '开发、提交与打包', product: 'Git · PR · 工具包', motif: 'CODE', text: '在独立的 Qoder CLI 里开发，从源代码打出可执行的工具包。' },
  { id: 'testing', name: '自动化测试', title: '用断言验收产物', product: 'Feature · Asserts', motif: 'TEST', text: '先明确通过标准，再执行归档里的文件工具和结果处理器。' },
  { id: 'release', name: '发布', title: '审阅说明并发布', product: 'Changelog · Releases', motif: 'SHIP', text: '用实际分支差异和验收结果撰写 Changelog，审阅后发布。' },
  { id: 'feedback', name: '反馈与修复', title: '从反馈开始下一轮', product: 'GitHub Issues · 回流', motif: 'LOOP', text: '从真实 Issue 选一个问题，在 Qoder CLI 复现、修复并回归。' },
];
const $ = (id) => document.getElementById(id);
function element(tag, text, className) {
  const value = document.createElement(tag);
  if (text !== undefined) value.textContent = text;
  if (className) value.className = className;
  return value;
}

const home = { title: [...$('title').childNodes], text: $('description').textContent };
const actions = [...document.querySelectorAll('[data-action]')];
let state;
let busy = false;
let notesEdited = false;
let notesVersion;

function notice(message = '', failed = false) {
  $('status').textContent = message;
  $('status').hidden = !message;
  $('status').dataset.tone = failed ? 'error' : '';
}

async function copyText(text, button) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const field = element('textarea');
    field.value = text;
    field.className = 'clipboard-fallback';
    document.body.append(field);
    field.select();
    const copied = document.execCommand('copy');
    field.remove();
    button.focus();
    if (!copied) throw new Error('剪贴板不可用，可以展开内容后手动复制。');
  }
  const label = button.textContent;
  button.textContent = '已复制';
  button.disabled = true;
  setTimeout(() => { button.textContent = label; button.disabled = false; }, 900);
}

function snippet(title, text, { hint, spec, open = false, command = false } = {}) {
  const row = element('div', undefined, 'snippet');
  const details = element('details');
  details.open = open;
  details.append(element('summary', title));
  if (hint) details.append(element('p', hint));
  if (spec) {
    details.append(element('pre', spec));
    const payload = element('details');
    payload.append(element('summary', '查看完整提示词'), element('pre', text));
    details.append(payload);
  } else details.append(element('pre', text));
  const button = element('button', command ? '复制命令' : '复制提示词', 'button snippet-copy');
  button.type = 'button';
  button.setAttribute('aria-label', button.textContent + ' · ' + title);
  button.addEventListener('click', () => void copyText(text, button).catch((error) => notice(error.message, true)));
  row.append(details, button);
  return row;
}
function addSnippet(id, title, text, options) { $(id).append(snippet(title, text, options)); }

addSnippet('launch-snippet', '启动真实 Qoder CLI',
  "$env:QODER_ENV = 'prod'\nqodercli",
  { command: true, hint: '从仓库根目录运行。首次使用请先登录 Qoder 或在终端配置 PAT。' });
addSnippet('base-recovery', '返回稳定基线 · origin/' + base,
  ['if (git status --porcelain) {',
    "  git stash push --include-untracked -m 'SDLC workshop backup'",
    "  if ($LASTEXITCODE -ne 0) { throw '使用下方的干净副本方案。' }",
    '}',
    'git fetch --depth 1 origin +refs/heads/' + base + ':refs/remotes/origin/' + base,
    'if ($LASTEXITCODE -eq 0) { git switch --detach origin/' + base + ' }'].join('\n'),
  { command: true, hint: '保留旧分支，暂存未提交的改动。切到远端基线后，再执行「新建观众分支」。' });
addSnippet('repo-prompts', '介绍一下这个仓库',
  '介绍当前 OpenClaw 展台分支。先读 README.md、tools/sdlc-demo/AGENTS.md 和 docs/tool-quickstart.md（在 tools/sdlc-demo 中）。用四点说明代码位置、被测工具包、本机运行方式和 GitHub Actions 的交接。');
addSnippet('repo-prompts', '我可以在这里开发什么？',
  '只读检查当前仓库。结合 tools/sdlc-demo/src、acceptance.json 和本地 Git 状态，分别建议一个文档任务、一个小功能和一个可回归的问题。给出要改的文件与验收命令，等我选任务。');
addSnippet('branch-snippet', '新建观众分支',
  ["if (git status --porcelain) { Write-Error 'Review pending changes first.' } else {",
    '  git fetch --depth 1 origin ' + base,
    '  if ($LASTEXITCODE -eq 0) { git switch -c "demo/audience-public-$(Get-Date -Format yyyyMMdd-HHmmss)" FETCH_HEAD }',
    '}'].join('\n'),
  { command: true, hint: '从远端 ' + base + ' 创建新分支。' });
addSnippet('branch-snippet', '备用 · 克隆干净副本',
  'git -C .. clone --depth 1 --single-branch --branch ' + base + ' ' + remote + '.git openclaw-workshop-clean',
  { command: true, hint: '遇到冲突、无法切换时，从当前仓库根目录运行，旧目录保留。要让展台读新目录，在服务仓库把 SDLC_WORKSPACE 改为 ../openclaw-workshop-clean 后重启。' });

const taskSuffix = ' 用合成样本，修改前先跑出失败断言，修复后重跑 check、build、test-package。行为变更同步更新 tools/sdlc-demo/docs/result-pipeline.md。给出 diff，等我决定是否提交。';
addSnippet('development-prompts', '入门 · 补充文件工具文档',
  '阅读 tools/sdlc-demo/src/file-tools.mjs 和 acceptance.json，为 tools/sdlc-demo/docs/tool-quickstart.md 补一个可运行的读取示例，注明 path、fixture、预期 status 和 content。用现有 runner 验证示例；只改文档，给我看 diff。');
addSnippet('development-prompts', '进阶 · 跳过无变化写入',
  '在观众分支实现一个小功能：原文和替换内容相同、且原文唯一匹配时，返回 unchanged，原样保留文件。修改 tools/sdlc-demo/src/file-tools.mjs，新增 FILE-EDIT-NO-CHANGE 归档断言。' + taskSuffix);
addSnippet('development-prompts', '修 Bug · Windows 换行',
  '用 tools/sdlc-demo/src/file-tools.mjs 复现 CRLF 文档插入多行时出现的混合换行。在 acceptance.json 新增 FILE-EDIT-CRLF，比较完整 content，确保 CRLF 文档中插入的各行继续使用 CRLF。若本分支已经修复，展示现有证据。' + taskSuffix);

addSnippet('git-snippets', '检查、暂存与提交',
  ['git status -sb', 'git add -A -- tools/sdlc-demo', 'git diff --cached --stat', 'git commit -m "fix(sdlc): describe your change"'].join('\n'),
  { command: true, hint: '一次暂存 tools/sdlc-demo 下的改动（含新文件）。核对文件清单并换成自己的提交说明。' });
addSnippet('git-snippets', '推送并创建 PR',
  ['git status -sb', 'git push -u origin HEAD', '',
    'gh pr create --repo ' + repository + ' --base ' + base + ' --head "$(git branch --show-current)" --fill'].join('\n'),
  { command: true, hint: '确认当前在 demo/audience-public-*。推送成功后执行最后一行，自动使用当前分支。若已有 PR，推送会更新它。' });
addSnippet('build-snippet', '打包当前工作区', cli + 'build',
  { command: true, open: true, hint: '产物写入 .sdlc-demo/packages/。打包完成后点网页右上角「刷新」。' });

const acceptance = [
  ['FILE-READ', '读取文本文件', '传入 fixture 和 operation {tool: "read", path: "release-notes.md"}。', ['status 等于 read。', 'content 与 fixture 逐字相同，包含结尾换行。']],
  ['FILE-EDIT-UNIQUE', '唯一匹配时编辑', '传入 fixture、path、oldText 和 newText。', ['status 等于 edited。', '只替换指定的文本，其余内容和换行保持原样。']],
  ['FILE-EDIT-AMBIGUOUS', '重复匹配时拒绝修改', '让 oldText 在 fixture 中出现两次。', ['status 等于 ambiguous。', 'content 等于原始 fixture。']],
  ['PRODUCT-OUTPUT', '处理结构化工具结果', '传入 rows，每条含 id 和 result。', ['保留记录 id 和数值字段。', 'summary.total 等于输入条数。']],
];
for (const [id, title, scenario, criteria] of acceptance) {
  const spec = 'Feature: ' + title + '\n' + scenario + '\n\nAsserts:\n' + criteria.map((row) => '- ' + row).join('\n');
  const prompt = '验收当前 OpenClaw 工具包。读取 tools/sdlc-demo/acceptance.json 中的 ' + id +
    '，保留规约和输入。执行 ' + cli + 'test-package，读取 .sdlc-demo/package-tests.json，报告本用例的实际状态、归档 SHA-256 和失败详情。若当前提交缺少匹配的包，先运行 ' + cli + 'build。\n\n' + spec;
  addSnippet('test-specs', title, prompt, { spec, open: id === 'FILE-READ' });
}
addSnippet('test-specs', '自定义 · 验证本分支功能',
  '阅读当前分支相对 ' + base + ' 的 diff，选择一个可观察的新增行为。按 Feature / Asserts 写一条用例，逐条列出输入、期望值、通过标准。给出符合 tools/sdlc-demo/acceptance.json 的条目：id、title、fixture/operation 或 rows、asserts[{path,equals}]。先请我确认，再追加用例、重新打包并运行 test-package。报告实测结果和产物 SHA-256。');
addSnippet('test-snippet', '解包并运行全部断言', cli + 'test-package',
  { command: true, open: true, hint: '通过标准：当前包的验收报告中 failed = 0 且 passed = total。' });

addSnippet('changelog-prompt', '让 Qoder CLI 写草稿',
  '读取当前分支对 ' + base + ' 的 Git diff 和提交记录，核对 .sdlc-demo/build.json 与 .sdlc-demo/package-tests.json 的 head、digest 和验收统计。草稿开头三行分别写 Git SHA: <完整提交>、Git Branch: <当前分支>、Package SHA-256: <当前已验收归档摘要>。下方写用户可见变更、测试结果和已知限制。以 UTF-8 覆盖写入 .sdlc-demo/AI-CHANGELOG.md。若缺少匹配的验收报告，先说明需要重新打包验收，保留原稿。');
addSnippet('release-snippet', '备选 · 用终端同步验收',
  cli + 'sync',
  { command: true, hint: '在观众仓库根目录运行后点「刷新」。如果 gh 未加入 PATH，可先把 SDLC_GH_BIN 指向 GitHub CLI 的安装位置。' });
addSnippet('release-snippet', '生成本机发布包', cli + 'release-local',
  { command: true, hint: '远端发布时，在当前观众分支的 PR checks 通过后同步检查，再由有写权限的操作者确认预发布。' });
addSnippet('release-snippet', '让 Qoder CLI 核对发布条件',
  '只读检查当前 Git HEAD、已审阅的 Changelog 和当前 PR 的 GitHub Actions。用 gh pr checks 和归档报告确认同一提交、全部验收通过、SHA-256 一致。列出通过项和阻塞项，给出 PR、Actions 链接。审阅确认前保持发布待执行。');
addSnippet('issue-triage', '让 Qoder CLI 拉取并分诊',
  '读取 ' + remote + '/issues（可运行 gh issue list --repo ' + repository + ' --state open）。列出编号、用户现象、可复现证据、优先级 P1/P2/P3 和下一步。区分证据与假设，推荐一条适合当前工具包的 Issue；先等我选择。');

for (const [i, stage] of stages.entries()) {
  const link = element('a');
  link.href = '#' + stage.id;
  link.append(element('span', '0' + (i + 1), 'step'), element('strong', stage.name), element('small', stage.product));
  $('flow').append(link);
}

function navigate() {
  const key = location.hash.slice(1).replace(/^hall=/, '');
  const index = stages.findIndex((stage) => stage.id === (key === 'build' ? 'development' : key));
  const active = stages[index];
  $('base-recovery').hidden = active?.id !== 'development';
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== (active?.id ?? 'home');
  for (const [i, link] of [...$('flow').children].entries()) {
    if (i === index) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  for (const [i, tile] of [...document.querySelectorAll('.tile')].entries()) tile.classList.toggle('active', i === index);
  $('eyebrow').textContent = active ? 'SDLC / 0' + (index + 1) + ' · ' + active.product : 'OPENCLAW';
  if (active) $('title').textContent = active.title;
  else $('title').replaceChildren(...home.title);
  $('description').textContent = (active ?? home).text;
  $('hero').classList.toggle('hero-home', !active);
  $('home-flow').hidden = Boolean(active);
  $('home-art').hidden = Boolean(active);
  $('stage-art').hidden = !active;
  if (active) {
    $('motif').textContent = active.motif;
    $('hero').after($('flow'));
  } else $('home-flow').append($('flow'));
  const previous = stages[index - 1];
  const next = stages[(index + 1) % stages.length];
  $('previous').href = previous ? '#' + previous.id : '#home';
  $('previous').textContent = previous ? '← ' + previous.name : '← SDLC 总览';
  $('next').hidden = !active;
  $('next').href = '#' + next.id;
  $('next').textContent = next.name + ' →';
}

async function request(path, body) {
  const response = await fetch(path, body === undefined ? {} : {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'HTTP ' + response.status);
  return data;
}

const current = (report) => Boolean(report && !report.stale);
const short = (value) => value?.slice(0, 12) ?? '—';
const passed = (report) => current(report) && report.total > 0 && report.failed === 0 && report.passed === report.total;
function githubLink(id, url, fallback) {
  const link = $(id);
  const target = typeof url === 'string' && url.startsWith(remote + '/') ? url : fallback;
  link.hidden = !target;
  if (target) link.href = target;
}
function gates() {
  const { repo, reports, ciSyncEnabled, operatorEnabled } = state ?? {};
  for (const button of actions) {
    const id = button.dataset.action;
    const allowed = {
      'load-notes': Boolean(repo?.head),
      'save-notes': Boolean(repo?.head && $('notes').value.trim()),
      'download-notes': Boolean($('notes').value.trim()),
      'release-local': passed(reports?.packageTests),
      'sync': Boolean(ciSyncEnabled),
      'github-release': operatorEnabled && !repo?.dirty && current(reports?.draft) && current(reports?.ci) && reports.ci.status === 'passed',
    };
    button.disabled = busy || (id in allowed && !allowed[id]);
  }
  $('release-operator-hint').hidden = Boolean(operatorEnabled);
}

function render() {
  const { repo, reports } = state;
  $('workspace').replaceChildren(element('strong', '本地 Git '), document.createTextNode(
    repo.branch + ' · ' + short(repo.head) + ' · ' + (repo.dirty ? '有本地改动' : '工作树干净')));
  githubLink('dev-branch', repo.branchUrl);
  githubLink('release-branch', repo.branchUrl);
  if (!current(reports.build)) $('build-result').textContent = reports.build ? '产物属于旧版本，请重新打包。' : '等待本机构建。';
  else $('build-result').textContent = '已构建 · SHA-256 ' + short(reports.build.digest);
  $('package-link').hidden = !current(reports.build);
  const tests = reports.packageTests;
  const samePackage = current(tests) && current(reports.build) && tests.digest === reports.build.digest;
  $('test-result').textContent = samePackage ? tests.passed + '/' + tests.total + ' 通过 · SHA-256 ' + short(tests.digest)
    : tests ? '验收结果属于旧产物，请重新运行。' : '等待归档测试。';
  $('test-link').hidden = $('test-details').hidden = !samePackage;
  $('test-rows').replaceChildren(...(samePackage ? tests.cases : []).map((test) => {
    const row = element('tr');
    row.append(element('td', test.id + ' · ' + test.title), element('td',
      test.status === 'passed' ? '通过' : test.detail || '未通过', test.status === 'passed' ? 'passed' : 'failed'));
    return row;
  }));

  const version = repo.branch + ':' + repo.head;
  if (version !== notesVersion) {
    notesVersion = version;
    notesEdited = false;
    $('notes').value = '';
  }
  if (!notesEdited) $('notes').value = current(reports.draft) ? reports.draft.text : '';
  $('release-checklist').replaceChildren(...[
    ['当前归档已通过本机测试', samePackage && passed(tests)],
    ['Changelog 已审阅保存', current(reports.draft)],
    ['当前提交的 GitHub Actions 通过', current(reports.ci) && reports.ci.status === 'passed'],
  ].map(([label, done]) => element('li', (done ? '✓ ' : '○ ') + label, done ? 'passed' : '')));
  const ci = reports.ci;
  $('ci-message').textContent = !ci ? '等待同步当前分支的 PR 检查。'
    : ci.stale ? '已同步的 PR 状态对应其他版本，请核对本地提交后重新同步。'
    : '已同步 ' + ({ passed: '· 验收通过', failed: '· 验收失败', pending: '· 等待验收' }[ci.status] ?? '') + ' · ' + short(ci.head);
  githubLink('ci-pr', ci?.url);
  const local = current(reports.release);
  const published = current(reports.githubRelease);
  $('release-links').hidden = !local;
  $('release-result').textContent = published ? 'GitHub 预发布 · ' + reports.githubRelease.tag
    : local ? '本机版本已发布 · SHA-256 ' + short(reports.release.digest) : '等待通过归档验收。';
  githubLink('github-release', published && reports.githubRelease.url, remote + '/releases');
  $('github-release').textContent = published ? '查看本次 GitHub 预发布 ↗' : 'GitHub Releases ↗';
  gates();
}

async function refresh() {
  state = await request('/api/state');
  render();
}

function repair(issue) {
  const reference = issue ? '#' + issue.number + ' ' + issue.url : '我指定的 GitHub Issue';
  const prompt = '读取 ' + reference + ' 的描述，并只在当前观众分支处理。先用合成输入写出最小复现和验收断言；若无法复现，列出证据和需要补充的信息。修复后同步更新产品说明，执行 check、build 和 test-package。展示修复前后结果、改动文件与建议 commit message，等我决定是否提交并推送。';
  $('repair-prompt').replaceChildren(snippet(issue ? '修复 ' + reference.split(' ')[0] : '通用复现与修复提示词', prompt,
    { hint: issue?.title }));
}

function renderIssues(issues) {
  $('github-issues').replaceChildren(...issues.map((issue) => {
    const row = element('article', undefined, 'issue-row');
    const title = element('a', '#' + issue.number + ' · ' + issue.title);
    title.href = remote + '/issues/' + encodeURIComponent(issue.number);
    title.target = '_blank';
    title.rel = 'noreferrer';
    const button = element('button', '选择修复', 'button');
    button.type = 'button';
    button.addEventListener('click', () => { repair({ ...issue, url: title.href }); $('repair-prompt').scrollIntoView({ block: 'nearest' }); });
    row.append(title, button);
    return row;
  }));
  if (!issues.length) $('github-issues').append(element('p', '当前没有打开的 Issue。'));
}

async function act(action) {
  if (busy) return;
  busy = true;
  gates();
  notice();
  try {
    if (action === 'pull-issues') renderIssues(await request('/api/issues'));
    else if (action === 'load-notes') {
      await refresh();
      const response = await fetch('/api/artifact?name=AI-CHANGELOG.md');
      if (!response.ok) throw new Error('请先在 Qoder CLI 生成 .sdlc-demo/AI-CHANGELOG.md。');
      const notes = await response.text();
      const head = /^Git SHA:\s*([a-f0-9]{40})\s*$/im.exec(notes)?.[1];
      if (head !== state.repo.head) throw new Error('草稿 SHA 与工作区不一致，请用当前分支重新生成。');
      const branch = /^Git Branch:[ \t]*([^\r\n]*)/im.exec(notes)?.[1].trim();
      if (branch !== undefined && branch !== state.repo.branch) throw new Error('草稿分支与当前分支不一致，请重新生成。');
      const digest = /^Package SHA-256:[ \t]*([^\r\n]*)/im.exec(notes)?.[1].trim();
      const { build, packageTests } = state.reports;
      if (digest !== undefined && (!current(build) || !passed(packageTests) || digest !== build.digest || digest !== packageTests.digest)) {
        throw new Error('草稿对应的归档与当前验收不一致，请重新生成。');
      }
      if (notes.length > 7000) throw new Error('草稿超过 7000 字符，请先精简。');
      $('notes').value = notes;
      notesEdited = true;
      notice('已载入当前提交的 Qoder 草稿。');
    } else if (action === 'download-notes') {
      const url = URL.createObjectURL(new Blob([$('notes').value], { type: 'text/markdown;charset=utf-8' }));
      const link = element('a');
      link.href = url;
      link.download = 'CHANGELOG.md';
      link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } else if (action === 'refresh') await refresh();
    else {
      if (action === 'sync') $('ci-message').textContent = '正在向 GitHub 查询最新验收…';
      if (action === 'github-release' && !confirm('将当前提交通过 Actions 验收的包和审阅稿发布到 GitHub？')) return;
      const data = await request('/api/action', {
        action, head: state.repo.head, branch: state.repo.branch,
        ...(action === 'save-notes' ? { text: $('notes').value } : {}),
        ...(action === 'github-release' ? { confirm: true } : {}),
      });
      if (action === 'save-notes') notesEdited = false;
      await refresh();
      if (action !== 'sync') notice(action === 'save-notes' ? '已保存审阅稿。' : data.message);
    }
  } catch (error) {
    if (action === 'sync') $('ci-message').textContent = '同步失败 · ' + error.message;
    notice(error.message, true);
  } finally {
    busy = false;
    gates();
  }
}

$('notes').addEventListener('input', () => { notesEdited = true; gates(); });
$('refresh').addEventListener('click', () => void act('refresh'));
for (const button of actions) button.addEventListener('click', () => void act(button.dataset.action));
window.addEventListener('hashchange', () => { navigate(); void act('refresh'); });
repair();
navigate();
void act('refresh');
