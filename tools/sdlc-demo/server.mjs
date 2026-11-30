import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, openExhibitPr, publish, pushExhibitHead, runAction, stageDocsGate, sync, verify } from './cli.mjs';
import { command, getRepo, getState, kitRoot, load, repository, stateDir } from './runtime.mjs';
import { artifactBytes, runFileSample } from './delivery.mjs';
import { feedbackSamples, saveReleaseNotes } from './scenarios.mjs';
import { operatorActions, reproduceFileFeedback, runOperator } from './operator.mjs';
import { samplePath, sampleText } from './src/file-tools.mjs';

const publicDir = fileURLToPath(new URL('./public/', import.meta.url));
const artifacts = new Set(['tests.json', 'reproduction.json', 'review.json', 'commit-review.json', 'CHANGELOG.md', 'AI-CHANGELOG.md', 'SUMMARY.md', 'unit-tests.txt', 'build.json', 'package-tests.json', 'release.json']);
const pages = new Map([
  ['/', ['exhibit.html', 'text/html']],
  ['/exhibit.css', ['exhibit.css', 'text/css']], ['/exhibit.mjs', ['exhibit.mjs', 'text/javascript']],
  ['/sdlc-hero.png', ['sdlc-hero.png', 'image/png']],
]);
const actions = new Set(['verify', 'reproduce', 'docs', 'sync', 'review', 'build', 'test-package', 'release-local', 'run-release', 'reproduce-file-feedback', 'draft-notes', 'feedback', 'file-preview']);

async function publicIssues() {
  const headers = { 'User-Agent': 'openclaw-sdlc-exhibit' };
  const response = await fetch(`https://api.github.com/repos/${repository}/issues?state=open&per_page=30`, {
    headers: { ...headers, Accept: 'application/vnd.github+json' },
    signal: AbortSignal.timeout(8000),
  });
  if (response.ok) {
    return (await response.json()).filter((item) => !item.pull_request)
      .map(({ number, title }) => ({ number, title }));
  }
  if ([403, 429].includes(response.status)) {
    // The unauthenticated REST quota is shared by the booth network. Use the same public issue list as the link.
    const page = await fetch(`https://github.com/${repository}/issues`, { headers, signal: AbortSignal.timeout(8000) });
    if (page.ok) {
      const html = await page.text();
      const data = /<script[^>]*data-target="react-app\.embeddedData"[^>]*>([\s\S]*?)<\/script>/.exec(html)?.[1];
      const results = data && JSON.parse(data)?.payload?.issuesIndexContentRoute?.results;
      if (Array.isArray(results)) return results.flatMap(({ issue }) =>
        Number.isSafeInteger(issue?.number) && typeof issue.title === 'string' ? [{ number: issue.number, title: issue.title }] : []);
    }
  }
  throw new Error('暂时无法读取 GitHub Issues，请直接打开 GitHub 查看。');
}

export function createDemoServer() {
  let busy = false;
  return createServer(async (req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    const json = (status, data) => { res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' }); res.end(JSON.stringify(data)); };
    const host = req.headers.host ?? '';
    if (!/^(127\.0\.0\.1|localhost):\d+$/.test(host)) return json(403, { error: '仅允许本机访问。' });
    const url = new URL(req.url, `http://${host}`);
    try {
      if (req.method === 'GET' && pages.has(url.pathname)) {
        const [file, type] = pages.get(url.pathname);
        const body = readFileSync(join(publicDir, file));
        res.writeHead(200, { 'Content-Type': type.startsWith('text/') ? `${type}; charset=utf-8` : type });
        return res.end(body);
      }
      if (req.method === 'GET' && url.pathname === '/api/state') return json(200, getState());
      if (req.method === 'GET' && url.pathname === '/api/feedback') return json(200, feedbackSamples);
      if (req.method === 'GET' && url.pathname === '/api/issues') return json(200, await publicIssues());
      if (req.method === 'GET' && url.pathname === '/api/assertions') return json(200, JSON.parse(readFileSync(join(kitRoot, 'acceptance.json'), 'utf8')));
      if (req.method === 'GET' && url.pathname === '/api/sample') return json(200, JSON.parse(readFileSync(join(kitRoot, 'fixtures', 'results.json'), 'utf8')));
      if (req.method === 'GET' && url.pathname === '/api/artifact') {
        const name = url.searchParams.get('name');
        if (['agent.tgz', 'released-agent.tgz', 'release-changelog.md'].includes(name)) {
          const report = load(name === 'agent.tgz' ? 'build.json' : 'release.json');
          if (!report) return json(404, { error: '请先构建或发布 Agent 包。' });
          const markdown = name === 'release-changelog.md';
          const body = markdown ? report.changelog : artifactBytes(report);
          res.writeHead(200, { 'Content-Type': markdown ? 'text/markdown; charset=utf-8' : 'application/gzip', 'Content-Disposition': `attachment; filename="${name}"` });
          return res.end(body);
        }
        if (!artifacts.has(name)) return json(400, { error: '不支持的 artifact。' });
        const path = join(stateDir, name);
        if (!existsSync(path)) return json(404, { error: '证据尚未生成；请先运行对应步骤。' });
        res.writeHead(200, { 'Content-Type': 'text/plain; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}"` });
        return res.end(readFileSync(path));
      }
      if (req.method === 'POST' && ['/api/process', '/api/action'].includes(url.pathname)) {
        if (req.headers.origin && req.headers.origin !== `http://${host}`) return json(403, { error: '拒绝跨站操作。' });
        if (!(req.headers['content-type'] ?? '').toLowerCase().startsWith('application/json')) return json(415, { error: '请提交 application/json。' });
        const chunks = [];
        let size = 0;
        for await (const chunk of req) {
          size += chunk.length;
          if (size > 262144) return json(413, { error: '请求超过 256 KiB；展台仅接受小批量合成样例。' });
          chunks.push(chunk);
        }
        const body = Buffer.concat(chunks, size).toString('utf8');
        let data;
        try { data = JSON.parse(body); } catch { return json(400, { error: 'JSON 格式不正确。' }); }
        if (url.pathname === '/api/process') {
          const run = command(process.execPath, ['process-runner.mjs'], { input: body, timeout: 10000 });
          if (!run.stdout.trim()) return json(500, { error: '处理执行器未返回结果，请检查当前模块语法。' });
          return json(run.code === 0 ? 200 : 400, JSON.parse(run.stdout));
        }
        const localNotes = data?.action === 'save-notes' && data.head !== undefined;
        const operatorRequest = operatorActions.has(data?.action);
        if (!actions.has(data?.action) && !operatorRequest) return json(400, { error: '不支持此操作。' });
        if (operatorRequest && req.headers.origin !== `http://${host}`) return json(403, { error: '请从本机展台页面发起操作。' });
        if (busy) return json(409, { error: '已有证据任务执行中，请稍后再试。' });
        busy = true;
        try {
          let result;
          if (localNotes) {
            const repo = getRepo();
            if (!repo.head || data.head !== repo.head || data.branch !== repo.branch) throw new Error('工作区版本已变化，刷新后再审阅。');
            result = saveReleaseNotes(data.text);
          } else if (operatorRequest) result = await runOperator(data, { check, openExhibitPr, publish, pushExhibitHead, stageDocsGate, sync, verify });
          else if (data.action === 'file-preview') {
            const read = runFileSample(kitRoot, { fixture: sampleText, operation: { tool: 'read', path: samplePath } });
            const edit = runFileSample();
            result = { path: samplePath, before: read.content, after: edit.content,
              calls: [{ tool: 'read', path: samplePath, status: read.status }, { tool: 'edit', path: samplePath, status: edit.status }] };
          } else if (data.action === 'reproduce-file-feedback') result = reproduceFileFeedback();
          else result = await runAction(data.action);
          return json(200, { ok: true, message: data.action === 'reproduce' ? '历史版本真实失败已记录，当前实现未修改。' : '操作完成，请查看对应证据。', result });
        } finally { busy = false; }
      }
      return json(404, { error: '未找到资源。' });
    } catch (error) {
      return json(400, { ok: false, error: error.message });
    }
  });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.SDLC_PORT ?? 4182);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('SDLC_PORT 必须为 1024–65535。');
  const server = createDemoServer();
  server.on('error', (error) => { console.error(`展台服务启动失败：${error.message}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`OpenClaw SDLC 展台 http://127.0.0.1:${port}`));
}
