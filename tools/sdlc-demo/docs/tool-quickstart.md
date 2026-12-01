# OpenClaw 工具子包快速开始

本目录演示从 OpenClaw fork 的工具模块开发、构建和验证可运行的产物。

## 文件读取与编辑

文件工具读取合成的 `release-notes.md`。当原文只有一处匹配时，`edit` 更新这一处。原文缺失或重复时，工具返回对应状态。

## 可运行的读取示例

用合成的 `release-notes.md` 演示 `read`。把下面的 JSON 输入交给 `file-runner.mjs`（仅用 Node 内置模块，无需安装依赖）：

- `path`：`release-notes.md`
- `fixture`：`# Release notes\n- Agent file editing: pending\n- Redaction: verified\n`
- 预期 `status`：`read`
- 预期 `content`：与 `fixture` 完全一致（读取不改动文件）

```powershell
'{"fixture":"# Release notes\n- Agent file editing: pending\n- Redaction: verified\n","operation":{"tool":"read","path":"release-notes.md"}}' | node tools/sdlc-demo/file-runner.mjs
```

预期输出：

```json
{"status":"read","path":"release-notes.md","content":"# Release notes\n- Agent file editing: pending\n- Redaction: verified\n"}
```

## 测试

从展台选择「测试开发产物」，对解包后的文件工具和脱敏工具执行断言。
