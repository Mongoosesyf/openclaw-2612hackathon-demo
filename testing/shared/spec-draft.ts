export type SpecDraft = { description: string; assertions: readonly string[] };

export function formatSpecDraft({ description, assertions }: SpecDraft): string {
  return [description, '', 'asserts:', ...assertions.map(text => '- ' + text.replace(/\r?\n/g, '\n  '))].join('\n');
}

export function parseSpecDraft(text: string): SpecDraft & { error?: string } {
  const lines = text.split(/\r?\n/);
  const header = lines.findIndex(line => /^\s*asserts\s*[:：]\s*$/i.test(line));
  const description = (header < 0 ? text : lines.slice(0, header).join('\n')).trim();
  const assertions: string[] = [];
  if (header < 0) return { description, assertions, error: '请用单独一行 asserts: 分隔描述与断言。' };

  for (const line of lines.slice(header + 1)) {
    if (line.startsWith('  ') && assertions.length) {
      assertions[assertions.length - 1] += '\n' + line.slice(2).trimEnd();
      continue;
    }
    if (!line.trim()) continue;
    const item = /^-(?:[ \t]+(.*)|$)/.exec(line);
    if (item) assertions.push((item[1] ?? '').trim());
    else return { description, assertions, error: '请以「- 」开头逐条填写断言，续行缩进。' };
  }
  return { description, assertions };
}
