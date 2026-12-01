const sourceFiles = {
  feedback: 'feedback.txt',
  context: 'metadata.json',
  log: 'qodercli.log',
  collection: 'collection_report.json',
};
const apiRoot = '/monitor/api';
const currentRunKey = 'monitor-feedback-run';
const latestTagRunKey = 'monitor-feedback-tag-run';
const categories = {
  CODE_DEFECT: '代码缺陷', USABILITY: '体验问题', ENVIRONMENT: '环境问题', NEEDS_INFO: '信息不足',
};
const causeStatus = {
  supported: '有证据支持', hypothesis: '待验证假设', insufficient: '证据不足',
};
const phase = {
  running: '运行中', completed: '已完成', partial: '部分完成', error: '未取得报告', cancelled: '已停止',
};
const $ = id => document.getElementById(id);
const tree = $('tree');
const detail = $('detail');
const instruction = $('instruction');
const output = $('output');
const initialOutput = output.textContent;
const outputDialog = $('output-dialog');
const expandedOutput = $('expanded-output');
const runButton = $('run');
const cancelButton = $('cancel');
const newExperienceButton = $('new-experience');
const modeButtons = [...document.querySelectorAll('[name="mode"]')];
const scopeInput = $('scope');
const viewButtons = [...document.querySelectorAll('[data-view]')];
const samples = new Map();
let index = [];
let selected = '';
let selectedCase;
let view = 'feedback';
let caseError = '';
let example = '';
let run;
let tagRun;
let restoring = true;
let submitting = false;
let pollTimer;
let eventStream;
let streamTimer;

function make(tag, content, className) {
  const element = document.createElement(tag);
  if (content) element.textContent = content;
  if (className) element.className = className;
  return element;
}

async function api(path, body) {
  const options = body === undefined ? {} : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  const response = await fetch(apiRoot + path, options);
  if (!response.ok) {
    const { error } = await response.json().catch(() => ({}));
    const failure = new Error(error || '连接服务失败，请重试。');
    failure.status = response.status;
    throw failure;
  }
  return response.json();
}

function showError(message = '') {
  $('run-error').textContent = message;
  $('run-error').hidden = !message;
}

function updateControls() {
  const running = run?.status === 'running';
  const locked = restoring || submitting || running;
  const tagging = $('mode-tag').checked;
  runButton.disabled = locked || (tagging && !index.length) || !instruction.value.trim();
  newExperienceButton.disabled = locked;
  cancelButton.hidden = !running;
  instruction.disabled = submitting || running;
  instruction.placeholder = tagging ? '输入或粘贴打标提示词…' : '输入消息…';
  $('scope-field').hidden = !tagging;
  scopeInput.disabled = locked || !tagging;
  $('use-prompt').disabled = locked || !example;
  for (const input of modeButtons) input.disabled = submitting || running;
}

function refreshSelection() {
  for (const item of tree.querySelectorAll('[data-case]')) item.toggleAttribute('data-selected', item.dataset.case === selected);
  for (const item of tree.querySelectorAll('.tree-file')) {
    if (item.closest('[data-case]').dataset.case === selected && item.dataset.file === view) item.setAttribute('aria-current', 'true');
    else item.removeAttribute('aria-current');
  }
  for (const button of viewButtons) button.setAttribute('aria-pressed', String(button.dataset.view === view));
}

function addTreeFileGroup(item, id, name, className, files) {
  const group = make('div', '', 'file-group ' + className);
  group.append(make('p', name, 'file-group-label'));
  for (const [key, file] of Object.entries(files)) {
    const button = make('button', file, 'tree-file');
    button.type = 'button';
    button.dataset.file = key;
    button.addEventListener('click', () => void selectCase(id, key));
    group.append(button);
  }
  item.append(group);
}

function renderTree() {
  const filter = $('search').value.trim().toLowerCase();
  const groups = [];
  for (let offset = 0; offset < index.length; offset += 25) {
    const group = index.slice(offset, offset + 25);
    const visible = group.filter(item => (item.id + ' ' + item.title).toLowerCase().includes(filter));
    if (!visible.length) continue;
    const folder = make('details', '', 'group');
    folder.open = Boolean(filter) || visible.some(item => item.id === selected);
    folder.append(make('summary', group[0].id + ' — ' + group.at(-1).id));
    for (const { id, title } of visible) {
      const item = make('details', '', 'case-folder');
      item.dataset.case = id;
      item.open = id === selected;
      const heading = make('summary', id + '  ' + title);
      heading.addEventListener('click', () => { if (id !== selected) void selectCase(id, 'feedback'); });
      item.append(heading);
      addTreeFileGroup(item, id, '原始日志', 'source-files', sourceFiles);
      addTreeFileGroup(item, id, '打标结果', 'generated-files', { report: 'report.json' });
      folder.append(item);
    }
    groups.push(folder);
  }
  tree.replaceChildren(...(groups.length ? groups : [make('p', '没有匹配的反馈。', 'empty')]));
  refreshSelection();
}

function showReportArtifact() {
  const artifact = tagRun.artifacts?.[selected];
  if (!artifact?.path) return;
  const artifactRow = make('div', '', 'report-artifact');
  const download = make('a', '下载 report.json', 'secondary report-download');
  download.href = apiRoot + '/runs/' + encodeURIComponent(tagRun.id) + '/reports/' + encodeURIComponent(selected);
  download.download = selected + '-report.json';
  artifactRow.append(download, make('code', artifact.path));
  detail.append(artifactRow);
}

function reportSection(title, ...contents) {
  const section = make('section', '', 'report-section');
  section.append(make('h4', title), ...contents);
  return section;
}

function reportTags(result) {
  const tags = make('div', '', 'tags');
  const values = [categories[result.kind] && categories[result.kind] + ' · ' + result.kind, result.area, ...(result.tags ?? [])];
  for (const label of values.filter(Boolean)) tags.append(make('span', label));
  return tags;
}

function listItems(items, ordered = false) {
  const list = make(ordered ? 'ol' : 'ul');
  for (const item of items) list.append(make('li', item));
  return list;
}

async function revealLogLine(line) {
  const id = selected;
  await selectCase(id, 'log');
  if (id !== selected || view !== 'log') return;
  const target = detail.querySelector('[data-log-line="' + line + '"]');
  if (!target) return;
  target.dataset.highlighted = '';
  target.tabIndex = -1;
  target.focus({ preventScroll: true });
  target.scrollIntoView({ block: 'nearest' });
}

function citedEvents(entries) {
  const list = make('ul', '', 'cited-events');
  for (const { line, event, detail: explanation } of entries) {
    const row = make('li', '', 'cited-event');
    const matches = /^L\d+$/.test(line) && event.startsWith(line + ' ') && selectedCase.logs.includes(event);
    const reference = make(matches ? 'button' : 'span', line, 'event-line');
    if (matches) {
      reference.type = 'button';
      reference.title = '查看 qodercli.log 中的 ' + line;
      reference.addEventListener('click', () => void revealLogLine(line));
    }
    const body = make('div');
    if (explanation) body.append(make('p', explanation, 'event-explanation'));
    body.append(make('code', event));
    row.append(reference, body);
    list.append(row);
  }
  return list;
}

function showLegacyReport(result) {
  detail.append(reportSection('问题概览与打标', reportTags(result), make('p', result.summary)));
  if (result.evidence?.length) {
    detail.append(reportSection('日志证据', make('pre', result.evidence.join('\n'))));
  }
  if (result.fix) detail.append(reportSection('修复建议', make('p', result.fix)));
  if (result.repro?.length) detail.append(reportSection('建议复现步骤', listItems(result.repro, true)));
}

function showReport(result, preview = false) {
  if (preview) detail.append(make('p', '预跑样例', 'sample-report-label'));
  detail.append(make('h3', selectedCase.title));
  if (!preview) showReportArtifact();
  const { rootCause, timeline, fix, repro, missing } = result;
  if (!rootCause || !Array.isArray(timeline)) {
    showLegacyReport(result);
    return;
  }

  const status = make('span', causeStatus[rootCause.status], 'cause-status');
  status.dataset.status = rootCause.status;
  const cause = reportSection('根因与证据', status, make('p', rootCause.analysis));
  if (rootCause.evidence.length) cause.append(citedEvents(rootCause.evidence));

  const followUp = reportSection('修复建议', listItems(fix));
  if (repro?.length) followUp.append(make('h5', '建议复现步骤'), listItems(repro, true));
  if (missing?.length) followUp.append(make('h5', '待补充信息'), listItems(missing));

  detail.append(
    reportSection('核心结论', make('p', result.conclusion, 'report-conclusion')),
    reportSection('问题概览与打标', reportTags(result), make('p', result.summary)),
    reportSection('关键事件线', timeline.length ? citedEvents(timeline) : make('p', '现有日志中的关键信息不足。')),
    cause,
    followUp,
  );
}

function showLog(lines) {
  const log = make('pre', '', 'raw-log');
  for (const [index, entry] of lines.entries()) {
    if (index > 0) log.append('\n');
    const row = make('span', entry, 'log-line');
    const reference = /^L\d+(?= )/.exec(entry);
    if (reference) row.dataset.logLine = reference[0];
    log.append(row);
  }
  detail.append(log);
}

function renderDetail() {
  detail.replaceChildren();
  $('selected-id').textContent = selected || '—';
  if (!selectedCase) {
    detail.append(make('p', caseError || (selected ? '正在读取用例…' : '点击左侧文件查看内容。'), 'empty'));
    return;
  }
  if (view === 'report') {
    const report = tagRun?.results[selected];
    if (report) showReport(report);
    else detail.append(make('p', tagRun?.status === 'running' ? '此条反馈暂未返回报告。' : '此条反馈还没有打标报告。切换到打标模式运行。', 'empty'));
    return;
  }
  if (view === 'sample') {
    const sample = samples.get(selected);
    if (sample?.report) showReport(sample.report, true);
    else detail.append(make('p', sample?.message || '正在加载预跑样例…', 'empty'));
    return;
  }
  if (view === 'log') {
    showLog(selectedCase.logs);
    return;
  }
  const value = selectedCase[view];
  if (value === undefined) {
    detail.append(make('p', '此反馈未附带该文件。', 'empty'));
    return;
  }
  detail.append(make('pre', typeof value === 'string' ? value : JSON.stringify(value, null, 2)));
}

async function loadSample(id) {
  const cached = samples.get(id);
  if (cached && !cached.retry) return;
  samples.set(id, {});
  renderDetail();
  try {
    const report = await api('/cases/' + encodeURIComponent(id) + '/sample');
    samples.set(id, { report });
  } catch (error) {
    samples.set(id, error.status === 404
      ? { message: '暂无预跑样例。' }
      : { message: '暂时无法读取预跑样例，请重新点击打标样例。', retry: true });
  }
  if (selected === id && view === 'sample') renderDetail();
}

async function selectCase(id, nextView) {
  const changed = id !== selected;
  selected = id;
  view = nextView;
  if (changed) {
    selectedCase = undefined;
    caseError = '';
  }
  refreshSelection();
  renderDetail();
  detail.scrollTop = 0;
  if (!selectedCase && id) {
    try {
      const value = await api('/cases/' + id);
      if (id !== selected) return;
      selectedCase = value;
    } catch (error) {
      if (id !== selected) return;
      caseError = error.message;
    }
    renderDetail();
  }
  if (id && selected === id && view === 'sample' && selectedCase) void loadSample(id);
}

function updateOutput(panel, text) {
  if (panel.textContent === text) return;
  const follow = panel.scrollHeight - panel.scrollTop - panel.clientHeight < 32;
  panel.textContent = text;
  if (follow) panel.scrollTop = panel.scrollHeight;
}

function renderOutput(text) {
  updateOutput(output, text);
  if (outputDialog.open) updateOutput(expandedOutput, text);
}

function setRun(next) {
  const differentRun = run?.id !== next.id;
  const chat = next.mode === 'chat';
  run = next;
  if (differentRun) {
    sessionStorage.setItem(currentRunKey, run.id);
    if (run.status === 'running') $('mode-' + (chat ? 'chat' : 'tag')).checked = true;
  }
  const statusLabel = chat ? '对话 · ' + (run.status === 'error' ? '未取得输出' : phase[run.status])
    : phase[run.status] + ' · ' + Object.keys(run.results).length + ' / ' + run.total + ' 份报告' +
      (run.status === 'running' ? ' · 已处理 ' + run.processed + ' / ' + run.total : '');
  if ($('status').textContent !== statusLabel) $('status').textContent = statusLabel;
  $('output-dir').textContent = run.outputDir || '';
  $('run-location').hidden = !run.outputDir;
  renderOutput(run.output.join('\n') ||
    (run.status === 'running' ? '正在启动 Qoder CLI…' : '没有终端输出。'));
  if (!chat) {
    const previousReport = tagRun?.results[selected];
    const previousPath = tagRun?.artifacts?.[selected]?.path;
    const differentTag = tagRun?.id !== next.id;
    const changed = differentTag || tagRun.status !== next.status;
    tagRun = next;
    if (differentTag) sessionStorage.setItem(latestTagRunKey, tagRun.id);
    if (view !== 'sample' && (!previousReport || differentTag) && tagRun.results[selected]) {
      view = 'report';
      refreshSelection();
      renderDetail();
    } else if (view === 'report' && (changed || previousPath !== tagRun.artifacts?.[selected]?.path)) renderDetail();
  }
  if (run.status !== 'running') stopUpdates();
  updateControls();
}

function stopUpdates() {
  clearTimeout(pollTimer);
  clearTimeout(streamTimer);
  eventStream?.close();
  eventStream = undefined;
}

function schedulePoll() {
  clearTimeout(pollTimer);
  if (!eventStream && run?.status === 'running') {
    const { id } = run;
    pollTimer = setTimeout(() => void loadRun(id), 1200);
  }
}

function watchRun() {
  stopUpdates();
  if (run?.status !== 'running') return;
  if (typeof EventSource !== 'function') return schedulePoll();
  const { id } = run;
  const stream = new EventSource(apiRoot + '/runs/' + encodeURIComponent(id) + '/events');
  eventStream = stream;
  const fallback = () => {
    if (eventStream !== stream) return;
    stopUpdates();
    schedulePoll();
  };
  stream.addEventListener('snapshot', event => {
    if (eventStream !== stream) return;
    try {
      const next = JSON.parse(event.data);
      if (next.id !== id) return fallback();
      clearTimeout(streamTimer);
      showError();
      setRun(next);
    } catch {
      fallback();
    }
  });
  stream.addEventListener('error', fallback);
  streamTimer = setTimeout(fallback, 4000);
}

async function loadRun(id) {
  try {
    const next = await api('/runs/' + encodeURIComponent(id));
    if (run && run.id !== id) return;
    showError();
    setRun(next);
    schedulePoll();
  } catch (error) {
    if (run && run.id !== id) return;
    if (error.status === 404) {
      stopUpdates();
      sessionStorage.removeItem(currentRunKey);
      if (tagRun?.id === id) {
        tagRun = undefined;
        sessionStorage.removeItem(latestTagRunKey);
      }
      run = undefined;
      $('status').textContent = '等待输入';
      $('run-location').hidden = true;
      renderOutput(initialOutput);
      if (view === 'report') renderDetail();
      updateControls();
    } else {
      showError('暂时无法读取进度，正在重试。');
      pollTimer = setTimeout(() => void loadRun(id), 3500);
    }
  }
}

async function loadExample() {
  const panel = $('example');
  try {
    const { prompt } = await api('/prompt');
    if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('Empty prompt');
    example = prompt;
    panel.textContent = example;
  } catch {
    panel.textContent = '暂时无法加载打标提示词，请刷新后重试。';
  }
  updateControls();
}

$('expand-output').addEventListener('click', () => {
  expandedOutput.textContent = output.textContent;
  outputDialog.showModal();
  expandedOutput.scrollTop = expandedOutput.scrollHeight;
});
$('use-prompt').addEventListener('click', async () => {
  instruction.value = example;
  $('mode-tag').checked = true;
  updateControls();
  instruction.focus();
  instruction.setSelectionRange(0, 0);
  instruction.scrollTop = 0;
  let copied;
  try {
    await navigator.clipboard.writeText(example);
    copied = true;
  } catch {
    instruction.select();
    try { copied = document.execCommand('copy'); } catch { copied = false; }
  }
  $('copy-status').textContent = copied ? '已复制，可在终端编辑。' : '已填入并选中，可手动复制。';
  $('copy-status').hidden = false;
});
$('search').addEventListener('input', renderTree);
newExperienceButton.addEventListener('click', () => {
  if (newExperienceButton.disabled) return;
  stopUpdates();
  sessionStorage.removeItem(currentRunKey);
  sessionStorage.removeItem(latestTagRunKey);
  $('run-form').reset();
  $('search').value = '';
  window.location.reload();
});
instruction.addEventListener('input', updateControls);
for (const button of modeButtons) button.addEventListener('change', updateControls);
for (const button of viewButtons) button.addEventListener('click', () => void selectCase(selected, button.dataset.view));
instruction.addEventListener('keydown', event => {
  if (event.key !== 'Enter' || event.shiftKey || event.isComposing || event.keyCode === 229) return;
  event.preventDefault();
  if (!event.repeat && !runButton.disabled) $('run-form').requestSubmit();
});
$('run-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (runButton.disabled) return;
  const payload = $('mode-tag').checked
    ? { mode: 'tag', prompt: instruction.value, scope: scopeInput.value, caseId: selected }
    : { mode: 'chat', prompt: instruction.value };
  submitting = true;
  showError();
  updateControls();
  try {
    const next = await api('/runs', payload);
    instruction.value = '';
    setRun(next);
    watchRun();
  } catch (error) {
    showError(error.message);
  } finally {
    submitting = false;
    updateControls();
  }
});
cancelButton.addEventListener('click', async () => {
  if (run?.status !== 'running') return;
  cancelButton.disabled = true;
  const { id } = run;
  try {
    await api('/runs/' + encodeURIComponent(id) + '/cancel', {});
  } catch (error) {
    showError(error.message);
  } finally {
    cancelButton.disabled = false;
  }
});

async function loadCases() {
  try {
    index = await api('/cases');
    $('sample-count').textContent = String(index.length);
    selected = index[0]?.id || '';
    renderTree();
    const hasLatestReport = tagRun && tagRun.id === run?.id && tagRun.results[selected];
    await selectCase(selected, hasLatestReport ? 'report' : 'feedback');
  } catch (error) {
    tree.replaceChildren(make('p', error.message, 'empty'));
  }
  updateControls();
}

async function restoreRuns() {
  try {
    const saved = sessionStorage.getItem(currentRunKey);
    const savedTag = sessionStorage.getItem(latestTagRunKey);
    if (savedTag && savedTag !== saved) {
      try {
        tagRun = await api('/runs/' + encodeURIComponent(savedTag));
        if (view === 'report') renderDetail();
      } catch (error) {
        if (error.status === 404) sessionStorage.removeItem(latestTagRunKey);
      }
    }
    if (saved) {
      await loadRun(saved);
      if (run?.status === 'running') watchRun();
    }
  } finally {
    restoring = false;
    updateControls();
  }
}

await Promise.all([loadExample(), loadCases(), restoreRuns()]);
