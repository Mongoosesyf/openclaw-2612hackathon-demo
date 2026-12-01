import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join, resolve } from 'node:path';

// The attachments contain synthetic feedback and events. Offsets are milliseconds from the start of each capture.
const scenarios = [
  {
    title: '发出消息后一直没有回答',
    feedback: [
      '发了一句让它说明 README 怎么用，光标转了很久，一行回答都没出来。',
      '对话发出去后终端停在等待回答，我还能在窗口里选中文字。',
      '直接问了一个小问题，等到提示超时，期间屏幕上没有出现正文。',
      '输入框里的消息已经发出去了，下面一直空白，等了一会儿才回到输入提示符。',
    ],
    events: [
      [0, 'INFO tty prompt.accept bytes=54'],
      [13, 'INFO conversation turn.open messages=2'],
      [48, 'INFO transport request.send stream=true attempt=1'],
      [172, 'INFO transport response.headers status=200 content_type=text/event-stream'],
      [5209, 'DEBUG tty frame.draw pending=true characters=0'],
      [30052, 'WARN transport read.deadline body_bytes=0 elapsed_ms=30004'],
      [30063, 'INFO tty prompt.draw mode=input'],
    ],
  },
  {
    title: '回答到一半停住',
    feedback: [
      '回答打到第二段的一半就停住了，下面没有新的文字。',
      '终端只显示了前两条建议，最后一行只写了一半，已经能输入下一条了。',
      '让它介绍几个参数，前面能看到字，后面像是没打完就结束了。',
      '对话里的代码块没闭合，输出停在中间，界面已经显示可以继续输入。',
    ],
    events: [
      [0, 'INFO transport request.send stream=true attempt=1'],
      [213, 'INFO transport response.headers status=200 content_type=text/event-stream'],
      [512, 'DEBUG stream frame.read index=1 bytes=311'],
      [932, 'DEBUG tty buffer.flush chars=73'],
      [6129, 'WARN transport socket.close errno=ECONNRESET bytes_read=682'],
      [6138, 'DEBUG stream reader.close frames=2'],
      [6157, 'INFO tty prompt.draw mode=input'],
    ],
  },
  {
    title: '聊久了发不出下一条',
    feedback: [
      '同一段对话聊了挺久，最后一句只有几个字，发出去还是弹了错误。',
      '刚让它看完一批文件，接下来想追问一句，窗口却立刻回到了输入状态。',
      '这段会话已经滚了很多屏，后来无论我输入多短，点发送就会报错。',
      '以前的内容还能往上翻，最新的问题发出去只回来一条错误提示。',
    ],
    events: [
      [0, 'INFO history read.complete messages=67'],
      [24, 'DEBUG conversation turn.serialize input_chars=11 messages=68'],
      [69, 'DEBUG tokenizer estimate tokens=132417'],
      [88, 'INFO transport request.send body_bytes=371592'],
      [278, 'WARN transport response.headers status=400'],
      [284, 'DEBUG transport response.body max_input_tokens=131072 received_tokens=132561'],
      [300, 'INFO tty notification.draw level=error'],
    ],
  },
  {
    title: '发出请求后提示稍后再试',
    feedback: [
      '问题发出去很快就收到请稍后再试，隔一会儿重发也一样。',
      '我刚开一个对话，第一句没出答案，提示过一会重试。',
      '连续问了几句都正常，再下一句只返回让我稍后试。',
      '今天终端好几次刚发送就弹出稍后重试，过一阵又能用了。',
    ],
    events: [
      [0, 'DEBUG config read.complete scope=user'],
      [22, 'INFO conversation turn.submit messages=2'],
      [46, 'INFO transport request.send attempt=1 stream=true'],
      [171, 'WARN transport response.headers status=429 retry_after_s=15'],
      [185, 'INFO retry wait.start delay_ms=15000'],
      [15466, 'WARN transport response.headers attempt=2 status=429 retry_after_s=20'],
      [15483, 'INFO tty notification.draw level=warn'],
    ],
  },
  {
    title: '命令执行后没有跟进回答',
    feedback: [
      '看到了运行命令的提示，等命令显示结束后就没有下文了。',
      '终端里子命令已经跑完，助手还在等待，没把结果告诉我。',
      '让它查一下当前目录，下面显示执行结束了，接着就一直转。',
      '命令有输出、也显示结束，但这一轮没有看到最后的回答。',
    ],
    events: [
      [0, 'INFO tool execution.start call_index=1 name=list_directory'],
      [90, 'DEBUG process stdout.read bytes=194'],
      [117, 'INFO process exit code=0'],
      [129, 'DEBUG tool result.queue call_index=1 size=194'],
      [198, 'DEBUG transport stream.ping elapsed_ms=7000'],
      [273, 'DEBUG tty frame.draw pending=true'],
      [911, 'INFO tty resize cols=120 rows=39'],
    ],
    omitted: ['request_trace.jsonl'],
  },
  {
    title: '按停止后仍有输出',
    feedback: [
      '按了停止，终端过了一下又多打了半行。',
      '按 Ctrl+C 后看到输入提示符了，接着又冒出几段字。',
      '我按一次中止，输出停了半秒，随后又继续了两行。',
      '停止这轮回答之后还能看到新的字符，跟下一条输入挤在一起了。',
    ],
    events: [
      [0, 'INFO conversation turn.open messages=5'],
      [561, 'DEBUG stream frame.read index=10 type=text'],
      [870, 'INFO tty key.read key=Ctrl+C'],
      [874, 'INFO conversation turn.interrupt'],
      [882, 'INFO tty prompt.draw mode=input'],
      [907, 'DEBUG stream frame.read index=11 type=text'],
      [912, 'DEBUG tty buffer.flush chars=19'],
    ],
  },
  {
    title: '模型菜单打开时是空的',
    feedback: [
      '刚启动就按了一下选模型，那个菜单里没有任何可选项。',
      '模型选择框能弹出来，但没有条目，关掉再打开才有。',
      '打开终端后第一次看模型列表是空白的，稍等再点会出现。',
      '切换模型只看见一个空框，其他按键还能用。',
    ],
    events: [
      [0, 'INFO startup config.read scope=user'],
      [17, 'INFO tty prompt.draw mode=input'],
      [36, 'INFO models list.request'],
      [199, 'DEBUG tty palette.open name=model'],
      [202, 'INFO tty list.draw rows=0'],
      [721, 'INFO models list.response status=200 items=4'],
      [2966, 'INFO tty palette.close name=model'],
    ],
  },
  {
    title: '打开历史会话后没有消息',
    feedback: [
      '历史标题还在，点进去看不到以前说过什么。',
      '我想接着昨天的对话，历史列表有内容，打开之后却没有聊天记录。',
      '选了一条以前的会话，界面像新开的一样空白。',
      '最近打开的对话能选中，进去后只显示新的输入提示。',
    ],
    events: [
      [0, 'INFO history list.read count=6'],
      [21, 'DEBUG tty list.draw rows=6'],
      [219, 'INFO history session.select row=2'],
      [224, 'DEBUG history header.read records=12'],
      [232, 'DEBUG history page.read start=12 limit=50 records=0'],
      [247, 'INFO tty transcript.draw messages=0'],
      [249, 'INFO tty prompt.draw mode=input'],
    ],
  },
  {
    title: '同一次操作显示了两次读取',
    feedback: [
      '让它打开示例文档，下面却刷了两条一样的文件读取记录。',
      '只发了一次“读一下 README”，终端把同一份文件列了两次。',
      '回答之前的操作区两行一模一样，都是我刚刚指定的那份文件。',
      '打开一份说明文件的时候，终端先后显示两次读完，我只发了一条消息。',
    ],
    events: [
      [0, 'INFO stream frame.read index=12 type=tool_call'],
      [4, 'DEBUG tool call.decode call_index=0 name=read_file'],
      [8, 'INFO tool execution.start call_index=0 path=README.md'],
      [49, 'INFO tool execution.end call_index=0 bytes=912'],
      [63, 'DEBUG stream frame.read index=13 type=tool_call'],
      [68, 'INFO tool execution.start call_index=0 path=README.md'],
      [137, 'INFO tool execution.end call_index=0 bytes=912'],
    ],
  },
  {
    title: '移动到中文目录后读不到文件',
    feedback: [
      '同一个文件移到“临时资料”下面就读不到，原来的位置可以读。',
      '我把文档放到一个中文文件夹里，终端显示找不到。',
      '打开目录能看到文件名，指定这个中文目录时读取还是报错。',
      '从终端拖进来的路径带中文，回车后告诉我文件不存在。',
    ],
    events: [
      [0, 'INFO tty prompt.accept bytes=36'],
      [56, 'DEBUG tool call.decode name=read_file'],
      [64, 'DEBUG fs path.resolve raw=临时资料/notes.txt'],
      [81, 'DEBUG fs path.encode mode=legacy'],
      [88, 'WARN fs file.open errno=ENOENT'],
      [101, 'INFO tool result.queue bytes=80'],
      [257, 'INFO tty frame.draw pending=false'],
    ],
  },
  {
    title: '切换目录后列表还是原来的内容',
    feedback: [
      '我已经选了另一个工作目录，文件选择器里还是原目录那些文件。',
      '终端上方显示新目录，可我展开文件列表时看到的是刚才的项目。',
      '从一个小项目切到另一个以后，文件名没跟着变。',
      '路径提示更新了，文件列表仍然是上一个目录的。',
    ],
    events: [
      [0, 'INFO workspace scan.start cwd=./example-a'],
      [17, 'DEBUG tty cwd.draw cwd=./example-a'],
      [632, 'INFO workspace cwd.set cwd=./example-b'],
      [642, 'INFO workspace scan.start cwd=./example-b'],
      [673, 'DEBUG tty cwd.draw cwd=./example-b'],
      [760, 'INFO workspace scan.end cwd=./example-a files=42'],
      [779, 'INFO tty file_list.draw cwd=./example-a rows=42'],
    ],
  },
  {
    title: '确认工具操作后没有执行',
    feedback: [
      '弹窗问我能不能运行，我选了同意，之后屏幕没有显示运行结果。',
      '按允许以后对话直接回到了输入框，我想跑的命令没有执行。',
      '提示权限的时候我确认了，后续却显示这次操作取消了。',
      '我在工具确认窗口按了回车，同意以后列表里没有那个命令。',
    ],
    events: [
      [0, 'INFO tool call.decode name=list_directory approval=ask'],
      [19, 'INFO tty dialog.draw options=3 focused=allow_once'],
      [457, 'DEBUG tty key.read key=Enter'],
      [460, 'INFO approval dialog.submit selected=allow_once'],
      [467, 'DEBUG approval channel.read action=cancel'],
      [472, 'INFO tool execution.skip state=cancelled'],
      [488, 'INFO tty prompt.draw mode=input'],
    ],
  },
  {
    title: '输入法选词时消息就发出去了',
    feedback: [
      '输入中文时按回车想定选词，没写完的那句已经发了出去。',
      '还在选输入法候选项，按完 Enter 终端就开始回答了。',
      '中文句子打一半，回车本来是确认字，结果已经提交了。',
      '我按下回车选刚才打的字，才发现命令行把整条问题发了。',
    ],
    events: [
      [0, 'DEBUG tty composition.start'],
      [12, 'DEBUG tty input.update bytes=33'],
      [126, 'DEBUG tty key.read key=Enter'],
      [127, 'DEBUG tty composition.state active=true'],
      [135, 'INFO tty prompt.accept bytes=33'],
      [148, 'INFO conversation turn.open messages=2'],
      [192, 'INFO transport request.send stream=true'],
    ],
  },
  {
    title: '放入文件后没有出现在附件栏',
    feedback: [
      '把一个大文件拖进来后，输入框下面没有看到文件卡片。',
      '小文件能加入对话，换成这个稍大的文件就像什么都没发生。',
      '用了添加文件选项，等了一下还是只有原来那一份附件。',
      '选中文件以后对话框没反应，附件区没有出现文件名。',
    ],
    events: [
      [0, 'DEBUG tty paste.read mime=text/uri-list items=1'],
      [48, 'INFO attachment add.start count=1'],
      [52, 'DEBUG fs file.stat size_bytes=25384192'],
      [56, 'WARN attachment add.end accepted=0 max_bytes=20971520'],
      [61, 'DEBUG tty notification.queue level=warn'],
      [79, 'DEBUG tty footer.draw attachments=0'],
      [85, 'DEBUG tty notification.queue_size value=1'],
    ],
  },
  {
    title: '翻完历史后刚输入的文字消失',
    feedback: [
      '刚写了一半提示，翻一下历史回来，输入框空了。',
      '没发送的几句话在我关掉历史列表以后都找不到了。',
      '按键查看之前那条对话，退出来刚才打的内容没保存。',
      '切到历史菜单看了一眼，再回来提示符后面没有刚写的字。',
    ],
    events: [
      [0, 'DEBUG tty input.update bytes=92'],
      [43, 'INFO tty palette.open name=history'],
      [68, 'INFO history list.read count=4'],
      [91, 'DEBUG tty list.draw rows=4'],
      [879, 'DEBUG tty key.read key=Esc'],
      [886, 'INFO tty palette.close name=history'],
      [905, 'DEBUG tty prompt.draw mode=input draft_bytes=0'],
    ],
  },
  {
    title: '长输出滚回底部后不再跟随',
    feedback: [
      '向上翻了一次又滚到底，后面新写的内容没有跟着上来。',
      '本来在看实时输出，滚回最下方之后画面还是停在旧位置。',
      '终端里返回最后一屏了，新文字出来时我还是要再滚一次。',
      '处理过程中看了前面的输出，回到底后新行没有自动显示。',
    ],
    events: [
      [0, 'DEBUG tty scroll event=wheel_up offset=183'],
      [24, 'DEBUG tty viewport.draw top=183 bottom=216 total=228'],
      [492, 'DEBUG tty scroll event=end offset=195'],
      [504, 'DEBUG tty viewport.draw top=195 bottom=228 total=228'],
      [802, 'DEBUG stream frame.read index=35 type=text'],
      [811, 'DEBUG tty buffer.flush chars=194'],
      [823, 'DEBUG tty viewport.draw top=195 bottom=228 total=231'],
    ],
  },
  {
    title: '切到浅色后终端文字很淡',
    feedback: [
      '把系统换成浅色后这个终端里的命令几乎看不见。',
      '终端背景已经变白，但聊天文字颜色跟背景太接近。',
      '随系统变主题时，底部输入提示的颜色淡到读不清。',
      '平常终端能读，今天从深色改成浅色以后要选中文字才能看清。',
    ],
    events: [
      [0, 'DEBUG tty palette.read fg=#ededed bg=#202020'],
      [58, 'INFO tty signal.read name=appearance_changed'],
      [63, 'INFO tty theme.apply appearance=light'],
      [70, 'DEBUG tty palette.read fg=#ededed bg=#fbfbfb'],
      [80, 'DEBUG tty buffer.invalidate rows=39'],
      [87, 'INFO tty frame.draw rows=39'],
      [124, 'DEBUG tty prompt.draw mode=input'],
    ],
  },
  {
    title: '新会话里的模型选项变回默认',
    feedback: [
      '这轮刚选了省用量的选项，另开一轮以后菜单里又是自动。',
      '新建会话之前我已经选过一个模型，建好以后右下角是默认的。',
      '关掉原来的对话，再开始一条，之前选择的模型没有跟过来。',
      '我在菜单确认后看到过新选项，但新会话还是要再选一次。',
    ],
    events: [
      [0, 'INFO tty palette.open name=model'],
      [81, 'DEBUG tty palette.select value=efficient'],
      [93, 'INFO config setting.write key=model value=efficient scope=user'],
      [407, 'INFO conversation create source=terminal'],
      [436, 'DEBUG config setting.read key=model value=efficient scope=user'],
      [454, 'INFO conversation start model=auto'],
      [461, 'DEBUG tty footer.draw model=auto'],
    ],
  },
  {
    title: '命令行输出后没有回到输入提示符',
    feedback: [
      '要的结果已经全显示了，但一直没回到可以输入的位置。',
      '最后一段看起来已经结尾，终端底下却还在转圈。',
      '回答能读完，就是没有出现下一次输入的提示符。',
      '我等到代码显示完整了，还是不能接着输入下一句。',
    ],
    events: [
      [0, 'INFO transport response.headers status=200 content_type=text/event-stream'],
      [114, 'DEBUG stream frame.read index=5 type=text'],
      [238, 'DEBUG tty buffer.flush chars=147'],
      [283, 'DEBUG stream frame.read index=8 type=done'],
      [295, 'INFO conversation turn.persist messages=8'],
      [316, 'DEBUG tty footer.draw pending=true'],
      [702, 'DEBUG tty cursor.update visible=false'],
    ],
  },
  {
    title: '终端恢复后仍显示等待',
    feedback: [
      '电脑睡眠前发了一条问题，唤醒后一直显示等回答，重开却看到了完整内容。',
      '断开网络再连上，终端还显示进行中，历史里确实有这轮的回复。',
      '一段时间回来窗口一直在转，打开另一个窗口同一条消息已经完成。',
      '电脑休眠回来还显示等待，重新进入这次会话就能看到结尾。',
    ],
    events: [
      [0, 'INFO conversation turn.open messages=3'],
      [409, 'DEBUG stream frame.read index=6 type=text'],
      [601, 'INFO lifecycle suspend'],
      [29544, 'INFO lifecycle resume'],
      [29571, 'INFO transport connection.open resume_index=6'],
      [29621, 'INFO history header.read messages=4'],
      [29642, 'DEBUG tty footer.draw pending=true'],
    ],
  },
  {
    title: '终端刷新后漏掉几行文字',
    feedback: [
      '回答时把终端缩窄了，刚显示的几行就找不到了。',
      '拖动窗口改变大小时，上一段回答末尾少了几个字。',
      '我把窗口放大，输出中间少了两行，但前后段落都还在。',
      '边输出边调整窗口后，屏幕上少了一小段内容。',
    ],
    events: [
      [0, 'DEBUG tty viewport.draw cols=119 rows=36'],
      [25, 'DEBUG stream frame.read index=6 type=text'],
      [44, 'DEBUG tty buffer.flush chars=51'],
      [64, 'INFO tty resize cols=78 rows=44'],
      [79, 'DEBUG tty buffer.reflow lines_before=29 lines_after=31'],
      [117, 'DEBUG stream frame.read index=7 type=text'],
      [166, 'DEBUG tty viewport.draw visible_lines=27'],
    ],
  },
  {
    title: '保存记录时提示失败',
    feedback: [
      '想把聊天保存下来，选了一个目录，终端报了保存失败。',
      '导出动作好像开始了，完成之后目标文件夹里什么都没看到。',
      '把记录存到共享目录时，屏幕提示失败，本地另外一个目录可以保存。',
      '命令要我选保存位置，我选了之后没看到导出的文件。',
    ],
    events: [
      [0, 'INFO history export.open format=markdown'],
      [37, 'DEBUG history export.render messages=16 bytes=1285'],
      [145, 'DEBUG tty path.select type=directory path=./shared'],
      [153, 'INFO fs file.open mode=write path=./shared/conversation.md'],
      [163, 'WARN fs file.open errno=EACCES'],
      [189, 'INFO tty notification.draw level=error'],
      [193, 'INFO tty prompt.draw mode=input'],
    ],
  },
  {
    title: '导出的记录挤成一行',
    feedback: [
      '终端里是分好几段的，保存下来的文件打开全挤在一行。',
      '聊天记录里有分行的代码，导出到 Markdown 看起来就一长行。',
      '下载的记录有文字，可编辑器显示整个回答只有一行。',
      '我能看到保存成功，打开后发现终端里分开的内容都连上了。',
    ],
    events: [
      [0, 'INFO history export.open format=markdown'],
      [34, 'DEBUG history transcript.read messages=8 line_count=31'],
      [58, 'DEBUG history export.render bytes=651 line_count=1'],
      [87, 'INFO fs file.open mode=write path=./conversation.md'],
      [92, 'INFO fs file.write bytes=651'],
      [104, 'INFO fs file.close'],
      [115, 'INFO tty notification.draw level=info'],
    ],
  },
  {
    title: '重新登录后仍然弹出登录提示',
    feedback: [
      '浏览器显示已登录，回终端操作一下又让我登录。',
      '网页授权成功了，终端那边还是一直让我打开登录页。',
      '登入后我能回到命令提示符，一发消息就又提示登录。',
      '打开网页登录一次，返回终端看到的还是最初那个登录链接。',
    ],
    events: [
      [0, 'INFO auth login.start method=browser'],
      [672, 'INFO auth callback.receive http_status=200'],
      [753, 'DEBUG auth credential.write store=local result=ok'],
      [913, 'INFO tty prompt.draw mode=input'],
      [1257, 'INFO transport request.send stream=true'],
      [1360, 'WARN transport response.headers status=401'],
      [1380, 'INFO tty notification.draw category=sign_in'],
    ],
  },
  {
    title: '有一次打开终端时没有起来',
    feedback: [
      '下午有一次命令刚敲完窗口就没动静了，后来重新开就好了。',
      '第一次运行只回到系统提示符，第二次能看到欢迎页。',
      '启动时闪了一下又退出来，过了一会儿再试能用。',
      '之前终端没起来，我关掉那个窗口后开了一个新的就正常了。',
    ],
    events: [
      [0, 'INFO startup begin interactive=true'],
      [16, 'DEBUG config read.complete scope=user'],
      [34, 'INFO workspace cwd.open cwd=.'],
      [42, 'DEBUG tty dimensions.read cols=117 rows=43'],
      [61, 'INFO tty prompt.draw mode=input'],
      [513, 'DEBUG tty key.read key=Enter'],
      [534, 'INFO tty prompt.draw mode=input'],
    ],
    omitted: ['qodercli.log.1', 'session.jsonl'],
  },
];

const environments = [
  { platform: 'macOS arm64', runtime: 'qodercli 1.1.81', shell: 'zsh', terminal: 'Terminal', model: 'auto' },
  { platform: 'Windows x64', runtime: 'qodercli 1.1.81', shell: 'PowerShell', terminal: 'Windows Terminal', model: 'efficient' },
  { platform: 'Linux x64', runtime: 'qodercli 1.1.80', shell: 'bash', terminal: 'GNOME Terminal', model: 'auto' },
  { platform: 'macOS x64', runtime: 'qodercli 1.1.80', shell: 'zsh', terminal: 'iTerm2', model: 'efficient' },
];

const firstCapture = Date.UTC(2026, 10, 20, 1, 15);

export function makeFixtures() {
  return environments.flatMap((environment, group) => scenarios.map(({ title, feedback, events, omitted = [] }, index) => {
    const number = group * scenarios.length + index + 1;
    const id = 'FB-' + String(number).padStart(3, '0');
    const captureStart = firstCapture + (number - 1) * 123000;
    const logs = events.map(([offset, message], line) => {
      const timestamp = new Date(captureStart + offset).toISOString();
      return `L${line + 1} [${timestamp}] ${message}`;
    });

    return {
      id,
      title,
      feedback: feedback[group],
      context: { product: 'Qoder CLI', workspaceKind: 'local', ...environment },
      logs,
      collection: {
        status: omitted.length ? 'partial' : 'complete',
        files: [
          { name: 'feedback.txt', status: 'collected' },
          { name: 'metadata.json', status: 'collected' },
          { name: 'qodercli.log', status: 'collected' },
        ],
        omitted: [...omitted],
      },
    };
  }));
}

async function writeFixtures(target) {
  const fixtures = makeFixtures();
  for (const item of fixtures) {
    const folder = join(target, item.id);
    await mkdir(folder, { recursive: true });
    await Promise.all([
      writeFile(join(folder, 'feedback.txt'), item.feedback + '\n'),
      writeFile(join(folder, 'metadata.json'), JSON.stringify(item.context, null, 2) + '\n'),
      writeFile(join(folder, 'qodercli.log'), item.logs.join('\n') + '\n'),
      writeFile(join(folder, 'collection_report.json'), JSON.stringify(item.collection, null, 2) + '\n'),
    ]);
  }
  await writeFile(join(target, 'index.json'), JSON.stringify(fixtures.map(({ id, title }) => ({ id, title })), null, 2) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  await writeFixtures(resolve(process.argv[2] || 'data/feedback'));
}
