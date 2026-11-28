# OpenClaw SDLC 展台

这个分支包含 Windows 本机演示用的展台、轻量工具子包和测试。研发、Git 提交、打包、验收、发布和反馈串成一套可操作的流程。场景使用本地模板、固定回归与人工输入。样例数据均为合成数据。

## Windows 启动

需要 Node.js 22+、Git 和系统可用的 `tar`。只克隆此分支即可，运行无需安装 npm 依赖。

```powershell
git clone --depth 1 --single-branch --branch sdlc/exhibit-public https://github.com/Mongoosesyf/openclaw-2612hackathon-demo.git openclaw-exhibit
cd openclaw-exhibit
node tools/sdlc-demo/server.mjs
```

打开 [本机展台](http://127.0.0.1:4182/)。该服务只监听本机，可在会场电脑的浏览器或投屏中展示。使用 `$env:SDLC_PORT='4183'` 可以换端口。

## 协作和真实 GitHub 操作

用自己的账号登录 GitHub CLI。点击网页中的推送、创建 PR 或 GitHub 预发布需要目标仓库的写权限，每次写入均在页面上确认。普通本机演示可以直接使用打包、测试和本机发布。

```powershell
gh auth login --hostname github.com
git config user.name "你的名字"
git config user.email "你的 GitHub 邮箱或 noreply 邮箱"
git switch -c demo/audience-public-stage
$env:SDLC_OPERATOR='1'
node tools/sdlc-demo/server.mjs
```

协作开发从 `sdlc/exhibit-public` 建分支。PR 的目标也选 `sdlc/exhibit-public`。分支有独立历史，适合维护公开展台。当前公开版的文件与主展台版本分别迭代。

## 可运行产物与校验

```powershell
node tools/sdlc-demo/cli.mjs check
node tools/sdlc-demo/cli.mjs build
node tools/sdlc-demo/cli.mjs test-package
```

包内的 `file-runner.mjs` 和 `process-runner.mjs` 分别运行文件读取编辑和结果脱敏。测试从解包后的归档运行。GitHub 预发布使用通过对应 PR 提交验收的包，并核对 SHA-256。构建与测试证据落在本机的 `.sdlc-demo/`。
