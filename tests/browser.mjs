import assert from 'node:assert/strict';
import { access, mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';

const base = process.env.LOCAL_QODER_URL || 'http://127.0.0.1:3200';
const output = new URL('../.verification/', import.meta.url);
await mkdir(output, { recursive: true });
const candidates = [process.env.CHROME_PATH, 'C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'];
let executablePath;
for (const candidate of candidates) {
  if (!candidate) continue;
  try { await access(candidate); executablePath = candidate; break; } catch {}
}
if (!executablePath) throw new Error('请设置 CHROME_PATH 为本机 Chrome 或 Edge 路径。');
const browser = await chromium.launch({ executablePath, headless: true });
const context = await browser.newContext({ viewport: { width: 1920, height: 1080 } });
const page = await context.newPage();
const errors = [];
const external = new Set();
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('request', request => {
  if (/^https?:/.test(request.url()) && new URL(request.url()).origin !== base) external.add(new URL(request.url()).origin);
});
const screenshot = name => page.screenshot({ path: fileURLToPath(new URL(`${name}.png`, output)), fullPage: true });
let server;
try {
  if (process.argv.includes('--start')) {
    server = spawn(process.execPath, [fileURLToPath(new URL('../server.mjs', import.meta.url))], {
      cwd: fileURLToPath(new URL('../', import.meta.url)), stdio: ['ignore', 'pipe', 'inherit', 'ipc'],
    });
    await new Promise((resolve, reject) => {
      let logs = '';
      const timer = setTimeout(() => reject(new Error('本机服务启动超时。')), 15000);
      server.stdout.on('data', chunk => {
        process.stdout.write(chunk);
        logs += chunk;
        if (logs.includes('Harness Lab running') && logs.includes('Feedback workbench is listening')) {
          clearTimeout(timer);
          resolve();
        }
      });
      server.once('exit', code => { clearTimeout(timer); reject(new Error(`本机服务提前退出：${code}`)); });
    });
  }
  await page.goto(base + '/');
  await page.getByRole('heading', { name: 'Qoder 本地体验展台', level: 2 }).waitFor();
  await page.getByRole('link', { name: '体验断言测试 →' }).click();
  assert.equal(new URL(page.url()).hash, '#hall=testing');
  const test = page.frameLocator('#exhibit');
  await test.getByRole('heading', { name: 'AI辅助自动化测试', exact: false }).waitFor();
  await test.locator('.run-button').waitFor();
  await page.waitForFunction(() => document.getElementById('exhibit').contentDocument?.querySelector('.execution-location')?.textContent.includes('Windows'));
  assert.equal(await test.locator('.case-choice').count(), 6);
  assert.equal(await test.locator('.side-result').count(), 2);
  assert.match(await test.locator('.execution-location').innerText(), /Windows 执行端/);
  assert.equal(await test.locator('.run-button').isEnabled(), true);
  assert.deepEqual(await test.getByRole('tab').allTextContents(), ['测试提示词', '执行过程', '断言详情']);
  assert(await test.locator('.terminal-screen').isVisible());
  await screenshot('testing');
  await test.getByRole('button', { name: 'Bad Case' }).click();
  assert.match(await test.locator('#spec-draft').inputValue(), /asserts:/);
  await test.getByRole('button', { name: '重新生成示例' }).click();
  await test.locator('.case-choice').filter({ hasText: '文本文件读取' }).click();
  const original = await test.locator('#spec-draft').inputValue();
  await test.locator('#spec-draft').fill('缺少断言格式的描述');
  await test.locator('.run-button').click();
  assert.match(await test.locator('.form-error').innerText(), /asserts:/);
  await test.locator('#spec-draft').fill(original);
  await test.locator('.side-result').first().click();
  assert(await test.getByRole('tabpanel', { name: '断言详情' }).isVisible());
  await test.getByRole('tab', { name: '测试提示词' }).click();

  if (process.argv.includes('--real') || process.argv.includes('--real-testing')) {
    const pending = page.waitForResponse(response => response.url() === base + '/testing/api/runs' && response.request().method() === 'POST');
    await test.locator('.run-button').click();
    const response = await pending;
    assert.equal(response.status(), 201);
    const created = await response.json();
    console.log(`真实断言测试 ${created.id}`);
    const frame = page.frames().find(frame => frame.url().startsWith(base + '/testing/'));
    await frame.waitForFunction(() => /已完成|运行异常|已停止/.test(document.querySelector('.run-state')?.textContent || ''), null, { timeout: 540000 });
    const result = await (await page.request.get(base + '/testing/api/runs/' + created.id)).json();
    await writeFile(new URL('testing-run.json', output), JSON.stringify(result, null, 2));
    await screenshot('testing-result');
    assert.equal(result.status, 'completed', result.error);
    assert.equal(result.execution.platform, 'win32');
    assert(result.events.some(event => event.type === 'screen'));
    assert(result.results.every(result => ['pass', 'fail', 'blocked'].includes(result.result)));
    assert(result.results.some(result => result.result === 'pass'), '真实用例未取得通过证据，详见 testing-run.json');
    await page.reload();
    await test.locator('.run-state').filter({ hasText: '已完成' }).waitFor();
  }

  await page.goto(base + '/#hall=monitor');
  const feedback = page.frameLocator('#exhibit');
  await feedback.getByRole('heading', { name: 'AI执行自动化批处理任务' }).waitFor();
  await feedback.locator('#sample-count').filter({ hasText: '100' }).waitFor();
  assert.match(await feedback.locator('#detail').innerText(), /README/);
  await screenshot('monitor');
  await feedback.locator('button[data-view="log"]').click();
  assert.match(await feedback.locator('#detail').innerText(), /L0?1/);
  await feedback.getByRole('button', { name: '打标样例', exact: true }).click();
  await feedback.locator('#detail').getByText('正在加载', { exact: false }).waitFor({ state: 'hidden' });
  assert.doesNotMatch(await feedback.locator('#detail').innerText(), /暂无打标样例|无法加载/);
  await feedback.locator('#search').fill('FB-100');
  assert.match(await feedback.locator('#tree').innerText(), /FB-100/);
  assert.doesNotMatch(await feedback.locator('#tree').innerText(), /FB-001/);
  await feedback.locator('#search').fill('不存在的用例');
  assert.match(await feedback.locator('#tree').innerText(), /没有|未找到|暂无/);
  await feedback.locator('#search').fill('');
  await feedback.getByRole('button', { name: '复制批处理打标提示词' }).click();
  assert((await feedback.locator('#instruction').inputValue()).length > 50);
  await feedback.locator('#scope').selectOption('selected');

  if (process.argv.includes('--real') || process.argv.includes('--real-feedback')) {
    const pending = page.waitForResponse(response => response.url() === base + '/monitor/api/runs' && response.request().method() === 'POST');
    await feedback.locator('#run').click();
    const response = await pending;
    assert.equal(response.status(), 201);
    const created = await response.json();
    console.log(`真实反馈打标 ${created.id}`);
    const frame = page.frames().find(frame => frame.url().startsWith(base + '/monitor/'));
    await frame.waitForFunction(() => /已完成|部分完成|未取得报告|已停止/.test(document.getElementById('status').textContent), null, { timeout: 180000 });
    const result = await (await page.request.get(base + '/monitor/api/runs/' + created.id)).json();
    await writeFile(new URL('monitor-run.json', output), JSON.stringify(result, null, 2));
    assert.equal(result.status, 'completed', result.output.join('\n'));
    await feedback.locator('button[data-view="report"]').click();
    await screenshot('monitor-result');
    assert.equal(Object.keys(result.results).length, 1);
    assert(result.output.some(line => /MCP read_feedback/.test(line)));
    const id = Object.keys(result.results)[0];
    assert((await page.request.get(base + '/monitor/api/runs/' + created.id + '/reports/' + id)).ok());
  }
  assert.deepEqual([...external], [], '浏览器不应调用ECS或其他远程服务');
  assert.deepEqual(errors, []);
  console.log('本地双展台浏览器验收通过；截图已保存到 .verification。');
} finally {
  await browser.close();
  if (server && server.exitCode === null) {
    const exit = once(server, 'exit');
    server.send('shutdown');
    const [code] = await exit;
    assert.equal(code, 0, '本次启动的服务应正常退出');
    for (const port of [Number(new URL(base).port), Number(process.env.TESTING_PORT) || 13210, Number(process.env.FEEDBACK_PORT) || 13222]) {
      await assert.rejects(fetch(`http://127.0.0.1:${port}/`), /fetch failed/);
    }
    console.log('本次启动的三个本机服务已正常关闭。');
  }
}
