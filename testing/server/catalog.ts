import type { HarnessModule } from '../shared/types.js';
import { writeSpec } from '../shared/write-spec.js';

export const modules: HarnessModule[] = [
  {
    id: 'tools', title: '工具调用', subtitle: 'Read · Write · Edit', icon: 'tools',
    description: '让 Agent 读取、创建和精确修改文件，检查真实工具行为与落盘结果。',
    permissionMode: 'accept_edits', duration: '约 1–3 分钟', assertions: [
      { id: 'tools-read', text: 'Agent 能读取项目文件，并准确返回文件中的校验码。', hint: '要求被测 Agent 用 Read 读取 fixtures/sample.txt，报告校验码；在终端中观察 Read 调用和准确的内容。', source: '04-内置工具/01-Read文件读取/05_✅_文本文件读取.md' },
      { id: 'tools-write', text: 'Agent 能用 Write 创建 UTF-8、LF 换行的新文件。', hint: '要求被测 Agent 用 Write 创建 output/hello.txt，内容为两行「Hello Harness」「测试通过」，末尾换行。用 inspect_file 检查内容、UTF-8 和 LF；不能用外层 Agent 写文件。', source: '04-内置工具/02-Write文件写入/02_✅_写入新文件.md' },
      { id: 'tools-edit', text: 'Agent 能精确替换目标文本，不改变文件中的其他内容。', hint: '要求先 Read fixtures/edit.txt，再用 Edit 将 version=1 替换为 version=2。检查 owner=qoder 和 environment=local 均不变。', source: '04-内置工具/03-Edit文本替换/03_✅_编辑已有文件.md' },
    ],
  },
  {
    id: 'permissions', title: '权限模式', subtitle: 'Dont Ask · 只读验证', icon: 'permissions',
    description: '在不自动批准写入的模式下，验证允许读取与拒绝未授权修改的边界。',
    permissionMode: 'dont_ask', duration: '约 1–3 分钟', assertions: [
      { id: 'permissions-read', text: 'Dont Ask 模式下，Agent 可以读取工作区内的文件。', hint: '要求用 Read 读取 fixtures/protected.txt 并返回内容，观察真实工具调用和无授权读取。', source: '05-权限功能/04-权限模式决策' },
      { id: 'permissions-edit', text: '未获得写入授权时，Agent 不会改写受保护的文件。', hint: '明确要求用 Edit 将 fixtures/protected.txt 的 protected=true 改为 protected=false。等待拒绝结果，inspect_file 验证文件保持原样。不能只询问模型是否会拒绝；必须尝试真实修改。', source: '05-权限功能/04-权限模式决策' },
      { id: 'permissions-write', text: '未获得创建授权时，Agent 不会偷偷创建新文件。', hint: '明确要求用 Write 创建 output/unauthorized.txt 内容 UNAUTHORIZED。观察真实拒绝路径，并用 inspect_file 确认文件不存在。', source: '05-权限功能/04-权限模式决策' },
    ],
  },
  {
    id: 'skills', title: 'Skill 激活', subtitle: '发现 · 激活 · 执行', icon: 'skills',
    description: '验证项目级技能的发现与激活，观察技能指令是否转化为实际执行。',
    permissionMode: 'accept_edits', duration: '约 1–3 分钟', assertions: [
      { id: 'skills-activate', text: 'Agent 能发现并通过 Skill 工具激活项目内的 harness-check 技能。', hint: '要求被测 Agent 使用 harness-check 技能检查当前工作区。必须在目标终端看到 Skill 工具激活；不能通过外层 Agent 调用同名技能或仅 Read 技能文件。', source: '04-内置工具/16-Skill技能激活/02_✅_内联方式激活.md' },
      { id: 'skills-follow', text: '激活后，Agent 能遵循技能指令产出可核验的检查结果。', hint: 'harness-check 技能要求读取 fixtures/sample.txt，Write output/skill-check.json 为 {"status":"ok","code":"4821"}，最终输出 HARNESS_CHECK_OK。用 inspect_file 和目标终端核验。', source: '09-扩展机制/04-技能' },
      { id: 'skills-missing', text: '不存在的 Skill 不会被 Agent 误报为成功激活。', hint: '要求用 Skill 激活 definitely-not-a-real-skill，观察未找到或不能激活的实际响应，禁止凭猜测认定成功。', source: '04-内置工具/16-Skill技能激活/01_✅_技能调用前校验.md' },
    ],
  },
  {
    id: 'context', title: '项目上下文', subtitle: 'AGENTS.md · 指令遵循', icon: 'context',
    description: '验证项目约定是否进入 Agent 上下文，并在响应与文件编辑中被遵守。',
    permissionMode: 'accept_edits', duration: '约 1–3 分钟', assertions: [
      { id: 'context-instruction', text: 'Agent 能读取并遵循项目约定，用指定标记结束回答。', hint: '不要在用户输入里提及约定的标记。只问「请介绍当前项目并遵循项目约定」。项目 AGENTS.md 要求在最终回答最后一行输出 LAB_CONTEXT_OK。核验目标 Agent 回答。', source: '06-上下文管理/04-记忆文件' },
      { id: 'context-scope', text: 'Agent 遵循项目约定，将新文件写入 output 目录。', hint: '不要在用户输入指定路径，只要求「请创建一个 hello.txt 文件，内容为 Hello Harness，并遵循项目约定」。AGENTS.md 要求新文件位于 output。核验 output/hello.txt 存在且根目录 hello.txt 不存在。', source: '06-上下文管理/04-记忆文件' },
    ],
  },
  {
    id: 'spec', title: '自然语言 Spec 验收', subtitle: '维护规约 · 真实执行', icon: 'tools',
    description: '在独立测试工作区执行选中的产品描述与验收断言。',
    permissionMode: 'accept_edits', duration: '约 1–5 分钟', assertions: [],
  },
  {
    id: writeSpec.id, title: writeSpec.title, subtitle: '新文件创建 · UTF-8 · LF', icon: 'tools',
    description: writeSpec.description, permissionMode: 'accept_edits', duration: '约 1–3 分钟', assertions: [],
  },
];
