import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowDown, ArrowLeft, ArrowRight, Check, ChevronDown, CircleAlert, Clock3, Download, FileCheck2, History, ListChecks, Play, Radio, RotateCcw, Square, Terminal, X } from 'lucide-react';
import type { AssertionResult, Health, LabEvent, RunRequest, RunUpdate, TestRun, Verdict } from '../shared/types';
import { badReadSpec, specCases } from '../shared/write-spec';
import { formatSpecDraft, parseSpecDraft } from '../shared/spec-draft';
import workflowArt from './test-workflow.svg?inline';

const LIMIT = 5;
const MAX_LENGTH = 600;
const labels: Record<Verdict, string> = { pending: '待验证', running: '验证中', pass: '通过', fail: '未通过', blocked: '无法判定' };
const runLabels: Record<TestRun['status'], string> = { running: '运行中', completed: '已完成', cancelled: '已停止', error: '运行异常' };
const apiBase = (import.meta.env.VITE_LAB_API_BASE || '').replace(/\/$/, '');
export const hallWorkbench = window.location.hash.split('?')[0] === '#hall-workbench';
const time = (date: string) => new Date(date).toLocaleTimeString('zh-CN', { hour12: false });
const isSpecRun = (snapshot: TestRun) => ['spec', 'write-spec'].includes(snapshot.moduleId);

type Frame = { id: number; at: string; stage: string; title: string; detail?: string };
type ResultFilter = 'all' | 'fail' | 'pass' | 'blocked';
const executionTabs = [
  { key: 'prompt', label: '测试提示词', Icon: ListChecks },
  { key: 'process', label: '执行过程', Icon: Radio },
  { key: 'detail', label: '断言详情', Icon: FileCheck2 },
] as const;
const availableTabs = executionTabs;
type ExecutionTab = (typeof executionTabs)[number]['key'];

const caseTitle = (title: string) => title.replace(/^\d+\s*·\s*/, '');
const platformName = (platform: string) => ({ win32: 'Windows', linux: 'Linux', darwin: 'macOS' }[platform] || platform);

function VerdictMark({ verdict }: { verdict: Verdict }) {
  return <span className={`verdict-mark verdict-${verdict}`} aria-hidden="true">{verdict === 'pass' ? <Check size={21} strokeWidth={3} /> : verdict === 'fail' ? <X size={21} strokeWidth={3} /> : verdict === 'blocked' ? <CircleAlert size={20} /> : <Clock3 size={19} />}</span>;
}

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}/api${path}`, { credentials: 'same-origin', ...init, headers: init?.body ? { 'Content-Type': 'application/json' } : undefined });
  if (!response.ok) throw new Error(String(response.status));
  return response.json() as Promise<T>;
}

// The overview is intentionally concise; evidence and PTY retain the actual API text.
function overviewText(text: string) {
  return text.split('\n').filter(line => !/SDK|daemon|permission|权限|AGENTS\.md|PreToolUse|settingSources|setting-sources|工作区信任|[A-Za-z]:[\\/]|(?:^|[\s"'])\/(?:Users|home|tmp|var|opt|mnt)\/|\.qoder[\\/]|workspaces[\\/]/i.test(line)).slice(0, 4).join('\n').trim().slice(0, 500);
}

function frameFor(event: LabEvent, results: AssertionResult[]): Frame | undefined {
  const frame = { id: event.id, at: event.at };
  if (event.type === 'lifecycle' && /^(准备|初始化)/.test(event.title)) return { ...frame, stage: '准备', title: '准备独立测试工作区' };
  if ((event.type === 'action' || event.type === 'lifecycle') && /启动被测|被测.*已启动/.test(event.title)) return { ...frame, stage: '启动', title: '启动真实被测终端' };
  if (event.type === 'action' && /输入|提交任务/.test(event.title)) {
    const task = event.text.replace(/\n?\[(Enter|Escape|CtrlC|CtrlD|CtrlO|Up|Down|Tab)\]$/g, '').trim();
    if (task) return { ...frame, stage: '执行', title: '提交真实测试任务', detail: overviewText(task) };
  }
  if (event.type === 'driver') {
    const detail = overviewText(event.text);
    if (detail) return { ...frame, stage: '驱动', title: '测试 Agent · 精简输出', detail };
  }
  if (event.type === 'file') return { ...frame, stage: '检查', title: '只读文件检查', detail: overviewText(event.text) };
  if (event.type === 'assertion') {
    const index = results.findIndex(item => item.id === event.assertionId);
    if (index >= 0) return { ...frame, stage: '验收', title: `断言 ${index + 1} · ${labels[results[index].result]}`, detail: overviewText(results[index].text) };
  }
  if (event.type === 'lifecycle' && ['验证结束', '测试已停止', '测试执行失败', '被测终端已退出'].includes(event.title)) return { ...frame, stage: '结束', title: event.title };
  if (event.type === 'error') return { ...frame, stage: '阻塞', title: '执行遇到阻塞，查看原始终端与报告' };
}

function TerminalEvidence({ text, label = '原始 PTY 终端', defaultOpen = false }: { text: string; label?: string; defaultOpen?: boolean }) {
  const output = useRef<HTMLPreElement>(null);
  const [expanded, setExpanded] = useState(defaultOpen);
  useEffect(() => {
    if (expanded && output.current) output.current.scrollTop = output.current.scrollHeight;
  }, [text, expanded]);
  return <details className="terminal-panel" open={expanded} onToggle={event => setExpanded(event.currentTarget.open)}><summary><Terminal size={15} />{label}<ChevronDown size={15} /></summary><pre ref={output} className="terminal-screen" tabIndex={0}>{text || '尚无终端输出。'}</pre></details>;
}

function AssertionDetail({ result, events }: { result: AssertionResult; events: LabEvent[] }) {
  const evidence = events.filter(event => result.evidenceIds.includes(event.id));
  const missing = result.evidenceIds.filter(id => !events.some(event => event.id === id));
  return <article className={`assertion-detail verdict-${result.result}`}>
    <div className="detail-heading"><VerdictMark verdict={result.result} /><h3>{result.text}</h3><span className="verdict-pill">{labels[result.result]}</span></div>
    <div className="result-body"><h4>判定说明</h4><p>{result.reason || (['pending', 'running'].includes(result.result) ? '等待执行环境返回这条断言的判定。' : 'API 未提供判定说明。')}</p>
      <div className="evidence-heading"><h4>真实证据</h4><span>{evidence.length} 条 · 终端 / 文件</span></div>
      {!evidence.length && <p>尚无关联证据；不以描述或示例标签代替验证。</p>}
      {evidence.map(event => event.type === 'screen' ? <TerminalEvidence key={event.id} label={`终端证据 #${event.id} · ${time(event.at)}`} text={event.text} /> : <section className="evidence-card" key={event.id}><strong>{event.type === 'file' ? '文件检查' : '执行记录'} #{event.id} · {time(event.at)}</strong><pre tabIndex={0}>{event.text}</pre></section>)}
      {!!missing.length && <p className="form-error">API 未返回证据 #{missing.join('、#')}，可导出报告复核。</p>}
    </div>
  </article>;
}

export default function App() {
  const [selectedId, setSelectedId] = useState('read-text');
  const [drafts, setDrafts] = useState(() => Object.fromEntries(specCases.map(item => [item.id, formatSpecDraft(item)])));
  const [run, setRun] = useState<TestRun | null>(null);
  const [history, setHistory] = useState<TestRun[]>([]);
  const [ready, setReady] = useState(false);
  const [environment, setEnvironment] = useState<Health | null>(null);
  const [occupied, setOccupied] = useState(false);
  const [loading, setLoading] = useState(true);
  const [starting, setStarting] = useState(false);
  const [stopping, setStopping] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const [reconnecting, setReconnecting] = useState(false);
  const [error, setError] = useState('');
  const [formError, setFormError] = useState('');
  const [tab, setTab] = useState<ExecutionTab>(availableTabs[0].key);
  const [selectedResultId, setSelectedResultId] = useState<string | null>(null);
  const [filter, setFilter] = useState<ResultFilter>('all');
  const [follow, setFollow] = useState(true);
  const [now, setNow] = useState(Date.now);
  const startLock = useRef(false);
  const refreshId = useRef(0);
  const logRef = useRef<HTMLDivElement>(null);
  const selectedCase = specCases.find(item => item.id === selectedId)!;
  const parsed = parseSpecDraft(drafts[selectedId]);
  const draft = parsed;
  const draftText = drafts[selectedId];
  const assertions = draft.assertions;
  const modified = draftText !== formatSpecDraft(selectedCase);
  const badSelected = selectedId === 'read-preflight' && draftText === formatSpecDraft(badReadSpec);
  const running = run?.status === 'running';
  const locked = starting || stopping || restoring || running;
  const frames = run?.events.flatMap(event => frameFor(event, run.results) ?? []) || [];
  const results = run?.results || [];
  const executionPlatform = run ? run.execution?.platform : environment?.platform;
  const executionLabel = executionPlatform ? `${platformName(executionPlatform)} 执行端` : run ? '历史环境未记录' : '连接执行端';
  const snapshotChanged = Boolean(run && (!run.spec || run.spec.caseId !== selectedId || parsed.error ||
    formatSpecDraft(draft) !== formatSpecDraft({ description: run.spec.description.trim(), assertions: results.map(result => result.text.trim()) })));
  const sideResults = run ? results : assertions.map((text, index) => ({ id: `draft-${index}`, text, result: 'pending' as const }));
  const counts = { pass: 0, fail: 0, blocked: 0, pending: 0 };
  for (const result of sideResults) counts[result.result === 'running' ? 'pending' : result.result]++;
  const done = counts.pass + counts.fail + counts.blocked;
  const filteredResults = sideResults.filter(result => filter === 'all' || result.result === filter);
  const detailIndex = Math.max(0, results.findIndex(result => result.id === selectedResultId));
  const detailResult = results[detailIndex];
  const seconds = run ? Math.max(0, Math.floor(((run.endedAt ? Date.parse(run.endedAt) : now) - Date.parse(run.startedAt)) / 1000)) : 0;
  const elapsed = `${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;

  const acceptRun = useCallback((snapshot: TestRun) => {
    setRun(snapshot);
    setNow(Date.now());
    setHistory(previous => [snapshot, ...previous.filter(item => item.id !== snapshot.id)].filter(isSpecRun).sort((a, b) => b.startedAt.localeCompare(a.startedAt)));
  }, []);

  const restore = useCallback((snapshot: TestRun) => {
    acceptRun(snapshot);
    const item = snapshot.spec && specCases.find(item => item.id === snapshot.spec?.caseId);
    if (item && snapshot.spec) {
      setSelectedId(item.id);
      const text = formatSpecDraft({ description: snapshot.spec.description, assertions: snapshot.results.map(result => result.text) });
      setDrafts(previous => ({ ...previous, [item.id]: text }));
    }
    setSelectedResultId(snapshot.results[0]?.id || null);
    setFilter('all');
    setFormError('');
    setFollow(true);
    setTab(snapshot.status === 'running' ? 'process' : 'detail');
  }, [acceptRun]);

  const initialize = useCallback(async (recoverEditor = true) => {
    const request = ++refreshId.current;
    setLoading(true);
    setError('');
    try {
      const [health, runs] = await Promise.all([api<Health>('/health'), api<TestRun[]>('/runs')]);
      const snapshot = health.activeRunId ? await api<TestRun>(`/runs/${encodeURIComponent(health.activeRunId)}`) : null;
      if (request !== refreshId.current) return;
      setReady(health.ready);
      setEnvironment(health);
      setHistory(runs.filter(isSpecRun));
      setOccupied(Boolean(snapshot?.status === 'running' && (!recoverEditor || !isSpecRun(snapshot))));
      if (recoverEditor && snapshot && isSpecRun(snapshot)) restore(snapshot);
    } catch {
      if (request !== refreshId.current) return;
      setReady(false);
      setError('暂时无法连接执行环境，请重试或联系现场工作人员。');
    } finally { if (request === refreshId.current) setLoading(false); }
  }, [restore]);

  useEffect(() => {
    void initialize();
    return () => { refreshId.current++; };
  }, [initialize]);

  const runId = run?.id;
  useEffect(() => {
    if (!runId || !running) { setReconnecting(false); return; }
    const source = new EventSource(`${apiBase}/api/runs/${encodeURIComponent(runId)}/events`);
    source.onopen = () => setReconnecting(false);
    source.onerror = () => setReconnecting(true);
    source.addEventListener('update', event => {
      try {
        const { run: snapshot } = JSON.parse(event.data) as RunUpdate;
        if (snapshot.id !== runId) return;
        acceptRun(snapshot);
        if (snapshot.status !== 'running') source.close();
      } catch { setError('无法读取实时结果，可稍后从历史记录查看。'); }
    });
    return () => source.close();
  }, [runId, running, acceptRun]);

  useEffect(() => {
    if (!running) return;
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, [running]);

  useEffect(() => {
    if (follow && tab === 'process' && logRef.current) logRef.current.scrollTop = logRef.current.scrollHeight;
  }, [frames.length, follow, tab]);

  function selectCase(id: string) {
    if (locked) return;
    setSelectedId(id);
    setFormError('');
  }

  function updateDraft(next: string) {
    if (locked) return;
    setDrafts(previous => ({ ...previous, [selectedId]: next }));
    setFormError('');
  }

  function loadTemplate(next: 'good' | 'bad') {
    if (locked) return;
    const id = next === 'bad' ? 'read-preflight' : selectedId;
    const content = formatSpecDraft(next === 'bad' ? badReadSpec : selectedCase);
    setSelectedId(id);
    setDrafts(previous => ({ ...previous, [id]: content }));
    setFormError('');
  }

  async function start() {
    if (startLock.current || locked || loading || !ready || occupied) return;
    function invalidDraft(message: string) {
      setFormError(message);
      document.getElementById('spec-draft')?.focus();
    }
    if (parsed.error) return invalidDraft(parsed.error);
    const texts = assertions.map(text => text.trim());
    const description = draft.description.trim();
    if (description.length < 5 || description.length > MAX_LENGTH) {
      return invalidDraft('产品行为描述需为 5–600 字。');
    }
    const invalid = texts.findIndex(text => text.length < 5 || text.length > MAX_LENGTH);
    if (!texts.length || texts.length > LIMIT || invalid >= 0) {
      return invalidDraft('请维护 1–5 条断言，每条 5–600 字。');
    }
    const duplicate = texts.findIndex((text, index) => texts.indexOf(text) !== index);
    if (duplicate >= 0) {
      return invalidDraft('断言不能重复，请修改或删除重复项。');
    }
    startLock.current = true;
    setStarting(true);
    setError('');
    setFormError('');
    setFollow(true);
    setFilter('all');
    setSelectedResultId(null);
    setTab('process');
    const request: RunRequest = { moduleId: 'spec', assertionIds: [], customAssertions: texts, spec: { caseId: selectedId, description } };
    try { acceptRun(await api<TestRun>('/runs', { method: 'POST', body: JSON.stringify(request) })); }
    catch (failure) {
      if (failure instanceof Error && failure.message === '409') {
        setOccupied(true);
        setError('执行环境正忙，请等待当前测试结束后刷新状态。');
      } else setError('未能启动测试。请刷新执行状态后重试。');
    } finally { startLock.current = false; setStarting(false); }
  }

  async function stop() {
    if (!runId || !running || stopping) return;
    setStopping(true);
    setError('');
    try { acceptRun(await api<TestRun>(`/runs/${encodeURIComponent(runId)}/cancel`, { method: 'POST' })); }
    catch { setError('未能停止测试，请重试。'); }
    finally { setStopping(false); }
  }

  async function openHistory(id: string) {
    if (!id || locked || loading) return;
    setRestoring(true);
    setError('');
    try { restore(await api<TestRun>(`/runs/${encodeURIComponent(id)}`)); }
    catch { setError('未能载入这份报告，请重试。'); }
    finally { setRestoring(false); }
  }

  function downloadReport() {
    if (!run) return;
    const { id, moduleId, moduleTitle, status, startedAt, endedAt, spec, execution, results, events, screen, error } = run;
    const report = { id, moduleId, moduleTitle, status, startedAt, endedAt, spec, execution, assertions: results.map(result => result.text), results, events, screen, error, frames };
    const url = URL.createObjectURL(new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `spec-report-${id}.json`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  function showResult(id: string) {
    setSelectedResultId(id);
    setTab('detail');
  }

  return <>
    {!hallWorkbench && <header className="site-header"><div className="wrap topbar">
      <a href="/#hall=testing" target="_top" className="brand"><strong>Qoder</strong><span>开发者实操展厅</span></a>
      <a className="back" href="/" target="_top"><ArrowLeft size={15} />返回展项</a>
    </div></header>}
    <main id="main" className="wrap">
      <section className="hero" aria-labelledby="hero-title">
        <h1 id="hero-title"><span className="hero-title-lead">{hallWorkbench ? 'AI辅助自动化测试' : 'Qoder CLI自动化测试：'}</span><em>自然语言描述测试用例，明确产品行为与验收断言</em></h1>
        {hallWorkbench && <div className="hero-command">
          <span>只需一个命令：</span>
          <code><b>qodercli</b> <span>-p</span> "执行回归测试用例"</code>
        </div>}
        {!hallWorkbench && <figure className="stage-art"><img src={workflowArt} width="780" height="420" alt="人维护一批测试用例，AI 快速执行测试并给出验收结果" /></figure>}
      </section>

      {(error || occupied || (!loading && !ready)) && <div className="notice" role={error ? 'alert' : 'status'}><CircleAlert size={17} /><span>{error || (occupied ? '已有测试正在执行，请稍后刷新状态。' : '执行环境未就绪，请重试或联系现场工作人员。')}</span>{!locked && <button className="quiet" disabled={loading} onClick={() => void initialize(!occupied)}><RotateCcw size={14} />刷新状态</button>}</div>}

      <div className="workspace">
        <aside className="panel spec-panel" aria-labelledby="setup-title">
          <div className="panel-head"><h2 id="setup-title">维护测试规约</h2><ArrowRight className="sequence-arrow" size={22} aria-hidden="true" /></div>
          <nav className="spec-tree" aria-label="Agent 功能用例"><div className="tree-tools">{(['Read', 'Write'] as const).map(tool => <details key={tool} open={tool === selectedCase.tool}><summary><strong>{tool === 'Read' ? '文件读取' : '文件写入'}</strong><ChevronDown size={15} /></summary><ul>{specCases.filter(item => item.tool === tool).map(item => <li key={item.id}><button className="case-choice" disabled={locked} aria-current={selectedId === item.id ? 'page' : undefined} onClick={() => selectCase(item.id)}><span>{caseTitle(item.title)}</span>{drafts[item.id] !== formatSpecDraft(item) && <i aria-label="已修改" title="本页草稿已修改" />}</button></li>)}</ul></details>)}</div></nav>
          <div className="spec-content">
            <div className="selected-spec-head"><h3>{caseTitle(selectedCase.title)}</h3>{modified && <span className="draft-state modified">已修改</span>}</div>
            <div className="templates" aria-label="规约示例" role="group">
              <button className="regenerate-spec" disabled={locked} onClick={() => loadTemplate('good')}><RotateCcw size={13} />重新生成示例</button>
              <button aria-pressed={badSelected} disabled={locked} onClick={() => loadTemplate('bad')}>Bad Case</button>
            </div>
            <section className="description" aria-labelledby="description-title">
              <div className="assert-head"><label className="field-name" id="description-title" htmlFor="spec-draft">描述与断言</label></div>
              <textarea className="spec-draft" id="spec-draft" rows={8} disabled={locked} value={draftText}
                aria-invalid={!!formError} aria-describedby="spec-format-help"
                onChange={event => updateDraft(event.target.value)} />
              {<p className="field-help" id="spec-format-help">先描述产品行为，再在 <code>asserts:</code> 下用 <code>-</code> 逐条写出验收条件。</p>}
              {formError && <p className="form-error" role="alert"><CircleAlert size={14} />{formError}</p>}
            </section>
          </div>

        </aside>

        <section className="panel execution" aria-labelledby="execution-title" aria-busy={starting || restoring}>
          <div className="execution-controls">
          <div className="panel-head"><h2 id="execution-title">执行与验收</h2><ArrowRight className="sequence-arrow" size={22} aria-hidden="true" /><span className="execution-location" title={`测试 Agent（Qoder SDK）→ 真实 Qoder CLI，均运行于执行端 ${run ? run.execution?.host || '历史记录未保存主机信息' : environment?.serverId || '连接中'}。浏览器只负责展示和控制。`}>{executionLabel}</span><span className="run-state" role="status" data-live={running}><span />{starting ? '正在启动' : restoring ? '载入报告' : run ? runLabels[run.status] : loading ? '连接中' : '等待运行'}</span></div>
          <div className="execution-toolbar"><div className="tabs" role="tablist" aria-label="验收视图">{availableTabs.map(({ key, label, Icon }, index) => <button key={key} role="tab" id={`${key}-tab`} aria-selected={tab === key} aria-controls={`${key}-panel`} tabIndex={tab === key ? 0 : -1} onClick={() => setTab(key)} onKeyDown={event => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            const direction = event.key === 'ArrowRight' ? 1 : -1;
            const other = availableTabs[(index + direction + availableTabs.length) % availableTabs.length].key;
            setTab(other);
            document.getElementById(`${other}-tab`)?.focus();
          }}><Icon size={15} />{label}</button>)}</div>
          {running ? <button className="stop-button" disabled={stopping} onClick={() => void stop()}><Square size={13} />{stopping ? '停止中' : '停止运行'}</button> : <button className="run-button" disabled={locked || loading || !ready || occupied} onClick={() => void start()}><Play size={15} />{starting ? '正在启动' : run ? '运行当前 Spec' : '运行测试'}</button>}</div>
          <div className="session-toolbar"><label><History size={15} /><span className="sr-only">会话报告与历史</span><select value={run?.id || ''} disabled={locked || loading || !history.length} onChange={event => void openHistory(event.target.value)}><option value="">历史报告</option>{history.map(item => <option key={item.id} value={item.id}>{new Date(item.startedAt).toLocaleString('zh-CN', { hour12: false })} · {item.spec ? caseTitle(specCases.find(spec => spec.id === item.spec?.caseId)?.title || item.spec.caseId) : 'Write 报告'} · {runLabels[item.status]}</option>)}</select></label>{run && !running && <button className="quiet" aria-label="导出 JSON 报告及全部证据" onClick={downloadReport}><Download size={14} />导出报告</button>}</div>
          {reconnecting && <div className="connection-notice" role="status">实时连接中断，正在重连；测试可能仍在执行。</div>}
          {run?.status === 'error' && <div className="connection-notice" role="alert">执行未完整结束：{run.error || '请查看已取得的证据。'}{/Authentication required/i.test(run.error || '') && <> 请在这台电脑的终端执行 <code>qodercli login</code>，完成登录后重新运行。</>}</div>}
          {snapshotChanged && <p className="snapshot-warning" role="status">草稿已变更，右侧仍是上次结果；重新运行后更新。</p>}

          </div>
          <div className="execution-grid">
            <div className="execution-central">
              {<div id="prompt-panel" className="execution-body" role="tabpanel" aria-labelledby="prompt-tab" tabIndex={0} hidden={tab !== 'prompt'}>
                <div className="driver-prompt">
                  <h3>Driver Agent · 提示词示例</h3>
                  <p>你是测试驱动助手。根据「{caseTitle(selectedCase.title)}」的规约，在独立测试终端启动被测 Agent。</p>
                  <ol>
                    <li>把测试任务发给被测 Agent，按规约逐条验证，观察终端里的真实响应。</li>
                    <li>记录实际输出。涉及文件变化时，检查文件是否发生了预期变化。</li>
                    <li>给每条断言标记通过、未通过或无法判定，并附上判定理由和证据。</li>
                  </ol>
                </div>
              </div>}
              <div id="process-panel" className="execution-body" role="tabpanel" aria-labelledby="process-tab" tabIndex={0} hidden={tab !== 'process'}>
                {!run ? <div className="empty-process"><div className="empty-icon"><Play size={26} /></div><h3>运行测试，查看结果</h3></div> : <>
                  <div className="timeline-head"><h3>执行记录</h3><strong className="mono" aria-label={`运行耗时 ${elapsed}`}>{elapsed}</strong></div>
                  <div className="event-stream" ref={logRef} tabIndex={0} aria-label="执行输出流" onScroll={event => { const el = event.currentTarget; setFollow(el.scrollHeight - el.scrollTop - el.clientHeight < 36); }}>
                    {!frames.length && <p className="empty-frames">{running ? '等待执行环境返回记录…' : '本次运行没有可展示的执行记录。'}</p>}
                    {frames.map(frame => <div className="frame" key={frame.id}><div className="frame-head"><span>{frame.stage}</span><strong>{frame.title}</strong><time dateTime={frame.at}>{time(frame.at)}</time></div>{frame.detail && (frame.stage === '检查' ? <pre>{frame.detail}</pre> : <p>{frame.detail}</p>)}</div>)}
                  </div>
                  {!follow && <button className="quiet follow" onClick={() => setFollow(true)}><ArrowDown size={14} />回到最新输出</button>}
                </>}
              </div>
              <div id="detail-panel" className="execution-body" role="tabpanel" aria-labelledby="detail-tab" tabIndex={0} hidden={tab !== 'detail'}>
                {run && detailResult ? <AssertionDetail key={`${run.id}-${detailResult.id}`} result={detailResult} events={run.events} /> : <div className="empty-process"><FileCheck2 size={25} /><h3>{run ? '没有断言结果' : '断言尚待验证'}</h3><p>{!run && selectedResultId ? assertions[Number(selectedResultId.replace('draft-', ''))] || '尚未填写这条断言。' : '点击右侧断言，查看实际判定理由与全部关联证据。'}</p></div>}
              </div>
              <div className="pty-area"><TerminalEvidence key={run?.id || 'no-run'} label="Qoder PTY 终端" defaultOpen text={run?.screen || ''} /></div>
            </div>

            <aside className="assertion-sidebar" aria-labelledby="sidebar-title">
              <div className="sidebar-heading"><h3 id="sidebar-title">逐条断言</h3><span className="mono">{done} / {sideResults.length}</span></div>
              <progress aria-label="断言验收进度" value={done} max={sideResults.length || 1} />
              <div className="result-counts" aria-live="polite">{(['pass', 'fail', 'blocked', 'pending'] as const).map(verdict => <div className={`count-item verdict-${verdict}`} key={verdict}><span>{labels[verdict]}</span><strong>{counts[verdict]}</strong></div>)}</div>
              <label className="result-filter">筛选<select value={filter} onChange={event => setFilter(event.target.value as ResultFilter)}><option value="all">全部</option><option value="fail">未通过</option><option value="pass">通过</option><option value="blocked">无法判定</option></select></label>

              <ol className="side-result-list">{filteredResults.map(result => {
                const index = sideResults.findIndex(item => item.id === result.id);
                const active = tab === 'detail' && (selectedResultId === result.id || (!selectedResultId && index === 0));
                return <li key={result.id}><button className={`side-result verdict-${result.result}`} aria-label={`通过情况：${labels[result.result]}，${result.text || '尚未填写断言'}`} aria-pressed={active} aria-controls="detail-panel" onClick={() => showResult(result.id)}><VerdictMark verdict={result.result} /><span className="side-result-content"><span className="side-result-title">{result.text || '尚未填写断言'}</span><span className="verdict-pill">{labels[result.result]}</span></span></button></li>;
              })}</ol>
              {!filteredResults.length && <p className="field-help">{sideResults.length ? '没有符合筛选条件的断言。' : '在左侧的 asserts: 下填写至少一条断言。'}</p>}
            </aside>
          </div>

        </section>
      </div>
      {!hallWorkbench && <footer className="page-footer">Qoder · Agent 功能测试</footer>}
    </main>
  </>;
}
