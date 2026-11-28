import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runFileTool, samplePath, sampleText } from './src/file-tools.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
const root = mkdtempSync(join(tmpdir(), 'sdlc-file-agent-'));
try {
  const { fixture = sampleText, operation } = JSON.parse(input);
  if (typeof fixture !== 'string' || fixture.length > 20000) throw new Error('样例文件最多 20000 字符。');
  writeFileSync(join(root, samplePath), fixture);
  process.stdout.write(JSON.stringify(runFileTool(root, operation)));
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error.message }));
  process.exitCode = 1;
} finally {
  rmSync(root, { recursive: true, force: true });
}
