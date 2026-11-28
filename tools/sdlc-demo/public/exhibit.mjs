const stages = [
  { id: 'development', name: '研发与构建', product: 'Qoder · PR · Agent 包', motif: 'CODE', text: '让 Qoder CLI 改代码，核对差异后提交 PR，再点击打包，将可运行的包送去测试。' },
  { id: 'testing', name: '自动化验收', product: 'Feature · Asserts', motif: 'TEST', text: '编辑规约并执行包内断言。GitHub Actions 对 PR 的准确版本自动测试。' },
  { id: 'release', name: '发布', product: '门禁 · Changelog', motif: 'SHIP', text: '生成并审阅 Changelog。远端预发布使用通过 GitHub Actions 验收的同一份包。' },
  { id: 'feedback', name: '反馈与修复', product: 'GitHub Issues · 回流', motif: 'LOOP', text: '拉取真实 GitHub Issues，请 Qoder 打标，再选择一条复现和修改，回到研发更新 PR。' },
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
const decision = { passed: '通过', failed: '失败', pending: '等待' };
const feedbackActions = new Set(['feedback', 'ai-notes', 'repair', 'develop-example', 'develop-file', 'file-agent', 'tag-issues', 'repair-issue', 'commit-pr']);
const operatorActions = new Set(['preview', 'develop-example', 'develop-file', 'save-assertions', 'commit-pr', 'save-notes', 'github-release', 'seed-issues', 'pull-issues', 'tag-issues', 'repair-issue']);
const confirmations = {
  'commit-pr': '提交当前差异，推送此观众分支，并创建或更新公开 GitHub PR？',
  'github-release': '将 CI 产物与已保存的 Changelog 发布为公开 GitHub 预发布？',
  'seed-issues': '在演示仓库创建三条公开的合成 Issues？',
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
let notesEdited = false;

for (const [index, stage] of stages.entries()) {
  const anchor = document.createElement('a');
  anchor.href = '#' + stage.id;
  anchor.append(node('span', `0${index + 1}  →`, 'step'), node('strong', stage.name), node('small', stage.product));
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
  if (active) $('title').textContent = active.name;
  else $('title').replaceChildren(...home.title);
  $('description').textContent = (active ?? home).text;
  $('hero').classList.toggle('hero-home', !active);
  $('home-art').hidden = Boolean(active);
  $('stage-art').hidden = !active;
  if (active) $('motif').textContent = active.motif;
  $('start').hidden = Boolean(active);
  $('next').hidden = !active;
  const following = stages[(index + 1) % stages.length];
  $('next').href = '#' + following.id;
  $('next').textContent = `${index === stages.length - 1 ? '开始下一轮' : '下一阶段'} · ${following.name} →`;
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

function renderTests(report) {
  const cases = new Map((report?.cases ?? []).map((item) => [item.id, item]));
  const specs = [
    ...state.spec.asserts,
    ...assertions.map(({ id, title, asserts }) => ({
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
    const status = !item ? '待验收' : report.stale ? '已过期' : decision[item.status];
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
  for (const button of buttons) {
    const action = button.dataset.action;
    const enabled = !feedbackActions.has(action) || state?.aiEnabled;
    const audience = action !== 'repair' || /^demo\/audience-/.test(state?.repo.branch ?? '');
    const operator = !operatorActions.has(action) || state?.operatorEnabled;
    const ready = (action !== 'commit-pr' || patchStamp) && (action !== 'repair-issue' || selectedIssue);
    button.disabled = busy || !enabled || !audience || !operator || !ready;
    button.title = !operator || !audience ? '请在观众工作树启用交互模式' : !enabled ? '请启用 Qoder CLI' : '';
  }
}

function showPatch(value) {
  patchStamp = value;
  $('diff').textContent = value.patch || '工作区无未提交差异。已有观众提交时可以重试推送。';
  $('diff').hidden = false;
  $('commit-label').hidden = false;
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
        renderIssues(items);
        gateButtons();
      });
      article.append(select);
    }
    return article;
  }));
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
  result('build-result', build ? `${build.stale ? '已过期' : '已打包'} · ${build.size} 字节 · SHA-256 ${build.digest}` : '尚无本机包。');
  $('package-link').hidden = !build;
  $('test-link').hidden = !packageReport;
  result('test-result', packageReport ? `${packageReport.stale ? '已过期' : '产物验收'} · ${packageReport.passed}/${packageReport.total} 通过 · 包 ${short(packageReport.digest)}` : '等待本机产物验收。', Boolean(packageReport?.failed));
  renderTests(packageReport);
  $('assertion-editor').hidden = !state.operatorEnabled;
  if (!assertionEdited) $('assertion-json').value = JSON.stringify(assertions, null, 2);
  if (!notesEdited) $('notes').value = (reports.draft && !reports.draft.stale ? reports.draft.text : null) ?? (notes && !notes.stale ? notes.text : '');
  $('github-release').hidden = !reports.githubRelease?.url;
  if (reports.githubRelease?.url) $('github-release').href = reports.githubRelease.url;
  renderIssues(reports.issues?.items);
  result('release-result', release ? `本机发布 · ${short(release.digest)} · ${release.passed}/${release.total} 通过 · ${{ qoder: 'AI 发布说明', edited: '人工审核说明', spec: '规约摘要' }[release.notesKind]}` : '尚未本机发布。');
  $('release-links').hidden = !release;
  renderFeedback(release, feedback);
  const historical = reproduction?.cases.find((item) => item.id === 'INTERNATIONAL-PHONE');
  result('repro-result', historical ? `${historical.id} · 历史版本${historical.status === 'failed' ? '断言失败，已复现' : '断言通过'}。` : '等待选择历史回归。', false);
  result('ci-result', ci ? `GitHub · ${ci.stale ? '与当前工作树版本不同' : decision[ci.status] ?? ci.status} · ${short(ci.head)}` : '尚未同步 GitHub。使用本机打包可独立演示后续阶段。', ci?.status === 'failed');
  if (ci?.url?.startsWith('https://github.com/')) $('pr-link').href = ci.url;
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

$('refresh').addEventListener('click', () => refresh().then(() => announce('已刷新本地证据。')).catch((error) => announce(error.message, true)));
$('assertion-json').addEventListener('input', () => { assertionEdited = true; });
$('notes').addEventListener('input', () => { notesEdited = true; });
for (const button of buttons) {
  button.addEventListener('click', async () => {
    if (busy) return;
    const action = button.dataset.action;
    if (confirmations[action] && !window.confirm(confirmations[action])) return;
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
        const data = { action, confirm: Boolean(confirmations[action]) };
        if (action === 'file-agent') data.prompt = $('file-prompt').value;
        if (action === 'commit-pr') Object.assign(data, { head: patchStamp.head, hash: patchStamp.hash, message: $('commit-message').value });
        if (action === 'repair-issue') data.number = selectedIssue;
        if (action === 'save-notes') data.text = $('notes').value;
        if (action === 'save-assertions') {
          try { data.cases = JSON.parse($('assertion-json').value); } catch { throw new Error('断言必须是有效的 JSON 数组。'); }
        }
        const response = await request('/api/action', data);
        if (['save-assertions', 'develop-example', 'develop-file', 'repair-issue'].includes(action)) assertionEdited = false;
        if (action === 'save-notes' || action === 'ai-notes') notesEdited = false;
        await refresh();
        if (action === 'ai-notes') {
          $('notes').value = response.result.text;
          notesEdited = true;
        }
        if (['preview', 'develop-example', 'develop-file', 'repair-issue'].includes(action)) showPatch(response.result);
        if (action === 'file-agent') {
          $('file-trace').textContent = callSummary(response.result.calls);
          $('file-trace').hidden = false;
          $('file-before').textContent = response.result.before;
          $('file-after').textContent = response.result.after;
          $('file-comparison').hidden = false;
        }
        if (['develop-file', 'repair-issue'].includes(action) && response.result.evidence) {
          const { calls, evidence } = response.result;
          $('commit-message').value = evidence.id === 'FILE-EDIT-CRLF' ? 'fix(sdlc): preserve Windows CRLF in file edits' : 'feat(sdlc): skip unchanged file edits';
          $('file-development-trace').textContent = `${callSummary(calls)} · ${evidence.id} 失败 → 通过`;
          $('file-development-trace').hidden = false;
        }
        if (action === 'reproduce-file-feedback') {
          const { actual, expected, passed } = response.result;
          $('file-repro').textContent = `${passed ? '回归通过' : '已复现，断言失败'}\n实际 ${JSON.stringify(actual)}\n预期 ${JSON.stringify(expected)}`;
          $('file-repro').hidden = false;
        }
        if (action === 'commit-pr') {
          patchStamp = undefined;
          $('diff').hidden = true;
          $('commit-label').hidden = true;
        }
        if (action === 'repair-issue') location.hash = 'development';
        if (action === 'release-local') $('release-output').hidden = true;
        if (action === 'run-release') {
          $('release-output').textContent = JSON.stringify({ sha256: response.result.digest, 脱敏: response.result.output.summary, 文件编辑: response.result.fileOutput }, null, 2);
          $('release-output').hidden = false;
        }
        const failures = action === 'test-package' ? response.result.failed : 0;
        announce(failures ? `${failures} 条断言失败，当前包无法发布。` : `${button.textContent}已完成。`, Boolean(failures));
      }
    } catch (error) {
      announce(error.message, true);
    } finally {
      busy = false;
      gateButtons();
    }
  });
}
window.addEventListener('hashchange', navigate);
navigate();
gateButtons();
refresh().catch((error) => announce(error.message, true));
