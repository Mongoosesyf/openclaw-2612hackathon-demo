import { processBatch } from './src/result-pipeline.mjs';

let input = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) input += chunk;
try {
  const data = JSON.parse(input);
  process.stdout.write(JSON.stringify(processBatch(data?.rows)));
} catch (error) {
  process.stdout.write(JSON.stringify({ error: error instanceof SyntaxError ? 'JSON 格式不正确。' : error.message }));
  process.exitCode = 1;
}
