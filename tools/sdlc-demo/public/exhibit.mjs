const stages = [
  { id: 'development', name: 'AI 辅助研发', product: '规约 · 分支 · PR', motif: 'CODE', text: '从人维护的规约出发，让 Qoder 读代码、写实现和产品说明。提交和推送前由人检查 diff。' },
  { id: 'build', name: '持续集成', product: 'PR 事件 · Agent 包', motif: 'BUILD', text: 'PR 触发 GitHub Actions。流水线把当前版本打成一个可以下载、解包和运行的 Agent。' },
  { id: 'testing', name: '自动化验收', product: 'Feature · Asserts', motif: 'TEST', text: '把构建产物交给人维护的规约。执行并展示每条断言，决定这个包能否发布。' },
  { id: 'release', name: '发布上线', product: '门禁 · Changelog', motif: 'SHIP', text: '从通过验收的包发布本机版本。人确认发布说明，包、断言和说明用同一个 SHA-256 关联。' },
  { id: 'feedback', name: '反馈与修复', product: '来源 · 打标 · 回流', motif: 'LOOP', text: '把用户、自动化测试与社区反馈汇到一起。AI 打标，选择一条历史回归，复现后把修复交回开发。' },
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
const feedbackActions = ['feedback', 'ai-notes', 'repair'];
const buttons = Array.from(document.querySelectorAll('[data-action]'));
const tiles = Array.from(document.querySelectorAll('.tile'));
let state;
let samples = [];
let assertions = [];
let busy = false;

for (const [index, stage] of stages.entries()) {
  const anchor = document.createElement('a');
  anchor.href = '#' + stage.id;
  anchor.append(node('span', `0${index + 1}  →`, 'step'), node('strong', stage.name), node('small', stage.product));
  $('flow').append(anchor);
}

function navigate() {
  const key = location.hash.slice(1).replace(/^hall=/, '');
  const index = stages.findIndex((stage) => stage.id === key);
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
  $('next').textContent = `${index === 4 ? '开始下一轮' : '下一阶段'} · ${following.name} →`;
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
    const enabled = !feedbackActions.includes(action) || state?.aiEnabled;
    const audience = action !== 'repair' || /^demo\/audience-/.test(state?.repo.branch ?? '');
    button.disabled = busy || !enabled || !audience;
    button.title = !enabled ? '以 SDLC_AI=1 启动展台后可调用登录后的 Qoder CLI' : !audience ? '请在观众工作树启动展台' : '';
  }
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
  $('notes').textContent = notes?.digest && notes.digest === build?.digest && !notes.stale ? notes.text : '暂无当前包的 AI 发布说明。';
  result('release-result', release ? `本机发布 · ${short(release.digest)} · ${release.passed}/${release.total} 通过 · ${release.notesKind === 'qoder' ? 'AI 发布说明' : '规约摘要'}` : '尚未发布。');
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
for (const button of buttons) {
  button.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    gateButtons();
    const action = button.dataset.action;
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
        const response = await request('/api/action', { action });
        await refresh();
        if (action === 'release-local') $('release-output').hidden = true;
        if (action === 'run-release') {
          $('release-output').textContent = JSON.stringify({ sha256: response.result.digest, ...response.result.output.summary }, null, 2);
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
