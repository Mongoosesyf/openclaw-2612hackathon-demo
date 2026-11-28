import { relative } from 'node:path';
import { check, stageDocsGate } from './cli.mjs';
import { getRepo, git, kitRoot, load, record, repoRoot, save } from './runtime.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) {
  input += chunk;
  if (Buffer.byteLength(input) > 262144) {
    console.error('SDLC hook 输入过大；未记录原始工具输入。');
    process.exit(1);
  }
}
try {
  const payload = input.trim() ? JSON.parse(input) : {};
  const event = process.argv[2] ?? payload.hook_event_name;
  if (event === 'SessionStart') {
    const repo = getRepo();
    save('last-head.json', { head: repo.head });
    record('spec', 'info', 'Qoder 会话载入 SDLC 架构契约', `分支 ${repo.branch}；验收、审查、文档与人审分离。`);
    console.log('Agent SDLC：读取 tools/sdlc-demo/AGENTS.md。使用 /sdlc-demo；先确认 Spec，再测试、修复、独立审查与同步文档。远端发布须明确授权。');
  }
  if (event === 'PreToolUse' && payload.tool_name === 'Bash' && typeof payload.tool_input?.command === 'string' && /\bgit\b[^\n;&|]*\bcommit\b/.test(payload.tool_input.command)) {
    const prefix = repoRoot ? relative(repoRoot, kitRoot).replaceAll('\\', '/') + '/' : '';
    const staged = git(['diff', '--cached', '--name-only']).stdout.split('\n');
    const pending = prefix && git(['status', '--porcelain', '--', prefix]).stdout.trim();
    if (prefix && (pending || staged.some((path) => path.startsWith(prefix)))) {
      const cmd = payload.tool_input.command;
      if (/\bgit\b[^\n;&|]*\badd\b/.test(cmd) || /\bcommit\b[^\n;&|]*(?:\s--all\b|\s-[a-z]*a[a-z]*(?:\s|$))/.test(cmd) || !staged.some((path) => path.startsWith(prefix))) throw new Error('请先单独暂存具体演示文件，再单独 git commit；不允许 add+commit 组合或 commit -a 绕过当前 index 检查。');
      stageDocsGate();
      await check();
      console.log('SDLC 提交门禁通过：验收、模块测试、规则审查与同提交文档检查。');
    }
  }
  if (event === 'PostToolUse' && payload.tool_name === 'Bash') {
    const head = getRepo().head;
    const previous = load('last-head.json')?.head;
    if (head && previous && head !== previous) {
      record('develop', 'passed', '检测到新的 Git 提交', `SHA ${head.slice(0, 12)}；尚未代表 PR、CI 或部署完成。`);
      console.log('SDLC：提交已记录。重新运行 check、独立 AI Review、docs；获授权后 publish --confirm，复用同一 PR。');
    }
    save('last-head.json', { head });
  }
} catch (error) {
  console.error(`SDLC hook：${error.message}`);
  process.exitCode = process.argv[2] === 'PreToolUse' ? 2 : 1;
}
