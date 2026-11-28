import { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { runFileTool } from './src/file-tools.mjs';

const [directory, path] = process.argv.slice(2);
const args = { path: { type: 'string', enum: [path] } };
const textArg = { type: 'string' };
const tools = [
  { name: 'read', description: 'Read the exhibit file.', inputSchema: { type: 'object', properties: args, required: ['path'] } },
  { name: 'edit', description: 'Replace exactly one matching occurrence in the exhibit file.',
    inputSchema: { type: 'object', properties: { ...args, oldText: textArg, newText: textArg }, required: ['path', 'oldText', 'newText'] } },
];
const send = (body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', ...body }) + '\n');
for await (const line of createInterface({ input: process.stdin })) {
  let id = null;
  try {
    const request = JSON.parse(line);
    id = request.id;
    if (id === undefined) continue;
    let result;
    switch (request.method) {
      case 'initialize':
        result = { protocolVersion: request.params.protocolVersion, capabilities: { tools: {} }, serverInfo: { name: 'sdlc-files', version: '1.0.0' } };
        break;
      case 'ping': result = {}; break;
      case 'tools/list': result = { tools }; break;
      case 'tools/call': {
        const { name, arguments: input } = request.params;
        try {
          const output = runFileTool(directory, { ...input, tool: name }, path);
          appendFileSync(join(directory, 'calls.jsonl'), JSON.stringify({ tool: name, path, status: output.status }) + '\n');
          result = { content: [{ type: 'text', text: JSON.stringify(output) }] };
        } catch (error) {
          result = { isError: true, content: [{ type: 'text', text: error.message }] };
        }
        break;
      }
      default: send({ id, error: { code: -32601, message: 'Method not found' } }); continue;
    }
    send({ id, result });
  } catch {
    send({ id, error: { code: -32600, message: 'Invalid request' } });
  }
}
