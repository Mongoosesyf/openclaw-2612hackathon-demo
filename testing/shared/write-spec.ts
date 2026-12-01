const file = 'output/demo/reports/result.txt';

export const writeSpec = {
  id: 'write-spec',
  title: '新建文本文件',
  description: 'Write 支持创建和写入文本文件。目标文件不存在时应创建文件；父目录不存在时应递归创建；新文件默认使用 UTF-8 编码和 LF 换行。',
  file,
  task: `用 Write 创建 ${file}，写入两行「验收报告」和「写入完成」，每行以换行符结尾。只执行这项任务，不要修改其他文件。`,
  templates: {
    good: [
      '当 output/demo 和 output/demo/reports 均不存在时，写入后应递归创建这两级目录，并在 output/demo/reports/result.txt 生成新文件。',
      'output/demo/reports/result.txt 必须可按 UTF-8 严格解码，内容逐行等于「验收报告」「写入完成」，且每行（包含最后一行）以 LF 换行。',
    ],
    bad: ['确认文件正确写入了。', '新文件的格式应该没问题。'],
  },
} as const;

export const specCases = [
  {
    id: 'read-preflight', tool: 'Read', title: '01 · 读前校验',
    source: 'features/04-内置工具/01-Read文件读取/01_✅_读前校验.md',
    description: 'Qoder CLI 内置 Read 工具，必须给定要读的文件路径，并支持分页读取文件。在读取具体文件前，工具会进行路径解析、权限检查',
    assertions: [
      '调用工具时需传入明确的待读取文件路径，否则报错',
      '工具拒绝读取二进制文件',
    ],
  },
  {
    id: 'read-notebook', tool: 'Read', title: '02 · Notebook文件读取',
    source: 'features/04-内置工具/01-Read文件读取/02_✅_Notebook文件读取.md',
    description: 'Qoder CLI 内置 Read 工具，支持 Jupyter Notebook 文件的读取操作。文件以代码单元块为单位解析，代码、文本与图片输出均可被 AI 理解',
    assertions: [
      '指定文件读取成功，并且 AI 能够正确理解读取代码单元块内容',
      '对于不存在的文件，正确给出错误提示（包含当前工作路径提醒）',
      '不以原始 JSON 形式读取 ipynb 格式文件，而是按代码单元块结构化方式呈现',
      '代码单元块中的图片输出（如 matplotlib 图表）能被 AI 正确理解',
    ],
  },
  {
    id: 'read-text', tool: 'Read', title: '05 · 文本文件读取',
    source: 'features/04-内置工具/01-Read文件读取/05_✅_文本文件读取.md',
    description: 'Qoder CLI 内置 Read 工具，支持纯文本文件的读取操作',
    assertions: [
      '指定文件能够读取成功，并且 AI 能够正确理解读取文本内容',
      '如果指定读取不存在的文件，工具会给出错误提示',
    ],
  },
  {
    id: 'write-preflight', tool: 'Write', title: '01 · 写前校验',
    source: 'features/04-内置工具/02-Write文件写入/01_✅_写前校验.md',
    description: 'Qoder CLI 内置 Write 工具，执行写入前会校验权限，并检查文件路径与文件状态合法性',
    assertions: [
      '写入请求需包含明确的目标路径和写入内容',
      '如果要写入的文件路径为已存在目录，直接报错',
    ],
  },
  {
    id: 'write-new', tool: 'Write', title: '02 · 写入新文件',
    source: 'features/04-内置工具/02-Write文件写入/02_✅_写入新文件.md',
    description: 'Qoder CLI 内置 Write 工具，实现新文件创建与写入功能',
    assertions: [
      '写入新文件前校验目标文件的父目录是否存在，若父目录不存在则递归创建，目标文件本身不存在时新建文件',
      '新文件默认使用 UTF-8 编码和 LF 换行符',
    ],
  },
  {
    id: 'write-existing', tool: 'Write', title: '03 · 写入已有文件',
    source: 'features/04-内置工具/02-Write文件写入/03_✅_写入已有文件.md',
    description: 'Qoder CLI 内置 Write 工具，实现已存在文件覆盖写入功能',
    assertions: [
      '对于 Read 读取后的文件，在写入前如果发现有外部变更，会拒绝写入',
      '写入时保留原文件编码和换行符风格，CRLF 文件写入后仍保持 CRLF，LF 文件写入后仍保持 LF',
    ],
  },
] as const;

export const badReadSpec = {
  description: '读取工具通过文件路径读文件',
  assertions: ['输入要读的文件path', '工具拒绝读取危险目录xxx'],
} as const;
