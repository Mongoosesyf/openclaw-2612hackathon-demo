# Qoder 本地双展台（feat/local-lite）

这个分支包含本地展台、断言测试、反馈打标的页面和执行服务，以及 100 条合成演示反馈。无需 ECS、服务器账号或服务器 IP 白名单。只监听本机回环地址，不供其他电脑连接。

## 每台新电脑需要准备什么

| 项目 | 要求和用途 |
| --- | --- |
| Windows | Windows 10/11；本分支在 Windows 上完成安装、构建和浏览器验收。 |
| Git | 安装 Git for Windows，安装时允许从命令行使用 Git，用于克隆分支。 |
| Node.js 和 npm | Node.js 22 或更新版本，建议安装当前 LTS，安装包自带 npm；安装时保留 PATH 配置。 |
| 浏览器 | Chrome 或 Edge，用于打开展台；自动浏览器验收也使用已安装的 Chrome/Edge。 |
| Qoder CLI | 通过下文的 npm 全局安装命令安装。真实 AI 执行需要在每台电脑、实际启动服务的 Windows 用户下登录。仅安装 Qoder Desktop 不替代本指南的 CLI 安装和登录。 |
| 网络和账号 | 安装时需要访问 GitHub、npm 和依赖下载服务；登录及真实执行需要可用的 Qoder 账号、额度和模型网络。 |
| 空闲端口 | 本地入口 3200，内部服务 13210、13222。 |
| Windows Terminal | 可选。它是终端窗口，不是一种 Shell；下面分别提供 PowerShell 和 Windows Terminal 的“命令提示符（CMD）”标签页命令。 |

安装 Git 和 Node.js 后重新打开终端，在你自己的工作目录执行以下命令。不要在两个终端里同时启动两份服务。

## 方式一：PowerShell

适用于独立 PowerShell 窗口，也适用于 Windows Terminal 的 PowerShell 标签页。这里使用 `npm.cmd`、`qodercli.cmd`，避免 PowerShell 的脚本执行策略阻止 npm 的 `.ps1` 包装脚本，不需要修改系统执行策略。

```powershell
git --version
node --version
npm.cmd --version

git clone --depth 1 --single-branch --branch feat/local-lite https://github.com/Mongoosesyf/openclaw-2612hackathon-demo.git local-qoder
cd local-qoder

npm.cmd install -g @qoder-ai/qodercli
qodercli.cmd --version
qodercli.cmd login

$env:PORT = "3200"
$env:TESTING_PORT = "13210"
$env:FEEDBACK_PORT = "13222"
.\start.cmd
```

`node --version` 必须为 22 或更新版本。登录成功后再启动；如果某一步报错，先解决该错误，不要把后面的命令执行成功当作前一步成功。

## 方式二：Windows Terminal → 命令提示符（CMD）

打开 Windows Terminal，点击新标签页旁的下拉菜单，选择“命令提示符”。以下命令使用 CMD 语法；如果当前标签页是 PowerShell，请使用上一节。

```bat
git --version
node --version
npm --version

git clone --depth 1 --single-branch --branch feat/local-lite https://github.com/Mongoosesyf/openclaw-2612hackathon-demo.git local-qoder
cd local-qoder

npm install -g @qoder-ai/qodercli
qodercli --version
qodercli login

set "PORT=3200"
set "TESTING_PORT=13210"
set "FEEDBACK_PORT=13222"
start.cmd
```

`start.cmd` 首次在根目录没有 `node_modules` 时执行 `npm ci` 安装锁定依赖，随后每次构建并启动两个展项。保持窗口运行，按 `Ctrl+C` 停止。后续启动只需进入 `local-qoder` 目录，确认登录有效并执行启动命令；不需要再次克隆。

不用启动脚本时，安装与启动的等价命令为：

```bat
npm ci
npm run build
npm start
```

PowerShell 中可将上述 `npm` 替换为 `npm.cmd`。

## 启动后访问

- 本地展台：http://127.0.0.1:3200/
- 断言测试：http://127.0.0.1:3200/#hall=testing
- 反馈打标：http://127.0.0.1:3200/#hall=monitor

上面的端口环境变量只作用于当前终端及其启动的服务，用来避免旧环境变量改变入口端口。如果端口被占用，请先确认占用程序，不要盲目结束其他进程。

## PAT 和登录凭证在哪里

**分支没有写入或分发 PAT，也没有提供包含 PAT 的配置文件。每台电脑应自行登录 CLI，不要复制另一台电脑的凭证。**

- 断言服务：如果启动服务的进程已有 `QODER_PERSONAL_ACCESS_TOKEN` 环境变量，使用 SDK 的环境变量认证；否则使用 SDK 的 `qodercliAuth()`，由本机 CLI 处理自己的登录状态。
- 反馈服务：启动本机 CLI 子进程，继承启动服务的用户环境、登录相关环境和代理设置；不会从仓库获取登录凭证。
- CLI 可执行入口的路径与登录凭证存储位置不是同一回事。本项目不自行定位或读取某个凭证文件，登录存储由 CLI 管理。
- 默认命令不设置 PAT。即使电脑存在旧的 PAT 环境变量，它也不是从分支带下来的；过期值可能影响认证，应在本机检查，不要把值粘贴到反馈或提交到仓库。
- `.env`、`.env.*`、私钥、依赖、构建输出、执行记录和截图均已排除；也不要把凭证直接写入其他源码或配置文件。

页面可以打开、`qodercli --version` 成功或健康检查显示 CLI 可用，都不代表真实 AI 认证已通过。真实断言执行和反馈打标需要登录有效、模型网络可用且账号有额度。

## 服务如何找到本机 CLI

Windows npm 默认全局安装的 JS 入口是：

```text
%APPDATA%\npm\node_modules\@qoder-ai\qodercli\bundle\qodercli.js
```

通常展开为当前用户的 `AppData\Roaming\npm\node_modules\@qoder-ai\qodercli\bundle\qodercli.js`，没有写死某个人的用户名。

| 服务 | 查找顺序 |
| --- | --- |
| 断言测试 | 显式 `QODERCLI_PATH`；未设置时依次尝试项目可解析的 npm CLI 包、`%APPDATA%` 下的 npm 全局 JS 入口、用户 `.npm-global` 入口、PATH 中的 `qodercli.exe`、SDK 的本地 bundled 入口。 |
| 反馈打标 | 显式 `QODERCLI_PATH`；未设置时依次尝试 `%APPDATA%` 下的 npm 全局 JS 入口、PATH 中的 `qodercli.exe`。 |

设置 `QODERCLI_PATH` 后只使用该指定路径；路径无效时不会自动换用另一份 CLI。JS 入口由服务用当前 Node.js 运行。服务不直接执行 `.cmd`/`.bat` 包装脚本；前面的终端安装和登录命令使用包装脚本，不受此服务限制影响。

### 自定义 npm 全局安装目录时

如果默认入口不存在，或你修改过 npm 全局安装目录，可以根据这台电脑实际的 `npm root -g` 设置入口，并用同一份 CLI 登录。不要复制另一台电脑的绝对路径。

PowerShell：

```powershell
$globalRoot = (npm.cmd root -g).Trim()
$env:QODERCLI_PATH = Join-Path $globalRoot "@qoder-ai\qodercli\bundle\qodercli.js"
if (-not (Test-Path $env:QODERCLI_PATH -PathType Leaf)) { throw "CLI 入口不存在，请先完成全局安装" }
node $env:QODERCLI_PATH --version
node $env:QODERCLI_PATH login
.\start.cmd
```

Windows Terminal → 命令提示符（CMD），直接在终端执行：

```bat
for /f "delims=" %G in ('npm root -g') do set "QODERCLI_PATH=%G\@qoder-ai\qodercli\bundle\qodercli.js"
node "%QODERCLI_PATH%" --version
node "%QODERCLI_PATH%" login
start.cmd
```

这里的 CMD `for` 用于直接粘贴执行；如果自行写入 `.bat` 文件，需要把 `%G` 改为 `%%G`。设置变量后应从同一终端启动服务；已运行的服务需要正常停止后再启动才会使用新路径。

## 验证与数据说明

- `npm test`：程序、边界和夹具测试。
- `npm run test:browser -- --start`：启动服务并验证三个页面入口及交互，需要 Chrome/Edge；默认端口必须空闲。
- `npm run test:browser -- --start --real`：额外实际调用本机 AI，消耗额度，先完成登录；失败会如实报错，不以样例替代真实结果。
- PowerShell 可使用 `npm.cmd` 执行上述命令。
- 反馈的 100 条数据均为合成演示反馈，样例报告不是这台电脑新执行的 AI 结果。
- 已验证 Git 克隆副本的安装、构建、53 项自动化测试和三个入口浏览器交互；GitHub 浅克隆副本也完成安装、构建和页面验收。发布时真实断言调用因认证失败未通过，不能据此承诺所有新电脑的 AI 认证或网络都可用。
