import { readFileSync } from 'node:fs';
import { deepStrictEqual } from 'node:assert';
import { study } from './budget.js';

const report = study();
if (process.argv.includes('--check')) {
  const expected = JSON.parse(readFileSync(new URL('./docs/alert-budget.json', import.meta.url), 'utf8'));
  deepStrictEqual(report, expected);
  console.log('Reproduced all four policies on the validation and test replays.');
} else {
  console.log(JSON.stringify(report, null, 2));
}
