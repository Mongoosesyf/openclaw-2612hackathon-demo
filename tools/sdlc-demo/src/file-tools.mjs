import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const samplePath = 'release-notes.md';
export const sampleText = '# Release notes\n- Agent file editing: pending\n- Redaction: verified\n';

export function runFileTool(directory, operation, allowedPath = samplePath) {
  if (operation?.path !== allowedPath) throw new Error('只能访问当前场景允许的文件。');
  const path = join(directory, allowedPath);
  const before = readFileSync(path, 'utf8');
  if (operation.tool === 'read') return { status: 'read', path: allowedPath, content: before };
  const { oldText, newText } = operation;
  if (operation.tool !== 'edit' || typeof oldText !== 'string' || !oldText || typeof newText !== 'string') {
    throw new Error('编辑需要原文和替换文本。');
  }
  const start = before.indexOf(oldText);
  if (start < 0) return { status: 'not-found', path: allowedPath, content: before };
  if (before.indexOf(oldText, start + 1) >= 0) return { status: 'ambiguous', path: allowedPath, content: before };
  if (newText === oldText) return { status: 'unchanged', path: allowedPath, content: before };
  const eol = before.includes('\r\n') ? '\r\n' : '\n';
  const replacement = eol === '\r\n' ? newText.replace(/\r\n|\r|\n/g, '\r\n') : newText;
  const content = before.slice(0, start) + replacement + before.slice(start + oldText.length);
  writeFileSync(path, content);
  return { status: 'edited', path: allowedPath, content };
}
