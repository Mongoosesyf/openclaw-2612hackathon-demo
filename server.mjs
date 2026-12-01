import { createServer, request as httpRequest } from 'node:http';
import { spawn } from 'node:child_process';
import { readFile, access } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);

function port(value, fallback) {
  const number = value === undefined ? fallback : Number(value);
  if (!Number.isInteger(number) || number < 1024 || number > 65535) throw new Error('端口必须为 1024–65535 的整数。');
  return number;
}

export function createLocalServer({ testingPort, feedbackPort, home }) {
  return createServer((req, res) => {
    const host = req.headers.host;
    if (!host || !/^(127\.0\.0\.1|localhost)(:\d+)?$/.test(host)) {
      res.writeHead(403).end('仅允许本机访问。');
      return;
    }
    if ((req.headers.origin && req.headers.origin !== `http://${host}`)
        || req.headers['sec-fetch-site'] === 'cross-site') {
      res.writeHead(403).end('不允许跨站访问本机展台。');
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'same-origin');
    const url = new URL(req.url, `http://${host}`);
    if (url.pathname === '/') {
      if (!['GET', 'HEAD'].includes(req.method)) return void res.writeHead(405).end();
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end(req.method === 'HEAD' ? undefined : home);
      return;
    }
    const route = ['/testing', '/monitor'].find(prefix => url.pathname === prefix || url.pathname.startsWith(`${prefix}/`));
    if (!route) return void res.writeHead(404).end('页面不存在。');
    if (url.pathname === route) return void res.writeHead(302, { Location: `${route}/${url.search}` }).end();
    const upstreamPort = route === '/testing' ? testingPort : feedbackPort;
    const headers = { ...req.headers, host: `127.0.0.1:${upstreamPort}` };
    for (const key of ['authorization', 'cookie', 'connection', 'proxy-authorization', 'upgrade']) delete headers[key];
    if (headers.origin) headers.origin = `http://127.0.0.1:${upstreamPort}`;
    const upstream = httpRequest({
      hostname: '127.0.0.1', port: upstreamPort,
      path: url.pathname.slice(route.length) + url.search,
      method: req.method, headers,
    }, reply => {
      const responseHeaders = { ...reply.headers };
      for (const key of ['connection', 'keep-alive', 'set-cookie']) delete responseHeaders[key];
      if (responseHeaders.location?.startsWith('/')) responseHeaders.location = route + responseHeaders.location;
      res.writeHead(reply.statusCode || 502, responseHeaders);
      reply.on('error', () => res.destroy());
      reply.pipe(res);
    });
    upstream.on('error', () => {
      if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: '本机展台服务尚未就绪，请查看启动终端。' }));
      else res.destroy();
    });
    req.on('aborted', () => upstream.destroy());
    res.on('close', () => upstream.destroy());
    req.pipe(upstream);
  });
}

async function main() {
  const publicPort = port(process.env.PORT, 3200);
  const testingPort = port(process.env.TESTING_PORT, 13210);
  const feedbackPort = port(process.env.FEEDBACK_PORT, 13222);
  if (new Set([publicPort, testingPort, feedbackPort]).size !== 3) throw new Error('三个本机服务端口不能相同。');
  await access(path.join(root, 'testing/dist/index.html'));
  await access(path.join(root, 'feedback/server.mjs'));
  const home = await readFile(path.join(root, 'web/index.html'));
  const server = createLocalServer({ testingPort, feedbackPort, home });
  const children = [];
  let stopping = false;
  async function stop(code = 0) {
    if (stopping) return;
    stopping = true;
    server.close();
    server.closeAllConnections();
    await Promise.all(children.map(child => new Promise(resolve => {
      if (child.exitCode !== null) return resolve();
      const timer = setTimeout(() => { child.kill(); resolve(); }, 10000);
      child.once('exit', () => { clearTimeout(timer); resolve(); });
      if (child.connected) child.send('shutdown');
      else child.kill();
    })));
    process.exitCode = code;
    if (process.connected) process.disconnect();
  }
  server.on('error', error => { console.error(error.message); void stop(1); });
  for (const config of [
    { name: 'testing', port: testingPort, args: [require.resolve('tsx/cli'), path.join(root, 'testing/server/index.ts'), '--production'] },
    { name: 'feedback', port: feedbackPort, args: [path.join(root, 'feedback/server.mjs')] },
  ]) {
    const child = spawn(process.execPath, config.args, {
      cwd: path.join(root, config.name),
      env: { ...process.env, PORT: String(config.port) },
      stdio: ['ignore', 'inherit', 'inherit', 'ipc'], windowsHide: true,
    });
    children.push(child);
    child.on('error', error => { console.error(`${config.name}: ${error.message}`); void stop(1); });
    child.on('exit', code => { if (!stopping) { console.error(`${config.name} 已退出（${code}）。`); void stop(1); } });
  }
  server.listen(publicPort, '127.0.0.1', () => {
    console.log(`本地展台：http://127.0.0.1:${publicPort}/`);
    console.log(`断言测试：http://127.0.0.1:${publicPort}/#hall=testing`);
    console.log(`反馈打标：http://127.0.0.1:${publicPort}/#hall=monitor`);
    console.log('按 Ctrl+C 停止本次启动的服务。AI 使用本机 Qoder CLI 登录，不使用服务器账号。');
  });
  process.once('SIGINT', () => { void stop(); });
  process.once('SIGTERM', () => { void stop(); });
  process.on('message', message => { if (message === 'shutdown') void stop(); });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch(error => { console.error(error.message); process.exitCode = 1; });
}
