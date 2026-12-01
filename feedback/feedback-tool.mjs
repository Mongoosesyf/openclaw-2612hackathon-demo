import { readFile } from 'node:fs/promises';
import { createInterface } from 'node:readline';

// Only the service-selected batch is visible to this tool. There is no path argument.
const batch = await readFile(process.argv[2], 'utf8');
const descriptor = {
  name: 'read_feedback',
  description: 'Read the four original attachments for the selected batch: feedback.txt, metadata.json, qodercli.log and collection_report.json.',
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
};
const reply = (id, body) => process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id, ...body }) + '\n');
for await (const line of createInterface({ input: process.stdin })) {
  let call;
  try { call = JSON.parse(line); } catch { reply(null, { error: { code: -32700, message: 'Invalid JSON' } }); continue; }
  if (call.id === undefined) continue;
  switch (call.method) {
    case 'initialize':
      reply(call.id, { result: {
        protocolVersion: call.params?.protocolVersion ?? '2024-11-05',
        capabilities: { tools: {} },
        serverInfo: { name: 'monitor-feedback', version: '1.0.0' },
      } });
      break;
    case 'ping': reply(call.id, { result: {} }); break;
    case 'tools/list': reply(call.id, { result: { tools: [descriptor] } }); break;
    case 'tools/call':
      if (call.params?.name === descriptor.name && !Object.keys(call.params?.arguments ?? {}).length) {
        reply(call.id, { result: { content: [{ type: 'text', text: batch }] } });
      } else reply(call.id, { error: { code: -32602, message: 'Unknown tool or arguments' } });
      break;
    default: reply(call.id, { error: { code: -32601, message: 'Unknown method' } });
  }
}
