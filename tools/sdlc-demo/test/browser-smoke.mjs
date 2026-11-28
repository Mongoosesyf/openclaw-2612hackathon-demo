import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { mkdirSync } from 'node:fs';
import { createDemoServer } from '../server.mjs';
import { stateDir } from '../runtime.mjs';

const require = createRequire(import.meta.url);
const { chromium } = require(process.env.SDLC_PLAYWRIGHT_MODULE || 'playwright');
const server = createDemoServer();
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const browser = await chromium.launch({ headless: true, executablePath: process.env.SDLC_CHROME_BIN });
const page = await browser.newPage({ viewport: { width: 1440, height: 1080 } });
const errors = [];
page.on('pageerror', (error) => errors.push(error.message));
try {
  const origin = `http://127.0.0.1:${server.address().port}`;
  mkdirSync(stateDir, { recursive: true });
  await page.goto(origin);
  await page.waitForFunction(() => document.getElementById('workspace').textContent.includes('本地 Git'));
  assert.equal(await page.locator('#flow a').count(), 4);
  await page.screenshot({ path: join(stateDir, 'exhibit-home.png'), fullPage: true });
  await page.locator('#flow a[href="#development"]').click();
  await page.locator('#result-tool-demo summary').click();
  await page.locator('[data-action="sample"]').click();
  await page.locator('[data-action="process"]').click();
  await page.waitForFunction(() => document.getElementById('output').textContent.includes('REDACTED_EMAIL'));
  await page.locator('[data-action="build"]').click();
  await page.locator('#package-link').waitFor();
  await page.goto(origin + '/#hall=testing');
  await page.locator('[data-action="test-package"]').click();
  await page.waitForFunction(() => {
    const report = document.getElementById('test-result').textContent.match(/已通过.*?(\d+)\/(\d+)/);
    return report && Number(report[1]) > 0 && report[1] === report[2];
  });
  assert.equal(await page.locator('#file-assertions [data-case]').count(), 3);
  await page.screenshot({ path: join(stateDir, 'exhibit-testing.png'), fullPage: true });
  await page.locator('#flow a[href="#release"]').click();
  await page.locator('[data-action="release-local"]').click();
  await page.locator('#release-links').waitFor();
  assert.equal((await page.request.get(origin + '/api/artifact?name=released-agent.tgz')).status(), 200);
  await page.locator('[data-action="run-release"]').click();
  await page.waitForFunction(() => document.getElementById('release-output').textContent.includes('"redactions": 10'));
  await page.locator('#flow a[href="#feedback"]').click();
  assert.equal(await page.locator('#feedback-list article').count(), 3);
  await page.locator('#feedback-repair summary').click();
  await page.locator('[data-action="reproduce"]').click();
  await page.waitForFunction(() => document.getElementById('repro-result').textContent.includes('已复现'));
  await page.setViewportSize({ width: 390, height: 844 });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
  await page.screenshot({ path: join(stateDir, 'exhibit-feedback-mobile.png'), fullPage: true });
  assert.deepEqual(errors, []);
  console.log('Browser smoke passed: four stages, tool execution, archived acceptance, local release, feedback reproduction, desktop/mobile layout.');
} finally {
  await browser.close();
  await new Promise((resolve) => server.close(resolve));
}
