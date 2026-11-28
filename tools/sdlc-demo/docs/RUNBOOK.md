# 展台操作手册

## 交互式 SDLC 展台

交互演练从 `demo/audience-*` 工作树运行。使用 `Mongoosesyf` 的 GitHub CLI 登录并确认远端展台基线存在。PowerShell 中以 `SDLC_AI=1`、`SDLC_OPERATOR=1` 和 `SDLC_PORT=4182` 启动 `node tools/sdlc-demo/server.mjs`。如果 `gh` 不在 PATH，可用 `SDLC_GH_BIN` 指定完整可执行路径。Qoder CLI 请求使用 `QODER_ENV=prod`，令牌由父进程环境提供。

1. **研发与构建**。让 Qoder 添加点分隔号码示例，查看差异，确认 commit 和 PR。点击「打包产物」可立即得到本机包，PR 本身会触发 Actions 测试。
2. **自动化验收**。编辑、保存包内 JSON 断言，运行「测试 Agent 包」。再次提交即可让远端测试使用更新后的规约。
3. **发布**。用 Qoder 起草 Changelog，编辑后点击保存。GitHub 预发布要求 PR 对应的 Actions 运行通过，从该运行下载已验的同一份包并校验 SHA-256。
4. **反馈与修复**。可创建三条合成 GitHub Issues，拉取并在展台上查看 Qoder 优先级。选择可修复问题后回到研发页，审核差异并提交到同一观众 PR。

展台内的 GitHub 各项写操作会确认目标。PR 合并由 GitHub 中的人工审核决定。

### 本机流程与产物

在当前仓库运行 `node tools/sdlc-demo/server.mjs`，打开 `http://127.0.0.1:4173/`。需要 Node 22+、Git 和 `tar`，模块无 npm 依赖。详细证据面板位于 `/evidence`。

| 阶段 | 操作 | 证据 |
| --- | --- | --- |
| AI 辅助研发 | 载入合成 JSON，运行 Agent。观众工作树使用 Qoder 的 `/sdlc-demo` 修改实现和同版产品说明 | 真实 CLI 输出、Git diff、人工授权后的 GitHub PR |
| 持续集成 | 在展台打包，或由发往展台基线的 PR 触发 GitHub Actions | 本机或 Actions 的可执行 `.tgz`、构建记录、SHA-256 |
| 自动化验收 | 点击「测试 Agent 包」。人维护 `specs.json` 与声明式的 `acceptance.json`，改动后重新打包 | 解包并逐条执行，当前示例有 17 项 |
| 发布上线 | 产物通过验收后，可用 Qoder 写说明，再在浏览器确认本机发布 | 已发布的归档与可下载的 Changelog |
| 反馈与修复 | 查看三条合成反馈，用 Qoder 打标，选择 FB-01 复现历史回归 | 反馈标签、历史失败断言、观众分支中的修复 diff |

也可以在仓库根用终端跑构建与验收。

```sh
node tools/sdlc-demo/cli.mjs build
node tools/sdlc-demo/cli.mjs test-package
node tools/sdlc-demo/cli.mjs release-local
node tools/sdlc-demo/cli.mjs run-release
node tools/sdlc-demo/cli.mjs reproduce
```

下载并解包后，在解包目录用 Node 运行 CLI。以下是 PowerShell 示例。

```powershell
'{"rows":[{"id":"synthetic-1","result":"Example result"}]}' | node process-runner.mjs
node spec-runner.mjs current
```

### 启用真实 Qoder 调用

使用已登录 Qoder CLI 的终端。PowerShell 用 `$env:SDLC_AI='1'; node tools/sdlc-demo/server.mjs` 启动，Bash 用 `SDLC_AI=1 node tools/sdlc-demo/server.mjs`。打标与说明请求使用合成反馈或展台规约和提交摘要。离线时可以运行 Agent、打包、验收、发布带规约摘要的版本并复现历史回归。

模型也可从终端调用 `node tools/sdlc-demo/cli.mjs ai-notes` 和 `node tools/sdlc-demo/cli.mjs feedback`。在干净的已提交展台基线上执行 `exercise 002`，切到对应观众目录后执行 `node tools/sdlc-demo/cli.mjs repair FB-01`，或在该目录以 AI 模式启动页面，再从反馈阶段点击修复。该入口先验证历史回归，向 Qoder 请求新增电话规则与产品说明，写入工作树后跑原有门禁。检查 diff 后按人工授权流程提交。

发布阶段的证据保存在本机 `.sdlc-demo/`。GitHub 的分支、PR、Actions 与人工合并由远程流程处理。

## 本地启动

在演示仓库根目录执行（Node 22+，无需安装演示模块依赖）：

```sh
node tools/sdlc-demo/cli.mjs doctor
node tools/sdlc-demo/cli.mjs check
node tools/sdlc-demo/server.mjs
```

打开终端打印的本机地址，默认 `http://127.0.0.1:4173`。端口冲突时通过 `SDLC_PORT` 换端口。只绑定本机；不开放公网、不接触真实个人数据。

大屏可运行验收、复现历史缺陷、生成文档、同步已有 PR/CI、对比合成输入输出。网页不能 add、commit、push、merge 或执行任意命令。红灯来自实际失败断言，绿灯来自已生成证据；未连接的远端不会被模拟通过。

## 基础分支准备：只做一次

当前交付以 `sdlc/exhibit-base` 为基础设施分支。原 OpenClaw 根 AGENTS 与 CI 保留。

请先审核本次 diff，再**明确授权**提交基础设施并 push 此分支。未提交前 `exercise` 会拒绝创建体验 worktree，因为 worktree 的 HEAD 必须包含整套工具。

具体暂存本次新增的工具、Qoder 配置、skill/agent、工作流、测试行数预算记录以及更新的 `.gitignore`，不要 `git add .`。不要提交 `.sdlc-demo`，其中是本机可再生成的日志、报告与截图。本次使用 `openclaw-sdlc-demo` 部分克隆，未中断或重置用户原完整历史 clone；不覆盖已有目录。

GitHub 前置：安装 GitHub CLI `gh`、通过 `gh auth login` 登录、允许 fork 使用 GitHub Actions。凭据只交给 gh 的安全存储，不写入仓库。基础分支必须先存在于 origin。

建议在 GitHub 对 `sdlc/exhibit-base` 配置规则，要求 `SDLC / Spec, Review & Package` 成功并由人审查。工作流失败并不会单独修改 GitHub 分支保护规则，未配置保护时不能声称服务器禁止合并。

## 每位观众：独立工作区

在干净的基础分支运行：

```sh
node tools/sdlc-demo/cli.mjs exercise 001
```

脚本创建相邻 `audience-001` worktree 和 `demo/audience-001` 分支，并把国际电话匹配缺失的真实旧版快照放入该 worktree 的待修复源码。部分克隆时保留基础工作区的按需检出目录，避免每位观众下载全仓；首次缺失的 blob 仍可能需要网络。当前基础分支保持正确实现，脚本不自动提交或发布。

进入输出的体验目录；在那里分别启动大屏与 Qoder CLI：

```sh
node tools/sdlc-demo/server.mjs
qodercli
```

在 CLI 输入 `/sdlc-demo`。先展示 Spec、再跑红灯、修改实现与同仓产品文档、回归与独立 reviewer。下一位观众使用新编号，不删除、reset 或复用上位观众未交付的目录。不同大屏同时运行时使用不同端口。

## 授权后的 PR 与有限修复

- Skill 在提交/push/PR 前询问本轮授权；没有授权就停在本地。
- 分开执行具体文件的 `git add` 与 `git commit`。演示 hook 不允许隐式 `commit -a` 或组合 staging+commit 绕过当前 index 的验证。
- 提交后重新验证与独立 AI Review，因为 SHA 已变化。
- `publish --confirm` 只接受指定 fork 的 `demo/audience-*` → `sdlc/exhibit-base`，复用同一个 PR，不自动 merge。
- CI 失败后读真实日志，最多两轮修复；仍失败就停下来请人判断，不跳门禁、不无限重试。
- CLI 的修复不是 GitHub runner 内置 AI；CI 执行的是确定性验收/规则审查/打包与文档生成。独立 Qoder Agent 负责 AI Review 与开发修复。

```sh
node tools/sdlc-demo/cli.mjs publish --confirm
node tools/sdlc-demo/cli.mjs sync
```

`publish` 不代替提交，也不代替独立审查。为当前 SHA 运行 reviewer，把真实 JSON 结果保存到 `.sdlc-demo/reviewer-output.json`，再 `import-review`。报告需包含 `stamp` 输出的准确 head、hash、status 和 findings，P1/P2 未解决时不得通过。

## 文档和证据

- 产品说明：同仓 `docs/result-pipeline.md`，源码行为变化必须同步更新。
- PR CI：重新执行 Spec、模块与 HTTP 测试、规则审查、文档同步门禁；打包演示适配器源码。
- Changelog/Summary：自动写到仓库根 `.sdlc-demo`，绑定 Git SHA 与内容指纹；本地可从大屏下载，CI 可从 artifact 下载。
- 本地/CI 报告过期、工作区已修改或远端 head 与当前版本不同，不能宣称对当前工作区有效。
- 正常验收与历史复现分开；复现旧版不会偷偷把正确源码改坏。
- 模块包不是 OpenClaw 全量发行包；本套件通过不代表 OpenClaw 全仓安装、测试、部署通过。

## 环境诊断

若从 Qoder Desktop 的 Bash 内启动 CLI 报 `sdk_worker_removed`，独立 CLI 可能继承了 Desktop 的 `QODER_AGENT_SDK_ENTRYPOINT`。普通终端启动不需要该 SDK 标记；本次只读验证在单个子进程清空此标记后成功。不要升级/回滚 CLI、清空权限或关闭安全 hooks 来凑成功。当前 shell 中有 Qoder SDK host 环境时，优先在独立终端开启展台 CLI。

Qoder 项目 hooks 可能需要操作者首次信任确认。检查 `/hooks` 或可见 hook 输出，并确认对应真实事件；文件存在不等于 hook 已生效。使用项目配置时 `--setting-sources project` 可加载本套 hooks；不要同时把 `--settings` 的 flag hooks 排除在来源列表之外。启动 hook 只注入短上下文，提交门禁是局部 deterministic 检查，不是完整 shell 安全边界；CI 是独立重验，人仍控制合并。

## 已执行的本地验证

当前实现：15 个 Spec 用例通过；历史快照：14 个通过、国际电话用例真实失败。完整本地套件共 33 项测试，包括 7 项隔离 Git hook/证据指纹测试和 11 项 HTTP 测试；中文跨 UTF-8 数据块时仍保持原文与稳定性标签。HTTP 边界同时覆盖无远端写入口、跨站拒绝、内容类型、超大请求、错误输入、工件路径白名单及安全响应头。

真实 Qoder CLI 已发现项目 `sdlc-demo` skill；只读 `node --version` 会话产生 SessionStart 事件。另一次仅请求 `git commit --help` 的会话被 PreToolUse 按未暂存规则拦截，未创建提交、未重试。此处是运行事件证据，不仅是配置文件存在；正常提交放行目前由隔离测试证明。

使用已有 Playwright 运行真实桌面/手机浏览器：样例加载、脱敏、空数组、错误 JSON、XSS 作为文字渲染、红绿证据、文档下载、响应式布局与无 JS 错误。可通过 `SDLC_PLAYWRIGHT_MODULE` 指向已安装 Playwright，执行 `node tools/sdlc-demo/test/browser-smoke.mjs`；快速通道与默认 CI 不要求安装 Playwright。

按需 worktree 的检出流程已在一次性 detached 工作区验证：包含选定目录、排除 Gateway 源码、工作区干净，随后移除本次临时工作区；没有创建提交。完整观众练习仍需要操作者先授权提交基础分支。

本次 Bash 的实际 Node 为 24.15.0，满足演示适配器 Node 22+，但不满足 OpenClaw 根项目的 Node 24.16.0+（24 系列）要求。未安装全仓依赖，未执行 `pnpm check:workflows` 或 OpenClaw 全量构建。

远端 PR/Actions、GitHub 分支保护、真实 Gateway 接入未执行时，必须在交付时列为待验证，不写成已经完成。
## 文件工具演练

会场 Windows 只需要 Node.js 22+、Git（含 `tar`）、登录后的 `gh` 和 Qoder CLI。提前在会场电脑准备 `sdlc/exhibit-base` 的浅克隆和稀疏检出，包含 `tools/sdlc-demo`、`.qoder` 与 `.github`，再创建一个干净的 `demo/audience-*` 工作树。展台和产物使用 Node 内置模块。

1. 在「研发与构建」选择预设任务或改写指令。默认任务使用 Qoder CLI 的本地 MCP 修改仓库中的 `docs/tool-quickstart.md`。文件工具预设修改 `src/file-tools.mjs` 并补上产品文档和断言。终端面板展示实际调用，随后可核对 Git diff。
2. 核对差异，编辑提交说明，分别确认本地提交和 GitHub 推送。构建、创建 PR、查询 Actions 都有各自的操作入口。已存在的 PR 会随该分支的推送更新。
3. 在「AI辅助自动化测试」中编辑展示的文件断言，再测试开发产物。完整的文件和结果脱敏回归仍从解包后的同一产物执行。
4. 在「AI辅助发布」让 Qoder 根据当前分支与基线的实际差异起草 Changelog，人工审阅。GitHub 预发布使用同一提交经 Actions 验证的归档。
5. 在「反馈与自动化修复」选取真实的 Windows CRLF Issue，编辑反馈指令并交回研发页运行。确认修复和新增断言后开启下一轮提交。
