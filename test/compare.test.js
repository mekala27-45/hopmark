import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { comparison } from '../compare.js';

const data = JSON.parse(await readFile(new URL('../docs/alert-budget.json', import.meta.url)));

test('compare the frozen validation thresholds against the same held-out incidents', () => {
  for (const [key, tp, margin] of [['stage',289,'7 over'],['regional',143,'8 under'],['fixed',128,'27 under']]) {
    const report = comparison(data, key);
    assert.equal(report.n,600);
    assert.equal(report.model.test.tp,464);
    assert.equal(report.rule.test.tp,tp);
    assert.ok(report.finding.includes('6 over'));
    assert.ok(report.finding.includes(margin));
    assert.ok(report.description.includes('53%'));
  }
  assert.match(comparison(data,'fixed').description,/415 ms/);
});

test('withhold the chart when a recorded comparison is inconsistent', () => {
  assert.throws(() => comparison(data,'constructor'), RangeError);
  for (const breakData of [
    d => d.comparedWithModel.stage.neither++,
    d => d.policies.model.test.detected.http--,
    d => d.policies.stage.validation.fp++,
    d => { d.policies.stage.test.exceededLimit = false; }
  ]) {
    const bad = structuredClone(data);
    breakData(bad);
    assert.throws(() => comparison(bad,'stage'), /disagree/);
  }
});
