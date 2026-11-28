import test from 'node:test';
import { processBatch } from '../src/result-pipeline.mjs';
import { specCases } from './spec-cases.mjs';

for (const { id, title, run } of specCases) {
  test(`${id}: ${title}`, () => run(processBatch));
}
