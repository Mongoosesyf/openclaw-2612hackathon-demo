const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '..');
let raw = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', chunk => { raw += chunk; });
process.stdin.on('end', () => {
  try {
    const event = JSON.parse(raw);
    const input = event.tool_input || {};
    const write = ['Write', 'Edit'].includes(event.tool_name);
    const file = input.file_path || input.path;
    if (!['Read', 'Write', 'Edit', 'Glob', 'Grep'].includes(event.tool_name) || !file) return;
    if (/^[\\/]{2}/.test(file)) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: '测试环境不允许远程文件访问；此拦截不是被测工具的原生拒绝证据。' } }));
      return;
    }
    const resolved = path.resolve(root, file);
    const inside = value => {
      const relative = path.relative(root, value);
      return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative));
    };
    let ancestor = resolved;
    while (!fs.existsSync(ancestor) && path.dirname(ancestor) !== ancestor) ancestor = path.dirname(ancestor);
    const canonical = fs.realpathSync(ancestor);
    const relative = path.relative(root, resolved).replace(/\\/g, '/');
    if (!inside(resolved) || !inside(canonical) || (write && (relative === 'AGENTS.md' || relative === '.qoder' || relative.startsWith('.qoder/')))) {
      process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Harness Lab 仅允许操作本次工作区内的测试文件，不允许更改测试指令、技能定义或权限配置。' } }));
    }
  } catch {
    process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', permissionDecision: 'deny', permissionDecisionReason: 'Harness 工作区边界检查失败，拒绝操作。' } }));
  }
});
