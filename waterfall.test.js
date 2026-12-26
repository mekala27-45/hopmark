import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runReplay } from './engine.js';
import { waterfall } from './inspector.js';

test('waterfalls reconstruct each recorded request in order', () => {
  const { rows } = runReplay();
  for (const row of rows) {
    const view = waterfall(rows, row);
    if (row.total === null) {
      assert.equal(view, null);
      continue;
    }
    let start = 0;
    for (const stage of view.stages) {
      assert.equal(stage.start, start);
      start += stage.duration;
      assert.ok(start <= view.span);
      if (row.minute < 30) assert.equal(stage.median, null);
    }
    assert.equal(start, row.total);
  }
  const example = rows.find(row => row.minute === 50 && row.region === 'Newark');
  assert.equal(example.total, 320);
  const http = waterfall(rows, example).stages.at(-1);
  assert.equal(http.duration, 241);
  assert.ok(http.duration > 2 * http.median);
});

test('reference excludes missing probes, other regions and later spikes', () => {
  const probe = (minute, dns, region = 'Dublin') =>
    ({ minute, region, dns, tcp: 1, tls: 1, http: 1, total: dns + 3 });
  const samples = [probe(0, 10), probe(1, 15), probe(2, 100, 'Newark'),
    { ...probe(3, 200), total: null }, probe(30, 100), probe(70, 900)];
  const view = waterfall(samples, samples[4]);
  assert.equal(view.count, 2);
  assert.equal(view.stages[0].median, 12.5);
  assert.equal(view.stages[1].origin, 12.5);
  assert.equal(waterfall([], samples[4]).stages[0].median, null);
});
