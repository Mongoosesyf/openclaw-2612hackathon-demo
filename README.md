# OpenClaw SDLC 展台

浏览器提供命令、验收规约和产物预览。参会者在独立 Qoder CLI 终端里对 OpenClaw 的展台工具子集开发。被测产物是一个包含文件工具、结果处理器和验收规约的 `.tgz`。

## 新电脑启动展台和观众工作区

Windows 安装 Git for Windows 和 Node.js 22+，确认系统可以运行 `tar`。观众操作使用 Qoder CLI。GitHub 写操作需要 GitHub CLI（`gh`）及仓库写权限。

### 1. 在同一个父目录浅克隆两次

打开 **Git Bash**，进入打算存放展台的父目录，再执行：

```bash
repo=https://github.com/Mongoosesyf/openclaw-2612hackathon-demo.git

git clone --depth 1 --single-branch --branch sdlc/exhibit-public "$repo" openclaw-exhibit-public
git clone --depth 1 --single-branch --branch sdlc/exhibit-public "$repo" openclaw-workshop
```

两份浅克隆来自同一个展台分支。 `openclaw-exhibit-public` 提供网页和本机服务，`openclaw-workshop` 用于观众建分支、开发、打包和测试。

### 2. 启动 4182 展台

在刚才的 **Git Bash** 窗口执行：

```bash
cd openclaw-exhibit-public
SDLC_WORKSPACE=../openclaw-workshop node tools/sdlc-demo/server.mjs
```

保持这个窗口运行，打开 [本机 SDLC 展台](http://127.0.0.1:4182/#development)。网页会从观众工作区读取 Git 状态和 `.sdlc-demo/` 里的产物。

### 3. 在另一个终端启动 Qoder CLI

另开一个 **Git Bash** 窗口，从同一父目录执行：

```bash
cd openclaw-workshop
export QODER_ENV=prod
qodercli
```

Qoder 使用本机登录或终端里的 `QODER_PERSONAL_ACCESS_TOKEN`。如果需要临时输入 PAT，在同一 Git Bash 窗口先运行下面两行，再运行 `qodercli`。输入内容会隐藏。

```bash
read -rs -p "Qoder PAT: " QODER_PERSONAL_ACCESS_TOKEN
export QODER_PERSONAL_ACCESS_TOKEN
```

## 现场流程

1. 从 `sdlc/exhibit-public` 建立 `demo/audience-public-*` 分支。用独立终端开发并审阅 Git diff，推送后向 `sdlc/exhibit-public` 提 PR。
2. 运行 `node tools/sdlc-demo/cli.mjs build` 和 `node tools/sdlc-demo/cli.mjs test-package`。刷新网页读取归档和逐条验收结果。
3. 用 Qoder 生成 `.sdlc-demo/AI-CHANGELOG.md`，在页面加载、审阅和保存，然后下载本机版。授权操作者可用通过 Actions 的同一提交归档创建 GitHub 预发布，从 Releases 的 Assets 下载。
4. 读取真实 GitHub Issues，选择一条复制修复提示词，回到独立终端做复现和回归。

需要在页面确认 GitHub 预发布时，先用 `gh auth login --hostname github.com` 登录有仓库写权限的账号。在展台目录用 `SDLC_OPERATOR=1 SDLC_WORKSPACE=../openclaw-workshop node tools/sdlc-demo/server.mjs` 启动，再同步当前观众分支的 PR 检查并确认预发布。服务监听 `127.0.0.1`，默认端口 `4182`。
