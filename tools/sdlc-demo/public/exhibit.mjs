const stages = [
  { id: 'development', name: '研发与构建', title: 'AI驱动自动化开发', product: 'Qoder CLI · PR · 工具包', motif: 'CODE', text: 'AI辅助自动化开发、提交、构建，以清晰架构引导高质量产出' },
  { id: 'testing', name: '自动化测试', title: 'AI辅助自动化测试', product: 'Feature · Asserts', motif: 'TEST', text: '编辑规约并执行包内断言。GitHub Actions 对 PR 的准确版本自动测试。' },
  { id: 'release', name: '发布', title: 'AI辅助发布', product: '门禁 · Changelog', motif: 'SHIP', text: '生成并审阅 Changelog。远端预发布使用通过 GitHub Actions 验收的同一份包。' },
  { id: 'feedback', name: '反馈与修复', title: '反馈与自动化修复', product: 'GitHub Issues · 回流', motif: 'LOOP', text: 'AI拉取真实issues，自动化批量打标反馈，并执行复现和修复' },
];
const $ = (id) => document.getElementById(id);
const home = { title: [...$('title').childNodes], text: $('description').textContent };
const node = (tag, text, className) => {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
};
const short = (value) => value?.slice(0, 12) ?? '无';
const decision = { passed: '已通过', failed: '失败', pending: '等待' };
const aiActions = new Set(['feedback', 'ai-notes', 'repair', 'develop-task', 'file-agent', 'tag-issues', 'transfer-issue', 'commit-local']);
const operatorActions = new Set(['preview', 'develop-task', 'save-assertions', 'save-file-assertions', 'commit-local', 'push-branch', 'open-pr', 'save-notes', 'github-release', 'seed-issues', 'pull-issues', 'tag-issues', 'transfer-issue']);
const presets = {
  docs: {
    prompt: '请在 docs/tool-quickstart.md 补充一个可运行的 Agent 文件读写示例。说明 read 和 edit 的输入、唯一匹配与重复匹配的行为，并提供运行验收的命令。',
    message: 'docs(sdlc): explain Agent file tools',
  },
  file: {
    prompt: '请让 Agent 文件工具在替换内容与原文相同时返回 unchanged，且跳过写入。先复现，再补充回归断言及行为说明。',
    message: 'feat(sdlc): skip unchanged file edits',
  },
};
const fileCaseIds = ['FILE-READ', 'FILE-EDIT-UNIQUE', 'FILE-EDIT-AMBIGUOUS'];
const pullsUrl = 'https://github.com/Mongoosesyf/openclaw-2612hackathon-demo/pulls';
const confirmations = {
  'commit-local': '将已审阅的差异提交到当前本机分支？',
  'push-branch': '将当前提交推送到公开 GitHub 观众分支？',
  'open-pr': '为已推送的观众分支创建或复用公开 GitHub PR？',
  'github-release': '将 CI 产物与已保存的 Changelog 发布为公开 GitHub 预发布？',
  'seed-issues': '在演示仓库创建公开的合成 Issues？',
};
const buttons = Array.from(document.querySelectorAll('[data-action]'));
const tiles = Array.from(document.querySelectorAll('.tile'));
let state;
let samples = [];
let assertions = [];
let busy = false;
let patchStamp;
let selectedIssue;
let assertionEdited = false;
let fileCasesEdited = false;
let notesEdited = false;
let transferPrompt = '';
let transferIssue;
let pushedHead;

for (const [index, stage] of stages.entries()) {
  const anchor = document.createElement('a');
  anchor.href = '#' + stage.id;
  anchor.append(node('span', `0${index + 1}`, 'step'), node('strong', stage.name), node('small', stage.product));
  $('flow').append(anchor);
}

function navigate() {
  const key = location.hash.slice(1).replace(/^hall=/, '');
  const index = stages.findIndex((stage) => stage.id === (key === 'build' ? 'development' : key));
  const active = stages[index];
  const section = active?.id ?? 'home';
  for (const view of document.querySelectorAll('.view')) view.hidden = view.id !== section;
  for (const [i, anchor] of Array.from($('flow').children).entries()) {
    if (i === index) anchor.setAttribute('aria-current', 'page');
    else anchor.removeAttribute('aria-current');
    tiles[i].classList.toggle('active', i === index);
  }
  $('eyebrow').textContent = active ? `SDLC / 0${index + 1} · ${active.product}` : 'OPENCLAW × QODER';
  if (active) $('title').textContent = active.title;
  else $('title').replaceChildren(...home.title);
  $('description').textContent = (active ?? home).text;
  $('hero').classList.toggle('hero-home', !active);
  $('home-flow').hidden = Boolean(active);
  $('home-art').hidden = Boolean(active);
  $('stage-art').hidden = !active;
  if (active) $('motif').textContent = active.motif;
  if (active) $('hero').after($('flow'));
  else $('home-flow').append($('flow'));
  $('next').hidden = !active;
  const following = stages[(index + 1) % stages.length];
  $('next').href = '#' + following.id;
  $('next').textContent = `${index === stages.length - 1 ? '开始下一轮' : '下一阶段'} · ${following.name} →`;
  const previous = stages[index - 1];
  $('previous').href = previous ? '#' + previous.id : '#home';
  $('previous').textContent = previous ? `← 上一阶段 · ${previous.name}` : '← SDLC 总览';
}

function announce(message, error = false) {
  $('status').hidden = !message;
  $('status').textContent = message;
  $('status').dataset.tone = error ? 'error' : '';
}

async function request(path, body) {
  const options = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const response = await fetch(path, { ...options, cache: 'no-store' });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
  return data;
}

function result(id, text, failed = false) {
  $(id).textContent = text;
  $(id).dataset.tone = failed ? 'error' : '';
}

const callSummary = (calls) => calls.map(({ tool, path, status }) => `${tool}(${path}) · ${status}`).join(' → ');
const statusOf = (report, entry) => !entry ? '待测试' : report.stale ? '已过期' : decision[entry.status];
const current = (report) => Boolean(report && !report.stale && report.head === state?.repo.head);

function setGithubLink(id, url, fallback) {
  const link = $(id);
  const safe = [url, fallback].find((value) => typeof value === 'string' && /^https:\/\/github\.com\/Mongoosesyf\/openclaw-2612hackathon-demo\//i.test(value));
  link.hidden = !safe;
  if (safe) link.href = safe;
}

function terminal(id, lines, append = false) {
  const text = Array.isArray(lines) ? lines.filter((line) => typeof line === 'string' && line.trim()).join('\n') : '';
  if (!text) return false;
  const output = $(id);
  output.textContent = append && output.textContent ? output.textContent + '\n\n' + text : text;
  return true;
}

function fileCaseFields(item) {
  const expected = (key) => item.asserts.find((entry) => entry.path?.length === 1 && entry.path[0] === key);
  const fields = [
    ['样例文件内容', item.fixture, 3, (value) => { item.fixture = value; }],
    ['匹配原文', item.operation.oldText, 2, (value) => { item.operation.oldText = value; }],
    ['替换文字', item.operation.newText, 2, (value) => { item.operation.newText = value; }],
    ['期望状态', expected('status')?.equals, 0, (value) => { expected('status').equals = value; }],
    ['期望文件内容', expected('content')?.equals, 3, (value) => { expected('content').equals = value; }],
  ];
  return fields.filter(([, value]) => typeof value === 'string');
}

function renderFileAssertions(report, cases) {
  if (!fileCasesEdited) {
    const cards = fileCaseIds.map((id) => assertions.find((item) => item.id === id && item.operation)).filter(Boolean).map((item) => {
      const card = node('fieldset', '', 'assertion-card');
      card.dataset.case = item.id;
      card.append(node('legend', item.title), node('p', `${item.operation.tool} · ${item.operation.path}`), node('div', '', 'assertion-status'));
      for (const [label, value, rows] of fileCaseFields(item)) {
        const field = node('label', label);
        const input = node(rows ? 'textarea' : 'input', '', 'assertion-input');
        if (rows) input.rows = rows;
        input.value = value;
        input.readOnly = !state.operatorEnabled;
        field.append(input);
        card.append(field);
      }
      return card;
    });
    $('file-assertions').replaceChildren(...cards);
  }
  for (const card of $('file-assertions').children) {
    const entry = cases.get(card.dataset.case);
    const status = card.querySelector('.assertion-status');
    status.textContent = statusOf(report, entry);
    status.className = `assertion-status ${report?.stale ? '' : entry?.status ?? ''}`;
  }
}

function collectFileAssertions() {
  const updated = structuredClone(assertions);
  for (const card of $('file-assertions').children) {
    const item = updated.find((entry) => entry.id === card.dataset.case);
    if (!item?.operation) throw new Error('文件用例已变化，请刷新后重新编辑。');
    const fields = card.querySelectorAll('.assertion-input');
    fileCaseFields(item).forEach(([, original, , save], index) => {
      const value = fields[index].value;
      const normalized = original.replace(/\r\n/g, '\n');
      if (value !== normalized) save(original.includes('\r\n') ? value.replace(/\n/g, '\r\n') : value);
    });
  }
  return updated;
}

function renderTests(report) {
  const cases = new Map((report?.cases ?? []).map((item) => [item.id, item]));
  renderFileAssertions(report, cases);
  const specs = [
    ...state.spec.asserts,
    ...assertions.filter(({ id }) => !fileCaseIds.includes(id)).map(({ id, title, asserts }) => ({
      id, title, asserts: (asserts ?? []).map(({ path, equals }) => `${path?.join('.') ?? '缺少 path'} = ${JSON.stringify(equals)}`),
    })),
    { id: 'PACKAGED-CLI', title: '解包后启动 Agent CLI', asserts: ['处理合成样例，检查摘要中的总量、去重和脱敏计数。'] },
  ];
  const rows = specs.map((spec) => {
    const item = cases.get(spec.id);
    const row = document.createElement('tr');
    const condition = node('td', spec.title);
    const detail = node('details', '');
    detail.append(node('summary', '查看断言'));
    const list = document.createElement('ul');
    list.append(...spec.asserts.map((line) => node('li', line)));
    detail.append(list);
    if (item?.status === 'failed') detail.append(node('p', item.detail, 'failed'));
    condition.append(detail);
    const status = statusOf(report, item);
    row.append(node('td', spec.id), condition, node('td', status, report?.stale ? '' : item?.status));
    return row;
  });
  $('test-rows').replaceChildren(...rows);
}

function renderFeedback(release, feedback) {
  const labels = feedback?.digest === release?.digest ? feedback?.items ?? [] : [];
  const items = samples.map((sample) => {
    const label = labels.find((item) => item.id === sample.id);
    const card = document.createElement('article');
    card.append(node('small', `${sample.id} · ${sample.source}${label ? ` · ${label.tag} · ${label.priority}` : ''}`), node('h3', sample.title), node('p', label ? `${sample.detail} ${label.reason}` : sample.detail));
    if (sample.reproduction) {
      const link = node('button', '选择这条反馈 →', 'plain');
      link.type = 'button';
      link.addEventListener('click', () => {
        $('feedback-repair').scrollIntoView({ block: 'nearest' });
        document.querySelector('[data-action="reproduce"]').focus();
      });
      card.append(link);
    }
    return card;
  });
  $('feedback-list').replaceChildren(...items);
  result('feedback-result', labels.length ? `Qoder 已标记 ${labels.length} 条 · 发布包 ${short(release.digest)}` : '尚未打标。');
}

function gateButtons() {
  const committed = Boolean(state?.repo.head && !state.repo.dirty);
  const pushed = current(state?.reports.pushed) || pushedHead === state?.repo.head;
  const releaseReady = committed && current(state?.reports.ci) && state.reports.ci.status === 'passed' && current(state.reports.draft);
  for (const button of buttons) {
    const action = button.dataset.action;
    const enabled = !aiActions.has(action) || state?.aiEnabled;
    const audience = action !== 'repair' || /^demo\/audience-/.test(state?.repo.branch ?? '');
    const operator = !operatorActions.has(action) || state?.operatorEnabled;
    const ready = (action !== 'commit-local' || patchStamp?.patch && patchStamp.head === state?.repo.head) &&
      (action !== 'push-branch' || committed && current(state?.reports.aiReview)) && (action !== 'open-pr' || committed && pushed) &&
      (action !== 'github-release' || releaseReady) &&
      (action !== 'transfer-issue' || selectedIssue) && (action !== 'save-file-assertions' || $('file-assertions').childElementCount);
    button.disabled = busy || !enabled || !audience || !operator || !ready;
    button.title = !operator || !audience ? '请在观众工作树启用交互模式' : !enabled ? '请启用 Qoder CLI' : '';
  }
}

function showPatch(value) {
  patchStamp = value.patch ? value : undefined;
  $('diff').textContent = value.patch || '工作区无未提交差异。';
  $('dev-diff').hidden = false;
  $('dev-diff').open = true;
}

function renderIssues(items = []) {
  if (!items.some((item) => item.number === selectedIssue)) selectedIssue = undefined;
  $('github-issues').replaceChildren(...items.map((item) => {
    const article = node('article', '');
    const link = node('a', `#${item.number} ${item.title} ↗`);
    if (item.url.startsWith('https://github.com/Mongoosesyf/openclaw-2612hackathon-demo/issues/')) link.href = item.url;
    link.target = '_blank';
    link.rel = 'noreferrer';
    article.append(link, node('p', item.priority ? `${item.priority} · ${item.reason}` : item.body));
    if (item.repair) {
      const select = node('button', selectedIssue === item.number ? '已选择' : '选择此 Issue', 'plain');
      select.type = 'button';
      select.addEventListener('click', () => {
        selectedIssue = item.number;
        $('issue-prompt').value = `请复现并修复 GitHub Issue #${item.number}。${item.title}\n${item.body ?? ''}\n先跑出失败的规约，再补充回归验证。`.slice(0, 1200);
        renderIssues(items);
        gateButtons();
      });
      article.append(select);
    }
    return article;
  }));
  $('issue-task').hidden = !selectedIssue;
  $('issue-selection').textContent = selectedIssue ? `已选择 GitHub Issue #${selectedIssue}` : '请先选择一条可修复的 Issue。';
}

function render() {
  const { repo, reports } = state;
  const { build, packageTests: tests, release, aiNotes: notes, feedback, ci, reproduction } = reports;
  const packageReport = tests && { ...tests, stale: tests.stale || tests.digest !== build?.digest };
  $('workspace').replaceChildren(
    node('strong', '本地 Git '),
    document.createTextNode(`${repo.branch} · ${short(repo.head)} · ${repo.dirty ? '有本地改动' : '工作树干净'} · AI ${state.aiEnabled ? '已启用' : '未启用'}`),
  );
  $('operator-hint').hidden = Boolean(state.operatorEnabled && state.aiEnabled);
  const remoteHasHead = current(reports.pushed) || ci?.head === repo.head;
  setGithubLink('dev-branch', repo.branchUrl);
  setGithubLink('dev-commit', remoteHasHead ? repo.commitUrl : undefined);
  setGithubLink('release-branch', repo.branchUrl);
  const currentPr = current(reports.pullRequest) ? reports.pullRequest : current(ci) ? ci : null;
  setGithubLink('pr-link', currentPr?.url, pullsUrl);
  result('pr-result', currentPr?.url ? `当前提交已关联 PR · ${short(repo.head)}` :
    current(reports.pushed) ? `分支已推送 · ${short(repo.head)}` : '等待推送观众分支。');
  result('build-result', build ? `${build.stale ? '已过期' : '已打包'} · ${build.size} 字节 · SHA-256 ${build.digest}` : '尚无本机包。');
  $('package-link').hidden = !build;
  $('test-link').hidden = !packageReport;
  result('test-result', packageReport ? `${packageReport.stale ? '已过期' : packageReport.failed ? '未通过' : '已通过'} · ${packageReport.passed}/${packageReport.total} · 包 ${short(packageReport.digest)}` : '等待本机产物验收。', Boolean(packageReport?.failed));
  renderTests(packageReport);
  $('assertion-editor').hidden = !state.operatorEnabled;
  if (!assertionEdited) $('assertion-json').value = JSON.stringify(assertions, null, 2);
  if (!notesEdited) $('notes').value = (reports.draft && !reports.draft.stale ? reports.draft.text : null) ?? (notes && !notes.stale ? notes.text : '');
  setGithubLink('github-release', reports.githubRelease?.url);
  const gate = [
    ['当前工作树已提交', Boolean(repo.head && !repo.dirty)],
    ['当前提交的 GitHub Actions 已通过', current(ci) && ci.status === 'passed'],
    ['当前版本的 Changelog 已保存', current(reports.draft)],
    ['GitHub 制品摘要已核验并发布', current(reports.githubRelease)],
  ];
  $('release-checklist').replaceChildren(...gate.map(([label, done]) =>
    node('li', `${done ? '✓' : '○'} ${label}`, done ? 'passed' : '')));
  if (terminal('draft-terminal', notes?.transcript)) $('draft-trace').hidden = false;
  if (terminal('release-terminal', reports.githubRelease?.transcript)) $('release-trace').hidden = false;
  renderIssues(reports.issues?.items);
  result('release-result', release ? `本机发布 · ${short(release.digest)} · ${release.passed}/${release.total} 通过 · ${{ qoder: 'AI 发布说明', edited: '人工审核说明', spec: '规约摘要' }[release.notesKind]}` : '尚未本机发布。');
  $('release-links').hidden = !release;
  renderFeedback(release, feedback);
  const historical = reproduction?.cases.find((item) => item.id === 'INTERNATIONAL-PHONE');
  result('repro-result', historical ? `${historical.id} · 历史版本${historical.status === 'failed' ? '断言失败，已复现' : '断言通过'}。` : '等待选择历史回归。', false);
  result('ci-result', ci ? `GitHub · ${ci.stale ? '与当前工作树版本不同' : decision[ci.status] ?? ci.status} · ${short(ci.head)}` : '尚未同步 GitHub。使用本机打包可独立演示后续阶段。', ci?.status === 'failed');
  $('ci-checks').replaceChildren(...(ci?.checks ?? []).map((check) => {
    const entry = node('li', '');
    const text = [check.name, check.conclusion || check.status].join(' · ');
    if (check.link?.startsWith('https://github.com/')) {
      const anchor = node('a', text);
      anchor.href = check.link;
      anchor.target = '_blank';
      anchor.rel = 'noreferrer';
      entry.append(anchor);
    } else entry.textContent = text;
    return entry;
  }));
  gateButtons();
}

async function refresh() {
  [state, samples, assertions] = await Promise.all([request('/api/state'), request('/api/feedback'), request('/api/assertions')]);
  render();
}

function fillPreset(mode) {
  const issueOption = $('task-preset').querySelector('[value="issue"]');
  issueOption.hidden = !transferIssue;
  $('task-preset').value = mode;
  const preset = presets[mode] ?? { prompt: transferPrompt, message: `fix(sdlc): address feedback #${transferIssue}` };
  $('dev-prompt').value = preset.prompt;
  $('commit-message').value = preset.message;
}

$('refresh').addEventListener('click', () => refresh().then(() => announce('已刷新本地证据。')).catch((error) => announce(error.message, true)));
$('task-preset').addEventListener('change', () => fillPreset($('task-preset').value));
$('assertion-json').addEventListener('input', () => { assertionEdited = true; });
$('file-assertions').addEventListener('input', () => { fileCasesEdited = true; });
$('notes').addEventListener('input', () => { notesEdited = true; });
for (const button of buttons) {
  button.addEventListener('click', async () => {
    if (busy) return;
    const requested = button.dataset.action;
    const action = requested === 'transfer-issue' ? 'develop-task' : requested;
    if (confirmations[action] && !window.confirm(confirmations[action])) return;
    if (requested === 'transfer-issue') {
      transferIssue = selectedIssue;
      transferPrompt = $('issue-prompt').value;
      fillPreset('issue');
      location.hash = 'development';
      navigate();
      $('dev-terminal').parentElement.scrollIntoView({ block: 'nearest' });
    }
    busy = true;
    gateButtons();
    announce(`${button.textContent}正在执行…`);
    try {
      if (action === 'sample') {
        $('sample').value = JSON.stringify(await request('/api/sample'), null, 2);
        $('output').hidden = true;
        announce('已载入合成样例。');
      } else if (action === 'process') {
        $('output').hidden = true;
        let rows;
        try { rows = JSON.parse($('sample').value); } catch { throw new Error('请输入有效的 JSON 数组。'); }
        const output = await request('/api/process', { rows });
        $('output').textContent = JSON.stringify(output, null, 2);
        $('output').hidden = false;
        announce('Agent 已返回实际处理结果。');
      } else {
        const data = { action: action === 'save-file-assertions' ? 'save-assertions' : action, confirm: Boolean(confirmations[action]) };
        if (action === 'file-agent') data.prompt = $('file-prompt').value;
        if (action === 'develop-task') {
          data.mode = $('task-preset').value;
          data.prompt = $('dev-prompt').value;
          if (data.mode === 'issue') data.number = transferIssue;
        }
        if (action === 'commit-local') Object.assign(data, { head: patchStamp.head, hash: patchStamp.hash, message: $('commit-message').value });
        if (action === 'push-branch' || action === 'open-pr') data.head = state.repo.head;
        if (action === 'save-notes') data.text = $('notes').value;
        if (action === 'save-file-assertions') data.cases = collectFileAssertions();
        if (action === 'save-assertions') {
          try { data.cases = JSON.parse($('assertion-json').value); } catch { throw new Error('断言必须是有效的 JSON 数组。'); }
        }
        const response = await request('/api/action', data);
        const value = response.result;
        if (['save-assertions', 'save-file-assertions', 'develop-task'].includes(action)) {
          fileCasesEdited = false;
          assertionEdited = false;
        }
        if (action === 'save-notes' || action === 'ai-notes') notesEdited = false;
        if (action === 'push-branch') pushedHead = value.head;
        await refresh();
        if (action === 'ai-notes') {
          $('notes').value = value.text;
          notesEdited = true;
          if (terminal('draft-terminal', value.transcript)) $('draft-trace').hidden = false;
        }
        if (action === 'preview' || action === 'develop-task') showPatch(value);
        if (action === 'develop-task') {
          const lines = [...(value.transcript ?? [])];
          if (value.calls?.length) lines.push(callSummary(value.calls));
          terminal('dev-terminal', lines);
        }
        if (action === 'file-agent') {
          $('file-trace').textContent = callSummary(value.calls);
          $('file-trace').hidden = false;
          $('file-before').textContent = value.before;
          $('file-after').textContent = value.after;
          $('file-comparison').hidden = false;
        }
        if (action === 'reproduce-file-feedback') {
          const { actual, expected, passed } = value;
          $('file-repro').textContent = `${passed ? '回归通过' : '已复现，断言失败'}\n实际 ${JSON.stringify(actual)}\n预期 ${JSON.stringify(expected)}`;
          $('file-repro').hidden = false;
        }
        if (action === 'commit-local' || action === 'push-branch' || action === 'open-pr') terminal('dev-terminal', value.transcript, true);
        if (action === 'commit-local') {
          patchStamp = undefined;
        }
        if (action === 'github-release' && terminal('release-terminal', value.transcript)) $('release-trace').hidden = false;
        if (action === 'release-local') $('release-output').hidden = true;
        if (action === 'run-release') {
          $('release-output').textContent = JSON.stringify({ sha256: value.digest, 脱敏: value.output.summary, 文件编辑: value.fileOutput }, null, 2);
          $('release-output').hidden = false;
        }
        const failures = action === 'test-package' ? value.failed : 0;
        announce(failures ? `${failures} 条断言失败，当前包无法发布。` : `${button.textContent}已完成。`, Boolean(failures));
      }
    } catch (error) {
      if (['develop-task', 'commit-local', 'push-branch', 'open-pr'].includes(action)) terminal('dev-terminal', [error.message], true);
      if (action === 'github-release' && terminal('release-terminal', [error.message], true)) $('release-trace').hidden = false;
      announce(error.message, true);
    } finally {
      busy = false;
      gateButtons();
    }
  });
}
window.addEventListener('hashchange', navigate);
fillPreset('docs');
navigate();
gateButtons();
refresh().catch((error) => announce(error.message, true));
