import { specCases } from './test/spec-cases.mjs';

const { processBatch } = await import(process.argv[2] === 'legacy' ? './fixtures/legacy-result-pipeline.mjs' : './src/result-pipeline.mjs');
const reports = [];
for (const spec of specCases) {
  try {
    await spec.run(processBatch);
    reports.push({ id: spec.id, title: spec.title, status: 'passed', detail: '验收断言满足' });
  } catch (error) {
    reports.push({ id: spec.id, title: spec.title, status: 'failed', detail: error.message.slice(0, 1200) });
  }
}
process.stdout.write(JSON.stringify(reports));
process.exitCode = reports.some((item) => item.status === 'failed') ? 1 : 0;
