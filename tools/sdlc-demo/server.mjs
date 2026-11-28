import { createServer } from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { check, openExhibitPr, publish, pushExhibitHead, runAction, stageDocsGate, sync, verify } from './cli.mjs';
import { command, getState, kitRoot, load, stateDir } from './runtime.mjs';
import { artifactBytes } from './delivery.mjs';
import { feedbackSamples, useQoderFiles } from './assistant.mjs';
import { operatorActions, reproduceFileFeedback, runOperator } from './operator.mjs';
import { samplePath, sampleText } from './src/file-tools.mjs';

const artifacts = new Set(['tests.json', 'reproduction.json', 'review.json', 'ai-review.json', 'CHANGELOG.md', 'SUMMARY.md', 'unit-tests.txt', 'build.json', 'package-tests.json', 'release.json']);
const pages = new Map([
  ['/', ['exhibit.html', 'text/html']], ['/evidence', ['index.html', 'text/html']],
  ['/exhibit.css', ['exhibit.css', 'text/css']], ['/exhibit.mjs', ['exhibit.mjs', 'text/javascript']],
  ['/sdlc-hero.png', ['sdlc-hero.png', 'image/png']],
]);
const aiActions = ['ai-notes', 'feedback', 'repair', 'file-agent'];
const actions = new Set(['verify', 'reproduce', 'docs', 'sync', 'review', 'build', 'test-package', 'release-local', 'run-release', 'reproduce-file-feedback', ...aiActions]);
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
        const body = readFileSync(join(kitRoot, 'public', file));
        res.writeHead(200, { 'Content-Type': type.startsWith('text/') ? `${type}; charset=utf-8` : type });
        return res.end(body);
      }
      if (req.method === 'GET' && url.pathname === '/api/state') return json(200, getState());
      if (req.method === 'GET' && url.pathname === '/api/feedback') return json(200, feedbackSamples);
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
        const operatorRequest = operatorActions.has(data?.action);
        if (data?.action === 'file-agent' && req.headers.origin !== `http://${host}`) return json(403, { error: '请从本机展台页面发起此操作。' });
        if (!actions.has(data?.action) && !operatorRequest) return json(400, { error: '不支持此操作。' });
        if (operatorRequest && req.headers.origin !== `http://${host}`) return json(403, { error: '请从本机展台页面发起操作。' });
        if (aiActions.includes(data.action) && process.env.SDLC_AI !== '1') return json(403, { error: '请用 SDLC_AI=1 启动展台以调用登录后的 Qoder CLI。' });
        if (busy) return json(409, { error: '已有证据任务执行中，请稍后再试。' });
        busy = true;
        try {
          let result;
          if (operatorRequest) result = await runOperator(data, { check, openExhibitPr, publish, pushExhibitHead, stageDocsGate, sync, verify });
          else if (data.action === 'file-agent') {
            const prompt = typeof data.prompt === 'string' ? data.prompt.trim() : '';
            if (!prompt || prompt.length > 400) throw new Error('请输入 1 至 400 字的样例编辑指令。');
            result = useQoderFiles(samplePath, sampleText,
              '只用 sdlc_files MCP 工具。先 read release-notes.md，再使用 edit 应用用户指令，简述结果。任务：' + prompt);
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
  const port = Number(process.env.SDLC_PORT ?? 4173);
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('SDLC_PORT 必须为 1024–65535。');
  const server = createDemoServer();
  server.on('error', (error) => { console.error(`展台服务启动失败：${error.message}`); process.exitCode = 1; });
  server.listen(port, '127.0.0.1', () => console.log(`Qoder SDLC 展台 http://127.0.0.1:${port}；全部演示数据为合成数据，不提供远端写操作。`));
}
