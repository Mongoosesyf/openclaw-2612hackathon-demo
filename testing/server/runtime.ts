import { execFile } from 'node:child_process';
import { access, readdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { homedir, hostname } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { accessTokenFromEnv, qodercliAuth } from '@qoder-ai/qoder-agent-sdk';
import type { Health } from '../shared/types.js';

const runFile = promisify(execFile);
export interface CliRuntime { path: string; command: string; prefix: string[]; version: string }
let cached: CliRuntime | undefined;

export function redact(text: string): string {
  let clean = text;
  for (const [key, value] of Object.entries(process.env)) {
    if (/TOKEN|SECRET|PASSWORD|API_KEY|ACCESS_KEY/i.test(key) && value && value.length > 5) clean = clean.split(value).join('[REDACTED]');
  }
  return clean.replace(/\b(?:pt-|sk-)[A-Za-z0-9_-]{12,}\b/g, '[REDACTED]');
}

export async function resolveCli(): Promise<CliRuntime> {
  if (cached) return cached;
  const candidates: string[] = [];
  if (process.env.QODERCLI_PATH) candidates.push(path.resolve(process.env.QODERCLI_PATH));
  else {
    try { candidates.push(createRequire(import.meta.url).resolve('@qoder-ai/qodercli/bundle/qodercli.js')); } catch { /* Global npm is separate from the project resolution tree. */ }
    if (process.env.APPDATA) candidates.push(path.join(process.env.APPDATA, 'npm/node_modules/@qoder-ai/qodercli/bundle/qodercli.js'));
    candidates.push(path.join(homedir(), '.npm-global/lib/node_modules/@qoder-ai/qodercli/bundle/qodercli.js'));
    for (const dir of (process.env.PATH || '').split(path.delimiter)) {
      candidates.push(path.join(dir, process.platform === 'win32' ? 'qodercli.exe' : 'qodercli'));
    }
    const bundled = path.resolve('node_modules/@qoder-ai/qoder-agent-sdk/dist/_bundled');
    try { for (const name of await readdir(bundled)) if (/qodercli/.test(name)) candidates.push(path.join(bundled, name)); } catch { /* Runtime download may be intentionally skipped. */ }
  }
  for (const candidate of candidates) {
    try {
      await access(candidate);
      if (/\.(cmd|bat)$/i.test(candidate)) throw new Error('请将 QODERCLI_PATH 指向实际 .exe 或 .js 入口，而非 .cmd 包装脚本。');
      const scripted = /\.(m?js|cjs)$/i.test(candidate);
      const command = scripted ? process.execPath : candidate;
      const prefix = scripted ? [candidate] : [];
      const { stdout } = await runFile(command, [...prefix, '--version'], { timeout: 15000, windowsHide: true });
      cached = { path: candidate, command, prefix, version: stdout.trim() };
      return cached;
    } catch (error) {
      if (process.env.QODERCLI_PATH) throw error;
    }
  }
  throw new Error('未找到 Qoder CLI。请先 npm install -g @qoder-ai/qodercli 并 qodercli login，或设置 QODERCLI_PATH 为二进制/JS 入口的绝对路径。');
}

export function auth() { return process.env.QODER_PERSONAL_ACCESS_TOKEN ? accessTokenFromEnv() : qodercliAuth(); }
export async function health(activeRunId?: string): Promise<Health> {
  const common = { auth: process.env.QODER_PERSONAL_ACCESS_TOKEN ? 'environment' as const : 'local-login' as const, platform: process.platform, serverId: hostname(), activeRunId };
  try {
    const cli = await resolveCli();
    return { ...common, ready: true, cliAvailable: true, cliPath: cli.path, cliVersion: cli.version };
  } catch (error) {
    return { ...common, ready: false, cliAvailable: false, cliPath: process.env.QODERCLI_PATH || '', cliVersion: '', error: redact(String(error)) };
  }
}
