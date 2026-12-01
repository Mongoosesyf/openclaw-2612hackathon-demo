import express, { type Express, type NextFunction, type Request, type Response } from 'express';
import { createServer } from 'node:http';
import { mkdir, readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { modules } from './catalog.js';
import { health, redact } from './runtime.js';
import { requestSchema, RunController, shutdownRuntime } from './engine.js';
import type { TestRun } from '../shared/types.js';

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export class RunStore {
  runs = new Map<string, TestRun>();
  active?: RunController;
  constructor(readonly root: string) {}
  async load() {
    await mkdir(path.join(this.root, 'reports'), { recursive: true });
    const files = (await readdir(path.join(this.root, 'reports'))).filter(name => /^[a-f0-9-]{36}\.json$/.test(name));
    for (const file of files) {
      try {
        const run: TestRun = JSON.parse(await readFile(path.join(this.root, 'reports', file), 'utf8'));
        if (run.status === 'running') {
          run.status = 'error'; run.error = '服务重启导致测试中断，未完成的断言不能计为通过。';
          for (const result of run.results) if (['pending', 'running'].includes(result.result)) { result.result = 'blocked'; result.reason = run.error; }
        }
        this.runs.set(run.id, run);
      } catch (error) { console.error('Unable to load local report:', file, redact(String(error))); }
    }
  }
  async close() { await this.active?.cancel(); await shutdownRuntime(); }
}

export function createApi(store: RunStore): Express {
  const app = express();
  app.disable('x-powered-by');
  app.use((req, res, next) => {
    const host = req.headers.host;
    if (!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) return void res.status(403).json({ error: '仅允许本机访问。' });
    const origin = req.headers.origin;
    if ((origin && origin !== `http://${host}`) || req.headers['sec-fetch-site'] === 'cross-site') return void res.status(403).json({ error: '不允许跨站调用本机测试服务。' });
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Vary', 'Origin');
    if (origin) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') return void res.sendStatus(204);
    next();
  });
  app.use(express.json({ limit: '24kb' }));
  app.get('/api/health', async (_req, res) => { res.json(await health(store.active?.run.id)); });
  app.get('/api/modules', (_req, res) => { res.json(modules); });
  app.get('/api/runs', (_req, res) => {
    res.json([...store.runs.values()].sort((a, b) => b.startedAt.localeCompare(a.startedAt)).slice(0, 30).map(run => ({ ...run, events: [], screen: '' })));
  });
  app.post('/api/runs', async (req, res) => {
    if (store.active) return void res.status(409).json({ error: '本机已有测试正在执行，请先停止或等待完成。' });
    const request = requestSchema.safeParse(req.body);
    if (!request.success) return void res.status(400).json({ error: request.error.issues[0].message });
    const environment = await health();
    if (!environment.ready) return void res.status(503).json({ error: environment.error });
    if (store.active) return void res.status(409).json({ error: '本机已有测试正在执行。' });
    const module = modules.find(item => item.id === request.data.moduleId)!;
    const controller = new RunController(module, request.data, store.root, () => { if (store.active === controller) store.active = undefined; });
    store.active = controller;
    store.runs.set(controller.run.id, controller.run);
    res.status(201).json(controller.run);
    void controller.execute().catch(error => console.error('Run cleanup error:', redact(String(error))));
  });
  app.get('/api/runs/:id', (req, res) => {
    const run = store.runs.get(req.params.id);
    if (!run) return void res.status(404).json({ error: '测试记录不存在。' });
    res.json(run);
  });
  app.get('/api/runs/:id/report', (req, res) => {
    const run = store.runs.get(req.params.id);
    if (!run) return void res.status(404).json({ error: '测试记录不存在。' });
    res.attachment(`harness-report-${run.id}.json`).json({ ...run, reportMetadata: { execution: 'Qoder Agent SDK → local PTY → Qoder CLI', judging: 'AI judgment grounded in terminal observations; selected file assertions independently verified by host', modelMeaning: 'requested model; actual target model may fall back and is displayed in terminal', container: false, osSandbox: false } });
  });
  app.get('/api/runs/:id/events', (req, res) => {
    const run = store.runs.get(req.params.id);
    if (!run) return void res.status(404).json({ error: '测试记录不存在。' });
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    const send = (value: TestRun) => { res.write(`event: update\ndata: ${JSON.stringify({ run: value })}\n\n`); };
    send(run);
    const controller = store.active?.run.id === run.id ? store.active : undefined;
    if (!controller || run.status !== 'running') return void res.end();
    const unsubscribe = controller.subscribe(value => { send(value); if (value.status !== 'running') res.end(); });
    const keepAlive = setInterval(() => res.write(': heartbeat\n\n'), 15000);
    req.on('close', () => { unsubscribe(); clearInterval(keepAlive); });
  });
  app.post('/api/runs/:id/cancel', async (req, res) => {
    const run = store.runs.get(req.params.id);
    if (!run) return void res.status(404).json({ error: '测试记录不存在。' });
    if (store.active?.run.id === run.id) await store.active.cancel();
    res.json(run);
  });
  app.use('/api', (_req, res) => { res.status(404).json({ error: '接口不存在。' }); });
  app.use((error: Error & { status?: number }, _req: Request, res: Response, _next: NextFunction) => {
    const status = error.status || 500;
    res.status(status).json({ error: status === 400 ? '请求 JSON 无效。' : redact(error.message) });
  });
  return app;
}

async function main() {
  const store = new RunStore(process.env.LAB_DATA_DIR ? path.resolve(process.env.LAB_DATA_DIR) : path.join(projectRoot, '.lab'));
  await store.load();
  const app = createApi(store);
  const http = createServer(app);
  let vite: Awaited<ReturnType<typeof import('vite')['createServer']>> | undefined;
  if (process.argv.includes('--production')) {
    app.use(express.static(path.join(projectRoot, 'dist')));
    app.get('/{*path}', (_req, res) => res.sendFile(path.join(projectRoot, 'dist/index.html')));
  } else {
    const { createServer: createVite } = await import('vite');
    vite = await createVite({ root: projectRoot, server: { middlewareMode: true, hmr: { server: http } }, appType: 'spa' });
    app.use(vite.middlewares);
  }
  const port = Number(process.env.PORT) || 3210;
  http.listen(port, '127.0.0.1', () => console.log(`Harness Lab running at http://127.0.0.1:${port}`));
  const stop = async () => { await store.close(); await vite?.close(); http.close(); process.exit(0); };
  process.once('SIGINT', () => { void stop(); });
  process.once('SIGTERM', () => { void stop(); });
  process.on('message', message => { if (message === 'shutdown') void stop(); });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) void main().catch(error => { console.error(redact(String(error))); process.exitCode = 1; });
