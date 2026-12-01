import * as pty from '@lydell/node-pty';
import xterm from '@xterm/headless';
import type { CliRuntime } from './runtime.js';
import { redact } from './runtime.js';

const keys = { Enter: '\r', Escape: '\x1b', CtrlC: '\x03', CtrlD: '\x04', CtrlO: '\x0f', Up: '\x1b[A', Down: '\x1b[B', Tab: '\t' };
export type TerminalKey = keyof typeof keys;
const wait = (ms: number) => new Promise<void>(resolve => setTimeout(resolve, ms));

export class TargetTerminal {
  private process?: ReturnType<typeof pty.spawn>;
  private terminal = new xterm.Terminal({ cols: 100, rows: 32, scrollback: 1200, allowProposedApi: true });
  private exited = false;
  private updateTimer?: ReturnType<typeof setTimeout>;
  private exitPromise?: Promise<void>;
  private exitCode?: number;

  constructor(private onScreen: (screen: string) => void, private onExit: (code: number) => void) {}

  async start(cli: CliRuntime, cwd: string, mode: string, model: string): Promise<string> {
    if (this.process) throw new Error('本次运行已启动被测终端。');
    const args = [...cli.prefix, '--cwd', cwd, '--model', model, '--permission-mode', mode,
      '--setting-sources', 'project', '--strict-mcp-config',
      '--append-system-prompt', '这是本机 Harness 测试工作区。仅操作当前工作区内的测试文件；不读取凭证、不访问网络、不修改工作区外内容。',
      '--tools', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'Skill', '--'];
    const env = Object.fromEntries(Object.entries(process.env).filter((entry): entry is [string, string] => entry[1] !== undefined));
    delete env.QODER_AGENT_SDK_DEBUG;
    this.process = pty.spawn(cli.command, args, { name: 'xterm-256color', cwd, cols: 100, rows: 32, env });
    this.terminal.onData(data => { if (!this.exited) this.process?.write(data); });
    this.process.onData(data => {
      this.terminal.write(data, () => {
        if (!this.updateTimer) this.updateTimer = setTimeout(() => {
          this.updateTimer = undefined;
          this.onScreen(this.screen());
        }, 250);
      });
    });
    this.exitPromise = new Promise(resolve => this.process!.onExit(({ exitCode }) => {
      this.exited = true;
      this.exitCode = exitCode;
      this.onExit(exitCode);
      resolve();
    }));
    await wait(2000);
    return this.screen();
  }

  screen(): string {
    const buffer = this.terminal.buffer.active;
    const lines: string[] = [];
    for (let i = Math.max(0, buffer.length - 90); i < buffer.length; i++) lines.push(buffer.getLine(i)?.translateToString(true) || '');
    return redact(lines.join('\n').replace(/\n+$/, ''));
  }

  async send(text?: string, key?: TerminalKey): Promise<string> {
    if (!this.process || this.exited) throw new Error(`被测终端未运行${this.exitCode === undefined ? '' : `，退出码 ${this.exitCode}`}。`);
    if (text) {
      const input = text.trim();
      if (input.startsWith('!') || (input.startsWith('/') && !/^\/(harness-check|exit)(\s|$)/.test(input))) throw new Error('本体验不允许 Shell 模式或其他系统命令。');
      if (/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(text)) throw new Error('终端文本不能包含控制字符。请使用 key 参数发送按键。');
      this.process.write(`\x1b[200~${text.replace(/\r\n/g, '\n')}\x1b[201~`);
      await wait(120);
    }
    if (key) this.process.write(keys[key]);
    await wait(600);
    return this.screen();
  }

  async read(waitMs: number): Promise<string> {
    if (!this.process) throw new Error('请先启动终端。');
    await wait(waitMs);
    return this.screen();
  }

  async stop(): Promise<void> {
    if (this.process && !this.exited) {
      this.process.write('\x03');
      this.process.write('\x03');
      await Promise.race([this.exitPromise, wait(1000)]);
      if (!this.exited) this.process.kill();
      await Promise.race([this.exitPromise, wait(2000)]);
    }
    if (this.updateTimer) clearTimeout(this.updateTimer);
    this.terminal.dispose();
  }
}
